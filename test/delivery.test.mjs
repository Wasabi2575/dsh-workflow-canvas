import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  adoptPendingDelivery,
  classifyTurnEnd,
  finalizeDelivery,
  recoverPendingDeliveryForSession,
  recoverDeliveries,
} from '../lib/delivery.js';
import { deliveryBySession } from '../lib/state.js';
import { patchRunState, publishRunState } from '../lib/store.js';
import { MAX_LAST_RUNS } from '../lib/telemetry.js';

function turnEvents(reason, text = 'final answer', turn = 1, at) {
  return [
    { type: 'turn/start', data: { turn } },
    {
      type: 'assistant/message',
      data: { message: { role: 'assistant', content: text ? [{ type: 'text', text }] : [] } },
    },
    { type: 'turn/end', ...(at !== undefined ? { time: at } : {}), data: { turn, reason } },
  ];
}

function liveFrom(events, dir) {
  return {
    header: { cwd: dir },
    seq: events.length,
    eventAt(seq) { return events[seq]; },
  };
}

async function withRun(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-wc-delivery-'));
  const prevProfile = process.env.DSH_PROFILE_DIR;
  process.env.DSH_PROFILE_DIR = dir;
  deliveryBySession.clear();
  try {
    return await fn(dir);
  } finally {
    deliveryBySession.clear();
    if (prevProfile === undefined) delete process.env.DSH_PROFILE_DIR;
    else process.env.DSH_PROFILE_DIR = prevProfile;
    rmSync(dir, { recursive: true, force: true });
  }
}

function readRun(dir, sid) {
  return JSON.parse(readFileSync(join(dir, '.dsh', 'canvas', sid + '.run.json'), 'utf8'));
}

function pending(leadId = 'lead2', turn = 1) {
  return { state: 'pending', leadId, startedAt: 1, turn };
}

test('classifyTurnEnd maps turn reasons to delivery states', () => {
  assert.equal(classifyTurnEnd({ data: { reason: { kind: 'completed' } } }, 'ok').state, 'delivered');
  assert.equal(classifyTurnEnd({ data: { reason: { kind: 'completed' } } }, '').state, 'empty');
  assert.equal(classifyTurnEnd({ data: { reason: { kind: 'aborted' } } }, 'partial').state, 'aborted');
  assert.equal(classifyTurnEnd({ data: { reason: { kind: 'max-tokens' } } }, 'partial').state, 'incomplete');
  assert.equal(classifyTurnEnd({ data: { reason: { kind: 'interrupted' } } }, '').state, 'incomplete');
  const failed = classifyTurnEnd({ data: { reason: { kind: 'error', error: { code: '429', message: 'rate limited' } } } }, '');
  assert.equal(failed.state, 'failed');
  assert.ok(failed.detail.includes('429'));
  assert.equal(classifyTurnEnd({ data: { reason: { kind: 'weird' } } }, '').state, 'unknown');
});

test('finalizeDelivery writes delivered for a completed turn with text', async () => {
  await withRun(async (dir) => {
    const sid = 's-deliver-ok';
    const live = liveFrom(turnEvents({ kind: 'completed' }), dir);
    const scope = { sessions: { get: () => live } };
    publishRunState(scope, sid, { status: 'done', done: ['lead2'], summary: null });
    deliveryBySession.set(sid, pending());
    const delivery = await finalizeDelivery(scope, sid, { retry: false });
    assert.equal(delivery.state, 'delivered');
    assert.equal(delivery.reason, 'completed');
    assert.equal(readRun(dir, sid).delivery.state, 'delivered');
    assert.equal(deliveryBySession.has(sid), false);
  });
});

test('finalizeDelivery extends the Run Summary total and terminal Lead duration by the delivery wait', async () => {
  await withRun(async (dir) => {
    const sid = 's-deliver-summary';
    const live = liveFrom(turnEvents({ kind: 'completed' }, 'ok', 1, 5000), dir);
    const scope = { sessions: { get: () => live } };
    publishRunState(scope, sid, {
      status: 'done',
      done: ['lead2'],
      summary: {
        status: 'done',
        startedAt: 1000,
        endedAt: 2000,
        nodes: [{
          id: 'lead2', kind: 'lead', label: 'Lead', status: 'done',
          startedAt: 1500, endedAt: 2000, durationMs: 500, runs: 1,
        }],
      },
    });
    deliveryBySession.set(sid, { ...pending('lead2', 1), startedAt: 2000 });
    const delivery = await finalizeDelivery(scope, sid, { retry: false });
    assert.equal(delivery.endedAt, 5000);
    const run = readRun(dir, sid);
    assert.equal(run.delivery.endedAt, 5000);
    assert.equal(run.summary.endedAt, 5000, 'total includes the delivery wait');
    assert.equal(run.summary.nodes[0].endedAt, 5000);
    assert.equal(run.summary.nodes[0].durationMs, 3500, 'Lead duration includes its 3s delivery wait');
  });
});

test('concurrent finalizers extend the summary only once', async () => {
  await withRun(async (dir) => {
    const sid = 's-deliver-concurrent';
    const live = liveFrom(turnEvents({ kind: 'completed' }, 'ok', 1, 5000), dir);
    const scope = { sessions: { get: () => live } };
    publishRunState(scope, sid, {
      status: 'done',
      done: ['lead2'],
      summary: {
        status: 'done',
        startedAt: 1000,
        endedAt: 2000,
        nodes: [{
          id: 'lead2', kind: 'lead', label: 'Lead', status: 'done',
          startedAt: 1500, endedAt: 2000, durationMs: 500, runs: 1,
        }],
      },
    });
    deliveryBySession.set(sid, { ...pending('lead2', 1), startedAt: 2000 });
    const results = await Promise.all([
      finalizeDelivery(scope, sid, { retry: false }),
      finalizeDelivery(scope, sid, { retry: false }),
    ]);
    assert.equal(results.filter(Boolean).length, 1, 'only one caller wins the finalization');
    const run = readRun(dir, sid);
    assert.equal(run.summary.endedAt, 5000);
    assert.equal(run.summary.nodes[0].durationMs, 3500, 'delivery wait is not double-counted');
  });
});

test('a stale pending marker is cleared without double-extending an already-final summary', async () => {
  await withRun(async (dir) => {
    const sid = 's-deliver-stale';
    const live = liveFrom(turnEvents({ kind: 'completed' }, 'ok', 1, 5000), dir);
    const scope = { sessions: { get: () => live } };
    publishRunState(scope, sid, {
      status: 'done',
      done: ['lead2'],
      delivery: { state: 'delivered', leadId: 'lead2', startedAt: 2000, endedAt: 5000, reason: 'completed' },
      summary: {
        status: 'done',
        startedAt: 1000,
        endedAt: 5000,
        nodes: [{
          id: 'lead2', kind: 'lead', label: 'Lead', status: 'done',
          startedAt: 1500, endedAt: 5000, durationMs: 3500, runs: 1,
        }],
      },
    });
    deliveryBySession.set(sid, { ...pending('lead2', 1), startedAt: 2000 });
    const delivery = await finalizeDelivery(scope, sid, { retry: false });
    assert.equal(delivery.state, 'delivered');
    const run = readRun(dir, sid);
    assert.equal(run.summary.endedAt, 5000);
    assert.equal(run.summary.nodes[0].durationMs, 3500);
  });
});

test('adoptPendingDelivery keeps the pending map LRU-bounded', () => {
  deliveryBySession.clear();
  try {
    for (let i = 0; i < MAX_LAST_RUNS + 5; i += 1) {
      adoptPendingDelivery('s-deliver-lru-' + i, { state: 'pending', leadId: 'lead2', startedAt: 1 });
    }
    assert.equal(deliveryBySession.size, MAX_LAST_RUNS);
    assert.equal(deliveryBySession.has('s-deliver-lru-0'), false);
    assert.equal(deliveryBySession.has('s-deliver-lru-' + (MAX_LAST_RUNS + 4)), true);
  } finally {
    deliveryBySession.clear();
  }
});

test('patchRunState refuses to write into a newer run', async () => {
  await withRun(async (dir) => {
    const sid = 's-patch-guard';
    const scope = { sessions: { get: () => ({ header: { cwd: dir } }) } };
    publishRunState(scope, sid, {
      status: 'done',
      summary: { status: 'done', startedAt: 1000, endedAt: 2000, nodes: [] },
    });
    assert.equal(
      patchRunState(scope, sid, { delivery: { state: 'delivered' } }, { cwd: dir, expectedRunStartedAt: 999 }),
      false,
    );
    assert.equal(readRun(dir, sid).delivery, undefined);
    assert.equal(
      patchRunState(scope, sid, { delivery: { state: 'delivered' } }, { cwd: dir, expectedRunStartedAt: 1000 }),
      true,
    );
    assert.equal(readRun(dir, sid).delivery.state, 'delivered');
  });
});

test('finalizeDelivery records aborted, failed, incomplete and empty outcomes', async () => {
  const cases = [
    ['aborted', { kind: 'aborted' }, 'partial', 'aborted'],
    ['failed', { kind: 'error', error: { code: '502', message: 'bad gateway' } }, '', 'failed'],
    ['incomplete', { kind: 'max-tokens' }, 'half', 'incomplete'],
    ['empty', { kind: 'completed' }, '', 'empty'],
  ];
  for (const [sid, reason, text, expected] of cases) {
    await withRun(async (dir) => {
      const live = liveFrom(turnEvents(reason, text), dir);
      const scope = { sessions: { get: () => live } };
      publishRunState(scope, sid, { status: 'done', done: ['lead2'], summary: null });
      deliveryBySession.set(sid, pending());
      const delivery = await finalizeDelivery(scope, sid, { retry: false });
      assert.equal(delivery.state, expected, sid);
      assert.equal(readRun(dir, sid).delivery.state, expected, sid);
    });
  }
});

test('finalizeDelivery marks unknown when no turn/end is visible', async () => {
  await withRun(async (dir) => {
    const sid = 's-deliver-unknown';
    const live = liveFrom([{ type: 'turn/start', data: { turn: 1 } }], dir);
    const scope = { sessions: { get: () => live } };
    publishRunState(scope, sid, { status: 'done', done: ['lead2'], summary: null });
    deliveryBySession.set(sid, pending());
    const delivery = await finalizeDelivery(scope, sid, { retry: false, fromIdle: true });
    assert.equal(delivery.state, 'unknown');
    assert.equal(readRun(dir, sid).delivery.state, 'unknown');
  });
});

test('recovery leaves an open turn pending instead of guessing unknown', async () => {
  await withRun(async (dir) => {
    const sid = 's-deliver-open-turn';
    const live = liveFrom([{ type: 'turn/start', data: { turn: 1 } }], dir);
    const scope = {
      sessions: { get: () => live },
      agents: { get: () => undefined },
    };
    publishRunState(scope, sid, { status: 'done', done: ['lead2'], summary: null }, { cwd: dir });
    deliveryBySession.set(sid, { ...pending(), cwd: dir });
    await recoverDeliveries(scope);
    assert.equal(deliveryBySession.get(sid).state, 'pending');
    assert.equal(readRun(dir, sid).delivery, undefined);
  });
});

test('recovery settles an open turn once the root Agent is known idle', async () => {
  await withRun(async (dir) => {
    const sid = 's-deliver-open-turn-idle';
    const live = liveFrom([{ type: 'turn/start', data: { turn: 1 } }], dir);
    const scope = {
      sessions: { get: () => live },
      agents: { get: () => ({ status: 'idle' }) },
    };
    publishRunState(scope, sid, { status: 'done', done: ['lead2'], summary: null }, { cwd: dir });
    deliveryBySession.set(sid, { ...pending(), cwd: dir });
    await recoverDeliveries(scope);
    assert.equal(readRun(dir, sid).delivery.state, 'unknown');
    assert.equal(deliveryBySession.has(sid), false);
  });
});

test('finalizeDelivery keeps the pending marker when .run.json cannot be patched', async () => {
  await withRun(async (dir) => {
    const sid = 's-deliver-patch-fail';
    const live = liveFrom(turnEvents({ kind: 'completed' }, 'ok', 1, 5000), dir);
    const scope = { sessions: { get: () => live } };
    deliveryBySession.set(sid, { ...pending('lead2', 1), startedAt: 2000 });
    const delivery = await finalizeDelivery(scope, sid, { retry: false, patchAttempt: 1 });
    assert.equal(delivery.state, 'delivered');
    assert.equal(deliveryBySession.get(sid).state, 'pending', 'marker is retained for a later retry');
  });
});

test('a failed .run.json patch retries once and settles the delivery', async (t) => {
  await withRun(async (dir) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const sid = 's-deliver-patch-retry';
      const live = liveFrom(turnEvents({ kind: 'completed' }, 'ok', 1, 5000), dir);
      const scope = { sessions: { get: () => live } };
      deliveryBySession.set(sid, { ...pending('lead2', 1), startedAt: 2000 });
      const first = await finalizeDelivery(scope, sid, { retry: false });
      assert.equal(first.state, 'delivered');
      assert.equal(deliveryBySession.get(sid).state, 'pending', 'first patch failed, marker retained');
      publishRunState(scope, sid, { status: 'done', done: ['lead2'], summary: null });
      t.mock.timers.tick(1000);
      assert.equal(readRun(dir, sid).delivery.state, 'delivered');
      assert.equal(deliveryBySession.has(sid), false);
    } finally {
      t.mock.timers.reset();
    }
  });
});

test('recoverDeliveries finalizes a pending delivery from the persisted log after restart', async () => {
  await withRun(async (dir) => {
    const sid = 's-deliver-recover';
    const scope = {
      sessions: { get: () => null },
      agents: { get: () => undefined },
      sessionQuery: {
        async readSession() {
          return { inheritedEventCount: 0, events: turnEvents({ kind: 'completed' }, 'recovered') };
        },
      },
    };
    publishRunState(scope, sid, { status: 'done', done: ['lead2'], summary: null }, { cwd: dir });
    deliveryBySession.set(sid, { ...pending(), cwd: dir });
    await recoverDeliveries(scope);
    assert.equal(readRun(dir, sid).delivery.state, 'delivered');
    assert.equal(deliveryBySession.has(sid), false);
  });
});

test('recoverDeliveries extends the summary using the persisted turn/end time, not recovery time', async () => {
  await withRun(async (dir) => {
    const sid = 's-deliver-recover-summary';
    const scope = {
      sessions: { get: () => null },
      agents: { get: () => undefined },
      sessionQuery: {
        async readSession() {
          return { inheritedEventCount: 0, events: turnEvents({ kind: 'completed' }, 'recovered', 1, 5000) };
        },
      },
    };
    publishRunState(scope, sid, {
      status: 'done',
      done: ['lead2'],
      summary: {
        status: 'done',
        startedAt: 1000,
        endedAt: 2000,
        nodes: [{
          id: 'lead2', kind: 'lead', label: 'Lead', status: 'done',
          startedAt: 1500, endedAt: 2000, durationMs: 500, runs: 1,
        }],
      },
    }, { cwd: dir });
    deliveryBySession.set(sid, { ...pending('lead2', 1), startedAt: 2000, cwd: dir });
    await recoverDeliveries(scope);
    const run = readRun(dir, sid);
    assert.equal(run.summary.endedAt, 5000);
    assert.equal(run.summary.nodes[0].durationMs, 3500);
  });
});

test('recoverDeliveries leaves a still-running root Agent pending', async () => {
  await withRun(async (dir) => {
    const sid = 's-deliver-skip';
    const scope = {
      sessions: { get: () => null },
      agents: { get: () => ({ status: 'running' }) },
      sessionQuery: { async readSession() { throw new Error('must not read'); } },
    };
    publishRunState(scope, sid, { status: 'done', done: ['lead2'], summary: null }, { cwd: dir });
    deliveryBySession.set(sid, { ...pending(), cwd: dir });
    await recoverDeliveries(scope);
    assert.equal(deliveryBySession.has(sid), true);
    assert.equal(readRun(dir, sid).delivery, undefined);
  });
});

test('recoverPendingDeliveryForSession adopts a pending marker from .run.json after restart', async () => {
  await withRun(async (dir) => {
    const sid = 's-deliver-sync-recover';
    const scope = {
      sessions: { get: () => ({ header: { cwd: dir } }) },
      sessionQuery: {
        async readSession() {
          return { inheritedEventCount: 0, events: turnEvents({ kind: 'completed' }, 'after restart') };
        },
      },
    };
    publishRunState(scope, sid, {
      status: 'done',
      done: ['lead2'],
      summary: null,
      delivery: { state: 'pending', leadId: 'lead2', startedAt: 1, turn: 1 },
    });
    const delivery = await recoverPendingDeliveryForSession(scope, sid);
    assert.equal(delivery.state, 'delivered');
    assert.equal(readRun(dir, sid).delivery.state, 'delivered');
  });
});

test('recoverPendingDeliveryForSession keeps the marker while the root turn still runs', async () => {
  await withRun(async (dir) => {
    const sid = 's-deliver-sync-live';
    const scope = {
      sessions: { get: () => ({ header: { cwd: dir } }) },
      agents: { get: () => ({ status: 'running' }) },
      sessionQuery: { async readSession() { throw new Error('must not read a running turn'); } },
    };
    publishRunState(scope, sid, {
      status: 'done',
      done: ['lead2'],
      summary: null,
      delivery: { state: 'pending', leadId: 'lead2', startedAt: 1, turn: 1 },
    });
    const delivery = await recoverPendingDeliveryForSession(scope, sid);
    assert.equal(delivery, null);
    assert.equal(readRun(dir, sid).delivery.state, 'pending');
  });
});

test('recoverPendingDeliveryForSession never downgrades a newer in-memory marker', async () => {
  await withRun(async (dir) => {
    const sid = 's-deliver-newer';
    const scope = { sessions: { get: () => ({ header: { cwd: dir } }) } };
    publishRunState(scope, sid, {
      status: 'done',
      delivery: { state: 'pending', leadId: 'lead2', startedAt: 1000, turn: 1 },
    });
    deliveryBySession.set(sid, { state: 'pending', leadId: 'lead2', startedAt: 2000, turn: 2 });
    const delivery = await recoverPendingDeliveryForSession(scope, sid);
    assert.equal(delivery, null);
    assert.equal(deliveryBySession.get(sid).startedAt, 2000);
    assert.equal(deliveryBySession.get(sid).turn, 2);
  });
});

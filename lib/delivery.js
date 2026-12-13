/** Terminal-Lead delivery reconciliation: engine-done → actual root-turn outcome (`.run.json` delivery). */
import {
  deliveryBySession,
} from './state.js';
import {
  patchRunState,
  readRunStatePayload,
  saveStore,
} from './store.js';
import {
  resolveService,
  resolveSessionsService,
} from './spawn.js';
import { MAX_LAST_RUNS, touchMapLRU } from './telemetry.js';

/** Delay schedule for re-reading a turn that closed without a visible `turn/end` yet. */
const RETRY_DELAYS_MS = [120, 240, 480, 960, 1600];

/** Prevents two idle/recovery callers from extending the same summary twice. */
const finalizingSessions = new Set();

function textOfAssistantEvent(ev) {
  const message = ev && ev.data && ev.data.message;
  const content = message && Array.isArray(message.content) ? message.content : [];
  return content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('')
    .trim();
}

/** `turn/end.time` is the authoritative wall-clock end of the root delivery turn. */
function eventTimeMs(ev) {
  const time = ev && ev.time;
  if (typeof time === 'number' && Number.isFinite(time) && time > 0) return time;
  if (typeof time === 'string') {
    const parsed = Date.parse(time);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/** Map a closed turn's reason + final assistant text to a delivery state. */
export function classifyTurnEnd(endEvent, text) {
  const reason = endEvent && endEvent.data && endEvent.data.reason;
  const kind = reason && typeof reason.kind === 'string' ? reason.kind : '';
  if (kind === 'completed') {
    return { state: text ? 'delivered' : 'empty', reasonKind: kind };
  }
  if (kind === 'aborted') {
    return { state: 'aborted', reasonKind: kind };
  }
  if (kind === 'error') {
    const error = reason && reason.error;
    const detail = error && (error.code || error.message)
      ? String(error.code || '') + (error.message ? ' ' + String(error.message) : '')
      : '';
    return { state: 'failed', reasonKind: kind, ...(detail ? { detail: detail.trim() } : {}) };
  }
  if (kind === 'max-tokens' || kind === 'interrupted') {
    return { state: 'incomplete', reasonKind: kind };
  }
  if (kind === 'blocked') {
    return { state: 'failed', reasonKind: kind };
  }
  return { state: 'unknown', ...(kind ? { reasonKind: kind } : {}) };
}

/**
 * Scan events newest-first for the target turn's `turn/end` and the last non-empty
 * assistant text inside that same turn. Returns null while the turn has no visible end.
 */
function outcomeFromNewestFirst(events, turn) {
  let endEvent = null;
  let text = '';
  for (const ev of events) {
    if (!ev) continue;
    if (!endEvent) {
      if (ev.type !== 'turn/end') continue;
      if (turn !== null && ev.data && ev.data.turn !== turn) continue;
      endEvent = ev;
      continue;
    }
    if (ev.type === 'turn/start') break;
    if (ev.type === 'assistant/message') {
      text = textOfAssistantEvent(ev);
      break;
    }
  }
  if (!endEvent) return null;
  return { ...classifyTurnEnd(endEvent, text), endedAt: eventTimeMs(endEvent) };
}

function liveOutcome(scope, sid, turn) {
  try {
    const sessionsSvc = resolveSessionsService(scope);
    const live = sessionsSvc && typeof sessionsSvc.get === 'function' ? sessionsSvc.get(sid) : null;
    if (!live || typeof live.eventAt !== 'function' || typeof live.seq !== 'number') return null;
    const events = [];
    for (let seq = live.seq - 1, seen = 0; seq >= 0 && seen < 6000; seq -= 1, seen += 1) {
      const ev = live.eventAt(seq);
      if (ev) events.push(ev);
    }
    return outcomeFromNewestFirst(events, turn);
  } catch (_e) {
    return null;
  }
}

/** True when the live root log still shows the target turn started but not ended. */
function liveTurnOpen(scope, sid, turn) {
  try {
    const sessionsSvc = resolveSessionsService(scope);
    const live = sessionsSvc && typeof sessionsSvc.get === 'function' ? sessionsSvc.get(sid) : null;
    if (!live || typeof live.eventAt !== 'function' || typeof live.seq !== 'number') return false;
    for (let seq = live.seq - 1, seen = 0; seq >= 0 && seen < 6000; seq -= 1, seen += 1) {
      const ev = live.eventAt(seq);
      if (!ev) continue;
      const eventTurn = ev.data && typeof ev.data.turn === 'number' ? ev.data.turn : null;
      if (ev.type === 'turn/end') {
        if (turn === null || eventTurn === turn) return false;
        if (turn !== null && eventTurn !== null && eventTurn > turn) return false;
        continue;
      }
      if (ev.type === 'turn/start') {
        if (turn === null || eventTurn === turn) return true;
        if (turn !== null && eventTurn !== null && eventTurn > turn) return false;
      }
    }
  } catch (_e) {
    return false;
  }
  return false;
}

async function coldOutcome(scope, sid, turn) {
  const query = resolveService(scope, 'sessionQuery');
  if (!query) return null;
  try {
    if (typeof query.readSession === 'function') {
      const snap = await query.readSession(sid);
      const all = snap && Array.isArray(snap.events) ? snap.events : [];
      const inherited = snap && typeof snap.inheritedEventCount === 'number' ? snap.inheritedEventCount : 0;
      const own = all.filter((ev) => !ev || typeof ev.seq !== 'number' || ev.seq >= inherited);
      const newest = own.slice().reverse();
      const outcome = outcomeFromNewestFirst(newest, turn);
      if (outcome) return outcome;
    }
    if (typeof query.listEvents === 'function' && typeof query.readEvent === 'function') {
      const list = await query.listEvents(sid);
      if (!Array.isArray(list)) return null;
      let endSeq = null;
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const row = list[i];
        if (!row || row.type !== 'turn/end') continue;
        if (turn === null) {
          endSeq = row.seq;
          break;
        }
        const win = await query.readEvent({ sessionId: sid, seq: row.seq, before: 0, after: 0 });
        const target = win && win.target;
        if (target && target.type === 'turn/end' && target.data && target.data.turn === turn) {
          endSeq = row.seq;
          break;
        }
      }
      if (endSeq === null) return null;
      const endWin = await query.readEvent({ sessionId: sid, seq: endSeq, before: 0, after: 0 });
      const endEvent = endWin && endWin.target;
      if (!endEvent || endEvent.type !== 'turn/end') return null;
      let text = '';
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const row = list[i];
        if (!row || typeof row.seq !== 'number' || row.seq >= endSeq) continue;
        if (row.type === 'turn/start') break;
        if (row.type !== 'assistant/message') continue;
        const win = await query.readEvent({ sessionId: sid, seq: row.seq, before: 0, after: 0 });
        text = textOfAssistantEvent(win && win.target);
        break;
      }
      return classifyTurnEnd(endEvent, text);
    }
  } catch (_e) {
    /* best-effort delivery reconciliation */
  }
  return null;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Resolve one pending terminal-Lead delivery. Retries briefly when the root turn has just
 * gone idle but its `turn/end` is not visible yet; otherwise records the outcome
 * (`delivered` / `aborted` / `failed` / `incomplete` / `empty` / `unknown`) into `.run.json`.
 */
export async function finalizeDelivery(scope, sessionId, opts) {
  const sid = sessionId !== undefined && sessionId !== null ? String(sessionId) : '';
  const pending = sid ? deliveryBySession.get(sid) : null;
  if (!sid || !pending || pending.state !== 'pending') return null;
  const attempt = (opts && opts.attempt) || 0;
  const allowRetry = !(opts && opts.retry === false);
  const turn = typeof pending.turn === 'number' ? pending.turn : null;

  let outcome = liveOutcome(scope, sid, turn);
  if (!outcome) outcome = await coldOutcome(scope, sid, turn);
  if (!outcome && allowRetry && attempt < RETRY_DELAYS_MS.length) {
    await wait(RETRY_DELAYS_MS[attempt]);
    return finalizeDelivery(scope, sid, {
      attempt: attempt + 1,
      retry: opts && opts.retry,
      fromIdle: Boolean(opts && opts.fromIdle),
      patchAttempt: (opts && opts.patchAttempt) || 0,
    });
  }

  // A new run may have started (and cleared/replaced the marker) while the log was read.
  if (deliveryBySession.get(sid) !== pending) return null;
  // Recovery can run before the `agents` service is ready. If the root log still shows an
  // open turn, leave the marker pending instead of guessing `unknown`; an idle event (which
  // explicitly sets `fromIdle`) or a later sync will settle it.
  if (!outcome && !(opts && opts.fromIdle) && liveTurnOpen(scope, sid, turn)) return null;
  if (finalizingSessions.has(sid)) return null;
  finalizingSessions.add(sid);
  try {
    const runOpts = pending.cwd ? { cwd: pending.cwd } : undefined;
    const current = readRunStatePayload(scope, sid, runOpts);
    const prior = current && current.delivery;
    if (prior && typeof prior.state === 'string' && prior.state !== 'pending'
      && prior.leadId !== pending.leadId) {
      // `.run.json` already belongs to a newer run; drop this stale marker instead of
      // overwriting the new run's delivery outcome.
      if (deliveryBySession.get(sid) === pending) deliveryBySession.delete(sid);
      saveStore();
      return null;
    }
    // A crash after `.run.json` was patched but before the profile store was saved leaves a
    // stale pending marker behind; do not finalize (and extend the summary) a second time.
    if (prior && typeof prior.state === 'string' && prior.state !== 'pending'
      && prior.leadId === pending.leadId) {
      if (deliveryBySession.get(sid) === pending) deliveryBySession.delete(sid);
      saveStore();
      return prior;
    }
    // Prefer the root turn's own end timestamp over "now": startup recovery may run long after
    // the turn ended, and the delivery wait must not include host downtime.
    const turnEndedAt = outcome && typeof outcome.endedAt === 'number' ? outcome.endedAt : null;
    const endedAt = turnEndedAt !== null ? Math.max(pending.startedAt, turnEndedAt) : Date.now();
    const delivery = {
      state: outcome ? outcome.state : 'unknown',
      leadId: pending.leadId,
      startedAt: pending.startedAt,
      endedAt,
      ...(turn !== null ? { turn } : {}),
      ...(outcome && outcome.reasonKind ? { reason: outcome.reasonKind } : {}),
      ...(outcome && outcome.detail ? { detail: outcome.detail } : {}),
    };
    // The snapshot was published when the engine finished; extend its total (and the terminal
    // Lead's duration) by the actual delivery wait so Run Summary reflects the whole run.
    let summaryPatch = null;
    if (turnEndedAt !== null && current && current.summary && typeof current.summary === 'object') {
      const summary = current.summary;
      const prevEnd = typeof summary.endedAt === 'number' ? summary.endedAt : pending.startedAt;
      const effectiveEnd = Math.max(prevEnd, endedAt);
      const waitMs = Math.max(0, effectiveEnd - pending.startedAt);
      const nodes = Array.isArray(summary.nodes)
        ? summary.nodes.map((node) => {
          if (!node || node.id !== pending.leadId) return node;
          return {
            ...node,
            endedAt: Math.max(typeof node.endedAt === 'number' ? node.endedAt : 0, effectiveEnd),
            durationMs: (typeof node.durationMs === 'number' ? node.durationMs : 0) + waitMs,
          };
        })
        : summary.nodes;
      summaryPatch = { ...summary, endedAt: effectiveEnd, nodes };
    }
    const expectedRunStartedAt = current && current.summary && typeof current.summary.startedAt === 'number'
      ? current.summary.startedAt
      : undefined;
    const patchOpts = {
      ...(runOpts || {}),
      ...(expectedRunStartedAt !== undefined ? { expectedRunStartedAt } : {}),
    };
    const patched = patchRunState(
      scope,
      sid,
      { delivery, ...(summaryPatch ? { summary: summaryPatch } : {}) },
      patchOpts,
    );
    if (patched) {
      if (deliveryBySession.get(sid) === pending) deliveryBySession.delete(sid);
      saveStore();
    } else if (((opts && opts.patchAttempt) || 0) < 1) {
      // A transient file lock or missing `.run.json` must not strand the delivery forever.
      // Retry once; the marker stays pending so this is safe if the process exits first.
      const timer = setTimeout(() => {
        Promise.resolve(finalizeDelivery(scope, sid, {
          retry: false,
          force: true,
          fromIdle: Boolean(opts && opts.fromIdle),
          patchAttempt: ((opts && opts.patchAttempt) || 0) + 1,
        })).catch(() => {});
      }, 1000);
      if (timer && typeof timer.unref === 'function') timer.unref();
    }
    return delivery;
  } finally {
    finalizingSessions.delete(sid);
  }
}

/**
 * Startup recovery: finalize deliveries persisted before a Host restart. A still-running
 * root Agent is left alone (its idle event will finalize); everything else is reconciled
 * from the live or persisted Session log, falling back to `unknown`.
 */
export async function recoverDeliveries(scope, opts) {
  if (!deliveryBySession.size) return;
  const agents = resolveService(scope, 'agents');
  for (const sid of Array.from(deliveryBySession.keys())) {
    const pending = deliveryBySession.get(sid);
    if (!pending || pending.state !== 'pending') {
      deliveryBySession.delete(sid);
      continue;
    }
    let rootIdle = false;
    try {
      const live = agents && typeof agents.get === 'function' ? agents.get(sid) : null;
      if (live && live.status === 'running') continue;
      rootIdle = Boolean(live);
    } catch (_e) {
      /* registry unavailable: reconcile from the log */
    }
    let readable = false;
    try {
      const sessionsSvc = resolveSessionsService(scope);
      const live = sessionsSvc && typeof sessionsSvc.get === 'function' ? sessionsSvc.get(sid) : null;
      readable = Boolean(live && typeof live.eventAt === 'function' && typeof live.seq === 'number');
    } catch (_e) {
      readable = false;
    }
    const query = resolveService(scope, 'sessionQuery');
    if (!readable && !query && !(opts && opts.force)) continue;
    try {
      await finalizeDelivery(scope, sid, {
        retry: false,
        force: Boolean(opts && opts.force),
        fromIdle: rootIdle,
      });
    } catch (_e) {
      /* leave it pending; the next idle event or restart retries */
    }
  }
}

/**
 * Re-adopt a `pending` marker found in an existing `.run.json` (Host restart / lost memory).
 * The client's mount-time `/canvas-sync` calls its recovery path so a delivery is never
 * stranded as "Delivering" after a restart.
 */
export function adoptPendingDelivery(sessionId, delivery) {
  const sid = sessionId !== undefined && sessionId !== null ? String(sessionId) : '';
  if (!sid || !delivery || delivery.state !== 'pending' || delivery.leadId === undefined) return null;
  const pending = {
    state: 'pending',
    leadId: delivery.leadId,
    startedAt: typeof delivery.startedAt === 'number' ? delivery.startedAt : Date.now(),
    ...(typeof delivery.turn === 'number' ? { turn: delivery.turn } : {}),
    ...(typeof delivery.cwd === 'string' && delivery.cwd ? { cwd: delivery.cwd } : {}),
  };
  touchMapLRU(deliveryBySession, sid, pending, MAX_LAST_RUNS);
  return pending;
}

/** Reconcile one session's pending delivery from its published `.run.json`. */
export async function recoverPendingDeliveryForSession(scope, sessionId) {
  const sid = sessionId !== undefined && sessionId !== null ? String(sessionId) : '';
  if (!sid) return null;
  let payload = null;
  try {
    payload = readRunStatePayload(scope, sid);
  } catch (_e) {
    payload = null;
  }
  if (!payload || !payload.delivery || payload.delivery.state !== 'pending') return null;
  const existing = deliveryBySession.get(sid);
  if (existing && existing.state === 'pending'
    && typeof existing.startedAt === 'number'
    && typeof payload.delivery.startedAt === 'number'
    && existing.startedAt > payload.delivery.startedAt) {
    // A newer in-memory delivery must not be downgraded by an older published marker.
    return null;
  }
  const pending = adoptPendingDelivery(sid, payload.delivery);
  if (!pending) return null;
  saveStore();
  // Mount-time sync can arrive while the root turn that owns the delivery is still running
  // (for example a page refresh). Keep the marker and let the idle listener finalize it.
  const agents = resolveService(scope, 'agents');
  let rootIdle = false;
  try {
    const liveAgent = agents && typeof agents.get === 'function' ? agents.get(sid) : null;
    if (liveAgent && liveAgent.status === 'running') return null;
    rootIdle = Boolean(liveAgent);
  } catch (_e) {
    /* registry unavailable: fall through to the log-based reconciliation */
  }
  return finalizeDelivery(scope, sid, { retry: false, force: true, fromIdle: rootIdle });
}

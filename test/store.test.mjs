import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canvasBySession, deliveryBySession } from '../lib/state.js';
import { loadStore, saveStore, setProfileDir } from '../lib/store.js';

test('setProfileDir persists the profile store without the tool-process env var', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-wc-store-'));
  const prev = process.env.DSH_PROFILE_DIR;
  delete process.env.DSH_PROFILE_DIR;
  try {
    canvasBySession.clear();
    setProfileDir(dir);
    canvasBySession.set('s-store', {
      enabled: true,
      plan: { task: 'profile store test', nodes: [], edges: [] },
    });
    deliveryBySession.set('s-store', { state: 'pending', leadId: 'lead2', startedAt: 123, turn: 7 });
    saveStore();
    const doc = JSON.parse(readFileSync(join(dir, '.workflow-canvas-state.json'), 'utf8'));
    assert.equal(doc.canvas['s-store'].enabled, true);
    assert.ok(doc.deliveries && typeof doc.deliveries === 'object');
    assert.equal(doc.deliveries['s-store'].state, 'pending');

    canvasBySession.clear();
    deliveryBySession.clear();
    loadStore();
    assert.equal(canvasBySession.get('s-store').enabled, true);
    assert.equal(deliveryBySession.get('s-store').turn, 7);
  } finally {
    canvasBySession.clear();
    deliveryBySession.clear();
    if (prev === undefined) delete process.env.DSH_PROFILE_DIR;
    else process.env.DSH_PROFILE_DIR = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Shared per-process session maps (single source of truth; mutated in place by every module). */

/** Latest canvas payload per Session id (LRU-bounded). */
export const canvasBySession = new Map();

/** Profile-wide user workflow presets synced from the canvas client (`name -> { nodes, edges, direction }`). */
export const presetsByName = new Map();

/** Read a session canvas and refresh its LRU recency so active old sessions are never evicted. */
export function getCanvasLRU(sid) {
  if (!sid) return undefined;
  const key = String(sid);
  if (!canvasBySession.has(key)) return undefined;
  const val = canvasBySession.get(key);
  canvasBySession.delete(key);
  canvasBySession.set(key, val);
  return val;
}

/** In-flight run progress per Session id. */
export const runBySession = new Map();

/** Live AbortController & active child session ids per executing Session id. */
export const activeRunBySession = new Map();

/** Snapshot of the last completed/halted run per Session id (LRU-bounded; enables partial retry). */
export const lastRunBySession = new Map();

/**
 * Terminal-Lead delivery pending finalization per Session id.
 * A run that ends at a terminal Lead is engine-done, but the Lead's actual answer is
 * written by the root conversation after the tool returns. This map holds the pending
 * marker until the root Agent goes idle and the turn outcome is known.
 */
export const deliveryBySession = new Map();

/**
 * Two separate maps by design:
 *   - `childByNode`: persisted memory slot written ONLY when `keepSession` is ON,
 *     so temporary `keepSession=false` runs never overwrite saved memory.
 *   - `liveChild`: latest child id in this process (updated even when Memory is OFF)
 *     so downstream `session-ref` purple links can always continue the upstream run.
 */
export const childByNode = new Map();

export const liveChild = new Map();

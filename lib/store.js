/** Persistence + publication: profile store file, `.dsh/canvas/*.json` / `.run.json` atomic publish, run telemetry. */
import {
  readFileSync,
} from 'node:fs';
import {
  join,
} from 'node:path';
import {
  clipSafeSlice,
  DEFAULT_LOOP_ITERATIONS,
} from './graph.js';
import {
  buildRunSummarySnapshot,
  cleanupStaleCanvasFiles,
  MAX_CHILD_SLOTS,
  MAX_STORED_SESSIONS,
  pruneMapLRU,
  safeSessionFileBase,
  touchMapLRU,
  writeFileAtomic,
} from './telemetry.js';
import {
  MAX_STORED_PRESETS,
  sanitizePresetCatalog,
} from './presets.js';
import {
  canvasBySession,
  childByNode,
  presetsByName,
  runBySession,
} from './state.js';
import {
  resolveSessionsService,
} from './spawn.js';

let lastSavedStorePath = '';

let lastSavedStoreJson = '';

function storePath() {
  const home = process.env.DSH_PROFILE_DIR;
  if (!home) return undefined;
  return join(home, '.workflow-canvas-state.json');
}

export function loadStore() {
  const path = storePath();
  if (!path) return;
  try {
    const raw = readFileSync(path, 'utf8');
    const doc = JSON.parse(raw);
    if (doc && doc.canvas && typeof doc.canvas === 'object') {
      for (const [sid, payload] of Object.entries(doc.canvas)) {
        touchMapLRU(canvasBySession, sid, payload, MAX_STORED_SESSIONS);
      }
    }
    if (doc && doc.children && typeof doc.children === 'object') {
      for (const [node, child] of Object.entries(doc.children)) {
        touchMapLRU(childByNode, node, child, MAX_CHILD_SLOTS);
      }
    }
    if (doc && doc.presets && typeof doc.presets === 'object') {
      const cleanPresets = sanitizePresetCatalog(doc.presets);
      presetsByName.clear();
      for (const [name, preset] of Object.entries(cleanPresets)) {
        touchMapLRU(presetsByName, name, preset, MAX_STORED_PRESETS);
      }
    }
    lastSavedStorePath = path;
    lastSavedStoreJson = raw;
  } catch (_e) {
    /* no store yet, or unreadable: start clean */
  }
}

export function saveStore() {
  const path = storePath();
  if (!path) return;
  try {
    pruneMapLRU(canvasBySession, MAX_STORED_SESSIONS);
    pruneMapLRU(childByNode, MAX_CHILD_SLOTS);
    pruneMapLRU(presetsByName, MAX_STORED_PRESETS);
    const json = JSON.stringify({
      canvas: Object.fromEntries(canvasBySession),
      children: Object.fromEntries(childByNode),
      presets: Object.fromEntries(presetsByName),
    });
    if (path === lastSavedStorePath && json === lastSavedStoreJson) return;
    writeFileAtomic(path, json);
    lastSavedStorePath = path;
    lastSavedStoreJson = json;
  } catch (_e) {
    /* persistence is best-effort */
  }
}

function activeCanvasIds(extraId) {
  const ids = new Set();
  for (const k of runBySession.keys()) {
    const safe = safeSessionFileBase(k);
    if (safe) ids.add(safe);
  }
  const extraSafe = safeSessionFileBase(extraId);
  if (extraSafe) ids.add(extraSafe);
  return ids;
}

let lastPublishCanvasAt = 0;

let lastPublishRunAt = 0;

export function publishCanvas(scope, sessionId, canvas) {
  try {
    const safeId = safeSessionFileBase(sessionId);
    if (!safeId) return false;
    const sessionsSvc = resolveSessionsService(scope);
    const live = sessionsSvc && typeof sessionsSvc.get === 'function' ? sessionsSvc.get(sessionId) : null;
    const root = live && live.header && live.header.cwd;
    if (!root) return false;
    const dir = join(root, '.dsh', 'canvas');
    // Monotonic timestamp so back-to-back generate + patch within 1ms never share the same `at`.
    lastPublishCanvasAt = Math.max(Date.now(), lastPublishCanvasAt + 1);
    writeFileAtomic(join(dir, safeId + '.json'), JSON.stringify({ canvas, at: lastPublishCanvasAt }));
    cleanupStaleCanvasFiles(dir, { activeIds: activeCanvasIds(sessionId) });
    return true;
  } catch (_e) {
    return false;
  }
}

/** Bound per-decision reason text inside `.run.json` so huge error dumps never bloat telemetry writes. */
function compactDecisionsForTelemetry(decisions) {
  if (!decisions || typeof decisions !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(decisions)) {
    if (!v || typeof v !== 'object') { out[k] = v; continue; }
    const reason = typeof v.reason === 'string' && v.reason.length > 1000
      ? clipSafeSlice(v.reason, 999, '…')
      : v.reason;
    out[k] = reason === v.reason ? v : { ...v, reason };
  }
  return out;
}

/**
 * Publish live run-state telemetry (condition decisions, pruned nodes, blocked edges,
 * waitingLead, and zero-token run summary) to `.dsh/canvas/<sessionId>.run.json` so
 * the sidebar canvas can visualize branch routing and execution metrics without touching
 * the canvas definition file or injecting anything into model prompts.
 */
export function publishRunState(scope, sessionId, runState) {
  try {
    const safeId = safeSessionFileBase(sessionId);
    if (!safeId) return false;
    const sessionsSvc = resolveSessionsService(scope);
    const live = sessionsSvc && typeof sessionsSvc.get === 'function' ? sessionsSvc.get(sessionId) : null;
    const root = live && live.header && live.header.cwd;
    if (!root) return false;
    const dir = join(root, '.dsh', 'canvas');
    lastPublishRunAt = Math.max(Date.now(), lastPublishRunAt + 1);
    const payload = { ...(runState || {}), at: lastPublishRunAt };
    if (payload.decisions) payload.decisions = compactDecisionsForTelemetry(payload.decisions);
    writeFileAtomic(join(dir, safeId + '.run.json'), JSON.stringify(payload));
    cleanupStaleCanvasFiles(dir, { activeIds: activeCanvasIds(sessionId) });
    return true;
  } catch (_e) {
    return false;
  }
}

/**
 * Force-stop any running or paused (waitingLead) workflow for `sessionId`.
 * Uses DSH 0.2.2 native APIs:
 *   - `scope.subagents.interrupt(childId, { kind: 'user' })` for each live child
 *   - `scope.subagents.drainDescendants([rootAgent])` to tear down the full subtree
 *   - `rootAgent.cancel({ kind: 'user' }, { keepInbox: true })` when a turn is active (`status === 'running'`)
 * Also aborts our local `AbortController`, preserves partial progress in `lastRunBySession`,
 * clears `runBySession` (`waitingLead`), and writes `halted` / `idle` to `.run.json`.
 */
/** Build unified per-loop and per-node loop telemetry (`loopCounts`, `nodeAttempts`, `loops`). */
export function buildLoopTelemetry(st) {
  const loopCounts = {};
  const nodeAttempts = { ...((st && st.nodeAttempts) || {}) };
  const loops = [];
  if (!st || !Array.isArray(st.loopMeta) || !st.loopMeta.length) {
    return { loopCounts, nodeAttempts, loops };
  }
  const countsMap = st.loopCounts && typeof st.loopCounts === 'object' ? st.loopCounts : {};
  const statsMap = st.nodeStats && typeof st.nodeStats === 'object' ? st.nodeStats : {};
  const exhaustedMap = new Map();
  if (Array.isArray(st.loopExhausted)) {
    for (const x of st.loopExhausted) {
      if (x && x.edgeKey) exhaustedMap.set(x.edgeKey, x);
    }
  }
  for (const lm of st.loopMeta) {
    const used = Number(countsMap[lm.key]) || 0;
    const max = Math.max(1, Number(lm.max) || DEFAULT_LOOP_ITERATIONS);
    const exInfo = exhaustedMap.get(lm.key) || null;
    const exhausted = Boolean(exInfo);
    const globalLimit = exInfo && typeof exInfo.globalLimit === 'number' && exInfo.globalLimit > 0
      ? exInfo.globalLimit
      : 0;
    const members = Array.isArray(lm.members) ? lm.members : [];
    const active = used > 0 || exhausted || members.some((mid) => {
      const ms = statsMap[mid];
      return Boolean(ms && ((typeof ms.runs === 'number' && ms.runs > 0) || ms.status === 'running' || ms.status === 'waiting' || ms.status === 'done'));
    });
    const round = active ? (used + 1) : 0;
    const totalRounds = max + 1;
    const entry = {
      count: used,
      max,
      round,
      totalRounds,
      active,
      exhausted,
      ...(globalLimit ? { globalLimit } : {}),
    };
    loopCounts[lm.key] = entry;
    if (lm.id) loopCounts[lm.id] = entry;
    for (const mid of members) {
      nodeAttempts[mid] = {
        retry: used,
        max,
        round,
        totalRounds,
        active,
        exhausted,
        ...(globalLimit ? { globalLimit } : {}),
      };
    }
    loops.push({
      fromLabel: lm.fromLabel,
      toLabel: lm.toLabel,
      used,
      max,
      round,
      totalRounds,
      active,
      exhausted,
      ...(globalLimit ? { globalLimit } : {}),
    });
  }
  return { loopCounts, nodeAttempts, loops };
}

export function emitRunStateFor(scope, sid, st, status, waitingLead, reasonOverride) {
  if (!sid || !st) return;
  const { loopCounts, nodeAttempts } = buildLoopTelemetry(st);
  const summary = buildRunSummarySnapshot(st, {
    status,
    waitingLead,
    haltedReason: reasonOverride || st.haltedReason || '',
  });
  publishRunState(scope, sid, {
    status,
    done: Array.from(st.done || []),
    decisions: { ...(st.decisions || {}) },
    pruned: Array.from(st.pruned || []),
    blockedEdges: Array.from(st.blockedEdges || []),
    loopCounts,
    nodeAttempts,
    waitingLead: waitingLead ? { id: waitingLead.id, label: waitingLead.label } : null,
    summary,
  });
}

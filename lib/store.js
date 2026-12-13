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
  MAX_LAST_RUNS,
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
  deliveryBySession,
  presetsByName,
  runBySession,
} from './state.js';
import {
  resolveSessionsService,
} from './spawn.js';

let lastSavedStorePath = '';

let lastSavedStoreJson = '';

let profileDir = '';

let hostCtx = null;

/** Set the profile directory from the Host's `profileContext` (the env var is tool-process only). */
export function setProfileDir(dir) {
  if (typeof dir === 'string' && dir) profileDir = dir;
}

/** Bind the plugin's host context so the profile directory can be resolved lazily. */
export function bindProfileContext(ctx) {
  hostCtx = ctx || null;
  resolveProfileDir();
}

function resolveProfileDir() {
  if (profileDir) return profileDir;
  if (!hostCtx) return '';
  let profileCtx = null;
  try {
    if (typeof hostCtx.get === 'function') profileCtx = hostCtx.get('profileContext');
  } catch (_e) {
    profileCtx = null;
  }
  if (!profileCtx) {
    try { profileCtx = hostCtx.profileContext || null; } catch (_e) { profileCtx = null; }
  }
  if (profileCtx && typeof profileCtx.dir === 'string' && profileCtx.dir) {
    profileDir = profileCtx.dir;
  }
  return profileDir;
}

function storePath() {
  // `DSH_PROFILE_DIR` is injected by dsh-shell-env into tool processes only; the Host must use
  // `profileContext.dir`. Never let a test process write the real profile through the env var.
  const home = resolveProfileDir() || (process.env.NODE_TEST_CONTEXT ? '' : process.env.DSH_PROFILE_DIR);
  if (!home) return undefined;
  return join(home, '.workflow-canvas-state.json');
}

export function loadStore() {
  const path = storePath();
  if (!path) return false;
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
    if (doc && doc.deliveries && typeof doc.deliveries === 'object') {
      for (const [sid, delivery] of Object.entries(doc.deliveries)) {
        if (!delivery || typeof delivery !== 'object' || delivery.state !== 'pending') continue;
        touchMapLRU(deliveryBySession, sid, delivery, MAX_STORED_SESSIONS);
      }
      pruneMapLRU(deliveryBySession, MAX_LAST_RUNS);
    }
    lastSavedStorePath = path;
    lastSavedStoreJson = raw;
    return true;
  } catch (_e) {
    /* no store yet, or unreadable: start clean */
    return false;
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
      deliveries: Object.fromEntries(deliveryBySession),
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
function runRoot(scope, sessionId, opts) {
  if (opts && typeof opts.cwd === 'string' && opts.cwd) return opts.cwd;
  const sessionsSvc = resolveSessionsService(scope);
  const live = sessionsSvc && typeof sessionsSvc.get === 'function' ? sessionsSvc.get(sessionId) : null;
  return live && live.header && live.header.cwd;
}

export function publishRunState(scope, sessionId, runState, opts) {
  try {
    const safeId = safeSessionFileBase(sessionId);
    if (!safeId) return false;
    const root = runRoot(scope, sessionId, opts);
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

/** Read the last published `.run.json` payload without mutating it. */
export function readRunStatePayload(scope, sessionId, opts) {
  try {
    const safeId = safeSessionFileBase(sessionId);
    if (!safeId) return null;
    const root = runRoot(scope, sessionId, opts);
    if (!root) return null;
    const raw = readFileSync(join(root, '.dsh', 'canvas', safeId + '.run.json'), 'utf8');
    const doc = JSON.parse(raw);
    return doc && typeof doc === 'object' ? doc : null;
  } catch (_e) {
    return null;
  }
}

/** Patch one field of the published `.run.json` and republish it atomically. */
export function patchRunState(scope, sessionId, patch, opts) {
  const payload = readRunStatePayload(scope, sessionId, opts);
  if (!payload) return false;
  // A fresh run may have replaced `.run.json` between the caller's read and this write.
  if (opts && typeof opts.expectedRunStartedAt === 'number') {
    const startedAt = payload.summary && payload.summary.startedAt;
    if (startedAt !== opts.expectedRunStartedAt) return false;
  }
  return publishRunState(scope, sessionId, { ...payload, ...(patch || {}) }, opts);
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
  const payload = {
    status,
    done: Array.from(st.done || []),
    decisions: { ...(st.decisions || {}) },
    pruned: Array.from(st.pruned || []),
    blockedEdges: Array.from(st.blockedEdges || []),
    loopCounts,
    nodeAttempts,
    waitingLead: waitingLead ? { id: waitingLead.id, label: waitingLead.label } : null,
    summary,
  };
  if (st.delivery && typeof st.delivery === 'object') payload.delivery = { ...st.delivery };
  publishRunState(scope, sid, payload);
}

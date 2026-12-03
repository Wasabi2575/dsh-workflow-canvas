/**
 * Pure graph, prompt, condition-routing, loop-validation, and schema helpers
 * for dsh-workflow-canvas. Zero filesystem or host-runtime dependencies.
 */

export const MAX_LOOP_ITERATIONS = 10;
export const DEFAULT_LOOP_ITERATIONS = 3;
export const MAX_GLOBAL_LOOPS = 20;
export const MAX_UPSTREAM_CHARS = 16000;
export const MAX_UPSTREAM_JSON_CHARS = 24000;

/** The entry Lead is a task container, never a runnable node. */
export function withoutEntry(nodes) {
  return (nodes || []).filter((n) => n.id !== 'lead');
}

export function parsePayload(rawInput) {
  const text = String(rawInput || '').trim();
  if (!text) return { enabled: false };
  try {
    const parsed = JSON.parse(decodeURIComponent(text));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { enabled: false, error: '画布数据格式无效：顶层必须是 JSON 对象' };
    }
    return parsed;
  } catch (err) {
    const detail = err && err.message ? '：' + String(err.message).slice(0, 120) : '';
    return { enabled: false, error: '画布数据解析失败' + detail };
  }
}

export function normalizeMaxIterations(val) {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') {
    return DEFAULT_LOOP_ITERATIONS;
  }
  const n = Number(val);
  if (!Number.isFinite(n)) return DEFAULT_LOOP_ITERATIONS;
  return Math.max(1, Math.min(MAX_LOOP_ITERATIONS, Math.floor(n)));
}

export function isLoopEdge(e) {
  return Boolean(e && e.loop === true);
}

export function forwardEdgesOf(edges) {
  return (Array.isArray(edges) ? edges : []).filter((e) => e && !e.loop);
}

/**
 * Compute the set of node ids strictly inside a controlled loop edge (from target -> ... -> source)
 * over forward edges: `descendants(loopEdge.to) ∩ ancestors(loopEdge.from)` (inclusive).
 * Returns an empty Set if `loopEdge.from` is not a strict descendant of `loopEdge.to` over forward edges.
 */
export function loopMemberIds(nodes, edges, loopEdge) {
  if (!loopEdge || !loopEdge.from || !loopEdge.to || loopEdge.to === 'lead' || loopEdge.from === loopEdge.to) {
    return new Set();
  }
  const fwd = new Map();
  const rev = new Map();
  for (const e of forwardEdgesOf(edges)) {
    if (!e.from || !e.to) continue;
    if (!fwd.has(e.from)) fwd.set(e.from, []);
    fwd.get(e.from).push(e.to);
    if (!rev.has(e.to)) rev.set(e.to, []);
    rev.get(e.to).push(e.from);
  }
  const desc = new Set([loopEdge.to]);
  const q1 = [loopEdge.to];
  for (let i = 0; i < q1.length; i += 1) {
    for (const next of fwd.get(q1[i]) || []) {
      if (!desc.has(next)) { desc.add(next); q1.push(next); }
    }
  }
  if (!desc.has(loopEdge.from)) return new Set();
  const anc = new Set([loopEdge.from]);
  const q2 = [loopEdge.from];
  for (let i = 0; i < q2.length; i += 1) {
    for (const prev of rev.get(q2[i]) || []) {
      if (!anc.has(prev)) { anc.add(prev); q2.push(prev); }
    }
  }
  const members = new Set();
  for (const id of desc) {
    if (anc.has(id)) members.add(id);
  }
  return members;
}

/** Kahn topological order over every plan node (ignoring controlled loop back-edges). */
export function orderNodes(plan) {
  const nodes = plan.nodes || [];
  const edges = forwardEdgesOf(plan.edges || []);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const indeg = new Map(nodes.map((n) => [n.id, 0]));
  const adj = new Map(nodes.map((n) => [n.id, []]));
  for (const e of edges) {
    if (e.from === 'lead') continue;
    if (!byId.has(e.from) || !byId.has(e.to)) continue;
    indeg.set(e.to, indeg.get(e.to) + 1);
    adj.get(e.from).push(e.to);
  }
  const queue = nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  const out = [];
  for (let i = 0; i < queue.length; i += 1) {
    const id = queue[i];
    out.push(byId.get(id));
    for (const next of adj.get(id)) {
      indeg.set(next, indeg.get(next) - 1);
      if (indeg.get(next) === 0) queue.push(next);
    }
  }
  return out.length === nodes.length ? out : null;
}

export function upstreamOf(plan, node) {
  const byId = new Map((plan.nodes || []).map((n) => [n.id, n]));
  return forwardEdgesOf(plan.edges || [])
    .filter((e) => e.to === node.id)
    .map((e) => ({ edge: e, from: byId.get(e.from) }))
    .filter((x) => x.from);
}

export function downstreamLabels(plan, node) {
  const byId = new Map((plan.nodes || []).map((n) => [n.id, n]));
  return forwardEdgesOf(plan.edges || [])
    .filter((e) => e.from === node.id)
    .map((e) => (byId.get(e.to) || {}).label)
    .filter(Boolean);
}

export function normalizeKind(rawKind) {
  if (rawKind === 'lead') return 'lead';
  if (rawKind === 'condition') return 'condition';
  return 'agent';
}

/**
 * Normalize a reference list (paths, URLs, or rules attached to a node or entry Lead).
 * Accepts string arrays or `{ text | path }` objects; capped at 16 unique non-empty items.
 */
export function normalizeRefs(rawRefs) {
  if (!Array.isArray(rawRefs) || !rawRefs.length) return null;
  const out = [];
  const seen = new Set();
  for (const raw of rawRefs) {
    if (out.length >= 16) break;
    let s = '';
    if (typeof raw === 'string') s = raw.trim();
    else if (raw && typeof raw === 'object') {
      s = String(raw.text !== undefined ? raw.text : (raw.path !== undefined ? raw.path : '')).trim();
    }
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out.length ? out : null;
}

const COMMENT_COLORS = new Set(['gray', 'blue', 'green', 'amber', 'purple', 'red']);
const COMMENT_SIZES = new Set(['sm', 'md', 'lg']);

/**
 * Normalize canvas comment boxes/notes (capped at 80 unique ids).
 * Preserves semantic `nodeIds` (mapped via optional `idByRef`) and optional box geometry.
 */
export function normalizeComments(rawComments, opts = {}) {
  if (!Array.isArray(rawComments) || !rawComments.length) return [];
  const idByRef = opts && opts.idByRef instanceof Map ? opts.idByRef : null;
  const validNodeIds = opts && opts.validNodeIds instanceof Set ? opts.validNodeIds : null;
  const warnings = opts && Array.isArray(opts.warnings) ? opts.warnings : null;
  const out = [];
  const seen = new Set();
  let autoSeq = 1;
  for (let i = 0; i < rawComments.length && out.length < 80; i += 1) {
    const c = rawComments[i];
    if (!c || typeof c !== 'object') continue;
    let id = typeof c.id === 'string' && c.id.trim() ? c.id.trim().slice(0, 80) : '';
    if (!id) {
      while (seen.has('cm-' + autoSeq)) autoSeq += 1;
      id = 'cm-' + autoSeq;
      autoSeq += 1;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    let nodeIds;
    if (Array.isArray(c.nodeIds)) {
      const mapped = [];
      const seenN = new Set();
      for (const rawId of c.nodeIds) {
        if (typeof rawId !== 'string' || !rawId.trim()) continue;
        const resolved = (idByRef && idByRef.get(rawId.trim())) || rawId.trim();
        if (validNodeIds && !validNodeIds.has(resolved)) {
          if (warnings) warnings.push('注释「' + id + '」引用的节点「' + rawId.trim() + '」不存在，已忽略该节点。');
          continue;
        }
        if (seenN.has(resolved)) continue;
        seenN.add(resolved);
        mapped.push(resolved);
      }
      nodeIds = mapped;
    }
    const defaultColor = (Array.isArray(nodeIds) && nodeIds.length) ? 'blue' : 'amber';
    const item = {
      id,
      title: typeof c.title === 'string' ? c.title.slice(0, 120) : '',
      body: typeof c.body === 'string' ? c.body.slice(0, 4000) : '',
      color: COMMENT_COLORS.has(c.color) ? c.color : defaultColor,
      fontSize: COMMENT_SIZES.has(c.fontSize) ? c.fontSize : 'md',
      zoomScale: c.zoomScale !== false,
    };
    if (Array.isArray(nodeIds) && nodeIds.length) item.nodeIds = nodeIds;
    if (typeof c.x === 'number' && Number.isFinite(c.x)) item.x = Math.round(c.x);
    if (typeof c.y === 'number' && Number.isFinite(c.y)) item.y = Math.round(c.y);
    if (typeof c.w === 'number' && Number.isFinite(c.w)) item.w = Math.max(180, Math.min(4000, Math.round(c.w)));
    if (typeof c.h === 'number' && Number.isFinite(c.h)) item.h = Math.max(96, Math.min(4000, Math.round(c.h)));
    out.push(item);
  }
  return out;
}

/**
 * Apply in-place comment patch (`comments` upserts + `removeComments` deletes)
 * against existing session comments.
 */
export function applyCommentPatch(existingComments, args, validNodeIds) {
  const cur = Array.isArray(existingComments) ? existingComments.map((c) => {
    const copy = { ...c };
    if (Array.isArray(c.nodeIds)) {
      const pruned = validNodeIds ? c.nodeIds.filter((nid) => validNodeIds.has(nid)) : c.nodeIds.slice();
      if (pruned.length) copy.nodeIds = pruned;
      else delete copy.nodeIds;
    }
    return copy;
  }) : [];
  const initialIds = new Set(cur.map((c) => c.id));
  const removeSet = new Set(
    (Array.isArray(args && args.removeComments) ? args.removeComments : [])
      .filter((x) => typeof x === 'string' && x.trim())
      .map((x) => x.trim().slice(0, 80)),
  );
  const byId = new Map(cur.map((c) => [c.id, c]));
  const warnings = [];
  const touchedSet = new Set();
  const patchById = new Map();
  let activeCount = cur.filter((c) => !removeSet.has(c.id)).length;
  const rawComments = Array.isArray(args && args.comments) ? args.comments : [];
  const stampBase = 'cm-' + Date.now().toString(36);
  let autoSeq = 1;
  for (let i = 0; i < rawComments.length; i += 1) {
    const raw = rawComments[i];
    if (!raw || typeof raw !== 'object') {
      warnings.push('已忽略无效注释补丁项。');
      continue;
    }
    let rawId = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 80) : '';
    if (!rawId) {
      while (byId.has(stampBase + '-' + autoSeq)) autoSeq += 1;
      rawId = stampBase + '-' + autoSeq;
      autoSeq += 1;
    }
    const prev = byId.get(rawId);
    const hasExplicitNodeIds = Array.isArray(raw.nodeIds);
    let nextNodeIds;
    if (hasExplicitNodeIds) {
      const seenN = new Set();
      nextNodeIds = [];
      for (const nid of raw.nodeIds) {
        if (typeof nid !== 'string' || !nid.trim()) continue;
        const trimmed = nid.trim();
        if (validNodeIds && !validNodeIds.has(trimmed)) {
          warnings.push('注释「' + rawId + '」引用的节点「' + trimmed + '」不存在，已忽略该节点。');
          continue;
        }
        if (seenN.has(trimmed)) continue;
        seenN.add(trimmed);
        nextNodeIds.push(trimmed);
      }
    }
    const hasX = typeof raw.x === 'number' && Number.isFinite(raw.x);
    const hasY = typeof raw.y === 'number' && Number.isFinite(raw.y);
    const hasW = typeof raw.w === 'number' && Number.isFinite(raw.w);
    const hasH = typeof raw.h === 'number' && Number.isFinite(raw.h);
    if (prev) {
      const updated = { ...prev };
      if (raw.title !== undefined) updated.title = String(raw.title === null ? '' : raw.title).slice(0, 120);
      if (raw.body !== undefined) updated.body = String(raw.body === null ? '' : raw.body).slice(0, 4000);
      if (raw.color !== undefined && COMMENT_COLORS.has(raw.color)) updated.color = raw.color;
      if (raw.fontSize !== undefined && COMMENT_SIZES.has(raw.fontSize)) updated.fontSize = raw.fontSize;
      if (typeof raw.zoomScale === 'boolean') updated.zoomScale = raw.zoomScale;
      if (hasExplicitNodeIds) {
        if (nextNodeIds.length) {
          updated.nodeIds = nextNodeIds;
          if (!hasX) delete updated.x;
          if (!hasY) delete updated.y;
          if (!hasW) delete updated.w;
          if (!hasH) delete updated.h;
        } else {
          delete updated.nodeIds;
        }
      }
      if (hasX) updated.x = Math.round(raw.x);
      if (hasY) updated.y = Math.round(raw.y);
      if (hasW) updated.w = Math.max(180, Math.min(4000, Math.round(raw.w)));
      if (hasH) updated.h = Math.max(96, Math.min(4000, Math.round(raw.h)));
      byId.set(rawId, updated);
      const idx = cur.findIndex((c) => c.id === rawId);
      if (idx !== -1) cur[idx] = updated;
      touchedSet.add(rawId);
      const prevWire = patchById.get(rawId) || {};
      const wire = {
        ...prevWire,
        id: updated.id,
        title: updated.title,
        body: updated.body,
        color: updated.color,
        fontSize: updated.fontSize,
        zoomScale: updated.zoomScale,
      };
      if (hasExplicitNodeIds) {
        if (nextNodeIds.length) wire.nodeIds = nextNodeIds;
        else delete wire.nodeIds;
      }
      if (hasX) wire.x = updated.x;
      if (hasY) wire.y = updated.y;
      if (hasW) wire.w = updated.w;
      if (hasH) wire.h = updated.h;
      patchById.set(rawId, wire);
    } else if (activeCount < 80) {
      const created = {
        id: rawId,
        title: typeof raw.title === 'string' ? raw.title.slice(0, 120) : '',
        body: typeof raw.body === 'string' ? raw.body.slice(0, 4000) : '',
        color: COMMENT_COLORS.has(raw.color) ? raw.color : ((nextNodeIds && nextNodeIds.length) ? 'blue' : 'amber'),
        fontSize: COMMENT_SIZES.has(raw.fontSize) ? raw.fontSize : 'md',
        zoomScale: raw.zoomScale !== false,
      };
      if (nextNodeIds && nextNodeIds.length) created.nodeIds = nextNodeIds;
      if (hasX) created.x = Math.round(raw.x);
      if (hasY) created.y = Math.round(raw.y);
      if (hasW) created.w = Math.max(180, Math.min(4000, Math.round(raw.w)));
      if (hasH) created.h = Math.max(96, Math.min(4000, Math.round(raw.h)));
      cur.push(created);
      byId.set(rawId, created);
      if (!removeSet.has(rawId)) activeCount += 1;
      touchedSet.add(rawId);
      patchById.set(rawId, { ...created });
    } else {
      warnings.push('注释数量已达上限（80 条），已忽略多余注释「' + rawId + '」。');
    }
  }
  const kept = cur.filter((c) => !removeSet.has(c.id));
  const removed = Array.from(removeSet).filter((id) => initialIds.has(id));
  const touched = Array.from(touchedSet).filter((id) => !removeSet.has(id));
  const patchItems = Array.from(patchById.values()).filter((c) => !removeSet.has(c.id));
  return {
    comments: kept,
    patchItems,
    touched,
    removed,
    changed: touched.length > 0 || removed.length > 0,
    warnings,
  };
}

export function normalizeBranch(rawBranch) {
  if (rawBranch === true) return 'true';
  if (rawBranch === false) return 'false';
  if (typeof rawBranch !== 'string') return '';
  return rawBranch.trim();
}

const DEFAULT_BINARY_BRANCHES = [
  { id: 'true', label: '是' },
  { id: 'false', label: '否' },
];

/**
 * Normalize a condition node's branch list (2–16 entries).
 * Accepts either string arrays (e.g. `['通过', '小修', '重做']`) or `{ id, label }` objects.
 * Returns `null` when the node uses the default binary `true`/`false` pair.
 */
export function normalizeBranches(rawBranches) {
  if (!Array.isArray(rawBranches) || rawBranches.length < 2) return null;
  const out = [];
  const used = new Set();
  for (let i = 0; i < Math.min(16, rawBranches.length); i += 1) {
    const item = rawBranches[i];
    let id = '';
    let label = '';
    if (typeof item === 'string') {
      label = item.trim();
      id = label;
    } else if (item && typeof item === 'object') {
      id = typeof item.id === 'string' ? item.id.trim() : '';
      label = typeof item.label === 'string' ? item.label.trim() : '';
      if (!id) id = label;
      if (!label) label = id;
    }
    if (!id) id = 'case_' + (i + 1);
    if (!label) label = '分支 ' + (i + 1);
    let uniq = id;
    let suffix = 2;
    while (used.has(uniq)) { uniq = id + '_' + suffix; suffix += 1; }
    used.add(uniq);
    out.push({ id: uniq, label });
  }
  return out.length >= 2 ? out : null;
}

export function conditionBranches(node) {
  const custom = normalizeBranches(node && node.branches);
  const multiMatch = Boolean(node && node.multiMatch);
  if (custom) return { branches: custom, isDefaultBinary: false, multiMatch };
  return { branches: DEFAULT_BINARY_BRANCHES, isDefaultBinary: !multiMatch, multiMatch };
}

export function edgeKey(e) {
  return String(e.from) + '->' + String(e.to) + '|' + String(e.type || 'prompt') + '|' + String(e.branch || '');
}

/**
 * Scan text for valid top-level JSON objects: fenced ```json blocks first, then
 * balanced `{...}` spans (skipping string literals and escapes). Handles multi-JSON
 * prose where an upstream JSON snippet precedes the final verdict object.
 */
export function extractJsonObjects(text) {
  const raw = String(text || '');
  const out = [];
  if (!raw.includes('{')) return out;
  const fencedRe = /```(?:json(?:\s+canvas)?)?\s*\r?\n([\s\S]*?)```/gi;
  let fm;
  while ((fm = fencedRe.exec(raw)) !== null) {
    const body = fm[1].trim();
    if (!body.startsWith('{')) continue;
    try {
      const parsed = JSON.parse(body);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) out.push(parsed);
    } catch (_e) { /* ignore malformed fence */ }
  }
  const balanced = [];
  let depth = 0;
  let start = -1;
  let inStr = false;
  let esc = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0 && start !== -1) {
        try {
          const parsed = JSON.parse(raw.slice(start, i + 1));
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) balanced.push(parsed);
        } catch (_e) { /* ignore non-JSON brace pair */ }
        start = -1;
      }
    }
  }
  // Prefer later balanced objects (final verdict usually appears after quoted upstream snippets).
  for (let i = balanced.length - 1; i >= 0; i -= 1) out.push(balanced[i]);
  return out;
}

/**
 * Extract a strict JSON object from plain text (used to rescue DSH 0.2.2 `completed -> error`
 * rewrites on structured-output nodes that replied with valid JSON text directly).
 */
export function parseStrictJsonObject(text) {
  const objs = extractJsonObjects(text);
  return objs.length ? objs[0] : null;
}

/**
 * Parse ONLY an explicit JSON verdict (`{ pass }`, `{ branches }`, or `{ branch }`) from text.
 * Returns `null` if no strict JSON verdict object is found (no loose natural-language fallback).
 * Used to rescue DSH 0.2.2 `activation.ts` `completed -> error` rewrites when a minimal judge
 * answered with valid JSON text directly instead of calling the `structured_output` tool.
 */
export function parseStrictConditionJson(text, nodeOrBranches) {
  const { branches, isDefaultBinary, multiMatch } = Array.isArray(nodeOrBranches)
    ? { branches: normalizeBranches(nodeOrBranches) || DEFAULT_BINARY_BRANCHES, isDefaultBinary: !normalizeBranches(nodeOrBranches), multiMatch: false }
    : conditionBranches(nodeOrBranches);

  const resolveByToken = (token) => {
    const t = String(token || '').trim();
    if (!t) return null;
    const exactId = branches.find((b) => b.id === t);
    if (exactId) return exactId;
    const exactLabel = branches.find((b) => b.label === t);
    if (exactLabel) return exactLabel;
    const lower = t.toLowerCase();
    return branches.find((b) => b.id.toLowerCase() === lower || b.label.toLowerCase() === lower) || null;
  };

  const makeDecision = (pickedList, reason) => {
    const seen = new Set();
    const uniq = [];
    for (const item of pickedList) {
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      uniq.push(item);
    }
    const finalList = multiMatch ? uniq : uniq.slice(0, 1);
    const first = finalList[0] || null;
    return {
      branches: finalList.map((b) => b.id),
      branchLabels: finalList.map((b) => b.label),
      branch: first ? first.id : '',
      branchLabel: first ? first.label : '',
      pass: isDefaultBinary ? Boolean(first && first.id === 'true') : finalList.length > 0,
      reason: String(reason || ''),
    };
  };

  for (const obj of extractJsonObjects(text)) {
    if (Array.isArray(obj.branches)) {
      return makeDecision(obj.branches.map(resolveByToken).filter(Boolean), obj.reason);
    }
    if (typeof obj.branch === 'string') {
      const trimmed = obj.branch.trim();
      if (!trimmed || /^(none|null|无|都不满足|未命中)$/i.test(trimmed)) {
        return makeDecision([], obj.reason);
      }
      const hit = resolveByToken(trimmed);
      if (hit) return makeDecision([hit], obj.reason);
    }
    if (typeof obj.pass === 'boolean') {
      const picked = obj.pass ? branches[0] : branches[branches.length - 1];
      return makeDecision([picked], obj.reason);
    }
  }
  return null;
}

/**
 * Parse a condition node's structured or text output into
 * `{ branches, branchLabels, branch, branchLabel, pass, reason }`.
 */
export function parseConditionDecision(result, fallbackText, nodeOrBranches) {
  const { branches, isDefaultBinary, multiMatch } = Array.isArray(nodeOrBranches)
    ? { branches: normalizeBranches(nodeOrBranches) || DEFAULT_BINARY_BRANCHES, isDefaultBinary: !normalizeBranches(nodeOrBranches), multiMatch: false }
    : conditionBranches(nodeOrBranches);

  const resolveByToken = (token) => {
    const t = String(token || '').trim();
    if (!t) return null;
    const exactId = branches.find((b) => b.id === t);
    if (exactId) return exactId;
    const exactLabel = branches.find((b) => b.label === t);
    if (exactLabel) return exactLabel;
    const lower = t.toLowerCase();
    const ci = branches.find((b) => b.id.toLowerCase() === lower || b.label.toLowerCase() === lower);
    return ci || null;
  };

  const makeDecision = (pickedList, reason) => {
    const seen = new Set();
    const uniq = [];
    for (const item of pickedList) {
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      uniq.push(item);
    }
    const finalList = multiMatch ? uniq : uniq.slice(0, 1);
    const first = finalList[0] || null;
    return {
      branches: finalList.map((b) => b.id),
      branchLabels: finalList.map((b) => b.label),
      branch: first ? first.id : '',
      branchLabel: first ? first.label : '',
      pass: isDefaultBinary ? Boolean(first && first.id === 'true') : finalList.length > 0,
      reason: String(reason || ''),
    };
  };

  const tryObj = (obj) => {
    if (!obj || typeof obj !== 'object') return null;
    if (Array.isArray(obj.branches)) {
      const hits = obj.branches.map(resolveByToken).filter(Boolean);
      return makeDecision(hits, obj.reason);
    }
    if (typeof obj.branch === 'string') {
      const trimmed = obj.branch.trim();
      if (!trimmed || /^(none|null|无|都不满足|未命中)$/i.test(trimmed)) {
        return makeDecision([], obj.reason);
      }
      const hit = resolveByToken(trimmed);
      if (hit) return makeDecision([hit], obj.reason);
    }
    if (typeof obj.pass === 'boolean') {
      const picked = obj.pass ? branches[0] : branches[branches.length - 1];
      return makeDecision([picked], obj.reason);
    }
    return null;
  };

  const fromStructured = tryObj(result && result.structured);
  if (fromStructured) return fromStructured;

  const raw = String(fallbackText || '').trim();
  for (const obj of extractJsonObjects(raw)) {
    const fromJson = tryObj(obj);
    if (fromJson) return fromJson;
  }

  if (isDefaultBinary) {
    // Separate ASCII and CJK boundary checks because JS `\b` only matches ASCII word boundaries.
    if (/^(?:(?:true|yes|pass)(?![a-z0-9_])|(?:通过|是)(?=$|[\s，。、：:！!,.\-—]))/i.test(raw)) {
      return makeDecision([branches[0]], clipSafeSlice(raw, 200));
    }
    return makeDecision([branches[1]], clipSafeSlice(raw, 200) || '未能解析布尔判断，默认走「否」分支');
  }

  // Multi-way text fallback: collect matching branch ids/labels; return empty [] if none match.
  const lowerRaw = raw.toLowerCase();
  const matched = [];
  for (const b of branches) {
    if (lowerRaw.includes(b.id.toLowerCase()) || lowerRaw.includes(b.label.toLowerCase())) {
      matched.push(b);
      if (!multiMatch) break;
    }
  }
  return makeDecision(matched, clipSafeSlice(raw, 200) || (matched.length ? '' : '未命中任何分支，已跳过后续分支'));
}

/** UTF-16 surrogate-safe prefix truncation (never splits emoji / CJK Ext-B surrogate pairs). */
export function clipSafeSlice(text, maxLen, suffix = '') {
  const s = typeof text === 'string' ? text : '';
  if (!Number.isFinite(maxLen) || maxLen <= 0 || s.length <= maxLen) return s;
  let end = Math.floor(maxLen);
  if (end > 0 && end < s.length) {
    const hi = s.charCodeAt(end - 1);
    if (hi >= 0xd800 && hi <= 0xdbff) end -= 1;
  }
  return s.slice(0, end) + suffix;
}

/**
 * Guard downstream context budgets against verbose upstream logs by preserving both
 * the head (conclusions/summary) and tail (final errors/results) when exceeding maxChars.
 */
export function clipUpstreamOutput(body, maxChars = MAX_UPSTREAM_CHARS) {
  const text = typeof body === 'string' ? body : '';
  if (!Number.isFinite(maxChars) || maxChars <= 0 || text.length <= maxChars) return text;
  let headEnd = Math.floor(maxChars * 0.68);
  let tailStart = text.length - Math.floor(maxChars * 0.25);
  // Never slice through a UTF-16 surrogate pair (emoji / CJK Ext-B); strict UTF-8 gateways reject lone surrogates.
  if (headEnd > 0 && headEnd < text.length) {
    const hi = text.charCodeAt(headEnd - 1);
    if (hi >= 0xd800 && hi <= 0xdbff) headEnd -= 1;
  }
  if (tailStart > 0 && tailStart < text.length) {
    const lo = text.charCodeAt(tailStart);
    if (lo >= 0xdc00 && lo <= 0xdfff) tailStart += 1;
  }
  const omitted = tailStart - headEnd;
  const minOmit = Math.min(200, Math.max(60, Math.floor(maxChars * 0.25)));
  if (omitted <= minOmit) return text;
  return text.slice(0, headEnd)
    + '\n\n…[已折叠中间 ' + omitted + ' 字以节省 Token，完整内容可查看上游子代理会话]…\n\n'
    + text.slice(tailStart);
}

export function briefFor(plan, node, results, failedMap, prunedSet, loopCtx) {
  const ups = upstreamOf(plan, node).filter((u) => !(prunedSet && prunedSet.has(u.from.id)));
  const downs = downstreamLabels(plan, node);
  const head = [];
  if (node.kind === 'condition') {
    const outEdges = (plan.edges || []).filter((e) => e.from === node.id);
    const byId = new Map((plan.nodes || []).map((n) => [n.id, n]));
    const { branches, isDefaultBinary, multiMatch } = conditionBranches(node);
    const fmtTarget = (e) => {
      const lbl = (byId.get(e.to) || {}).label || e.to;
      return e.loop ? (lbl + '（↺ 回环重做，最多 ' + normalizeMaxIterations(e.maxIterations) + ' 次）') : lbl;
    };
    head.push('【工作流条件判断节点】你负责判断当前工作流接下来走哪条分支（「' + node.label + '」）。');
    head.push('【总任务】' + plan.task);
    if (isDefaultBinary) {
      const yesTargets = outEdges.filter((e) => (normalizeBranch(e.branch) || 'true') === 'true').map(fmtTarget);
      const noTargets = outEdges.filter((e) => normalizeBranch(e.branch) === 'false').map(fmtTarget);
      head.push('【判断条件】' + (node.role || '判断上游步骤是否执行成功并达到预期；成功返回 true，失败或未达标返回 false。'));
      head.push('【分支去向】pass=true（是）→ ' + (yesTargets.join('、') || '（无）') + '；pass=false（否）→ ' + (noTargets.join('、') || '（无）'));
      head.push('【要求】严格依据上游实际输出（含成功/失败状态与【未完全交付】标记）做出客观判断，只返回 JSON 对象 {"pass": true/false, "reason": "一句话理由"}。');
    } else {
      const branchLines = branches.map((b, idx) => {
        const targets = outEdges
          .filter((e) => {
            const eb = normalizeBranch(e.branch);
            return eb ? eb === b.id : idx === 0;
          })
          .map(fmtTarget);
        const tag = b.label === b.id ? '"' + b.id + '"' : '"' + b.id + '"（' + b.label + '）';
        return '- ' + tag + ' → ' + (targets.join('、') || '（无下游）');
      });
      head.push('【判断规则】' + (node.role || (multiMatch
        ? '根据上游结果选出所有满足条件的分支（可多选并行）；若均不满足返回空数组。'
        : '根据上游结果选出最匹配的一条分支；若均不满足返回空数组（如有「其他/兜底」分支则选它）。')));
      head.push('【匹配模式】' + (multiMatch
        ? '多选并行（可返回 0 条、1 条或多条分支 id）'
        : '单选分流（最多返回 1 条最匹配的分支 id；均不满足返回空数组 []）'));
      head.push('【可选分支】\n' + branchLines.join('\n'));
      head.push('【要求】严格依据上游实际输出（含成功/失败状态与【未完全交付】标记）做出客观判断，只返回 JSON 对象 {"branches": ["<分支id>"], "reason": "一句话理由"}；若没有任何分支满足，返回 {"branches": [], "reason": "..."}。');
    }
  } else {
    head.push('【工作流节点】你在一个多步工作流里负责「' + node.label + '」这一步（子代理）。');
    if (plan.task) {
      head.push(
        ups.length === 0
          ? ('【总任务】' + plan.task)
          : ('【总任务与全局约束】' + clipSafeSlice(plan.task, 800, '…') + '（完成下方职责并严格遵守总任务中的全局约束）'),
      );
    }
    head.push('【职责】' + (node.role || node.label));
    if (ups.length) head.push('【上游】' + ups.map((u) => u.from.label).join('、') + ' 已交付结果给你（见下文）。');
    head.push('【下游】' + (downs.length ? downs.join('、') + ' 会使用你的输出。' : '你是终点，结果会直接交付给用户。'));
    head.push('【要求】只完成本步职责，输出简洁可交付结果（结论、改动清单、关键接口/路径），不要包含思考独白或过程叙述；若因环境或权限受限未能产出预期结果，开头显式标注「【未完全交付】」并列出缺失项。');
  }
  const mergedRefs = [];
  const seenRefs = new Set();
  for (const r of (normalizeRefs(plan && plan.refs) || []).concat(normalizeRefs(node && node.refs) || [])) {
    if (!seenRefs.has(r)) { seenRefs.add(r); mergedRefs.push(r); }
  }
  if (mergedRefs.length) {
    head.push('【参考资料 / 约束】\n' + mergedRefs.map((r) => '- ' + r).join('\n'));
  }
  if (loopCtx && loopCtx.feedback) {
    const fb = loopCtx.feedback;
    const lines = [
      '【第 ' + fb.retry + '/' + fb.max + ' 次回环修正反馈】下游条件节点「' + (fb.sourceLabel || '条件判断') + '」判定上一轮未通过，请针对以下问题修正后输出最新结果：',
      '- 打回理由：' + (fb.reason || '未达预期'),
    ];
    if (fb.lastSummary) lines.push('- 上一轮环内参考摘要：\n' + fb.lastSummary);
    head.push(lines.join('\n'));
  }
  let text = head.join('\n') + '\n';
  for (const u of ups) {
    const value = results[u.from.id];
    const type = u.edge.type || 'prompt';
    const rawBody = typeof value === 'string' ? value : '（没有结果）';
    const body = clipUpstreamOutput(rawBody, type === 'structured' ? MAX_UPSTREAM_JSON_CHARS : MAX_UPSTREAM_CHARS);
    const failInfo = failedMap && failedMap[u.from.id];
    const warn = failInfo
      ? '【警告：该上游节点执行失败（' + (failInfo.reason || 'unknown') + '），请勿将其报错当作正常结论，必要时说明受阻情况】\n'
      : '';
    if (type === 'structured') {
      const jsonNote = body !== rawBody
        ? '（JSON，超长已头尾折叠，完整数据见上游会话）'
        : '（JSON，可直接解析）';
      text += '\n## 来自【' + u.from.label + '】的数据' + jsonNote + '\n' + warn + '```json\n'
        + body + '\n```\n';
    } else if (type === 'session-ref') {
      text += '\n## 来自【' + u.from.label + '】的会话引用（当前按文本传递）\n' + warn
        + body + '\n';
    } else {
      text += '\n## 来自【' + u.from.label + '】\n' + warn + body + '\n';
    }
  }
  return text;
}

export function extractResultError(result) {
  if (!result || typeof result !== 'object') return '';
  // DSH 0.2.2 SubagentResult stores failure details in `diagnostic` (<=4096 UTF-8 bytes);
  // keep legacy/custom candidates as fallback for third-party providers or tests.
  const candidates = [result.diagnostic, result.error, result.errorMessage, result.message, result.failureReason];
  for (const raw of candidates) {
    if (typeof raw === 'string' && raw.trim()) return raw.trim();
    if (raw && typeof raw === 'object') {
      const msg = raw.message || raw.detail || raw.code;
      if (typeof msg === 'string' && msg.trim()) return msg.trim();
      try {
        const s = JSON.stringify(raw);
        if (s && s !== '{}') return s.slice(0, 240);
      } catch (_e) { /* ignore */ }
    }
  }
  return '';
}

export function textOf(result) {
  // A structured node's canonical value is its parsed object, not the prose.
  if (result && result.structured !== undefined) {
    try {
      return JSON.stringify(result.structured);
    } catch (_e) {
      /* fall through to prose */
    }
  }
  const blocks = (result && result.output) || [];
  const text = blocks.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('');
  if (text) return text;
  const errDetail = extractResultError(result);
  const stop = (result && result.stopReason) || (errDetail ? 'error' : 'no-output');
  return errDetail ? '[' + stop + '] ' + errDetail : '[' + stop + ']';
}

export function failed(result) {
  const reason = result && result.stopReason;
  return reason !== undefined && reason !== 'completed';
}

export function isEmptyOutput(result) {
  if (result && result.structured !== undefined) return false;
  const blocks = (result && result.output) || [];
  const text = blocks.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('');
  return text.trim().length === 0;
}

export function buildLoopWarmPrompt(node, loopCtx) {
  const fb = loopCtx && loopCtx.feedback;
  if (!fb) return null;
  const lines = [
    '【第 ' + fb.retry + '/' + fb.max + ' 次回环修正】下游条件节点「' + (fb.sourceLabel || '条件判断') + '」判定上一轮未通过，请结合以下反馈直接在当前会话上下文中修正并输出最新交付结果（无需重复叙述过程）：',
    '- 打回理由：' + (fb.reason || '未达预期'),
  ];
  if (fb.lastSummary) lines.push('- 上一轮环内参考摘要：\n' + fb.lastSummary);
  if (node.role) lines.push('- 你的职责提醒：' + node.role);
  return lines.join('\n');
}

export function formatModelLabel(provider, model) {
  const p = typeof provider === 'string' ? provider.trim() : '';
  const m = typeof model === 'string' ? model.trim() : '';
  if (p && m) return p + '/' + m;
  return m || p || '';
}

/** Detect permission / sandbox denial outcomes so we can circuit-break before burning downstream tokens. */
const PERMISSION_ERR_RE = /permission denied|access is denied|sandbox-local|windows-acl|win32error|eacces|eperm|approval required|not permitted|拒绝访问|权限不足|无权执行|沙箱拒绝/i;
export function isPermissionFailure(outcome) {
  if (!outcome) return false;
  const text = String(outcome.text || '');
  const detail = String(outcome.errorDetail || '');
  if (!outcome.ok && (PERMISSION_ERR_RE.test(text) || PERMISSION_ERR_RE.test(detail))) return true;
  if (text.includes('【未完全交付】') && PERMISSION_ERR_RE.test(text)) return true;
  return false;
}

/**
 * Detect clearly transient network / upstream gateway / rate-limit errors suitable
 * for a single short backoff retry on strictly read-only (`minimal` / `condition`) nodes.
 * Aligned with DSH 0.2.2-rc.5 stopReason enum ('completed' | 'aborted' | 'error' | 'max-tokens' | 'refusal'):
 * excludes max-tokens/refusal/aborted and requires HTTP/status context around 429/502/503/504
 * so stack-trace line numbers (e.g. `app.js:502:10`) never false-trigger.
 */
const TRANSIENT_ERR_RE = /(?:http[\s/]*|status[\s:=]*|code[\s:=]*|error[\s:=]*|^)(429|502|503|504)\b|rate[\s_-]?limit|too many requests|timed?\s*out|econnreset|etimedout|econnrefused|socket hang up|overloaded|temporarily unavailable|bad gateway|service unavailable|network error|请求过于频繁|限流|超时|网关错误/i;
const TRANSIENT_ELIGIBLE_REASONS = new Set(['', 'error', 'run-failed', 'timeout']);
export function isTransientFailure(outcome) {
  if (!outcome || outcome.ok) return false;
  const reason = typeof outcome.reason === 'string' ? outcome.reason.trim().toLowerCase() : '';
  if (!TRANSIENT_ELIGIBLE_REASONS.has(reason) || isPermissionFailure(outcome)) return false;
  const detail = typeof outcome.errorDetail === 'string' ? outcome.errorDetail.trim() : '';
  if (detail) return detail.length <= 1000 && TRANSIENT_ERR_RE.test(detail);
  const text = typeof outcome.text === 'string' ? outcome.text.trim() : '';
  if (!text || text.length > 500) return false;
  return TRANSIENT_ERR_RE.test(text);
}

/** Ids reachable from the entry Lead via O(V + E) BFS over forward edges; every other node is skipped at run time. */
export function reachableFrom(plan) {
  const adj = new Map();
  for (const e of forwardEdgesOf(plan && plan.edges)) {
    if (!e || !e.from || !e.to) continue;
    if (!adj.has(e.from)) adj.set(e.from, []);
    adj.get(e.from).push(e.to);
  }
  const set = new Set(['lead']);
  const queue = ['lead'];
  for (let i = 0; i < queue.length; i += 1) {
    const cur = queue[i];
    for (const next of adj.get(cur) || []) {
      if (!set.has(next)) { set.add(next); queue.push(next); }
    }
  }
  return set;
}

/**
 * Classify inactive nodes that are rendered dashed on the canvas and skipped at run time:
 *   - unreachable orphans
 *   - solo chained Leads (zero reachable subagent upstream and blank role)
 *   - dangling dead-end chains (no effective output while an active non-ancestor Lead exists)
 */
export function inactiveNodeSets(nodes, edges) {
  const rawList = (Array.isArray(nodes) ? nodes : []).filter((n) => n && typeof n === 'object' && n.id && n.id !== 'lead');
  const byId = new Map([{ id: 'lead', kind: 'lead' }, ...rawList].map((n) => [n.id, n]));
  const list = [...byId.values()].filter((n) => n.id !== 'lead');
  const links = (Array.isArray(edges) ? edges : []).filter((e) => e && byId.has(e.from) && byId.has(e.to));
  const fwdLinks = forwardEdgesOf(links);
  const incoming = new Map();
  const children = new Map();
  const indegree = new Map([...byId.keys()].map((id) => [id, 0]));
  for (const e of fwdLinks) {
    if (!incoming.has(e.to)) incoming.set(e.to, []);
    incoming.get(e.to).push(e.from);
    if (!children.has(e.from)) children.set(e.from, []);
    children.get(e.from).push(e.to);
    indegree.set(e.to, indegree.get(e.to) + 1);
  }
  // Resolve effective reachability in topological order. Inactive Leads are
  // barriers; an independent active path may still reach a shared descendant.
  const reachable = new Set(['lead']);
  const soloLeads = new Set();
  const queue = [...byId.keys()].filter((id) => indegree.get(id) === 0);
  for (let i = 0; i < queue.length; i += 1) {
    const id = queue[i];
    const n = byId.get(id);
    const parents = incoming.get(id) || [];
    if (id !== 'lead' && parents.some((p) => reachable.has(p))) {
      const hasAgentUp = parents.some((p) => reachable.has(p) && byId.get(p).kind !== 'lead');
      if (n.kind === 'lead' && !String(n.role || '').trim() && !hasAgentUp) soloLeads.add(id);
      else reachable.add(id);
    }
    for (const next of children.get(id) || []) {
      indegree.set(next, indegree.get(next) - 1);
      if (indegree.get(next) === 0) queue.push(next);
    }
  }
  // A structural warning is not the same as an execution exclusion. Count only
  // forward outgoing edges so loop-only dead islands never mask missing exits.
  const hasOut = new Set(fwdLinks.map((e) => e.from));
  const noOutgoing = new Set(list.filter((n) => n.kind !== 'lead' && reachable.has(n.id) && !hasOut.has(n.id)).map((n) => n.id));
  const activeLeads = list.filter((n) => n.kind === 'lead' && reachable.has(n.id));
  // Cache only Lead ancestry, once in topological order. BigInt bitsets
  // avoid rescanning the full ancestor chain for every peeled leaf.
  const leadBits = new Map(activeLeads.map((n, i) => [n.id, 1n << BigInt(i)]));
  const allLeadBits = (1n << BigInt(activeLeads.length)) - 1n;
  const leadAncestors = new Map();
  if (activeLeads.length) for (const id of queue) {
    if (!reachable.has(id)) continue;
    let bits = 0n;
    for (const p of incoming.get(id) || []) {
      if (reachable.has(p)) bits |= (leadAncestors.get(p) || 0n) | (leadBits.get(p) || 0n);
    }
    leadAncestors.set(id, bits);
  }
  const deadEnds = new Set();
  // Prune dangling chains (over forward edges) to a fixed point before exporting
  // a plan, so dead leaves and loop-only islands peel cleanly on the first pass.
  const activeFwdLinks = fwdLinks.filter((e) => reachable.has(e.from) && reachable.has(e.to));
  const outCount = new Map();
  const allParents = new Map();
  for (const e of activeFwdLinks) {
    outCount.set(e.from, (outCount.get(e.from) || 0) + 1);
    if (!allParents.has(e.to)) allParents.set(e.to, []);
    allParents.get(e.to).push(e.from);
  }
  const leaves = list.filter((n) => n.kind !== 'lead' && reachable.has(n.id) && !outCount.get(n.id)).map((n) => n.id);
  if (activeLeads.length) for (let i = 0; i < leaves.length; i += 1) {
    const id = leaves[i];
    if (leadAncestors.get(id) === allLeadBits) continue;
    deadEnds.add(id);
    for (const p of allParents.get(id) || []) {
      outCount.set(p, outCount.get(p) - 1);
      if (!outCount.get(p) && byId.get(p).kind !== 'lead') leaves.push(p);
    }
  }
  return { reachable, soloLeads, deadEnds, noOutgoing };
}

/**
 * Validate controlled loop edges: each loop edge must leave a condition node, target a strict
 * forward-path ancestor (never entry Lead), and not overlap/cross another loop edge's body.
 */
export function validateLoopEdges(nodes, edges) {
  const list = withoutEntry(nodes);
  const byId = new Map(list.map((n) => [n.id, n]));
  const linkList = Array.isArray(edges) ? edges : [];
  const loopEdges = linkList.filter((e) => isLoopEdge(e));
  const errors = [];
  const seenMembers = new Map();
  for (const le of loopEdges) {
    const src = byId.get(le.from);
    const dst = byId.get(le.to);
    if (!src || src.kind !== 'condition') {
      errors.push('回环边起点必须是条件判断节点（' + le.from + ' → ' + le.to + '）。');
      continue;
    }
    if (!dst || le.to === 'lead') {
      errors.push('回环边不能指向入口 Lead 或不存在的节点（' + le.from + ' → ' + le.to + '）。');
      continue;
    }
    const members = loopMemberIds(list, linkList, le);
    if (!members.size) {
      errors.push('回环边目标「' + (dst.label || dst.id) + '」不是「' + (src.label || src.id) + '」的上游祖先节点。');
      continue;
    }
    let overlap = false;
    for (const mid of members) {
      if (seenMembers.has(mid)) { overlap = true; break; }
    }
    if (overlap) {
      errors.push('检测到交叉或嵌套回环（涉及节点「' + (dst.label || dst.id) + '」），暂不支持交叉回环。');
      continue;
    }
    for (const mid of members) seenMembers.set(mid, le);
  }
  return errors;
}

/**
 * Detect structural warnings on a canvas plan (all classes are rendered
 * dashed on the canvas and skipped at run time).
 */
export function analyzeCanvasWarnings(nodes, edges) {
  const list = withoutEntry(nodes);
  const linkList = Array.isArray(edges) ? edges : [];
  const warnings = [];
  if (!list.length) return warnings;

  const { reachable, soloLeads, deadEnds } = inactiveNodeSets(list, linkList);
  const orphans = list.filter((n) => !reachable.has(n.id) && !soloLeads.has(n.id));
  if (orphans.length) {
    warnings.push('以下节点未从入口 Lead 有效连通（可能经过无效 Lead），运行时会被跳过：'
      + orphans.map((n) => (n.label || n.id) + '(' + n.id + ')').join('、'));
  }
  const soloList = list.filter((n) => soloLeads.has(n.id));
  if (soloList.length) {
    warnings.push('以下 Lead 节点未连入子代理且未填写分工（role），运行时不生效：'
      + soloList.map((n) => (n.label || n.id) + '(' + n.id + ')').join('、'));
  }
  const deadList = list.filter((n) => deadEnds.has(n.id));
  if (deadList.length) {
    warnings.push('以下子代理节点没有出边或下游均不生效，产出未连入有效下游或终审 Lead，运行时不生效：'
      + deadList.map((n) => (n.label || n.id) + '(' + n.id + ')').join('、'));
  }
  if (orderNodes({ nodes: list, edges: linkList }) === null) {
    warnings.push('检测到前向连线存在环路，运行时会拒绝执行；如需条件打回重试，请在条件出边设置 loop: true。');
  }
  for (const err of validateLoopEdges(list, linkList)) warnings.push(err);
  // Warn if a non-exit node inside a loop has a forward edge leaking outside the loop
  // (that outside branch starts on round 1 and will not re-run on retry rounds).
  const fwdLinks = forwardEdgesOf(linkList);
  const byId = new Map(list.map((n) => [n.id, n]));
  for (const le of linkList) {
    if (!isLoopEdge(le)) continue;
    const members = loopMemberIds(list, linkList, le);
    if (!members.size) continue;
    const leaked = [];
    for (const e of fwdLinks) {
      if (e.from !== le.from && members.has(e.from) && !members.has(e.to)) {
        const src = byId.get(e.from);
        const dst = byId.get(e.to);
        leaked.push(((src && src.label) || e.from) + ' → ' + ((dst && dst.label) || e.to));
      }
    }
    if (leaked.length) {
      warnings.push('回环内部节点存在绕过条件裁判的旁路连线（' + leaked.join('、') + '），回环重试时这些环外节点不会重跑。');
    }
  }
  return warnings;
}

/**
 * Turn a model-authored sketch into a canvas document: assign ids, ensure one
 * connected entry Lead, and lay the graph out in columns by depth.
 */
export function normalizeCanvas(args) {
  if (!args || !Array.isArray(args.nodes) || !args.nodes.length) {
    return { error: 'nodes 必须是包含至少一个节点的数组。' };
  }
  const rawNodes = args.nodes;
  const rawEdges = Array.isArray(args.edges) ? args.edges : [];

  const nodes = [];
  const idByRef = new Map();
  const usedIds = new Set();
  const extraWarnings = [];
  let counter = 0;
  let hasExplicitLead = false;
  let badNodes = 0;
  for (const raw of rawNodes) {
    if (!raw || typeof raw !== 'object') { badNodes += 1; continue; }
    counter += 1;
    const kind = normalizeKind(raw.kind);
    const wantsEntry = !hasExplicitLead && (raw.id === 'lead' || (raw.entry === true && kind === 'lead'));
    const rawIdStr = typeof raw.id === 'string' ? raw.id.trim() : '';
    let id = wantsEntry
      ? 'lead'
      : (rawIdStr && rawIdStr !== 'lead' ? rawIdStr : 'n' + counter);
    // Avoid whitespace or `#` inside node ids so frontend `NODE_MARK = /#([^\s#]+)$/` never breaks.
    if (id !== 'lead' && /[\s#]/.test(id)) {
      const sanitized = id.replace(/[\s#]+/g, '_').replace(/^_+|_+$/g, '') || ('n' + counter);
      extraWarnings.push('节点 ID「' + id + '」含空白或 #，已自动规范化为「' + sanitized + '」。');
      id = sanitized;
    }
    if (usedIds.has(id)) {
      let suffix = 2;
      while (usedIds.has(id + '_' + suffix)) suffix += 1;
      id = id + '_' + suffix;
    }
    usedIds.add(id);
    if (id === 'lead') hasExplicitLead = true;
    const defaultLabel = kind === 'lead'
      ? 'Lead 步骤 ' + counter
      : (kind === 'condition' ? '条件判断 ' + counter : 'Node ' + counter);
    const label = String(raw.label || defaultLabel);
    const nodeObj = {
      id,
      kind: id === 'lead' ? 'lead' : kind,
      label,
      role: String(raw.role || ''),
      task: String(raw.task || ''),
      provider: String(raw.provider || ''),
      model: String(raw.model || ''),
      reasoning: String(raw.reasoning || ''),
      preset: (id === 'lead' ? '' : (kind === 'condition' ? 'minimal' : (raw.preset === 'minimal' ? 'minimal' : (raw.preset ? 'standard' : '')))),
      structured: Boolean(raw.structured),
      keepSession: Boolean(raw.keepSession),
      fallbackModel: String(raw.fallbackModel || ''),
      fallbackProvider: String(raw.fallbackProvider || ''),
      x: 0,
      y: 0,
    };
    const normRefs = normalizeRefs(raw.refs);
    if (normRefs) nodeObj.refs = normRefs;
    if (nodeObj.kind === 'condition') {
      const customBranches = normalizeBranches(raw.branches);
      if (customBranches) nodeObj.branches = customBranches;
      if (raw.multiMatch === true) nodeObj.multiMatch = true;
    }
    nodes.push(nodeObj);
    if (raw.ref && !idByRef.has(String(raw.ref))) idByRef.set(String(raw.ref), id);
    if (raw.id && !idByRef.has(String(raw.id))) idByRef.set(String(raw.id), id);
    if (rawIdStr && !idByRef.has(rawIdStr)) idByRef.set(rawIdStr, id);
    idByRef.set(id, id);
  }
  if (badNodes > 0) extraWarnings.push('已忽略 ' + badNodes + ' 个非对象节点项。');
  if (!nodes.length) return { error: '节点都无效' };

  const ids = new Set(nodes.map((n) => n.id));
  const edges = [];
  const droppedEdges = [];
  for (const raw of rawEdges) {
    if (!raw || typeof raw !== 'object') { droppedEdges.push('(无效连线项)'); continue; }
    const from = idByRef.get(String(raw.from)) || String(raw.from);
    const to = idByRef.get(String(raw.to)) || String(raw.to);
    if ((from !== 'lead' && !ids.has(from)) || !ids.has(to) || from === to || to === 'lead') {
      droppedEdges.push(String(raw.from || '?') + ' → ' + String(raw.to || '?'));
      continue;
    }
    const rawType = typeof raw.type === 'string' ? raw.type.trim() : '';
    let type = 'prompt';
    if (rawType === 'prompt' || rawType === 'structured' || rawType === 'session-ref') {
      type = rawType;
    } else if (rawType === 'session') {
      type = 'session-ref';
    } else if (rawType) {
      extraWarnings.push('连线 ' + from + ' → ' + to + ' 的未知类型「' + rawType + '」已按 prompt 处理。');
    }
    const branch = normalizeBranch(raw.branch);
    const edgeObj = { id: 'e' + edges.length, from, to, type };
    if (branch) edgeObj.branch = branch;
    if (raw.loop === true) {
      edgeObj.loop = true;
      edgeObj.maxIterations = normalizeMaxIterations(raw.maxIterations);
    }
    edges.push(edgeObj);
  }

  let entry = nodes.find((n) => n.id === 'lead');
  if (!entry) {
    // If the caller hand-authored a root Lead node (no incoming edges, has outgoing edges)
    // and didn't wire from id='lead', promote it to entry Lead instead of duplicating it.
    const hasLeadEdge = edges.some((e) => e.from === 'lead');
    const inSet = new Set(edges.map((e) => e.to));
    const outSet = new Set(edges.map((e) => e.from));
    const rootLead = !hasLeadEdge
      ? nodes.find((n) => n.kind === 'lead' && !inSet.has(n.id) && outSet.has(n.id))
      : null;
    if (rootLead) {
      const oldId = rootLead.id;
      rootLead.id = 'lead';
      rootLead.task = rootLead.task || String(args.task || '') || rootLead.role;
      rootLead.role = '';
      for (const [k, v] of idByRef.entries()) {
        if (v === oldId) idByRef.set(k, 'lead');
      }
      idByRef.set(oldId, 'lead');
      for (const e of edges) {
        if (e.from === oldId) e.from = 'lead';
      }
      entry = rootLead;
    } else {
      entry = {
        id: 'lead', kind: 'lead', label: 'Lead（本对话）', role: '',
        task: String(args.task || ''), provider: '', model: '', reasoning: '',
        preset: '', structured: false, keepSession: false, fallbackModel: '', fallbackProvider: '',
        x: 0, y: 0,
      };
      nodes.unshift(entry);
    }
  } else if (!entry.task) {
    entry.task = String(args.task || '') || entry.role;
  }
  const topRefs = normalizeRefs(args && args.refs);
  if (topRefs && !entry.refs) entry.refs = topRefs;

  // If entry Lead still has no outgoing edges, auto-wire it to all root nodes so
  // a freshly generated canvas is never dead/unreachable on arrival.
  if (!edges.some((e) => e.from === 'lead')) {
    const hasIn = new Set(edges.map((e) => e.to));
    const roots = nodes.filter((n) => n.id !== 'lead' && !hasIn.has(n.id));
    for (const root of roots) {
      edges.push({ id: 'e' + edges.length, from: 'lead', to: root.id, type: 'prompt' });
    }
  }

  const structuredSources = new Set(edges.filter((e) => e.type === 'structured').map((e) => e.from));
  for (const node of nodes) {
    if (structuredSources.has(node.id)) node.structured = true;
  }

  // Layout: depth of the longest path from the entry (ignoring controlled loop back-edges),
  // stacking each column by estimated card height so tall multi-branch condition nodes never overlap.
  const depth = new Map(nodes.map((n) => [n.id, n.id === 'lead' ? 0 : 1]));
  for (let pass = 0; pass < nodes.length; pass += 1) {
    let changed = false;
    for (const e of forwardEdgesOf(edges)) {
      if (e.to === 'lead') continue;
      const next = Math.min(nodes.length, depth.get(e.from) + 1);
      if (next > depth.get(e.to)) { depth.set(e.to, next); changed = true; }
    }
    if (!changed) break;
  }
  const estHeight = (n) => {
    if (n.kind === 'condition') {
      const bc = Array.isArray(n.branches) && n.branches.length >= 2 ? n.branches.length : 2;
      return Math.max(234, 176 + bc * 20 + 24);
    }
    return 220;
  };
  const colCursorY = new Map();
  for (const node of nodes) {
    const level = depth.get(node.id) || 0;
    const y = colCursorY.has(level) ? colCursorY.get(level) : 80;
    node.x = 60 + level * 300;
    node.y = y;
    colCursorY.set(level, y + estHeight(node) + 40);
  }

  const validAllIds = new Set(nodes.map((n) => n.id));
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  let standaloneIdx = 0;
  const comments = normalizeComments(args && args.comments, { idByRef, validNodeIds: validAllIds, warnings: extraWarnings }).map((cm) => {
    if (Array.isArray(cm.nodeIds) && cm.nodeIds.length) {
      const wrapped = cm.nodeIds.map((id) => nodeById.get(id)).filter(Boolean);
      if (wrapped.length) {
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const n of wrapped) {
          if (n.x < minX) minX = n.x;
          if (n.y < minY) minY = n.y;
          if (n.x + 216 > maxX) maxX = n.x + 216;
          if (n.y + estHeight(n) > maxY) maxY = n.y + estHeight(n);
        }
        return {
          ...cm,
          x: typeof cm.x === 'number' ? cm.x : Math.round(minX - 24),
          y: typeof cm.y === 'number' ? cm.y : Math.round(minY - 50),
          w: typeof cm.w === 'number' ? cm.w : Math.max(180, Math.round(maxX - minX + 48)),
          h: typeof cm.h === 'number' ? cm.h : Math.max(96, Math.round(maxY - minY + 74)),
        };
      }
    }
    const idx = standaloneIdx;
    standaloneIdx += 1;
    return {
      ...cm,
      x: typeof cm.x === 'number' ? cm.x : (60 + idx * 284),
      y: typeof cm.y === 'number' ? cm.y : -104,
      w: typeof cm.w === 'number' ? cm.w : 260,
      h: typeof cm.h === 'number' ? cm.h : 148,
    };
  });

  const warnings = [...extraWarnings, ...analyzeCanvasWarnings(nodes, edges)];
  if (droppedEdges.length) {
    warnings.push('以下连线因节点 ID 不存在、自环或指向入口 Lead 已被忽略：' + droppedEdges.join('、'));
  }

  return {
    nodes,
    edges,
    ...(comments.length ? { comments } : null),
    task: String(entry.task || args.task || ''),
    warnings,
  };
}

/**
 * Apply an in-place patch to an existing plan: update/add/remove nodes and
 * edges without losing untouched nodes. Preserves `'lead'` as a valid edge
 * source so newly added branches can wire directly from the entry Lead.
 */
export function applyPatch(plan, args) {
  const nodes = withoutEntry(plan.nodes).map((n) => ({ ...n }));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const STR_FIELDS = ['label', 'role', 'provider', 'model', 'reasoning', 'memoryChildId', 'fallbackModel', 'fallbackProvider'];
  const BOOL_FIELDS = ['keepSession', 'structured'];
  const touched = [];
  const patchWarnings = [];
  const explicitStructured = new Map();
  const coerceBool = (val) => (typeof val === 'string' ? !/^(false|0|off|no|)$/i.test(val.trim()) : Boolean(val));
  for (const patch of args && Array.isArray(args.nodes) ? args.nodes : []) {
    if (!patch || typeof patch !== 'object' || typeof patch.id !== 'string' || !patch.id.trim()) {
      patchWarnings.push('已忽略缺少有效字符串 id 的节点补丁项。');
      continue;
    }
    const pid = patch.id.trim();
    // 'lead' is the reserved entry node and is never edited here.
    if (pid === 'lead') {
      patchWarnings.push('入口节点 lead 不可通过 nodes[] 修改，请改用顶层 task / refs 参数。');
      continue;
    }
    if (/[\s#]/.test(pid)) {
      patchWarnings.push('节点 ID「' + pid + '」不能包含空白或 #，已忽略该节点补丁。');
      continue;
    }
    const existing = byId.get(pid);
    if (existing) {
      for (const key of STR_FIELDS) {
        if (patch[key] !== undefined) existing[key] = String(patch[key] === null ? '' : patch[key]);
      }
      for (const key of BOOL_FIELDS) {
        if (patch[key] !== undefined) existing[key] = coerceBool(patch[key]);
      }
      if (patch.structured !== undefined) explicitStructured.set(pid, existing.structured);
      if (patch.preset !== undefined) {
        existing.preset = patch.preset === 'minimal' ? 'minimal' : 'standard';
      }
      if (patch.kind !== undefined) existing.kind = normalizeKind(patch.kind);
      if (existing.kind === 'condition') existing.preset = 'minimal';
      if (patch.branches !== undefined) {
        const nb = normalizeBranches(patch.branches);
        if (nb) existing.branches = nb;
        else delete existing.branches;
      }
      if (patch.multiMatch !== undefined) {
        if (coerceBool(patch.multiMatch)) existing.multiMatch = true;
        else delete existing.multiMatch;
      }
      if (patch.refs !== undefined) {
        const nr = normalizeRefs(patch.refs);
        if (nr) existing.refs = nr;
        else delete existing.refs;
      }
      touched.push(pid);
    } else {
      const created = {
        id: pid,
        kind: normalizeKind(patch.kind),
        label: String(patch.label || pid),
        role: '', provider: '', model: '', reasoning: '', preset: 'standard',
        structured: false, keepSession: false, fallbackModel: '', fallbackProvider: '',
      };
      for (const key of STR_FIELDS) {
        if (patch[key] !== undefined) created[key] = String(patch[key] === null ? '' : patch[key]);
      }
      for (const key of BOOL_FIELDS) {
        if (patch[key] !== undefined) created[key] = coerceBool(patch[key]);
      }
      if (patch.structured !== undefined) explicitStructured.set(pid, created.structured);
      created.preset = (created.kind === 'condition' || patch.preset === 'minimal') ? 'minimal' : 'standard';
      if (created.kind === 'condition' && patch.branches !== undefined) {
        const nb = normalizeBranches(patch.branches);
        if (nb) created.branches = nb;
      }
      if (created.kind === 'condition' && coerceBool(patch.multiMatch)) {
        created.multiMatch = true;
      }
      if (patch.refs !== undefined) {
        const nr = normalizeRefs(patch.refs);
        if (nr) created.refs = nr;
      }
      nodes.push(created);
      byId.set(created.id, created);
      touched.push(created.id);
    }
  }
  const removed = new Set(Array.isArray(args && args.removeNodes) ? args.removeNodes : []);
  if (removed.has('lead')) {
    patchWarnings.push('入口节点 lead 不能删除，已自动忽略。');
    removed.delete('lead');
  }
  const keptNodes = nodes.filter((n) => !removed.has(n.id));
  const keptIds = new Set(keptNodes.map((n) => n.id));
  const rawRemoveEdges = Array.isArray(args && args.removeEdges) ? args.removeEdges : [];
  const matchesRemovedEdge = (edge) => rawRemoveEdges.some((r) => {
    if (!r || String(r.from) !== edge.from || String(r.to) !== edge.to) return false;
    if (r.type && r.type !== edge.type) return false;
    const rb = normalizeBranch(r.branch);
    if (rb && rb !== normalizeBranch(edge.branch)) return false;
    return true;
  });
  const removedStructuredFrom = new Set();
  const prevEdges = Array.isArray(plan.edges) ? plan.edges : [];
  let edges = [];
  for (const e of prevEdges) {
    if (matchesRemovedEdge(e) || removed.has(e.from) || removed.has(e.to)) {
      if (e && e.type === 'structured') removedStructuredFrom.add(e.from);
      continue;
    }
    edges.push({ ...e });
  }
  const droppedEdges = [];
  for (const edge of Array.isArray(args && args.edges) ? args.edges : []) {
    if (!edge || typeof edge.from !== 'string' || typeof edge.to !== 'string') {
      droppedEdges.push('(无效连线项)');
      continue;
    }
    const validFrom = edge.from === 'lead' || keptIds.has(edge.from);
    const validTo = keptIds.has(edge.to);
    if (edge.from === edge.to || edge.to === 'lead' || !validFrom || !validTo) {
      droppedEdges.push(edge.from + ' → ' + edge.to);
      continue;
    }
    const rawType = typeof edge.type === 'string' ? edge.type.trim() : '';
    let type = 'prompt';
    if (rawType === 'prompt' || rawType === 'structured' || rawType === 'session-ref') {
      type = rawType;
    } else if (rawType === 'session') {
      type = 'session-ref';
    } else if (rawType) {
      patchWarnings.push('新增连线 ' + edge.from + ' → ' + edge.to + ' 的未知类型「' + rawType + '」已按 prompt 处理。');
    }
    const branch = normalizeBranch(edge.branch);
    const existingEdge = edges.find((e) => e.from === edge.from && e.to === edge.to && e.type === type && normalizeBranch(e.branch) === branch);
    if (existingEdge) {
      if (edge.loop === true) {
        existingEdge.loop = true;
        existingEdge.maxIterations = normalizeMaxIterations(edge.maxIterations !== undefined ? edge.maxIterations : existingEdge.maxIterations);
      } else if (edge.loop === false) {
        delete existingEdge.loop;
        delete existingEdge.maxIterations;
      }
      continue;
    }
    const nextEdge = { from: edge.from, to: edge.to, type };
    if (branch) nextEdge.branch = branch;
    if (edge.loop === true) {
      nextEdge.loop = true;
      nextEdge.maxIterations = normalizeMaxIterations(edge.maxIterations);
    }
    edges.push(nextEdge);
  }
  if (droppedEdges.length) {
    patchWarnings.push('以下新增连线因节点 ID 不存在、自环或指向入口 Lead 已被忽略：' + droppedEdges.join('、'));
  }
  const structuredSources = new Set(edges.filter((e) => e.type === 'structured').map((e) => e.from));
  for (const node of keptNodes) {
    if (structuredSources.has(node.id)) {
      node.structured = true;
    } else if (removedStructuredFrom.has(node.id) && explicitStructured.get(node.id) !== true) {
      node.structured = false;
    }
  }
  const taskPatched = typeof (args && args.task) === 'string';
  const nextTask = taskPatched ? args.task : String(plan.task || '');
  const refsPatched = args && args.refs !== undefined;
  const nextRefs = refsPatched ? normalizeRefs(args.refs) : normalizeRefs(plan.refs);
  const nextPlan = { ...plan, task: nextTask, nodes: keptNodes, edges };
  if (nextRefs) nextPlan.refs = nextRefs;
  else delete nextPlan.refs;
  return {
    plan: nextPlan,
    touched,
    taskPatched,
    refsPatched,
    warnings: patchWarnings,
    removed: Array.from(removed),
    removeEdges: rawRemoveEdges
      .filter((r) => r && typeof r.from === 'string' && typeof r.to === 'string')
      .map((r) => {
        const item = { from: r.from, to: r.to };
        if (r.type) item.type = r.type;
        const rb = normalizeBranch(r.branch);
        if (rb) item.branch = rb;
        return item;
      }),
  };
}

function nodeExecSignature(node, edges) {
  if (!node || typeof node !== 'object') return '';
  const kind = normalizeKind(node.kind);
  const refs = normalizeRefs(node.refs) || [];
  const branches = kind === 'condition' ? conditionBranches(node).branches : [];
  const edgeList = Array.isArray(edges) ? edges : [];
  const implicitStructured = kind !== 'condition'
    && (Boolean(node.structured) || edgeList.some((e) => e && e.from === node.id && e.type === 'structured'));
  const loopTargets = kind === 'condition'
    ? edgeList.filter((e) => e && e.from === node.id && isLoopEdge(e)).map((e) => edgeKey(e)).sort()
    : [];
  return JSON.stringify({
    kind,
    role: String(node.role || ''),
    model: String(node.model || ''),
    provider: String(node.provider || ''),
    preset: kind === 'condition' ? 'minimal' : (node.preset || 'standard'),
    reasoning: String(node.reasoning || ''),
    fallbackModel: String(node.fallbackModel || ''),
    fallbackProvider: String(node.fallbackProvider || ''),
    keepSession: Boolean(node.keepSession),
    memoryChildId: kind === 'condition' ? '' : String(node.memoryChildId || '').trim(),
    structured: implicitStructured,
    multiMatch: kind === 'condition' ? Boolean(node.multiMatch) : false,
    branches,
    refs,
    loopTargets,
  });
}

function incomingForwardEdgeKeys(edges, nodeId) {
  const keys = [];
  for (const e of forwardEdgesOf(edges || [])) {
    if (!e || e.to !== nodeId || !e.from) continue;
    keys.push(edgeKey(e));
  }
  keys.sort();
  return keys;
}

/**
 * Fixed-point reachability pruning from entry `'lead'` over non-blocked forward edges
 * and `fallbackLinks`, blocking side-channel bypass edges from ancestors of blocked
 * condition gates (including inherited `session-ref` bypasses).
 * Shared by both `executePlan` (`recomputeBranchPrune`) and `reconcilePausedLeadState`.
 */
export function computePrunedIds(runnable, effectiveEdges, blockedEdges, fallbackLinks, excludeIds, initialPruned) {
  const fwdEdges = forwardEdgesOf(effectiveEdges || []);
  const parents = new Map();
  for (const e of fwdEdges) {
    if (!e || !e.from || !e.to) continue;
    if (!parents.has(e.to)) parents.set(e.to, []);
    parents.get(e.to).push(e.from);
  }
  const ancestorsOf = (targetId) => {
    const seen = new Set();
    const stack = [targetId];
    while (stack.length) {
      const cur = stack.pop();
      for (const p of parents.get(cur) || []) {
        if (!seen.has(p)) { seen.add(p); stack.push(p); }
      }
    }
    return seen;
  };
  const condAncestors = new Map();
  const blockedSources = new Map();
  for (const e of fwdEdges) {
    if (!e || !e.from || !e.to) continue;
    if (!blockedEdges.has(edgeKey(e))) continue;
    if (!blockedSources.has(e.to)) blockedSources.set(e.to, new Set());
    blockedSources.get(e.to).add(e.from);
    if (!condAncestors.has(e.from)) condAncestors.set(e.from, ancestorsOf(e.from));
  }
  const gatedBy = new Map();
  const addGates = (nodeId, condIds) => {
    if (!gatedBy.has(nodeId)) gatedBy.set(nodeId, new Set());
    const set = gatedBy.get(nodeId);
    for (const c of condIds) set.add(c);
  };
  for (const [toId, cSet] of blockedSources.entries()) addGates(toId, cSet);

  const isBypassEdge = (e) => {
    const directGates = blockedSources.get(e.to);
    if (directGates) {
      for (const cId of directGates) {
        if ((condAncestors.get(cId) || new Set()).has(e.from)) return true;
      }
    }
    if (e.type === 'session-ref') {
      const inherited = gatedBy.get(e.to);
      if (inherited) {
        for (const cId of inherited) {
          if ((condAncestors.get(cId) || new Set()).has(e.from)) return true;
        }
      }
    }
    return false;
  };

  const pruned = new Set(initialPruned || []);
  const skip = excludeIds || new Set();
  for (let pass = 0; pass <= runnable.length; pass += 1) {
    const adj = new Map();
    for (const e of fwdEdges) {
      if (!e || !e.from || !e.to) continue;
      if (blockedEdges.has(edgeKey(e))) continue;
      if (pruned.has(e.from)) continue;
      if (isBypassEdge(e)) continue;
      if (!adj.has(e.from)) adj.set(e.from, []);
      adj.get(e.from).push(e.to);
    }
    for (const fl of fallbackLinks || []) {
      if (!fl || !fl.from || !fl.to || pruned.has(fl.from)) continue;
      if (!adj.has(fl.from)) adj.set(fl.from, []);
      adj.get(fl.from).push(fl.to);
    }
    const active = new Set(['lead']);
    const queue = ['lead'];
    for (let i = 0; i < queue.length; i += 1) {
      const cur = queue[i];
      for (const next of adj.get(cur) || []) {
        if (!active.has(next)) { active.add(next); queue.push(next); }
      }
    }
    let addedAny = false;
    for (const n of runnable) {
      if (!skip.has(n.id) && !pruned.has(n.id) && !active.has(n.id)) {
        pruned.add(n.id);
        addedAny = true;
        const gates = gatedBy.get(n.id);
        if (gates && gates.size) {
          for (const e of fwdEdges) {
            if (e && e.from === n.id && e.to) addGates(e.to, gates);
          }
        }
      }
    }
    if (!addedAny) break;
  }
  return pruned;
}

/**
 * Reconcile a paused intermediate-Lead run state against an updated canvas payload.
 * Preserves completed upstream results & waitingLead when the edit only touches
 * downstream nodes/edges, Lead metadata, comments, or outgoing edges from completed nodes,
 * while invalidating if the waiting Lead, entry task, global refs, preset, or any completed
 * node/upstream input was structurally altered.
 */
export function reconcilePausedLeadState(prevPlan, nextPayload, curRun, opts = {}) {
  if (!curRun || !curRun.waitingLead || !curRun.waitingLead.id) {
    return { preserved: false, reason: 'not-paused' };
  }
  const leadId = curRun.waitingLead.id;
  if (curRun.done && curRun.done.has(leadId)) {
    return { preserved: false, reason: 'lead-already-done' };
  }
  if (!nextPayload || nextPayload.enabled !== true || nextPayload.error || !nextPayload.plan) {
    return { preserved: false, reason: 'next-disabled-or-invalid' };
  }
  const prevPresetName = typeof opts.prevPresetName === 'string' ? opts.prevPresetName.trim() : '';
  const nextPresetName = typeof opts.nextPresetName === 'string'
    ? opts.nextPresetName.trim()
    : (typeof nextPayload.presetName === 'string' ? nextPayload.presetName.trim() : '');
  const prevPruned = curRun.pruned instanceof Set ? curRun.pruned : new Set(curRun.pruned || []);
  const doneActual = new Set(
    Array.from(curRun.done || []).filter((id) => !prevPruned.has(id)),
  );
  if (prevPresetName && nextPresetName && prevPresetName !== nextPresetName) {
    return { preserved: false, reason: 'preset-changed' };
  }
  if (prevPresetName !== nextPresetName && doneActual.size === 0) {
    return { preserved: false, reason: 'preset-changed' };
  }

  const rawNextPlan = nextPayload.plan;
  if (!Array.isArray(rawNextPlan.nodes) || !rawNextPlan.nodes.length) {
    return { preserved: false, reason: 'empty-next-plan' };
  }
  const prevTask = String(curRun.effectiveTask || (prevPlan && prevPlan.task) || '').trim();
  const prevRawTask = opts.prevRawTask !== undefined
    ? String(opts.prevRawTask || '').trim()
    : (typeof curRun.rawPlanTask === 'string'
      ? curRun.rawPlanTask.trim()
      : (curRun.hadPlanTask ? prevTask : ''));
  const nextRawTask = String(rawNextPlan.task || '').trim();
  if (prevRawTask && !nextRawTask) {
    return { preserved: false, reason: 'task-cleared' };
  }
  if (nextRawTask && prevRawTask && nextRawTask !== prevRawTask) {
    return { preserved: false, reason: 'task-changed' };
  }
  if (nextRawTask && !prevRawTask && prevTask && nextRawTask !== prevTask) {
    return { preserved: false, reason: 'task-changed' };
  }
  const effectiveTask = (prevRawTask && nextRawTask === prevRawTask)
    ? prevTask
    : (nextRawTask || prevTask);

  if (doneActual.size > 0 && !prevPlan) {
    return { preserved: false, reason: 'missing-prev-plan' };
  }
  if (doneActual.size > 0 && prevPlan) {
    const prevGlobalRefs = JSON.stringify(normalizeRefs(prevPlan.refs) || []);
    const nextGlobalRefs = JSON.stringify(normalizeRefs(rawNextPlan.refs) || []);
    if (prevGlobalRefs !== nextGlobalRefs) {
      return { preserved: false, reason: 'global-refs-changed' };
    }
  }

  const baseNextPlan = {
    ...rawNextPlan,
    ...(effectiveTask ? { task: effectiveTask } : null),
    nodes: withoutEntry(rawNextPlan.nodes),
  };
  const nextOrder = orderNodes(baseNextPlan);
  if (!nextOrder) return { preserved: false, reason: 'cycle' };
  const rawLoopErrors = validateLoopEdges(baseNextPlan.nodes, baseNextPlan.edges);
  if (rawLoopErrors.length) return { preserved: false, reason: 'invalid-loop' };

  const { reachable, soloLeads, deadEnds } = inactiveNodeSets(baseNextPlan.nodes, baseNextPlan.edges);
  const isInactive = (n) => !reachable.has(n.id) || soloLeads.has(n.id) || deadEnds.has(n.id);
  const nextRunnable = nextOrder.filter((n) => !isInactive(n));
  if (!nextRunnable.length) return { preserved: false, reason: 'no-runnable-nodes' };

  const nextRunnableIds = new Set(nextRunnable.map((n) => n.id));
  const nextEffectiveEdges = (baseNextPlan.edges || []).filter(
    (e) => e && (e.from === 'lead' || nextRunnableIds.has(e.from)) && nextRunnableIds.has(e.to),
  );
  const partialLoop = (baseNextPlan.edges || []).find((e) => e && e.loop === true
    && (nextRunnableIds.has(e.from) || nextRunnableIds.has(e.to))
    && (!nextRunnableIds.has(e.from) || !nextRunnableIds.has(e.to)));
  const effectiveLoopErrors = validateLoopEdges(nextRunnable, nextEffectiveEdges);
  if (partialLoop || effectiveLoopErrors.length) {
    return { preserved: false, reason: 'invalid-effective-loop' };
  }

  const nextById = new Map(nextRunnable.map((n) => [n.id, n]));
  const nextLeadNode = nextById.get(leadId);
  if (!nextLeadNode || nextLeadNode.kind !== 'lead') {
    return { preserved: false, reason: 'waiting-lead-missing' };
  }

  const prevNodes = withoutEntry((prevPlan && prevPlan.nodes) || []);
  const prevById = new Map(prevNodes.map((n) => [n.id, n]));
  const prevEdges = (prevPlan && prevPlan.edges) || [];

  for (const id of doneActual) {
    const prevNode = prevById.get(id);
    const nextNode = nextById.get(id);
    if (!nextNode) return { preserved: false, reason: 'completed-node-removed:' + id };
    if (!prevNode) return { preserved: false, reason: 'completed-node-unknown-prev:' + id };
    if (nodeExecSignature(prevNode, prevEdges) !== nodeExecSignature(nextNode, nextEffectiveEdges)) {
      return { preserved: false, reason: 'completed-node-modified:' + id };
    }
    const prevIn = incomingForwardEdgeKeys(prevEdges, id);
    const nextIn = incomingForwardEdgeKeys(nextEffectiveEdges, id);
    if (prevIn.length !== nextIn.length || prevIn.some((k, idx) => k !== nextIn[idx])) {
      return { preserved: false, reason: 'completed-node-inputs-changed:' + id };
    }
  }

  // Filter existing blockedEdges to surviving edges, and also block any newly added
  // unchosen/failed branch edges originating from already-evaluated condition nodes.
  const nextEdgeKeys = new Set(nextEffectiveEdges.map((e) => edgeKey(e)));
  const nextBlockedEdges = new Set();
  for (const key of curRun.blockedEdges || []) {
    if (nextEdgeKeys.has(key)) nextBlockedEdges.add(key);
  }
  const prevDecisions = curRun.decisions && typeof curRun.decisions === 'object' ? curRun.decisions : {};
  for (const id of doneActual) {
    const node = nextById.get(id);
    const dec = prevDecisions[id];
    if (!node || node.kind !== 'condition' || !dec) continue;
    if (dec.failed) {
      // A failed condition judge never chose a branch; keep all outgoing edges blocked (including new ones).
      for (const e of nextEffectiveEdges) {
        if (e && e.from === id) nextBlockedEdges.add(edgeKey(e));
      }
      continue;
    }
    const { branches } = conditionBranches(node);
    const matchedIds = Array.isArray(dec.branches) ? dec.branches : (dec.branch ? [dec.branch] : []);
    const matchedSet = new Set(matchedIds);
    for (const e of nextEffectiveEdges) {
      if (!e || e.from !== id) continue;
      const eb = normalizeBranch(e.branch) || (branches[0] && branches[0].id) || 'true';
      if (!matchedSet.has(eb) || (dec.loopExhausted && isLoopEdge(e))) {
        nextBlockedEdges.add(edgeKey(e));
      }
    }
  }

  const nextFallbackLinks = Array.isArray(curRun.fallbackLinks)
    ? curRun.fallbackLinks
      .filter((fl) => fl && nextRunnableIds.has(fl.from) && nextRunnableIds.has(fl.to))
      .map((fl) => {
        const src = nextById.get(fl.from);
        return { ...fl, ...(src && src.label ? { label: src.label } : null) };
      })
    : [];

  // Recompute pruned branches BEFORE checking waitingLead's incoming dependencies so
  // pruned diamond branches feeding waitingLead are properly ignored (matching `depsOf`).
  const nextPruned = computePrunedIds(nextRunnable, nextEffectiveEdges, nextBlockedEdges, nextFallbackLinks, doneActual);
  if (nextPruned.has(leadId)) {
    return { preserved: false, reason: 'waiting-lead-pruned' };
  }

  // Ensure waitingLead did not acquire any new unexecuted non-pruned upstream dependency.
  for (const e of forwardEdgesOf(nextEffectiveEdges)) {
    if (!e || e.to !== leadId || e.from === 'lead') continue;
    if (nextBlockedEdges.has(edgeKey(e))) continue;
    if (nextPruned.has(e.from)) continue;
    if (!doneActual.has(e.from)) {
      return { preserved: false, reason: 'new-unexecuted-lead-dependency:' + e.from };
    }
  }

  const nextLoopEdges = nextEffectiveEdges.filter((e) => isLoopEdge(e));
  for (const le of nextLoopEdges) {
    const k = edgeKey(le);
    const max = normalizeMaxIterations(le.maxIterations);
    const used = (curRun.loopCounts && typeof curRun.loopCounts[k] === 'number') ? curRun.loopCounts[k] : 0;
    if (used > max) {
      return { preserved: false, reason: 'loop-max-below-used:' + k };
    }
  }

  const nextDone = new Set(doneActual);
  for (const pid of nextPruned) nextDone.add(pid);

  const nextEffectivePlan = { ...baseNextPlan, nodes: nextRunnable, edges: nextEffectiveEdges };
  const nextSig = JSON.stringify(nextEffectivePlan);
  const nextLabelOf = new Map(nextOrder.map((n) => [n.id, n.label || n.id]));
  const nextOrderIds = nextRunnable.map((n) => n.id);
  const nextNodeMeta = Object.fromEntries(nextRunnable.map((n) => [n.id, {
    label: n.label || n.id,
    kind: n.kind || 'agent',
    model: formatModelLabel(n.provider, n.model),
  }]));
  const nextLoopKeySet = new Set(nextLoopEdges.map((e) => edgeKey(e)));
  const nextLoopMeta = nextLoopEdges.map((e) => ({
    id: e.id || '',
    key: edgeKey(e),
    fromLabel: nextLabelOf.get(e.from) || e.from,
    toLabel: nextLabelOf.get(e.to) || e.to,
    max: normalizeMaxIterations(e.maxIterations),
    members: Array.from(loopMemberIds(nextRunnable, nextEffectiveEdges, e)),
  }));
  const nextLoopMemberSet = new Set();
  for (const lm of nextLoopMeta) {
    for (const mid of lm.members) nextLoopMemberSet.add(mid);
  }

  const pickBySet = (obj, set) => {
    const out = {};
    if (!obj || typeof obj !== 'object') return out;
    for (const [k, v] of Object.entries(obj)) {
      if (set.has(k)) out[k] = v;
    }
    return out;
  };

  const nextLabels = pickBySet(curRun.labels, doneActual);
  for (const id of doneActual) {
    const n = nextById.get(id);
    if (n && n.label) nextLabels[id] = n.label;
  }

  const nextFailed = {};
  for (const [k, v] of Object.entries(pickBySet(curRun.failed, doneActual))) {
    const n = nextById.get(k);
    nextFailed[k] = v && typeof v === 'object' ? { ...v, ...(n && n.label ? { label: n.label } : null) } : v;
  }

  const nextEmptyOutputs = {};
  for (const [k, v] of Object.entries(pickBySet(curRun.emptyOutputs, doneActual))) {
    const n = nextById.get(k);
    nextEmptyOutputs[k] = v && typeof v === 'object' ? { ...v, ...(n && n.label ? { label: n.label } : null) } : v;
  }

  const nextDecisions = {};
  for (const [k, v] of Object.entries(pickBySet(curRun.decisions, doneActual))) {
    const n = nextById.get(k);
    if (v && typeof v === 'object') {
      const updated = { ...v, ...(n && n.label ? { label: n.label } : null) };
      if (updated.fallbackLead && nextById.has(leadId)) {
        const fbLink = nextFallbackLinks.find((fl) => fl.from === k);
        if (fbLink) updated.fallbackLead = nextLabelOf.get(fbLink.to) || updated.fallbackLead;
      }
      nextDecisions[k] = updated;
    } else {
      nextDecisions[k] = v;
    }
  }

  const nextLoopHistory = {};
  for (const [k, v] of Object.entries(pickBySet(curRun.loopHistory, nextLoopKeySet))) {
    nextLoopHistory[k] = Array.isArray(v) ? v.map((item) => (item && typeof item === 'object' ? { ...item } : item)) : [];
  }

  const nextLoopFeedback = {};
  if (curRun.loopFeedback && typeof curRun.loopFeedback === 'object') {
    for (const [targetId, fb] of Object.entries(curRun.loopFeedback)) {
      if (!fb || typeof fb !== 'object' || !nextRunnableIds.has(targetId)) continue;
      const matchingLoop = nextLoopEdges.find((e) => e.to === targetId);
      if (!matchingLoop) continue;
      nextLoopFeedback[targetId] = {
        ...fb,
        max: normalizeMaxIterations(matchingLoop.maxIterations),
        sourceLabel: nextLabelOf.get(matchingLoop.from) || fb.sourceLabel,
      };
    }
  }

  const nextNodeStats = {};
  const prevStats = curRun.nodeStats && typeof curRun.nodeStats === 'object' ? curRun.nodeStats : {};
  for (const [k, v] of Object.entries(prevStats)) {
    if (!v || typeof v !== 'object') continue;
    if (doneActual.has(k) || k === leadId || nextLoopMemberSet.has(k)) {
      const n = nextById.get(k);
      nextNodeStats[k] = {
        ...v,
        ...(n ? { label: n.label || k, kind: n.kind || v.kind || 'agent' } : null),
      };
    }
  }

  const nextLoopWarmChild = {};
  if (curRun.loopWarmChild && typeof curRun.loopWarmChild === 'object') {
    for (const [k, v] of Object.entries(curRun.loopWarmChild)) {
      const prevNode = prevById.get(k);
      const nextNode = nextById.get(k);
      if (nextNode && (!prevNode || nodeExecSignature(prevNode, prevEdges) === nodeExecSignature(nextNode, nextEffectiveEdges))) {
        nextLoopWarmChild[k] = v;
      }
    }
  }

  const rawMaxParallel = nextEffectivePlan.maxParallel;
  const parsedMaxParallel = (rawMaxParallel === null || rawMaxParallel === undefined || rawMaxParallel === '' || typeof rawMaxParallel === 'boolean')
    ? NaN
    : Number(rawMaxParallel);
  const nextMaxParallel = Number.isFinite(parsedMaxParallel)
    ? Math.max(1, Math.min(8, Math.floor(parsedMaxParallel)))
    : (curRun.maxParallel || 4);

  const nextWaitingLead = {
    id: leadId,
    label: nextLeadNode.label || leadId,
    role: nextLeadNode.role || nextLeadNode.label || leadId,
  };
  if (nextLoopFeedback[leadId]) {
    const lf = nextLoopFeedback[leadId];
    nextWaitingLead.loopFeedback = {
      retry: lf.retry,
      max: lf.max,
      sourceLabel: lf.sourceLabel,
      reason: lf.reason,
    };
  }

  const nextLoopExhausted = Array.isArray(curRun.loopExhausted)
    ? curRun.loopExhausted
      .filter((item) => item && nextLoopKeySet.has(item.edgeKey))
      .map((item) => {
        const le = nextLoopEdges.find((e) => edgeKey(e) === item.edgeKey);
        return {
          ...item,
          ...(le ? {
            fromLabel: nextLabelOf.get(le.from) || item.fromLabel,
            toLabel: nextLabelOf.get(le.to) || item.toLabel,
            maxIterations: normalizeMaxIterations(le.maxIterations),
          } : null),
        };
      })
    : [];

  const nextState = {
    ...curRun,
    sig: nextSig,
    effectiveTask,
    hadPlanTask: Boolean(nextRawTask),
    effectivePlan: nextEffectivePlan,
    done: nextDone,
    pruned: nextPruned,
    blockedEdges: nextBlockedEdges,
    fallbackLinks: nextFallbackLinks,
    results: pickBySet(curRun.results, doneActual),
    labels: nextLabels,
    failed: nextFailed,
    emptyOutputs: nextEmptyOutputs,
    decisions: nextDecisions,
    loopCounts: pickBySet(curRun.loopCounts, nextLoopKeySet),
    loopHistory: nextLoopHistory,
    loopFeedback: nextLoopFeedback,
    nodeAttempts: pickBySet(curRun.nodeAttempts, nextLoopMemberSet),
    loopWarmChild: nextLoopWarmChild,
    loopExhausted: nextLoopExhausted,
    waitingLead: nextWaitingLead,
    maxParallel: nextMaxParallel,
    orderIds: nextOrderIds,
    nodeMeta: nextNodeMeta,
    loopMeta: nextLoopMeta,
    nodeStats: nextNodeStats,
    reusedIds: Array.isArray(curRun.reusedIds) ? curRun.reusedIds.filter((id) => doneActual.has(id)) : [],
  };

  return { preserved: true, state: nextState };
}

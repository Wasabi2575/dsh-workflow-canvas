/** Read-side helpers: plan inspection, active-canvas system-prompt context, preset tool handler. */
import {
  analyzeCanvasWarnings,
  isLoopEdge,
  normalizeBranch,
  normalizeBranches,
  normalizeComments,
  normalizeKind,
  normalizeMaxIterations,
  normalizeRefs,
  withoutEntry,
} from './graph.js';
import {
  MAX_STORED_SESSIONS,
  touchMapLRU,
} from './telemetry.js';
import {
  BUILTIN_TEMPLATES,
  MAX_STORED_PRESETS,
  presetToPlanAndCanvas,
  resolvePresetByName,
  sanitizePresetCatalog,
  summarizePresetNodes,
} from './presets.js';
import {
  activeRunBySession,
  canvasBySession,
  childByNode,
  deliveryBySession,
  getCanvasLRU,
  lastRunBySession,
  liveChild,
  presetsByName,
  runBySession,
} from './state.js';
import {
  publishCanvas,
  publishRunState,
  readRunStatePayload,
  saveStore,
} from './store.js';

export function inspectPlan(sid) {
  const payload = getCanvasLRU(sid);
  if (!payload) {
    return {
      hasCanvas: false,
      enabled: false,
      task: '',
      nodes: [],
      edges: [],
      warnings: [],
      paused: false,
    };
  }
  const plan = payload.plan || {};
  const nodes = withoutEntry(plan.nodes).map((n) => {
    const item = {
      id: String(n.id || ''),
      kind: normalizeKind(n.kind),
      label: String(n.label || n.id || ''),
      role: String(n.role || ''),
      provider: String(n.provider || ''),
      model: String(n.model || ''),
      reasoning: String(n.reasoning || ''),
      preset: (normalizeKind(n.kind) === 'condition' || n.preset === 'minimal') ? 'minimal' : 'standard',
      keepSession: Boolean(n.keepSession),
      structured: Boolean(n.structured),
      fallbackModel: String(n.fallbackModel || ''),
      fallbackProvider: String(n.fallbackProvider || ''),
    };
    if (item.kind === 'condition') {
      const nb = normalizeBranches(n.branches);
      if (nb) item.branches = nb;
      if (n.multiMatch) item.multiMatch = true;
    }
    const nr = normalizeRefs(n.refs);
    if (nr) item.refs = nr;
    return item;
  });
  const edges = Array.isArray(plan.edges) ? plan.edges.map((e) => {
    const out = {
      from: String(e.from || ''),
      to: String(e.to || ''),
      type: String(e.type || 'prompt'),
    };
    const branch = normalizeBranch(e.branch);
    if (branch) out.branch = branch;
    if (e.loop === true) {
      out.loop = true;
      out.maxIterations = normalizeMaxIterations(e.maxIterations);
    }
    return out;
  }) : [];
  const planRefs = normalizeRefs(plan.refs);
  const out = {
    hasCanvas: true,
    enabled: Boolean(payload.enabled),
    task: String(plan.task || ''),
    nodes,
    edges,
    warnings: analyzeCanvasWarnings(nodes, edges),
    paused: Boolean(sid && runBySession.get(sid) && runBySession.get(sid).waitingLead),
  };
  if (typeof payload.presetName === 'string' && payload.presetName.trim()) {
    out.presetName = payload.presetName.trim();
  }
  if (planRefs) out.refs = planRefs;
  const validIds = new Set(['lead', ...nodes.map((n) => n.id)]);
  const comments = normalizeComments(payload.comments, { validNodeIds: validIds });
  if (comments.length) out.comments = comments;
  // Never attach `error: undefined`: DSH's lossless JSON validator rejects keys with undefined values.
  if (payload.error) out.error = String(payload.error);
  return out;
}

/** Extract the active session id from a DSH `AssembleContext`. */
export function sessionIdFromContext(assembleCtx) {
  if (!assembleCtx || typeof assembleCtx !== 'object') return '';
  if (assembleCtx.agent && assembleCtx.agent.id !== undefined) return String(assembleCtx.agent.id);
  if (assembleCtx.session && assembleCtx.session.id !== undefined) return String(assembleCtx.session.id);
  if (assembleCtx.sessionId !== undefined) return String(assembleCtx.sessionId);
  return '';
}

/**
 * Per-turn runtime prompt context injected ONLY for the session whose canvas is
 * currently enabled. DSH invokes `systemPrompt.context` for both main chats AND
 * spawned subagents, so strict `sid` matching (returning '' on miss) is required
 * to prevent leaking canvas instructions into subagents and causing recursion.
 */
export function buildActiveCanvasContext(sid) {
  if (!sid) return '';
  const payload = canvasBySession.get(String(sid));
  if (!payload || !payload.enabled || payload.error) return '';
  const plan = payload.plan;
  const nodes = withoutEntry(plan && plan.nodes);
  if (!nodes.length) return '';

  const runState = runBySession.get(String(sid));
  if (runState && runState.waitingLead) {
    const wl = runState.waitingLead;
    const loopHint = wl.loopFeedback
      ? ('（↺ ' + wl.loopFeedback.retry + '/' + wl.loopFeedback.max + '：' + (wl.loopFeedback.reason || '未达预期') + '）')
      : '';
    return [
      '[Workflow Canvas Active — Paused at Lead Step]',
      '画布暂停在中间 Lead「' + wl.label + '」（' + (wl.role || wl.label) + '）' + loopHint + '：',
      '- 拍板/继续：整理结论调用 `canvas_workflow({ leadResult: "..." })`。',
      '- 取消：`canvas_workflow({ cancel: true })`；重跑：`canvas_workflow({ reset: true })`。',
      '- 改画布：先 `canvas_inspect` 再 `canvas_patch`（仅调整下游节点/连线会保留已完成上游缓存，继续执行时直接生效）。',
    ].join('\n');
  }

  const preview = nodes
    .slice(0, 8)
    .map((n) => (n.kind === 'lead' ? '〔Lead〕' : (n.kind === 'condition' ? '〔条件〕' : '')) + (n.label || n.id))
    .join(' → ') + (nodes.length > 8 ? ' …' : '');
  const hasTask = Boolean(String((plan && plan.task) || '').trim());
  const loopCount = (plan && Array.isArray(plan.edges)) ? plan.edges.filter((e) => isLoopEdge(e)).length : 0;
  const globalRefs = normalizeRefs(plan && plan.refs) || [];
  const prefix = String(sid) + '::';
  const hasMemory = nodes.some((n) => n.keepSession && (liveChild.has(prefix + n.id) || childByNode.has(prefix + n.id)));
  const metaParts = [];
  if (typeof payload.presetName === 'string' && payload.presetName.trim()) {
    metaParts.push('预设「' + payload.presetName.trim() + '」');
  }
  metaParts.push(
    nodes.length + ' 节点：' + preview,
    '总任务' + (hasTask ? '已填' : '未填'),
  );
  if (loopCount > 0) metaParts.push(loopCount + ' 条受控回环（自动按条件重试与超限熔断）');
  if (globalRefs.length > 0) metaParts.push('全局参考 ×' + globalRefs.length);
  const commentCount = Array.isArray(payload.comments) ? payload.comments.length : 0;
  if (commentCount > 0) metaParts.push('注释 ×' + commentCount);
  const lines = [
    '[Workflow Canvas Active]',
    '右侧画布「● 已启用」（' + metaParts.join('；') + '）。',
    '- 除纯闲聊/提问或修改画布本身外，直接调 `canvas_workflow`（'
      + (hasTask ? '沿用入口任务，有新要求则传 task' : '传入 task 参数')
      + '），勿绕过代做；需求与画布明显冲突时先确认，再用 `canvas_preset` 切换或禁用。',
  ];
  if (hasMemory) {
    lines.push('- 已有开启「记忆」的子代理会话：若用户要求重跑，先问保留记忆（`reset: true`）或清空记忆（`reset: true, clearMemory: true`）。');
  }
  const stdCount = nodes.filter((n) => n.kind !== 'lead' && n.kind !== 'condition' && n.preset !== 'minimal').length;
  if (stdCount >= 2) {
    lines.push('- 含 ' + stdCount + ' 个可写/命令型（standard）子代理，受主对话权限上限约束；若涉及改文件/跑命令且权限偏严，先简短提醒用户放开权限再跑。');
  }
  const prevRun = lastRunBySession.get(String(sid));
  if (prevRun) {
    const badNames = [
      ...Object.values(prevRun.failed || {}).map((f) => f.label || f.id),
      ...Object.values(prevRun.emptyOutputs || {}).map((e) => e.label || e.id),
    ].filter((v, i, arr) => v && arr.indexOf(v) === i);
    if (prevRun.halted || badNames.length) {
      lines.push('- 上次有失败/熔断节点（' + (badNames.join('、') || '部分未完成')
        + '）：局部续跑调 `canvas_workflow({ retryFailed: true })`（复用成功缓存）或指定 `fromNodes`。');
    }
  }
  return lines.join('\n');
}

/** Replace the profile-wide preset catalog with sanitized entries from the client. */
export function syncPresetsCatalog(rawPresets) {
  const clean = sanitizePresetCatalog(rawPresets);
  presetsByName.clear();
  for (const [name, preset] of Object.entries(clean)) {
    touchMapLRU(presetsByName, name, preset, MAX_STORED_PRESETS);
  }
  return presetsByName.size;
}

/**
 * Core handler for `canvas_preset`: list presets/templates, switch the current session
 * canvas to a named preset/template, or enable/disable the current session canvas.
 */
export function handleCanvasPreset(scope, sid, args) {
  const opts = args && typeof args === 'object' ? args : {};
  const action = typeof opts.action === 'string' ? opts.action.trim().toLowerCase() : '';
  if (action !== 'list' && action !== 'apply' && action !== 'toggle') {
    return { error: '参数 action 必须是 "list"、"apply" 或 "toggle"。' };
  }

  const key = sid ? String(sid) : '';
  const payload = key ? getCanvasLRU(key) : undefined;
  const isRunning = Boolean(key && activeRunBySession.has(key));
  const isPaused = Boolean(key && runBySession.get(key) && runBySession.get(key).waitingLead);

  if (action === 'list') {
    const curNodes = payload && payload.plan && Array.isArray(payload.plan.nodes) ? payload.plan.nodes : [];
    const curSum = summarizePresetNodes(curNodes);
    const current = {
      hasCanvas: Boolean(payload && payload.plan),
      enabled: Boolean(payload && payload.enabled),
      presetName: (payload && typeof payload.presetName === 'string') ? payload.presetName : '',
      task: String((payload && payload.plan && payload.plan.task) || ''),
      nodeCount: curSum.nodeCount,
      preview: curSum.preview,
      running: isRunning,
      paused: isPaused,
    };
    const compactPresets = presetsByName.size > 20;
    const userPresets = Array.from(presetsByName.entries()).map(([name, preset]) => {
      const sum = summarizePresetNodes(preset.nodes);
      return compactPresets
        ? { name, direction: preset.direction || 'lr', nodeCount: sum.nodeCount }
        : { name, direction: preset.direction || 'lr', nodeCount: sum.nodeCount, preview: sum.preview };
    });
    const builtinTemplates = BUILTIN_TEMPLATES.map((tpl) => {
      const sum = summarizePresetNodes(tpl.nodes);
      return {
        id: tpl.id,
        name: tpl.name,
        nameEn: tpl.nameEn,
        nodeCount: sum.nodeCount,
        preview: sum.preview,
      };
    });
    return { action: 'list', current, userPresets, builtinTemplates };
  }

  if (!key) {
    return { error: '无法识别当前会话 ID，无法操作画布预设或开关。' };
  }

  if (action === 'toggle') {
    if (typeof opts.enabled !== 'boolean') {
      return { error: 'action="toggle" 必须传入布尔参数 enabled（true 启用 / false 禁用）。' };
    }
    if (!opts.enabled && (isRunning || isPaused)) {
      return { error: '当前会话有正在运行或待拍板的工作流，请先调用 canvas_workflow({ cancel: true }) 终止后再禁用画布。' };
    }
    if (!payload || !payload.plan) {
      if (opts.enabled) {
        return { error: '当前会话还没有画布数据，请先用 canvas_preset({ action: "apply", name: "..." }) 载入预设，或用 canvas_generate 生成画布。' };
      }
      return { action: 'toggle', enabled: false, delivered: false, presetName: '' };
    }
    const nextPayload = { ...payload, enabled: opts.enabled };
    touchMapLRU(canvasBySession, key, nextPayload, MAX_STORED_SESSIONS);
    const delivered = publishCanvas(scope, key, {
      mode: 'merge',
      nodes: [],
      edges: [],
      enabled: opts.enabled,
    });
    saveStore();
    return {
      action: 'toggle',
      enabled: opts.enabled,
      delivered,
      presetName: typeof nextPayload.presetName === 'string' ? nextPayload.presetName : '',
    };
  }

  // action === 'apply'
  if (isRunning || isPaused) {
    return { error: '当前会话有正在运行或待拍板的工作流，请先调用 canvas_workflow({ cancel: true }) 终止后再切换预设。' };
  }
  const query = typeof opts.name === 'string' ? opts.name.trim() : '';
  if (!query) {
    return { error: 'action="apply" 必须传入要切换的预设名称或内置模板 ID（可先调 action="list" 查看）。' };
  }
  const match = resolvePresetByName(query, presetsByName);
  if (match.ambiguous) {
    return { error: '名称「' + query + '」匹配到多个预设，请指定更准确的名称：' + match.ambiguous.join('、') };
  }
  if (match.notFound || !match.preset) {
    const avail = [
      ...Array.from(presetsByName.keys()),
      ...BUILTIN_TEMPLATES.map((t) => t.id),
    ];
    return { error: '未找到名为「' + query + '」的预设或内置模板。可用项：' + avail.join('、') };
  }
  const nextEnabled = typeof opts.enabled === 'boolean' ? opts.enabled : true;
  const converted = presetToPlanAndCanvas(match.preset, {
    task: opts.task,
    enabled: nextEnabled,
    presetName: match.name,
    preserveDirection: match.source === 'user',
  });
  if (converted.error) return { error: converted.error };
  const { canvasDoc, plan, warnings } = converted;
  const delivered = publishCanvas(scope, key, canvasDoc);
  touchMapLRU(canvasBySession, key, {
    enabled: nextEnabled,
    presetName: match.name,
    plan,
    ...(Array.isArray(canvasDoc.comments) && canvasDoc.comments.length ? { comments: canvasDoc.comments } : null),
  }, MAX_STORED_SESSIONS);
  runBySession.delete(key);
  lastRunBySession.delete(key);
  // Applying a preset replaces the canvas, but a terminal Lead that is still delivering
  // must keep its marker so the idle finalizer can record the real outcome.
  let pendingDelivery = deliveryBySession.has(key);
  if (!pendingDelivery) {
    try {
      const snapshot = readRunStatePayload(scope, key);
      pendingDelivery = Boolean(snapshot && snapshot.delivery && snapshot.delivery.state === 'pending');
    } catch (_e) {
      pendingDelivery = false;
    }
  }
  if (!pendingDelivery) {
    publishRunState(scope, key, { status: 'idle', decisions: {}, pruned: [], blockedEdges: [], waitingLead: null });
  }
  saveStore();
  return {
    action: 'apply',
    name: match.name,
    source: match.source,
    enabled: nextEnabled,
    delivered,
    nodeCount: plan.nodes.length,
    edgeCount: plan.edges.length,
    warnings,
  };
}

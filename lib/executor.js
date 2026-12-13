/** DAG / loop executor: abort helpers, `runPlan`, `executePlan`. */
import {
  clipSafeSlice,
  computePrunedIds,
  conditionBranches,
  edgeKey,
  failed,
  formatModelLabel,
  forwardEdgesOf,
  inactiveNodeSets,
  isLoopEdge,
  isPermissionFailure,
  loopMemberIds,
  MAX_GLOBAL_LOOPS,
  normalizeBranch,
  normalizeMaxIterations,
  normalizeRefs,
  orderNodes,
  reconcilePausedLeadState,
  validateLoopEdges,
  withoutEntry,
} from './graph.js';
import {
  buildRunSummarySnapshot,
  MAX_LAST_RUNS,
  touchMapLRU,
} from './telemetry.js';
import {
  activeRunBySession,
  childByNode,
  deliveryBySession,
  getCanvasLRU,
  lastRunBySession,
  liveChild,
  runBySession,
} from './state.js';
import {
  buildLoopTelemetry,
  emitRunStateFor,
  publishRunState,
  saveStore,
} from './store.js';
import {
  resolveService,
  resolveSessionsService,
  spawnNode,
} from './spawn.js';

/** Latest open root turn number, used to pin a terminal Lead's delivery to its own turn. */
function currentTurnNumber(scope, sid) {
  try {
    const sessionsSvc = resolveSessionsService(scope);
    const live = sessionsSvc && typeof sessionsSvc.get === 'function' ? sessionsSvc.get(sid) : null;
    if (!live || typeof live.eventAt !== 'function' || typeof live.seq !== 'number') return null;
    for (let seq = live.seq - 1, seen = 0; seq >= 0 && seen < 4000; seq -= 1, seen += 1) {
      const ev = live.eventAt(seq);
      if (ev && ev.type === 'turn/start' && ev.data && typeof ev.data.turn === 'number') return ev.data.turn;
    }
  } catch (_e) {
    /* best-effort: the turn pin is optional */
  }
  return null;
}

export function abortSessionRun(scope, sessionId, rootAgent, opts) {
  const sid = sessionId !== undefined && sessionId !== null ? String(sessionId) : '';
  if (!sid) return { stopped: false, wasRunning: false, wasWaiting: false };
  const allowCancelRoot = !(opts && opts.cancelRootTurn === false);

  const active = activeRunBySession.get(sid);
  const wasRunning = Boolean(active);
  const childIds = active && active.childIds ? Array.from(active.childIds) : [];
  if (active) {
    try { active.ctrl.abort('user-stop'); } catch (_e) { /* ignore */ }
    activeRunBySession.delete(sid);
  }

  // Interrupt every tracked live child immediately via DSH's native subagents.interrupt API.
  const subagents = resolveService(scope, 'subagents');
  if (subagents && typeof subagents.interrupt === 'function') {
    for (const cid of childIds) {
      try { subagents.interrupt(cid, { kind: 'user' }); } catch (_e) { /* best-effort */ }
    }
  }

  // Resolve the exact root Agent (from command invocation or `scope.agents.get(sid)`)
  // to drain the entire descendant subagent tree and cancel any active root turn.
  let targetAgent = rootAgent || null;
  if (!targetAgent) {
    const agentsSvc = resolveService(scope, 'agents');
    if (agentsSvc && typeof agentsSvc.get === 'function') {
      try { targetAgent = agentsSvc.get(sid) || null; } catch (_e) { targetAgent = null; }
    }
  }
  if (targetAgent) {
    if (subagents && typeof subagents.drainDescendants === 'function') {
      try {
        // Fire-and-forget teardown so `/canvas-stop` returns immediately to the UI even if a remote provider stalls.
        Promise.resolve(subagents.drainDescendants([targetAgent])).catch(() => {});
      } catch (_e) { /* best-effort */ }
    }
    const agentActive = targetAgent.status === 'running' || Boolean(targetAgent.running);
    if (allowCancelRoot && (wasRunning || agentActive) && typeof targetAgent.cancel === 'function') {
      try { targetAgent.cancel({ kind: 'user' }, { keepInbox: true }); } catch (_e) { /* best-effort */ }
    }
  }

  const st = runBySession.get(sid);
  const wasWaiting = Boolean(st && st.waitingLead);
  if (st) {
    const haltNow = Date.now();
    st.endedAt = haltNow;
    st.haltedReason = wasWaiting ? '用户结束了等待拍板状态' : '用户主动终止';
    if ((st.done && st.done.size > 0) || (st.failed && Object.keys(st.failed).length > 0) || st.effectiveTask) {
      touchMapLRU(lastRunBySession, sid, {
        sig: st.sig,
        effectiveTask: st.effectiveTask || '',
        rawPlanTask: st.rawPlanTask !== undefined ? st.rawPlanTask : '',
        done: new Set(st.done || []),
        results: { ...(st.results || {}) },
        labels: { ...(st.labels || {}) },
        failed: { ...(st.failed || {}) },
        emptyOutputs: { ...(st.emptyOutputs || {}) },
        blockedEdges: new Set(st.blockedEdges || []),
        pruned: new Set(st.pruned || []),
        decisions: { ...(st.decisions || {}) },
        fallbackLinks: Array.isArray(st.fallbackLinks) ? st.fallbackLinks.map((fl) => ({ ...fl })) : [],
        nodeStats: st.nodeStats ? Object.fromEntries(Object.entries(st.nodeStats).map(([k, v]) => [k, { ...v }])) : {},
        halted: true,
      }, MAX_LAST_RUNS);
    }
    const summary = buildRunSummarySnapshot(st, {
      status: 'halted',
      waitingLead: null,
      haltedReason: st.haltedReason,
      now: haltNow,
    });
    const haltedLoops = buildLoopTelemetry(st);
    runBySession.delete(sid);
    publishRunState(scope, sid, {
      status: 'halted',
      done: Array.from(st.done || []),
      decisions: { ...(st.decisions || {}) },
      pruned: Array.from(st.pruned || []),
      blockedEdges: Array.from(st.blockedEdges || []),
      loopCounts: haltedLoops.loopCounts,
      nodeAttempts: haltedLoops.nodeAttempts,
      waitingLead: null,
      summary,
    });
    saveStore();
  } else {
    // Even if in-memory state was already gone (e.g. after restart), overwrite any stale `.run.json`
    // so a leftover `need-lead` file can never trap the sidebar UI.
    // A terminal Lead's pending delivery is engine-done already: never overwrite it here,
    // or the final reply's outcome marker would be lost.
    if (!deliveryBySession.has(sid)) publishRunState(scope, sid, {
      status: wasRunning ? 'halted' : 'idle',
      done: [],
      decisions: {},
      pruned: [],
      blockedEdges: [],
      loopCounts: {},
      nodeAttempts: {},
      waitingLead: null,
      summary: null,
    });
  }
  return { stopped: true, wasRunning, wasWaiting };
}

/**
 * Surgically stop a single running subagent/condition node without cancelling
 * parallel sibling branches or the root conversation turn.
 */
export function abortSessionNode(scope, sessionId, nodeId) {
  const sid = sessionId !== undefined && sessionId !== null ? String(sessionId) : '';
  const nid = nodeId !== undefined && nodeId !== null ? String(nodeId).trim() : '';
  if (!sid || !nid) return { stopped: false, reason: 'invalid-args' };
  const active = activeRunBySession.get(sid);
  if (!active || !active.nodeCtrls) return { stopped: false, reason: 'not-running' };
  const nodeCtrl = active.nodeCtrls.get(nid);
  if (!nodeCtrl) return { stopped: false, reason: 'node-not-running' };
  const childIds = active.nodeChildIds && active.nodeChildIds.get(nid)
    ? Array.from(active.nodeChildIds.get(nid))
    : [];
  try { nodeCtrl.abort('user-stop-node'); } catch (_e) { /* ignore */ }
  const subagents = resolveService(scope, 'subagents');
  if (subagents && typeof subagents.interrupt === 'function') {
    for (const cid of childIds) {
      try { subagents.interrupt(cid, { kind: 'user' }); } catch (_e) { /* best-effort */ }
    }
  }
  return { stopped: true, nodeId: nid, interruptedChildren: childIds.length };
}

export async function runPlan(scope, args, exec) {
  const agent = exec && exec.agent;
  const sid = agent && agent.id !== undefined ? String(agent.id) : '';
  if (args && args.cancel === true) {
    // Pass `cancelRootTurn: false` because this tool call runs inside the model's current turn;
    // cancelling the root turn here would cut off the model's own cancellation confirmation reply.
    const res = abortSessionRun(scope, sid, agent, { cancelRootTurn: false });
    return {
      status: 'cancelled',
      wasRunning: res.wasRunning,
      wasWaiting: res.wasWaiting,
      hint: res.wasWaiting
        ? '已终止暂停中的工作流并解除等待拍板状态。'
        : '已终止当前工作流执行。',
    };
  }
  const payload = getCanvasLRU(sid);
  if (!payload) return { error: '当前会话还没有画布数据。请在右侧 Workflow 画布点「启用」。' };
  if (!payload.enabled) return { error: '画布当前是「已禁用」状态。请在画布上点「启用」后再运行。' };
  if (payload.error) return { error: String(payload.error) };
  return executePlan(scope, payload.plan, args, exec);
}

/** Takes a plan directly so tests can feed any plan shape (sync, generate, patch). */
export async function executePlan(scope, plan, args, exec) {
  const opts = args || {};
  const agent = exec && exec.agent;
  const sid = agent && agent.id !== undefined ? String(agent.id) : '';
  if (opts.cancel === true) {
    const res = abortSessionRun(scope, sid, agent, { cancelRootTurn: false });
    return {
      status: 'cancelled',
      wasRunning: res.wasRunning,
      wasWaiting: res.wasWaiting,
      hint: res.wasWaiting
        ? '已终止暂停中的工作流并解除等待拍板状态。'
        : '已终止当前工作流执行。',
    };
  }
  if (sid && activeRunBySession.has(sid)) {
    return { error: '当前会话已有工作流正在执行中，请等待完成，或先调用 canvas_workflow({ cancel: true }) / 点击「⏹ 终止」。' };
  }
  if (!plan || !Array.isArray(plan.nodes) || !plan.nodes.length) {
    return { error: '画布没有可执行的节点。' };
  }

  const overrideTask = typeof opts.task === 'string' ? opts.task.trim() : '';
  const rawPlanTask = String(plan.task || '').trim();
  const hadPlanTask = Boolean(rawPlanTask);
  const wantRetryFailedOpt = opts.retryFailed === true;
  const hasFromNodesOpt = Array.isArray(opts.fromNodes) && opts.fromNodes.length > 0;
  const isPartialIntent = wantRetryFailedOpt || hasFromNodesOpt;
  // === SECTION: executePlan-prep — task inheritance, inactive node sets, effective edges, loop meta ===
  const activePausedRun = (sid && opts.reset !== true) ? runBySession.get(sid) : null;
  const priorRun = (sid && opts.reset !== true)
    ? (activePausedRun || lastRunBySession.get(sid) || null)
    : null;
  const existingPausedTask = (activePausedRun && activePausedRun.waitingLead)
    ? String(activePausedRun.effectiveTask || '').trim()
    : '';
  const priorEffectiveTask = (priorRun && typeof priorRun.effectiveTask === 'string')
    ? priorRun.effectiveTask.trim()
    : '';
  const priorRawPlanTask = (priorRun && typeof priorRun.rawPlanTask === 'string')
    ? priorRun.rawPlanTask.trim()
    : null;
  const pausedRawPlanTask = (activePausedRun && typeof activePausedRun.rawPlanTask === 'string')
    ? activePausedRun.rawPlanTask.trim()
    : null;
  // Inherit the prior run's actual task on partial retry (`retryFailed` / `fromNodes`)
  // or paused-Lead resume ONLY when the canvas's own entry `plan.task` was not edited.
  // If the user edited the canvas task, respect the new `rawPlanTask` and discard stale cache.
  const canInheritPartial = priorRawPlanTask === null || rawPlanTask === priorRawPlanTask;
  const canInheritPaused = pausedRawPlanTask === null || rawPlanTask === pausedRawPlanTask;
  const effectiveTask = overrideTask
    || (isPartialIntent
      ? (canInheritPartial ? priorEffectiveTask : rawPlanTask)
      : (canInheritPaused ? existingPausedTask : rawPlanTask))
    || rawPlanTask
    || existingPausedTask;
  if (!effectiveTask) {
    return { error: '请先在入口 Lead 节点填写「本次任务」，或在调用 canvas_workflow 时传入 task。' };
  }

  // Backstop: no matter how a plan arrived (sync, generate, patch, a stale store),
  // the entry Lead is never executed.
  plan = { ...plan, task: effectiveTask, nodes: withoutEntry(plan.nodes) };

  const order = orderNodes(plan);
  if (!order) return { error: '存在环，无法执行有向无环图。' };
  const loopErrors = validateLoopEdges(plan.nodes, plan.edges);
  if (loopErrors.length) return { error: '回环配置无效：' + loopErrors[0] };

  // Defense in depth: unreachable orphans, solo chained Leads, and dangling
  // dead-end subagents are skipped instead of wasting tokens or stalling.
  const { reachable, soloLeads, deadEnds } = inactiveNodeSets(plan.nodes, plan.edges);
  const isInactive = (n) => !reachable.has(n.id) || soloLeads.has(n.id) || deadEnds.has(n.id);
  const runnable = order.filter((n) => !isInactive(n));
  const skipped = order.filter((n) => isInactive(n)).map((n) => n.label || n.id);
  if (!runnable.length) return { error: '没有从入口 Lead 连通的有效节点，无法执行。' };

  // Every runtime traversal must use the same effective graph, not raw paths
  // through skipped Leads. Validate loops again before any run state is mutated.
  const runnableIds = new Set(runnable.map((n) => n.id));
  const effectiveEdges = (plan.edges || []).filter((e) => e && (e.from === 'lead' || runnableIds.has(e.from)) && runnableIds.has(e.to));
  const partialLoop = (plan.edges || []).find((e) => e && e.loop === true
    && (runnableIds.has(e.from) || runnableIds.has(e.to))
    && (!runnableIds.has(e.from) || !runnableIds.has(e.to)));
  const effectiveLoopErrors = validateLoopEdges(runnable, effectiveEdges);
  if (partialLoop || effectiveLoopErrors.length) {
    return { error: '回环跨越无效节点或有效祖先路径已断开，请修复连线或显式删除回环：'
      + (partialLoop ? partialLoop.from + ' → ' + partialLoop.to : effectiveLoopErrors[0]) };
  }
  plan = { ...plan, nodes: runnable, edges: effectiveEdges };

  if (opts.clearMemory === true && sid) {
    const prefix = String(sid) + '::';
    for (const key of Array.from(childByNode.keys())) {
      if (key.startsWith(prefix)) childByNode.delete(key);
    }
    for (const key of Array.from(liveChild.keys())) {
      if (key.startsWith(prefix)) liveChild.delete(key);
    }
    saveStore();
  }
  if (opts.reset === true && sid) {
    runBySession.delete(sid);
    lastRunBySession.delete(sid);
  }

  const byId = new Map(runnable.map((n) => [n.id, n]));
  const labelOf = new Map(order.map((n) => [n.id, n.label || n.id]));
  const orderIds = runnable.map((n) => n.id);
  const nodeMeta = Object.fromEntries(runnable.map((n) => [n.id, {
    label: n.label || n.id,
    kind: n.kind || 'agent',
    model: formatModelLabel(n.provider, n.model),
  }]));
  const loopMeta = (plan.edges || [])
    .filter((e) => isLoopEdge(e))
    .map((e) => ({
      id: e.id || '',
      key: edgeKey(e),
      fromLabel: labelOf.get(e.from) || e.from,
      toLabel: labelOf.get(e.to) || e.to,
      max: normalizeMaxIterations(e.maxIterations),
      members: Array.from(loopMemberIds(runnable, plan.edges, e)),
    }));
  const rawMaxParallel = opts.maxParallel !== undefined ? opts.maxParallel : plan.maxParallel;
  const parsedMaxParallel = (rawMaxParallel === null || rawMaxParallel === undefined || rawMaxParallel === '' || typeof rawMaxParallel === 'boolean')
    ? NaN
    : Number(rawMaxParallel);
  const MAX_PARALLEL = Number.isFinite(parsedMaxParallel)
    ? Math.max(1, Math.min(8, Math.floor(parsedMaxParallel)))
    : 4;
  const sig = JSON.stringify(plan);
  // === SECTION: executePlan-state-init — run state creation/reuse, retry carry-over ===
  let state = runBySession.get(sid);
  const wantRetryFailed = opts.retryFailed === true;
  const resolvedFromIds = [];
  if (opts.fromNodes !== undefined) {
    if (!Array.isArray(opts.fromNodes) || opts.fromNodes.length === 0) {
      return { error: '参数 fromNodes 必须是包含至少一个节点 ID 或名称的非空字符串数组，例如 ["n1"]。' };
    }
    const invalidEntries = opts.fromNodes.filter((x) => typeof x !== 'string' || !x.trim());
    if (invalidEntries.length) {
      return { error: '参数 fromNodes 包含非字符串或空白项，请传入有效的节点 ID 或名称字符串数组。' };
    }
    const unmatched = [];
    for (const ref of opts.fromNodes) {
      const trimmed = ref.trim();
      if (byId.has(trimmed)) resolvedFromIds.push(trimmed);
      else {
        const match = runnable.find((n) => n.label === trimmed);
        if (match) resolvedFromIds.push(match.id);
        else unmatched.push(trimmed);
      }
    }
    if (unmatched.length) {
      const validList = runnable.map((n) => n.id + (n.label && n.label !== n.id ? '(' + n.label + ')' : '')).join('、');
      return { error: 'fromNodes 中以下节点不存在或不可达：' + unmatched.join('、') + '。当前可执行节点：' + validList };
    }
  }
  const wantPartial = wantRetryFailed || resolvedFromIds.length > 0;
  let reused = [];
  let reusedIds = [];

  if (wantPartial && sid) {
    const base = state || lastRunBySession.get(sid);
    const baseTask = (base && typeof base.effectiveTask === 'string') ? base.effectiveTask.trim() : '';
    const baseRawTask = (base && typeof base.rawPlanTask === 'string') ? base.rawPlanTask.trim() : null;
    const taskChanged = Boolean(
      (overrideTask && baseTask && overrideTask !== baseTask)
      || (baseRawTask !== null && rawPlanTask !== baseRawTask && effectiveTask !== baseTask),
    );
    if (taskChanged) {
      // Explicit new task or edited canvas task differs from cached run's task: discard stale cache.
      state = null;
      runBySession.delete(sid);
      lastRunBySession.delete(sid);
    } else if (base) {
      const prevStats = base.nodeStats && typeof base.nodeStats === 'object' ? base.nodeStats : {};
      const carriedStats = {};
      for (const [k, v] of Object.entries(prevStats)) {
        if (byId.has(k) && v && typeof v === 'object') carriedStats[k] = { ...v };
      }
      state = {
        sig,
        effectiveTask,
        effectivePlan: plan,
        done: new Set(Array.from(base.done || []).filter((id) => byId.has(id))),
        results: { ...(base.results || {}) },
        labels: { ...(base.labels || {}) },
        failed: { ...(base.failed || {}) },
        emptyOutputs: { ...(base.emptyOutputs || {}) },
        blockedEdges: new Set(Array.from(base.blockedEdges || [])),
        pruned: new Set(Array.from(base.pruned || []).filter((id) => byId.has(id))),
        decisions: { ...(base.decisions || {}) },
        fallbackLinks: Array.isArray(base.fallbackLinks) ? base.fallbackLinks.map((fl) => ({ ...fl })) : [],
        loopCounts: {},
        totalLoops: 0,
        loopHistory: {},
        loopFeedback: {},
        nodeAttempts: {},
        loopWarmChild: {},
        loopExhausted: [],
        waitingLead: null,
        startedAt: Date.now(),
        endedAt: null,
        haltedReason: '',
        maxParallel: MAX_PARALLEL,
        orderIds,
        nodeMeta,
        loopMeta,
        nodeStats: carriedStats,
        reusedIds: [],
      };
      // Build forward adjacency to invalidate seed nodes and all their downstream dependents.
      const fwd = new Map();
      for (const e of forwardEdgesOf(plan.edges || [])) {
        if (!e || !e.from || !e.to) continue;
        if (!fwd.has(e.from)) fwd.set(e.from, []);
        fwd.get(e.from).push(e.to);
      }
      const seeds = new Set();
      if (wantRetryFailed) {
        for (const id of Object.keys(state.failed)) seeds.add(id);
        for (const id of Object.keys(state.emptyOutputs)) seeds.add(id);
      }
      for (const id of resolvedFromIds) seeds.add(id);
      const invalid = new Set(seeds);
      const q = Array.from(seeds);
      for (let i = 0; i < q.length; i += 1) {
        for (const next of fwd.get(q[i]) || []) {
          if (!invalid.has(next)) { invalid.add(next); q.push(next); }
        }
      }
      for (const id of invalid) {
        state.done.delete(id);
        state.pruned.delete(id);
        delete state.results[id];
        delete state.labels[id];
        delete state.failed[id];
        delete state.emptyOutputs[id];
        delete state.decisions[id];
        delete state.nodeStats[id];
      }
      for (const e of plan.edges || []) {
        if (e && invalid.has(e.from)) state.blockedEdges.delete(edgeKey(e));
      }
      state.fallbackLinks = state.fallbackLinks.filter((fl) => !invalid.has(fl.from) && !invalid.has(fl.to));
      reusedIds = Array.from(state.done).filter((id) => !state.pruned.has(id));
      state.reusedIds = reusedIds;
      for (const id of reusedIds) {
        const meta = nodeMeta[id] || {};
        state.nodeStats[id] = {
          ...(state.nodeStats[id] || {
            id,
            label: meta.label || id,
            kind: meta.kind || 'agent',
            startedAt: null,
            endedAt: null,
            durationMs: 0,
            runs: 1,
            model: meta.model || '',
            fallbackUsed: false,
            sessionContinued: false,
            childId: '',
            reason: '',
          }),
          status: 'reused',
        };
      }
      reused = reusedIds.map((id) => labelOf.get(id) || id);
      runBySession.set(sid, state);
    }
  }

  if (!wantPartial && state && state.waitingLead && state.sig !== sig) {
    const rec = reconcilePausedLeadState(state.effectivePlan, { enabled: true, plan }, state);
    if (rec.preserved) {
      state = rec.state;
      if (sid) runBySession.set(sid, state);
    }
  }

  const resumedPausedLead = Boolean(!wantPartial && opts.reset !== true && state && state.waitingLead && state.sig === sig);
  if (typeof opts.leadResult === 'string' && !resumedPausedLead) {
    return {
      error: '当前会话没有可恢复的暂停中 Lead 步骤（可能画布上游/总任务/全局参考已变更、暂停已取消或宿主已重启）。请去掉 leadResult 后重新调用 canvas_workflow 从头执行。',
    };
  }

  // A fresh invocation supersedes any earlier terminal-Lead delivery marker. Do this only
  // after validation: a rejected call must not erase a delivery the root turn is still writing.
  // `cancel` is excluded above so the idle finalizer can record `aborted`.
  if (sid && deliveryBySession.delete(sid)) saveStore();

  if (!state || state.sig !== sig) {
    state = {
      sig,
      effectiveTask,
      hadPlanTask,
      effectivePlan: plan,
      done: new Set(),
      results: {},
      labels: {},
      failed: {},
      emptyOutputs: {},
      blockedEdges: new Set(),
      pruned: new Set(),
      decisions: {},
      fallbackLinks: [],
      loopCounts: {},
      totalLoops: 0,
      loopHistory: {},
      loopFeedback: {},
      nodeAttempts: {},
      loopWarmChild: {},
      loopExhausted: [],
      waitingLead: null,
      startedAt: Date.now(),
      endedAt: null,
      haltedReason: '',
      maxParallel: MAX_PARALLEL,
      orderIds,
      nodeMeta,
      loopMeta,
      nodeStats: {},
      reusedIds: [],
    };
    runBySession.set(sid, state);
  }
  if (!state.emptyOutputs) state.emptyOutputs = {};
  if (!state.blockedEdges) state.blockedEdges = new Set();
  if (!state.pruned) state.pruned = new Set();
  if (!state.decisions) state.decisions = {};
  if (!state.fallbackLinks) state.fallbackLinks = [];
  if (!state.loopCounts) state.loopCounts = {};
  if (typeof state.totalLoops !== 'number') state.totalLoops = 0;
  if (!state.loopHistory) state.loopHistory = {};
  if (!state.loopFeedback) state.loopFeedback = {};
  if (!state.nodeAttempts) state.nodeAttempts = {};
  if (!state.loopWarmChild) state.loopWarmChild = {};
  if (!state.loopExhausted) state.loopExhausted = [];
  if (typeof state.startedAt !== 'number') state.startedAt = Date.now();
  if (!state.nodeStats) state.nodeStats = {};
  state.effectiveTask = effectiveTask;
  state.rawPlanTask = rawPlanTask;
  state.hadPlanTask = hadPlanTask;
  state.effectivePlan = plan;
  state.maxParallel = MAX_PARALLEL;
  state.orderIds = orderIds;
  state.nodeMeta = nodeMeta;
  state.loopMeta = loopMeta;

  // === SECTION: executePlan-helpers — emit/snapshot, deps, lead lookup, branch prune ===
  const buildLoopProgressList = () => buildLoopTelemetry(state).loops;

  const emitRunState = (status, waitingLead, reasonOverride) => {
    emitRunStateFor(scope, sid, state, status, waitingLead, reasonOverride);
  };
  emitRunState('running', null);

  const snapshotLastRun = (haltedFlag) => {
    if (!sid) return;
    touchMapLRU(lastRunBySession, sid, {
      sig: state.sig,
      effectiveTask: state.effectiveTask || effectiveTask,
      rawPlanTask: state.rawPlanTask !== undefined ? state.rawPlanTask : rawPlanTask,
      done: new Set(state.done),
      results: { ...state.results },
      labels: { ...state.labels },
      failed: { ...state.failed },
      emptyOutputs: { ...state.emptyOutputs },
      blockedEdges: new Set(state.blockedEdges),
      pruned: new Set(state.pruned),
      decisions: { ...state.decisions },
      fallbackLinks: state.fallbackLinks.map((fl) => ({ ...fl })),
      nodeStats: Object.fromEntries(Object.entries(state.nodeStats || {}).map(([k, v]) => [k, { ...v }])),
      halted: Boolean(haltedFlag),
    }, MAX_LAST_RUNS);
  };
  const depsOf = (node) => {
    const out = new Set();
    for (const e of forwardEdgesOf(plan.edges || [])) {
      if (e.to === node.id
        && e.from !== 'lead'
        && !state.blockedEdges.has(edgeKey(e))
        && !state.pruned.has(e.from)
        && byId.has(e.from)) {
        out.add(e.from);
      }
    }
    for (const fl of state.fallbackLinks || []) {
      if (fl.to === node.id && byId.has(fl.from)) out.add(fl.from);
    }
    return Array.from(out);
  };
  const nearestDownstreamLead = (startId) => {
    const fwd = new Map();
    for (const e of forwardEdgesOf(plan.edges || [])) {
      if (!e || !e.from || !e.to) continue;
      if (!fwd.has(e.from)) fwd.set(e.from, []);
      fwd.get(e.from).push(e.to);
    }
    const seen = new Set([startId]);
    const queue = [startId];
    for (let i = 0; i < queue.length; i += 1) {
      const cur = queue[i];
      for (const next of fwd.get(cur) || []) {
        if (seen.has(next)) continue;
        seen.add(next);
        const candidate = byId.get(next);
        if (candidate && candidate.kind === 'lead' && !state.done.has(candidate.id)) {
          return candidate;
        }
        queue.push(next);
      }
    }
    return null;
  };
  const branchSkippedList = () => Array.from(state.pruned).map((id) => labelOf.get(id) || id);
  const recomputeBranchPrune = () => {
    const skip = new Set(state.done);
    for (const fid of inFlight.keys()) skip.add(fid);
    const nextPruned = computePrunedIds(runnable, plan.edges || [], state.blockedEdges, state.fallbackLinks, skip, state.pruned);
    for (const pid of nextPruned) {
      if (!state.pruned.has(pid)) {
        state.pruned.add(pid);
        state.done.add(pid);
      }
    }
  };

  // === SECTION: executePlan-pool-and-abort — lead result, concurrency pool, abort handling, launchReadyAgents ===
  let leadResult = typeof opts.leadResult === 'string' ? opts.leadResult : undefined;
  // Event-driven concurrency pool: as soon as any node finishes, newly unblocked
  // downstream agents start immediately instead of waiting for slower siblings.
  const inFlight = new Map();

  const runCtrl = new AbortController();
  const runSignal = runCtrl.signal;
  const activeRec = {
    ctrl: runCtrl,
    childIds: new Set(),
    nodeCtrls: new Map(),
    nodeChildIds: new Map(),
  };
  const parentSignal = exec && exec.signal;
  const onParentAbort = () => {
    try { runCtrl.abort('parent-abort'); } catch (_e) { /* ignore */ }
    // Also interrupt every already-running child via DSH's native subagents.interrupt API,
    // since startActivation({ signal }) only aborts startup, not post-start execution.
    try {
      const subagents = resolveService(scope, 'subagents');
      if (subagents && typeof subagents.interrupt === 'function') {
        for (const cid of activeRec.childIds) {
          try { subagents.interrupt(cid, { kind: 'user' }); } catch (_e) { /* best-effort */ }
        }
      }
    } catch (_e) { /* best-effort */ }
  };
  if (parentSignal) {
    if (parentSignal.aborted) onParentAbort();
    else if (typeof parentSignal.addEventListener === 'function') {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  if (sid) activeRunBySession.set(sid, activeRec);

  const isAborted = () => Boolean(runSignal.aborted || (parentSignal && parentSignal.aborted));
  // Raced alongside `inFlight` so user cancellation unblocks immediately even if a child activation hangs.
  const abortPromise = new Promise((resolve) => {
    if (isAborted()) { resolve({ __aborted: true }); return; }
    runSignal.addEventListener('abort', () => resolve({ __aborted: true }), { once: true });
  });
  const finishAborted = () => {
    state.endedAt = Date.now();
    state.haltedReason = '工作流执行已取消';
    // Only touch session-level state & `.run.json` if this run still owns `runBySession.get(sid)`.
    // When `abortSessionRun` already finalized synchronously (or a fresh Run 2 has started),
    // skip writing so we never double-write `.run.json` or clobber Run 2.
    if (!sid || runBySession.get(sid) === state) {
      if ((state.done && state.done.size > 0) || (state.failed && Object.keys(state.failed).length > 0) || state.effectiveTask) {
        snapshotLastRun(true);
      }
      emitRunState('halted', null, state.haltedReason);
      if (sid) runBySession.delete(sid);
      saveStore();
    }
    return {
      status: 'halted',
      error: '工作流执行已取消。',
      results: state.results,
      labels: state.labels,
      failed: Object.values(state.failed),
      emptyOutputs: Object.values(state.emptyOutputs),
      decisions: Object.values(state.decisions),
      branchSkipped: branchSkippedList(),
      ...(loopMeta.length ? { loops: buildLoopProgressList() } : {}),
      ...(state.loopExhausted.length ? { loopExhausted: state.loopExhausted } : {}),
      reused,
      skipped,
    };
  };
  const permBlocked = [];
  let activationFailCount = 0;
  let haltedReason = '';

  const launchReadyAgents = () => {
    if (isAborted() || haltedReason || inFlight.size >= MAX_PARALLEL) return;
    const candidates = runnable.filter((n) => n.kind !== 'lead'
      && !state.done.has(n.id)
      && !inFlight.has(n.id)
      && depsOf(n).every((id) => state.done.has(id)));
    let launched = 0;
    for (const node of candidates) {
      if (isAborted() || haltedReason || inFlight.size >= MAX_PARALLEL) break;
      const fb = state.loopFeedback[node.id] || null;
      const warmChildId = (fb && state.loopWarmChild[node.id]) ? state.loopWarmChild[node.id] : '';
      const loopCtx = fb ? { feedback: fb, warmChildId } : undefined;
      if (fb) delete state.loopFeedback[node.id];
      const launchAt = Date.now();
      const prevStat = state.nodeStats[node.id];
      state.nodeStats[node.id] = {
        id: node.id,
        label: node.label || node.id,
        kind: node.kind || 'agent',
        status: 'running',
        startedAt: launchAt,
        endedAt: null,
        durationMs: prevStat && typeof prevStat.durationMs === 'number' ? prevStat.durationMs : 0,
        runs: (prevStat && typeof prevStat.runs === 'number' ? prevStat.runs : 0) + 1,
        model: formatModelLabel(node.provider, node.model) || (prevStat && prevStat.model) || '',
        fallbackUsed: Boolean(prevStat && prevStat.fallbackUsed),
        sessionContinued: Boolean(prevStat && prevStat.sessionContinued),
        childId: (prevStat && prevStat.childId) || '',
        reason: '',
      };
      const nodeCtrl = new AbortController();
      const nodeSignal = nodeCtrl.signal;
      const forwardRunAbort = () => {
        try { nodeCtrl.abort('run-abort'); } catch (_e) { /* ignore */ }
      };
      if (runSignal.aborted) forwardRunAbort();
      else runSignal.addEventListener('abort', forwardRunAbort, { once: true });
      activeRec.nodeCtrls.set(node.id, nodeCtrl);
      const rawSpawn = spawnNode(scope, plan, node, state.results, agent, nodeSignal, sid, state.failed, state.pruned, loopCtx, activeRec);
      rawSpawn.catch(() => {});
      const nodeAbortPromise = new Promise((resolve) => {
        const onNodeAbort = () => {
          const cset = activeRec.nodeChildIds.get(node.id);
          const latestCid = cset && cset.size ? Array.from(cset)[cset.size - 1] : '';
          resolve({
            ok: false,
            empty: false,
            reason: 'stopped-by-user',
            text: '【已由用户手动终止】该节点已被单独终止，其余并行节点继续执行。',
            childId: latestCid,
            modelUsed: formatModelLabel(node.provider, node.model),
            fallbackUsed: false,
            sessionContinued: false,
          });
        };
        if (nodeSignal.aborted) onNodeAbort();
        else nodeSignal.addEventListener('abort', onNodeAbort, { once: true });
      });
      const promise = Promise.race([rawSpawn, nodeAbortPromise])
        .then(
          (rawOutcome) => {
            const outcome = (nodeSignal.aborted && !isAborted())
              ? {
                  ok: false,
                  empty: false,
                  reason: 'stopped-by-user',
                  text: '【已由用户手动终止】该节点已被单独终止，其余并行节点继续执行。',
                  childId: (rawOutcome && rawOutcome.childId) || '',
                  modelUsed: (rawOutcome && rawOutcome.modelUsed) || formatModelLabel(node.provider, node.model),
                  fallbackUsed: Boolean(rawOutcome && rawOutcome.fallbackUsed),
                  sessionContinued: Boolean(rawOutcome && rawOutcome.sessionContinued),
                }
              : rawOutcome;
            return { node, outcome, startedAt: launchAt };
          },
          (err) => ({ node, startedAt: launchAt, outcome: { ok: false, reason: 'run-failed', text: '运行失败：' + String((err && err.message) || err) } }),
        )
        .finally(() => {
          try { runSignal.removeEventListener('abort', forwardRunAbort); } catch (_e) { /* ignore */ }
          if (activeRec.nodeCtrls.get(node.id) === nodeCtrl) activeRec.nodeCtrls.delete(node.id);
        });
      inFlight.set(node.id, promise);
      launched += 1;
    }
    if (launched > 0) emitRunState('running', null);
  };

  try {
  // === SECTION: executePlan-main-loop — scheduling loop and run finalization ===
  for (;;) {
    if (isAborted()) {
      return finishAborted();
    }
    // On circuit-break halt, stop launching new downstream waves immediately,
    // but let already in-flight siblings settle so no orphan promises or partial
    // results are dropped before returning the halted report.
    if (haltedReason && inFlight.size === 0) {
      state.endedAt = Date.now();
      state.haltedReason = haltedReason;
      snapshotLastRun(true);
      emitRunState('halted', null, haltedReason);
      if (sid && runBySession.get(sid) === state) runBySession.delete(sid);
      saveStore();
      return {
        status: 'halted',
        error: haltedReason + '（放开权限后可调用 canvas_workflow({ retryFailed: true }) 只重跑失败与未完成节点）',
        results: state.results,
        labels: state.labels,
        failed: Object.values(state.failed),
        emptyOutputs: Object.values(state.emptyOutputs),
        decisions: Object.values(state.decisions),
        branchSkipped: branchSkippedList(),
        ...(loopMeta.length ? { loops: buildLoopProgressList() } : {}),
        ...(state.loopExhausted.length ? { loopExhausted: state.loopExhausted } : {}),
        reused,
        skipped,
      };
    }
    const remaining = runnable.filter((n) => !state.done.has(n.id));
    if (!remaining.length) {
      state.endedAt = Date.now();
      snapshotLastRun(false);
      emitRunState('done', null);
      if (sid && runBySession.get(sid) === state) runBySession.delete(sid);
      saveStore();
      return {
        status: 'done',
        results: state.results,
        labels: state.labels,
        failed: Object.values(state.failed),
        emptyOutputs: Object.values(state.emptyOutputs),
        decisions: Object.values(state.decisions),
        branchSkipped: branchSkippedList(),
        ...(loopMeta.length ? { loops: buildLoopProgressList() } : {}),
        ...(state.loopExhausted.length ? { loopExhausted: state.loopExhausted } : {}),
        reused,
        skipped,
      };
    }

    launchReadyAgents();

    if (inFlight.size > 0) {
      const raceHit = await Promise.race([...inFlight.values(), abortPromise]);
      if ((raceHit && raceHit.__aborted) || isAborted()) {
        return finishAborted();
      }
      const { node, outcome, startedAt } = raceHit;
      inFlight.delete(node.id);
      const doneAt = Date.now();
      const attemptElapsed = typeof startedAt === 'number' ? Math.max(0, doneAt - startedAt) : 0;
      const prevStat = state.nodeStats[node.id] || {
        id: node.id,
        label: node.label || node.id,
        kind: node.kind || 'agent',
        durationMs: 0,
        runs: 1,
      };
      state.nodeStats[node.id] = {
        ...prevStat,
        label: node.label || node.id,
        kind: node.kind || 'agent',
        status: !outcome.ok ? (outcome.reason === 'stopped-by-user' ? 'stopped' : 'failed') : (outcome.empty ? 'empty' : 'done'),
        endedAt: doneAt,
        durationMs: (prevStat.durationMs || 0) + attemptElapsed,
        model: outcome.modelUsed || prevStat.model || formatModelLabel(node.provider, node.model),
        fallbackUsed: Boolean(prevStat.fallbackUsed || outcome.fallbackUsed),
        sessionContinued: Boolean(prevStat.sessionContinued || outcome.sessionContinued),
        childId: outcome.childId || prevStat.childId || '',
        reason: !outcome.ok
          ? ((outcome.reason || 'unknown') + (outcome.errorDetail ? ' — ' + outcome.errorDetail : ''))
          : '',
      };
      state.labels[node.id] = node.label;
      if (node.kind === 'condition') {
        const { branches, isDefaultBinary } = conditionBranches(node);
        if (!outcome.ok) {
          const failReason = outcome.reason || 'unknown';
          const isUserStop = failReason === 'stopped-by-user';
          state.failed[node.id] = { id: node.id, label: node.label, reason: failReason };
          state.decisions[node.id] = {
            id: node.id,
            label: node.label,
            branches: [],
            branchLabels: [],
            branch: '',
            branchLabel: '',
            pass: false,
            failed: !isUserStop,
            ...(isUserStop ? { stopped: true } : {}),
            reason: isUserStop ? '已被用户手动终止' : (outcome.text || ('运行失败：' + failReason)),
          };
          state.results[node.id] = isUserStop
            ? ('【条件节点已被用户手动终止】' + (outcome.text ? ' ' + outcome.text : ''))
            : ('【条件节点自身执行失败：' + failReason + '】' + (outcome.text ? ' ' + outcome.text : ''));
          state.done.add(node.id);
          // Never guess a branch when the judge itself crashed or was stopped: block all outgoing branches.
          for (const e of plan.edges || []) {
            if (e && e.from === node.id) state.blockedEdges.add(edgeKey(e));
          }
          const fallbackLead = nearestDownstreamLead(node.id);
          if (fallbackLead) {
            state.fallbackLinks.push(
              isUserStop
                ? { from: node.id, to: fallbackLead.id, label: node.label, stoppedByUser: true, reason: failReason }
                : { from: node.id, to: fallbackLead.id, label: node.label, failed: true, reason: failReason },
            );
            state.decisions[node.id].fallbackLead = fallbackLead.label;
            state.results[node.id] += '（未擅自选择分支，已直接转交至最近 Lead「' + fallbackLead.label + '」）';
            recomputeBranchPrune();
            emitRunState('running', null);
          } else {
            recomputeBranchPrune();
            emitRunState('running', null);
            // On surgical single-node user stop, do NOT set `haltedReason` so unrelated
            // parallel sibling branches can still launch and finish their downstream work.
            if (!isUserStop) {
              haltedReason = '条件节点「' + node.label + '」自身执行失败（' + failReason + '），为避免误走分支已停止下游执行。';
            }
          }
          continue;
        }
        const fallbackBranch = branches[0];
        const dec = outcome.decision || {
          branches: [fallbackBranch.id],
          branchLabels: [fallbackBranch.label],
          branch: fallbackBranch.id,
          branchLabel: fallbackBranch.label,
          pass: isDefaultBinary ? fallbackBranch.id === 'true' : true,
          reason: outcome.text || '',
        };
        const matchedIds = Array.isArray(dec.branches) ? dec.branches : (dec.branch ? [dec.branch] : []);
        const matchedLabels = Array.isArray(dec.branchLabels) ? dec.branchLabels : (dec.branchLabel ? [dec.branchLabel] : matchedIds);
        const pass = Boolean(dec.pass);
        const reason = dec.reason || '';
        state.decisions[node.id] = {
          id: node.id,
          label: node.label,
          branches: matchedIds,
          branchLabels: matchedLabels,
          branch: matchedIds[0] || '',
          branchLabel: matchedLabels[0] || '',
          pass,
          reason,
        };
        state.results[node.id] = (matchedIds.length === 0
          ? '【条件判断：未命中任何分支】'
          : (isDefaultBinary
            ? (pass ? '【条件判断：是 / 通过】' : '【条件判断：否 / 未通过】')
            : ('【条件分支：' + matchedLabels.join('、') + '】')))
          + (reason ? ' ' + reason : '');
        state.done.add(node.id);
        const matchedSet = new Set(matchedIds);
        const outEdges = (plan.edges || []).filter((e) => e && e.from === node.id);
        const matchedEdges = outEdges.filter((e) => {
          const edgeBranch = normalizeBranch(e.branch) || branches[0].id;
          return matchedSet.has(edgeBranch);
        });
        const matchedLoopEdges = matchedEdges.filter((e) => isLoopEdge(e));
        const matchedForwardEdges = matchedEdges.filter((e) => !isLoopEdge(e));

        if (matchedLoopEdges.length > 0) {
          // Loop priority: when a condition matches a controlled loop back-edge,
          // execute the retry reset (if within bounds) instead of advancing forward branches.
          const le = matchedLoopEdges[0];
          const leKey = edgeKey(le);
          const maxIter = normalizeMaxIterations(le.maxIterations);
          const used = state.loopCounts[leKey] || 0;
          const members = loopMemberIds(runnable, plan.edges, le);
          if (!state.loopHistory[leKey]) state.loopHistory[leKey] = [];
          state.loopHistory[leKey].push({
            round: used + 1,
            reason: reason || '未达预期',
            sourceLabel: node.label,
            targetLabel: labelOf.get(le.to) || le.to,
          });
          if (used < maxIter && state.totalLoops < MAX_GLOBAL_LOOPS && members.size > 0) {
            const summaryLines = [];
            for (const mid of members) {
              if (mid === node.id) continue;
              const rawRes = state.results[mid];
              if (typeof rawRes === 'string' && rawRes.trim()) {
                const clipped = clipSafeSlice(rawRes, 500, '…');
                summaryLines.push('[' + (labelOf.get(mid) || mid) + '] ' + clipped);
              }
            }
            const nextRetry = used + 1;
            state.loopCounts[leKey] = nextRetry;
            state.totalLoops += 1;
            for (const mid of members) {
              state.done.delete(mid);
              state.pruned.delete(mid);
              delete state.results[mid];
              delete state.failed[mid];
              delete state.emptyOutputs[mid];
              delete state.decisions[mid];
              state.nodeAttempts[mid] = { retry: nextRetry, max: maxIter };
              // Preserve cumulative durationMs and runs across loop rounds while marking pending for the next launch.
              if (state.nodeStats[mid]) {
                state.nodeStats[mid] = { ...state.nodeStats[mid], status: 'pending', startedAt: null, endedAt: null };
              }
            }
            for (const e of plan.edges || []) {
              if (e && members.has(e.from)) state.blockedEdges.delete(edgeKey(e));
            }
            // Un-prune previously pruned downstream nodes reachable from loop members over
            // non-blocked forward edges so an inner condition picking a different branch on a
            // retry round can still run them without waking branches vetoed by outside conditions.
            if (state.pruned.size > 0) {
              const fwdAdj = new Map();
              for (const e of forwardEdgesOf(plan.edges || [])) {
                if (!e || !e.from || !e.to) continue;
                if (state.blockedEdges.has(edgeKey(e))) continue;
                if (!fwdAdj.has(e.from)) fwdAdj.set(e.from, []);
                fwdAdj.get(e.from).push(e.to);
              }
              const reach = new Set(members);
              const rq = Array.from(members);
              for (let i = 0; i < rq.length; i += 1) {
                for (const nx of fwdAdj.get(rq[i]) || []) {
                  if (!reach.has(nx)) { reach.add(nx); rq.push(nx); }
                }
              }
              for (const rid of reach) {
                if (!members.has(rid) && state.pruned.has(rid)) {
                  state.pruned.delete(rid);
                  state.done.delete(rid);
                }
              }
            }
            state.fallbackLinks = state.fallbackLinks.filter((fl) => !members.has(fl.from) && !members.has(fl.to));
            state.loopFeedback[le.to] = {
              retry: nextRetry,
              max: maxIter,
              reason: reason || '未达预期',
              sourceLabel: node.label,
              lastSummary: summaryLines.join('\n'),
            };
            emitRunState('running', null);
            continue;
          }
          // Loop limit reached: stop jumping back and hand off round history to Lead or exit cleanly.
          const hitGlobalCap = used < maxIter && state.totalLoops >= MAX_GLOBAL_LOOPS;
          const hist = state.loopHistory[leKey].slice();
          state.loopExhausted.push({
            edgeKey: leKey,
            fromLabel: node.label,
            toLabel: labelOf.get(le.to) || le.to,
            iterations: used,
            maxIterations: maxIter,
            ...(hitGlobalCap ? { globalLimit: MAX_GLOBAL_LOOPS } : {}),
            history: hist,
          });
          state.decisions[node.id].loopExhausted = true;
          state.results[node.id] += hitGlobalCap
            ? ('（已达全局最大回环上限 ' + MAX_GLOBAL_LOOPS + ' 次，停止回跳）')
            : ('（已达最大回环重试次数 ' + used + '/' + maxIter + '，停止回跳）');
          for (const e of outEdges) {
            const edgeBranch = normalizeBranch(e.branch) || branches[0].id;
            if (isLoopEdge(e) || !matchedSet.has(edgeBranch)) state.blockedEdges.add(edgeKey(e));
          }
          if (matchedForwardEdges.length === 0) {
            const fallbackLead = nearestDownstreamLead(node.id);
            if (fallbackLead) {
              state.fallbackLinks.push({
                from: node.id,
                to: fallbackLead.id,
                label: node.label,
                loopExhausted: true,
                iterations: used,
                maxIterations: maxIter,
                history: hist,
              });
              state.decisions[node.id].fallbackLead = fallbackLead.label;
              state.results[node.id] += '（已汇总历次反馈转交至最近 Lead「' + fallbackLead.label + '」）';
            }
          }
          recomputeBranchPrune();
          emitRunState('running', null);
          continue;
        }

        for (const e of outEdges) {
          const edgeBranch = normalizeBranch(e.branch) || branches[0].id;
          if (!matchedSet.has(edgeBranch)) state.blockedEdges.add(edgeKey(e));
        }
        if (matchedIds.length === 0) {
          // When no condition branch matched, skip intermediate subagent branches
          // and jump directly to the nearest downstream Lead so the user/Lead is notified.
          const fallbackLead = nearestDownstreamLead(node.id);
          if (fallbackLead) {
            state.fallbackLinks.push({ from: node.id, to: fallbackLead.id, label: node.label });
            state.decisions[node.id].fallbackLead = fallbackLead.label;
            state.results[node.id] += '（已跳过中间分支，直接转交至最近 Lead「' + fallbackLead.label + '」）';
          }
        }
        recomputeBranchPrune();
        emitRunState('running', null);
        continue;
      }
      state.results[node.id] = outcome.text;
      if (!outcome.ok) {
        const failReason = outcome.reason || 'unknown';
        state.failed[node.id] = { id: node.id, label: node.label, reason: failReason };
        delete state.loopWarmChild[node.id];
        if (failReason === 'activation-failed') activationFailCount += 1;
        if (failReason === 'stopped-by-user') {
          state.done.add(node.id);
          // Block outgoing edges of the individually stopped node so its exclusive downstream
          // nodes are pruned by `recomputeBranchPrune()` without breaking convergent sibling
          // fan-ins or paused-Lead reconciliation.
          for (const e of plan.edges || []) {
            if (e && e.from === node.id) state.blockedEdges.add(edgeKey(e));
          }
          const fallbackLead = nearestDownstreamLead(node.id);
          if (fallbackLead) {
            state.fallbackLinks.push({
              from: node.id,
              to: fallbackLead.id,
              label: node.label,
              stoppedByUser: true,
              reason: failReason,
            });
          }
          recomputeBranchPrune();
          emitRunState('running', null);
          continue;
        }
      } else if (outcome.empty) {
        state.emptyOutputs[node.id] = { id: node.id, label: node.label };
        delete state.loopWarmChild[node.id];
      } else if (outcome.childId) {
        state.loopWarmChild[node.id] = outcome.childId;
      }
      // If a failing node feeds a condition node, let the condition handle failure routing
      // instead of circuit-breaking the whole run prematurely.
      const routesToCondition = forwardEdgesOf(plan.edges || []).some((e) => e && e.from === node.id
        && byId.get(e.to) && byId.get(e.to).kind === 'condition');
      if (!routesToCondition && isPermissionFailure(outcome)) {
        permBlocked.push(node.label || node.id);
        haltedReason = '检测到权限/沙箱受限导致节点失败（' + permBlocked.join('、')
          + '），已熔断停止启动后续节点以防继续消耗额度。请先检查主对话左下角权限模式，放开后重新运行。';
      } else if (!routesToCondition && activationFailCount >= 2 && !haltedReason) {
        haltedReason = '连续 ' + activationFailCount + ' 个子代理启动失败，已熔断停止后续节点以防继续消耗额度。请检查模型配置或主对话权限后重试。';
      }
      state.done.add(node.id);
      emitRunState('running', null);
      continue;
    }

    const ready = remaining.filter((n) => depsOf(n).every((id) => state.done.has(id)));
    if (!ready.length) return { error: '有节点的依赖无法满足（存在环或悬空依赖）。' };

    const waitingLeadId = state.waitingLead && state.waitingLead.id;
    const leadNode = (waitingLeadId && ready.find((n) => n.id === waitingLeadId && n.kind === 'lead'))
      || ready.find((n) => n.kind === 'lead');
    if (!leadNode) return { error: '没有可执行的节点。' };
    const leadSessions = depsOf(leadNode)
      .filter((id) => (plan.edges || []).some((e) => e.to === leadNode.id && e.from === id && e.type === 'session-ref'))
      .map((id) => ({
        label: labelOf.get(id) || id,
        childId: liveChild.get(String(sid || '') + '::' + id)
          || childByNode.get(String(sid || '') + '::' + id)
          || null,
      }));
    const jumpedEntries = (state.fallbackLinks || []).filter((fl) => fl.to === leadNode.id);
    const failedConds = jumpedEntries.filter((fl) => fl.failed).map((fl) => (fl.label || labelOf.get(fl.from) || fl.from) + '（' + (fl.reason || 'unknown') + '）');
    const stoppedNodes = jumpedEntries.filter((fl) => fl.stoppedByUser).map((fl) => fl.label || labelOf.get(fl.from) || fl.from);
    const exhaustedConds = jumpedEntries.filter((fl) => fl.loopExhausted);
    const unmatchedConds = jumpedEntries.filter((fl) => !fl.failed && !fl.loopExhausted && !fl.stoppedByUser).map((fl) => fl.label || labelOf.get(fl.from) || fl.from);
    const leadFb = state.loopFeedback[leadNode.id] || null;
    const fallbackParts = [];
    if (leadFb) {
      fallbackParts.push('↺ 【第 ' + leadFb.retry + '/' + leadFb.max + ' 次回环修正】下游条件节点「' + (leadFb.sourceLabel || '条件判断') + '」判定未通过，理由：' + (leadFb.reason || '未达预期') + '。请结合最新反馈修正此步骤后再继续。');
    }
    if (exhaustedConds.length) {
      const exLines = exhaustedConds.map((fl) => {
        const rounds = Array.isArray(fl.history)
          ? fl.history.map((h) => '第' + h.round + '轮：' + h.reason).join('；')
          : '';
        return (fl.label || fl.from) + '（已重试 ' + fl.iterations + '/' + fl.maxIterations + ' 次仍未通过' + (rounds ? ' — ' + rounds : '') + '）';
      });
      fallbackParts.push('⚠ 回环达到最大次数上限已熔断：' + exLines.join('；') + '。请由你（Lead）审阅历次失败摘要后决定下一步。');
    }
    if (failedConds.length) {
      fallbackParts.push('⚠ 条件节点（' + failedConds.join('、') + '）自身执行失败，未擅自选择分支，已跳过中间分支直接转交给你处理；也可调用 canvas_workflow({ retryFailed: true }) 复用上游缓存并只重跑该条件节点及其下游。');
    }
    if (stoppedNodes.length) {
      fallbackParts.push('⏹ 节点（' + stoppedNodes.join('、') + '）已被用户单独终止，其下游子代理已跳过（其余并行分支已照常完成并保留缓存）；你可基于已有成果处理，或调用 canvas_workflow({ retryFailed: true }) 只重跑被终止的节点及其下游。');
    }
    if (unmatchedConds.length) {
      fallbackParts.push('⚠ 条件节点（' + unmatchedConds.join('、') + '）所有分支均未命中，已跳过中间分支直接转交给你处理。');
    }
    const fallbackNotice = fallbackParts.join(' ');
    const mergedLeadRefs = normalizeRefs((normalizeRefs(plan && plan.refs) || []).concat(normalizeRefs(leadNode.refs) || []));
    const hasDownstreamWork = remaining.some((n) => n.id !== leadNode.id);
    if (!hasDownstreamWork && leadResult === undefined) {
      // Terminal Lead: zero downstream nodes remain, so complete the run directly
      // and hand off final review/delivery to the Lead without a redundant extra turn.
      const termNow = Date.now();
      const prevLeadStat = state.nodeStats[leadNode.id];
      state.nodeStats[leadNode.id] = {
        id: leadNode.id,
        label: leadNode.label || leadNode.id,
        kind: 'lead',
        status: 'done',
        startedAt: (prevLeadStat && prevLeadStat.startedAt) || termNow,
        endedAt: termNow,
        durationMs: prevLeadStat && typeof prevLeadStat.durationMs === 'number' ? prevLeadStat.durationMs : 0,
        runs: (prevLeadStat && typeof prevLeadStat.runs === 'number' ? prevLeadStat.runs : 0) + 1,
        model: '',
        fallbackUsed: false,
        sessionContinued: false,
        childId: '',
        reason: '',
      };
      state.endedAt = termNow;
      state.done.add(leadNode.id);
      // The workflow is engine-done here, but the terminal Lead's actual answer is written by the
      // root conversation after the tool returns. Mark delivery pending until that turn ends.
      const deliveryTurn = sid ? currentTurnNumber(scope, sid) : null;
      let deliveryRoot = '';
      try {
        const sessionsSvc = resolveSessionsService(scope);
        const liveDelivery = sessionsSvc && typeof sessionsSvc.get === 'function' ? sessionsSvc.get(sid) : null;
        deliveryRoot = liveDelivery && liveDelivery.header && liveDelivery.header.cwd
          ? String(liveDelivery.header.cwd)
          : '';
      } catch (_e) {
        deliveryRoot = '';
      }
      state.delivery = {
        state: 'pending',
        leadId: leadNode.id,
        startedAt: termNow,
        ...(deliveryTurn !== null ? { turn: deliveryTurn } : {}),
        ...(deliveryRoot ? { cwd: deliveryRoot } : {}),
      };
      if (sid) touchMapLRU(deliveryBySession, sid, state.delivery, MAX_LAST_RUNS);
      snapshotLastRun(false);
      emitRunState('done', null);
      if (sid && runBySession.get(sid) === state) runBySession.delete(sid);
      saveStore();
      return {
        status: 'done',
        finalLead: {
          label: leadNode.label,
          role: leadNode.role || leadNode.label,
          needs: depsOf(leadNode).map((id) => byId.get(id).label),
          ...(mergedLeadRefs ? { refs: mergedLeadRefs } : {}),
        },
        results: state.results,
        labels: state.labels,
        failed: Object.values(state.failed),
        emptyOutputs: Object.values(state.emptyOutputs),
        decisions: Object.values(state.decisions),
        branchSkipped: branchSkippedList(),
        ...(loopMeta.length ? { loops: buildLoopProgressList() } : {}),
        ...(state.loopExhausted.length ? { loopExhausted: state.loopExhausted } : {}),
        sessions: leadSessions,
        reused,
        skipped,
        hint: (fallbackNotice ? fallbackNotice + ' ' : '')
          + '所有子代理已完成。最后一步由你（Lead 本体）按要求完成终审/汇总后直接向用户交付即可，无需再次调用 canvas_workflow。',
      };
    }
    if (leadResult === undefined) {
      const pauseNow = Date.now();
      const prevLeadStat = state.nodeStats[leadNode.id];
      state.nodeStats[leadNode.id] = {
        id: leadNode.id,
        label: leadNode.label || leadNode.id,
        kind: 'lead',
        status: 'waiting',
        startedAt: pauseNow,
        endedAt: null,
        durationMs: prevLeadStat && typeof prevLeadStat.durationMs === 'number' ? prevLeadStat.durationMs : 0,
        runs: (prevLeadStat && typeof prevLeadStat.runs === 'number' ? prevLeadStat.runs : 0) + 1,
        model: '',
        fallbackUsed: false,
        sessionContinued: false,
        childId: '',
        reason: '',
      };
      const leadFbSummary = leadFb
        ? { retry: leadFb.retry, max: leadFb.max, sourceLabel: leadFb.sourceLabel, reason: leadFb.reason }
        : null;
      state.waitingLead = {
        id: leadNode.id,
        label: leadNode.label,
        role: leadNode.role || leadNode.label,
        ...(leadFbSummary ? { loopFeedback: leadFbSummary } : {}),
      };
      emitRunState('need-lead', state.waitingLead);
      return {
        status: 'need-lead',
        node: {
          label: leadNode.label,
          role: leadNode.role || leadNode.label,
          needs: depsOf(leadNode).map((id) => byId.get(id).label),
          ...(mergedLeadRefs ? { refs: mergedLeadRefs } : {}),
          ...(leadFbSummary ? { loopFeedback: leadFbSummary } : {}),
        },
        results: state.results,
        labels: state.labels,
        failed: Object.values(state.failed),
        emptyOutputs: Object.values(state.emptyOutputs),
        decisions: Object.values(state.decisions),
        branchSkipped: branchSkippedList(),
        ...(loopMeta.length ? { loops: buildLoopProgressList() } : {}),
        ...(state.loopExhausted.length ? { loopExhausted: state.loopExhausted } : {}),
        sessions: leadSessions,
        hint: (fallbackNotice ? fallbackNotice + ' ' : '')
          + '这一步由你（Lead 本体）完成。完成后再次调用本工具，把结果放进 leadResult 继续；若需取消本次流程可传 cancel: true，若需从头重跑可传 reset: true。',
      };
    }
    const resumeNow = Date.now();
    const prevLeadStat = state.nodeStats[leadNode.id];
    const leadWaitMs = prevLeadStat && typeof prevLeadStat.startedAt === 'number'
      ? Math.max(0, resumeNow - prevLeadStat.startedAt)
      : 0;
    state.nodeStats[leadNode.id] = {
      id: leadNode.id,
      label: leadNode.label || leadNode.id,
      kind: 'lead',
      status: 'done',
      startedAt: (prevLeadStat && prevLeadStat.startedAt) || resumeNow,
      endedAt: resumeNow,
      durationMs: (prevLeadStat && typeof prevLeadStat.durationMs === 'number' ? prevLeadStat.durationMs : 0) + leadWaitMs,
      runs: prevLeadStat && typeof prevLeadStat.runs === 'number' ? prevLeadStat.runs : 1,
      model: '',
      fallbackUsed: false,
      sessionContinued: false,
      childId: '',
      reason: '',
    };
    state.waitingLead = null;
    delete state.loopFeedback[leadNode.id];
    state.results[leadNode.id] = leadResult;
    state.labels[leadNode.id] = leadNode.label;
    state.done.add(leadNode.id);
    leadResult = undefined;
    emitRunState('running', null);
  }
  } finally {
    if (parentSignal && typeof parentSignal.removeEventListener === 'function') {
      try { parentSignal.removeEventListener('abort', onParentAbort); } catch (_e) { /* ignore */ }
    }
    if (sid && activeRunBySession.get(sid) === activeRec) {
      activeRunBySession.delete(sid);
    }
  }
}

/** Subagent activation: spawnOnce / spawnNode, child turn error recovery, retries and fallback models. */
import {
  briefFor,
  buildLoopWarmPrompt,
  clipSafeSlice,
  conditionBranches,
  extractResultError,
  failed,
  formatModelLabel,
  forwardEdgesOf,
  isEmptyOutput,
  isPermissionFailure,
  isTransientFailure,
  parseConditionDecision,
  parseStrictConditionJson,
  parseStrictJsonObject,
  textOf,
} from './graph.js';
import {
  MAX_CHILD_SLOTS,
  touchMapLRU,
} from './telemetry.js';
import {
  childByNode,
  liveChild,
} from './state.js';

/** Abort-aware backoff delay for safe read-only transient retries. */
function delayWithSignal(ms, signal) {
  const wait = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  if (wait <= 0 || (signal && signal.aborted)) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (signal && typeof signal.removeEventListener === 'function') {
        try { signal.removeEventListener('abort', finish); } catch (_e) { /* ignore */ }
      }
      resolve();
    };
    const timer = setTimeout(finish, wait);
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', finish, { once: true });
    }
  });
}

async function spawnOnce(scope, plan, node, results, parent, signal, route, forcedChild, sid, failedMap, prunedSet, loopCtx, activeRec) {
  const childKey = (id) => String(sid || '') + '::' + id;
  const isCondition = node.kind === 'condition';
  const fullBrief = briefFor(plan, node, results, failedMap, prunedSet, loopCtx);
  const warmPrompt = (!isCondition && loopCtx && loopCtx.warmChildId && loopCtx.feedback)
    ? buildLoopWarmPrompt(node, loopCtx)
    : null;
  const spec = {
    provider: 'spawn',
    label: node.label + '#' + node.id,
    prompt: [{ type: 'text', text: fullBrief }],
    parent,
    signal,
    delivery: 'caller',
  };
  const agentOptions = {};
  const provider = (route && route.provider) || node.provider;
  const model = (route && route.model) || node.model;
  if (provider) agentOptions.provider = provider;
  if (model) agentOptions.model = model;
  if (node.reasoning && !(route && route.dropReasoning)) agentOptions.reasoningEffort = node.reasoning;
  if (Object.keys(agentOptions).length) spec.agentOptions = agentOptions;
  const allowSchema = !(route && route.noSchema);
  const wantsStructured = !isCondition && (Boolean(node.structured)
    || (plan.edges || []).some((e) => e.from === node.id && e.type === 'structured'));
  if (isCondition) {
    const { branches, isDefaultBinary, multiMatch } = conditionBranches(node);
    spec.agentPreset = 'minimal';
    if (allowSchema) {
      spec.outputSchema = isDefaultBinary
        ? {
            type: 'object',
            properties: {
              pass: { type: 'boolean', description: 'true to follow the Yes/Pass branch, false to follow the No/Fail branch.' },
              reason: { type: 'string', description: 'Concise one-sentence explanation for this routing decision.' },
            },
            required: ['pass', 'reason'],
            additionalProperties: false,
          }
        : {
            type: 'object',
            properties: {
              branches: {
                type: 'array',
                items: { type: 'string', enum: branches.map((b) => b.id) },
                description: multiMatch
                  ? 'All matching branch ids to execute in parallel (empty array if none match).'
                  : 'At most one best-matching branch id (empty array if none match).',
              },
              reason: { type: 'string', description: 'Concise one-sentence explanation for this routing decision.' },
            },
            required: ['branches', 'reason'],
            additionalProperties: false,
          };
    }
  } else {
    if (node.preset) spec.agentPreset = node.preset;
    if (wantsStructured && allowSchema) {
      spec.outputSchema = {
        type: 'object',
        additionalProperties: true,
        description: 'Return the result as a JSON object so downstream steps can consume it.',
      };
    }
  }

  const run = async (childId, overridePrompt) => {
    // Guard before every activation so an interrupted run can never spawn fresh/fallback zombies.
    if (signal && signal.aborted) {
      return { ok: false, empty: false, reason: 'aborted', text: '已取消', childId: '' };
    }
    const baseSpec = overridePrompt
      ? { ...spec, prompt: [{ type: 'text', text: overridePrompt }] }
      : spec;
    const withChild = childId ? { ...baseSpec, childId } : baseSpec;
    let activation;
    try {
      activation = await scope.subagents.startActivation(withChild);
    } catch (error) {
      const message = String((error && error.message) || error);
      return { ok: false, text: '启动失败：' + message, reason: 'activation-failed', errorDetail: message };
    }
    let trackedCid = '';
    try {
      const cid = activation && activation.childId ? String(activation.childId) : '';
      // If cancellation fired while `startActivation` was pending, interrupt this child
      // immediately and skip updating memory/live slots so no zombie child can escape.
      if (signal && signal.aborted) {
        if (cid && scope && scope.subagents && typeof scope.subagents.interrupt === 'function') {
          try { scope.subagents.interrupt(cid, { kind: 'user' }); } catch (_e) { /* best-effort */ }
        }
        return { ok: false, empty: false, reason: 'aborted', text: '已取消', childId: '' };
      }
      if (cid) {
        trackedCid = cid;
        touchMapLRU(liveChild, childKey(node.id), cid, MAX_CHILD_SLOTS);
        // Only overwrite the persisted memory slot when Memory is ON, so a
        // temporary keepSession=false experiment never destroys saved memory.
        if (node.keepSession) touchMapLRU(childByNode, childKey(node.id), cid, MAX_CHILD_SLOTS);
        if (activeRec && activeRec.childIds) activeRec.childIds.add(cid);
        if (activeRec && activeRec.nodeChildIds) {
          let cset = activeRec.nodeChildIds.get(node.id);
          if (!cset) { cset = new Set(); activeRec.nodeChildIds.set(node.id, cset); }
          cset.add(cid);
        }
      }
      let result;
      try {
        result = await activation.result;
      } catch (error) {
        const message = String((error && error.message) || error);
        return { ok: false, text: '运行失败：' + message, reason: 'run-failed', errorDetail: message };
      }
      const outText = textOf(result);
      let errDetail = extractResultError(result);
      let errorCode = '';
      // DSH 0.2.2 `captureLocalResult()` (`provider: 'spawn'`) never populates `diagnostic`;
      // read the child session's own last `turn/end.reason.error` via `sessionQuery` so real
      // LLM errors (e.g. UNSUPPORTED_REASONING_EFFORT, 429/502, auth) surface instead of bare `error`.
      if (failed(result) && !errDetail && cid && !(signal && signal.aborted)) {
        const turnErr = await readChildTurnError(scope, cid);
        if (turnErr) {
          errorCode = typeof turnErr.code === 'string' ? turnErr.code.trim() : '';
          const msg = typeof turnErr.message === 'string' ? turnErr.message.trim() : '';
          const statusPart = turnErr.status ? ('HTTP ' + turnErr.status + ' ') : '';
          errDetail = clipSafeSlice((errorCode ? errorCode + ': ' : '') + statusPart + msg, 400, '…').trim();
        }
      }
      // DSH 0.2.2 implements `outputSchema` via a `structured_output` tool; if a child
      // completes with valid JSON text without calling the tool, DSH rewrites
      // `completed -> error` with no `diagnostic` (and no turn/end error). Rescue strict JSON
      // verdicts/objects directly on attempt #1 instead of burning a second LLM roundtrip
      // or re-running a writable standard node.
      const isRewriteCandidate = Boolean(
        result && result.stopReason === 'error' && !errDetail && result.structured === undefined,
      );
      const rescuedDecision = (isCondition && isRewriteCandidate)
        ? parseStrictConditionJson(outText, node)
        : null;
      const rescuedStructured = (!isCondition && wantsStructured && allowSchema && isRewriteCandidate)
        ? parseStrictJsonObject(outText)
        : null;
      const rescued = Boolean(rescuedDecision || rescuedStructured);
      const finalText = rescuedStructured ? JSON.stringify(rescuedStructured) : outText;
      const outcome = {
        ok: rescued ? true : !failed(result),
        text: finalText,
        reason: rescued ? 'completed' : (result && result.stopReason),
        errorDetail: errDetail,
        errorCode,
        empty: rescued ? false : isEmptyOutput(result),
        childId: cid,
      };
      if (isCondition) {
        outcome.decision = rescuedDecision || parseConditionDecision(result, outText, node);
      }
      return outcome;
    } finally {
      if (trackedCid && activeRec && activeRec.childIds) {
        activeRec.childIds.delete(trackedCid);
      }
      if (trackedCid && activeRec && activeRec.nodeChildIds) {
        const cset = activeRec.nodeChildIds.get(node.id);
        if (cset) {
          cset.delete(trackedCid);
          if (cset.size === 0) activeRec.nodeChildIds.delete(node.id);
        }
      }
      try { await activation.dispose(); } catch (_e) { /* ignore */ }
    }
  };

  // On a controlled loop retry where the previous run of this node was healthy,
  // resume its warm child session (which already holds any Round 1 pinned/saved memory)
  // with a concise incremental correction prompt. If the prior round crashed/returned empty
  // (so `warmChildId` was intentionally dropped) or the warm session itself is refused,
  // skip `keepSession`/`memoryChildId` on this retry round and start a fresh session
  // with the full brief + rejection feedback rather than looping inside a broken context.
  let skipMemoryOnRetry = Boolean(loopCtx && !loopCtx.warmChildId);
  if (warmPrompt && loopCtx && loopCtx.warmChildId && !forcedChild) {
    const continued = await run(loopCtx.warmChildId, warmPrompt);
    if (signal && signal.aborted) return continued;
    if (continued.ok) {
      touchMapLRU(liveChild, childKey(node.id), continued.childId || loopCtx.warmChildId, MAX_CHILD_SLOTS);
      return { ...continued, warmReused: true };
    }
    if (continued.reason !== 'activation-failed') {
      return continued;
    }
    skipMemoryOnRetry = true;
    /* warm session refused: fall through to a fresh session with the full brief + feedback */
  }

  // A `session` edge means "continue the upstream node's conversation": run this
  // step inside that child session instead of starting a fresh one.
  if (forcedChild) {
    const continued = await run(forcedChild);
    if (signal && signal.aborted) return continued;
    if (continued.ok) {
      touchMapLRU(liveChild, childKey(node.id), continued.childId || forcedChild, MAX_CHILD_SLOTS);
      return { ...continued, sessionContinued: true };
    }
    if (continued.reason !== 'activation-failed') {
      return continued;
    }
    /* activation refused (e.g. cold session gone): fall through to a fresh session */
  }

  // Memory: prefer an explicitly pinned `memoryChildId` from the node dropdown,
  // then the saved memory slot (`childByNode`), then this process's live child.
  // A cold resume that the Host refuses falls through to a fresh session.
  if (node.keepSession && !skipMemoryOnRetry) {
    const pinned = typeof node.memoryChildId === 'string' ? node.memoryChildId.trim() : '';
    const saved = childByNode.get(childKey(node.id));
    const inProcess = liveChild.get(childKey(node.id));
    const previous = pinned || saved || inProcess;
    if (previous) {
      const resumed = await run(previous);
      if (signal && signal.aborted) return resumed;
      if (resumed.ok) return resumed;
      if (resumed.reason === 'activation-failed') {
        if (previous === inProcess) liveChild.delete(childKey(node.id));
        if (previous === saved) childByNode.delete(childKey(node.id));
      } else {
        return resumed;
      }
    }
  }
  const started = await run(undefined);
  if (node.keepSession && started.ok) {
    const current = childByNode.get(childKey(node.id));
    if (current) touchMapLRU(liveChild, childKey(node.id), current, MAX_CHILD_SLOTS);
  }
  return started;
}

const NO_SCHEMA_RETRY_REASONS = new Set(['', 'error', 'run-failed']);

export async function spawnNode(scope, plan, node, results, parent, signal, sid, failedMap, prunedSet, loopCtx, activeRec) {
  const primaryModel = formatModelLabel(node.provider, node.model);
  if (signal && signal.aborted) {
    return { ok: false, empty: false, reason: 'aborted', text: '已取消', childId: '', modelUsed: primaryModel, fallbackUsed: false, sessionContinued: false };
  }
  const continueFrom = forwardEdgesOf(plan.edges || [])
    .filter((e) => e.to === node.id && e.type === 'session-ref' && !(prunedSet && prunedSet.has(e.from)))
    .map((e) => liveChild.get(String(sid || '') + '::' + e.from)
      || childByNode.get(String(sid || '') + '::' + e.from))
    .find((id) => typeof id === 'string');

  // Single primary attempt (continuing upstream session if `continueFrom` is available,
  // with cold-session fallback handled inside `spawnOnce` — never double-running primary).
  const memSlotKey = String(sid || '') + '::' + node.id;
  const prevMemCid = node.keepSession ? childByNode.get(memSlotKey) : undefined;
  const prevLiveCid = liveChild.get(memSlotKey);
  let first = await spawnOnce(scope, plan, node, results, parent, signal, undefined, continueFrom || undefined, sid, failedMap, prunedSet, loopCtx, activeRec);
  if (signal && signal.aborted) return first;
  // `UNSUPPORTED_REASONING_EFFORT` is rejected by DSH's pi-ai adapter before any network call
  // or tool execution (zero side effects). Retry once using the target model's default effort.
  const isUnsupportedReasoningError = (out) => Boolean(
    out && !out.ok && (
      out.errorCode === 'UNSUPPORTED_REASONING_EFFORT'
      || (typeof out.errorDetail === 'string' && out.errorDetail.includes('UNSUPPORTED_REASONING_EFFORT'))
    ),
  );
  let droppedReasoning = false;
  if (!first.ok && node.reasoning && isUnsupportedReasoningError(first)) {
    droppedReasoning = true;
    // Restore memory/live slot if Attempt 1 created a fresh failed child so retry does not
    // resume the errored Turn-1 child and duplicate `fullBrief` into memory.
    if (first.childId) {
      if (node.keepSession && first.childId !== prevMemCid) {
        if (prevMemCid) childByNode.set(memSlotKey, prevMemCid);
        else childByNode.delete(memSlotKey);
      }
      if (first.childId !== prevLiveCid) {
        if (prevLiveCid) liveChild.set(memSlotKey, prevLiveCid);
        else liveChild.delete(memSlotKey);
      }
    }
    const defaultEffortRetry = await spawnOnce(scope, plan, node, results, parent, signal, { dropReasoning: true }, continueFrom || undefined, sid, failedMap, prunedSet, loopCtx, activeRec);
    if (signal && signal.aborted) return defaultEffortRetry;
    first = defaultEffortRetry;
  }
  // Safe single transient-error backoff retry strictly for read-only nodes (`minimal` / `condition`)
  // on post-start transient failures (429/502/503/504/timeout). Never auto-retry writable standard
  // agents (which may have side effects) or `activation-failed` (which feeds the circuit breaker).
  const isReadOnly = node.kind === 'condition' || node.preset === 'minimal';
  let transientRetried = false;
  if (!first.ok && isReadOnly && first.reason !== 'activation-failed' && first.reason !== 'aborted' && isTransientFailure(first)) {
    transientRetried = true;
    const retryDelayMs = typeof plan.__transientDelayMs === 'number' ? plan.__transientDelayMs : 600;
    await delayWithSignal(retryDelayMs, signal);
    if (signal && signal.aborted) {
      return { ok: false, empty: false, reason: 'aborted', text: '已取消', childId: first.childId || '', modelUsed: primaryModel, fallbackUsed: false, sessionContinued: false };
    }
    const transientRetry = await spawnOnce(scope, plan, node, results, parent, signal, droppedReasoning ? { dropReasoning: true } : undefined, undefined, sid, failedMap, prunedSet, loopCtx, activeRec);
    if (signal && signal.aborted) return transientRetry;
    if (transientRetry.ok || transientRetry.errorDetail || !first.errorDetail) {
      first = transientRetry;
    }
  }
  // Many models/proxies reject strict `outputSchema` (`json_schema`) with stopReason='error'.
  // Retry once without outputSchema strictly on read-only nodes (never re-run writable standard
  // agents, and never retry `max-tokens` / `refusal` / `aborted` / `activation-failed`).
  const usedSchema = node.kind === 'condition'
    || Boolean(node.structured)
    || (plan.edges || []).some((e) => e.from === node.id && e.type === 'structured');
  const firstReason = typeof first.reason === 'string' ? first.reason : '';
  if (!first.ok && !transientRetried && isReadOnly && usedSchema && NO_SCHEMA_RETRY_REASONS.has(firstReason) && !isPermissionFailure(first)) {
    const plainRetry = await spawnOnce(scope, plan, node, results, parent, signal, { noSchema: true, ...(droppedReasoning ? { dropReasoning: true } : {}) }, undefined, sid, failedMap, prunedSet, loopCtx, activeRec);
    if (signal && signal.aborted) return plainRetry;
    if (plainRetry.ok) {
      first = plainRetry;
    } else if (plainRetry.errorDetail && !first.errorDetail) {
      first = plainRetry;
    }
  }
  if (first.ok) {
    const continuedUpstream = Boolean(first.sessionContinued);
    const out = {
      ok: true,
      empty: Boolean(first.empty),
      text: continuedUpstream ? (first.text + '\n（已在上游会话中继续）') : first.text,
      childId: first.childId || (continuedUpstream ? continueFrom : '') || '',
      modelUsed: primaryModel,
      fallbackUsed: false,
      sessionContinued: continuedUpstream || Boolean(first.warmReused),
    };
    if (first.decision) out.decision = first.decision;
    return out;
  }
  if (!node.fallbackModel && !node.fallbackProvider) {
    const reason = first.reason || 'unknown';
    const detail = first.errorDetail || '';
    const modelTag = primaryModel ? ('模型 ' + primaryModel) : '默认模型';
    const suffix = detail ? (reason + ' — ' + detail) : reason;
    return {
      ok: false,
      empty: false,
      reason,
      errorDetail: detail,
      text: first.text + '\n（' + modelTag + ' 执行失败：' + suffix + '）',
      childId: first.childId || '',
      modelUsed: primaryModel,
      fallbackUsed: false,
      sessionContinued: false,
    };
  }
  const fallbackLabel = formatModelLabel(node.fallbackProvider || node.provider, node.fallbackModel || node.model);
  const fallbackChangesRoute = Boolean(
    (node.fallbackProvider && node.fallbackProvider !== node.provider)
    || (node.fallbackModel && node.fallbackModel !== node.model),
  );
  let retry = await spawnOnce(scope, plan, node, results, parent, signal, {
    provider: node.fallbackProvider,
    model: node.fallbackModel,
    dropReasoning: fallbackChangesRoute || droppedReasoning,
  }, undefined, sid, failedMap, prunedSet, loopCtx, activeRec);
  if (signal && signal.aborted) return retry;
  const retryReason = typeof retry.reason === 'string' ? retry.reason : '';
  if (!retry.ok && isReadOnly && usedSchema && NO_SCHEMA_RETRY_REASONS.has(retryReason) && !isPermissionFailure(retry)) {
    const plainFallback = await spawnOnce(scope, plan, node, results, parent, signal, {
      provider: node.fallbackProvider,
      model: node.fallbackModel,
      noSchema: true,
      dropReasoning: fallbackChangesRoute || droppedReasoning,
    }, undefined, sid, failedMap, prunedSet, loopCtx, activeRec);
    if (signal && signal.aborted) return plainFallback;
    if (plainFallback.ok || (plainFallback.errorDetail && !retry.errorDetail)) retry = plainFallback;
  }
  if (retry.ok) {
    const out = {
      ok: true,
      empty: Boolean(retry.empty),
      text: retry.text + '\n（已用备用模型重试成功）',
      childId: retry.childId || '',
      modelUsed: fallbackLabel,
      fallbackUsed: true,
      sessionContinued: Boolean(retry.warmReused),
    };
    if (retry.decision) out.decision = retry.decision;
    return out;
  }
  const reason = retry.reason || 'unknown';
  const retryDetail = retry.errorDetail || '';
  const suffix = retryDetail ? (reason + ' — ' + retryDetail) : reason;
  return {
    ok: false,
    empty: false,
    reason,
    errorDetail: retryDetail,
    text: retry.text + '\n（备用模型 ' + (fallbackLabel || '默认') + ' 重试仍失败：' + suffix + '）',
    childId: retry.childId || first.childId || '',
    modelUsed: fallbackLabel,
    fallbackUsed: true,
    sessionContinued: false,
  };
}

/**
 * Drop a generated canvas where the browser can pick it up. `workspaceFiles`
 * resolves a session's root from its header cwd, so the client reads the same
 * relative path back through the Remote.
 */
/** Resolve a Cordis service safely: prefer `scope.get(name)` and never touch direct property getters on Cordis contexts (which throw if uncommitted). */
export function resolveService(scope, name) {
  if (!scope) return null;
  if (typeof scope.get === 'function') {
    try {
      return scope.get(name) || null;
    } catch (_e) {
      return null;
    }
  }
  try {
    return scope[name] || null;
  } catch (_e) {
    return null;
  }
}

/**
 * Read the last own `turn/end.reason.error` (`LlmFailure`) of a failed child session via
 * DSH's `sessionQuery` service (optional; no hard inject). Excludes inherited parent events
 * strictly using `inheritedEventCount`.
 */
async function readChildTurnError(scope, childId) {
  const cid = childId ? String(childId).trim() : '';
  if (!cid) return null;
  const query = resolveService(scope, 'sessionQuery');
  if (!query) return null;
  try {
    if (typeof query.listEvents === 'function' && typeof query.readEvent === 'function') {
      const list = await query.listEvents(cid);
      if (Array.isArray(list)) {
        if (list.length) {
          let lastTurnEndSeq = null;
          for (let i = list.length - 1; i >= 0; i -= 1) {
            if (list[i] && list[i].type === 'turn/end') {
              lastTurnEndSeq = list[i].seq;
              break;
            }
          }
          if (lastTurnEndSeq !== null && lastTurnEndSeq !== undefined) {
            const win = await query.readEvent({ sessionId: cid, seq: lastTurnEndSeq, before: 0, after: 0 });
            const inherited = win && typeof win.inheritedEventCount === 'number' ? win.inheritedEventCount : 0;
            const target = win && win.target;
            if (target && target.type === 'turn/end' && (typeof target.seq !== 'number' || target.seq >= inherited)) {
              const reason = target.data && target.data.reason;
              if (reason && reason.kind === 'error' && reason.error) return reason.error;
            }
          }
        }
        return null;
      }
    }
    if (typeof query.readSession === 'function') {
      const snap = await query.readSession(cid);
      if (!snap || !Array.isArray(snap.events)) return null;
      const inherited = typeof snap.inheritedEventCount === 'number' ? snap.inheritedEventCount : 0;
      const own = snap.events.slice(inherited);
      for (let i = own.length - 1; i >= 0; i -= 1) {
        const ev = own[i];
        if (ev && ev.type === 'turn/end') {
          const reason = ev.data && ev.data.reason;
          return (reason && reason.kind === 'error' && reason.error) ? reason.error : null;
        }
      }
    }
  } catch (_e) {
    /* best-effort diagnostic lookup */
  }
  return null;
}

export function resolveSessionsService(scope) {
  return resolveService(scope, 'sessions');
}

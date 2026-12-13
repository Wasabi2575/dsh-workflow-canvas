/**
 * Host half of the workflow-canvas bundle.
 *
 * The browser canvas owns editing. This half executes the canvas plan:
 *   - `canvas-sync` publishes the plan for its Session (client → Host);
 *   - the `canvas_workflow` tool runs the DAG in parallel waves. Subagent nodes
 *     are spawned through `ctx.subagents` (per-node model, reasoning effort and
 *     preset all work); a Lead node pauses the run and hands control back to the
 *     conversation, which resumes it with `leadResult`.
 *
 * Extra behavior, all optional per node:
 *   - `keepSession` re-uses the node's previous child session (memory);
 *   - `fallbackModel` retries a failed node once on another model;
 *   - plans survive a Host restart through a JSON file in the profile.
 *
 * Everything is defensive: a missing service disables one piece instead of
 * failing the plugin load.
 */
import {
  readFileSync,
} from 'node:fs';
import {
  fileURLToPath,
} from 'node:url';
import {
  analyzeCanvasWarnings,
  applyCommentPatch,
  applyPatch,
  briefFor,
  clipSafeSlice,
  clipUpstreamOutput,
  downstreamLabels,
  extractJsonObjects,
  isPermissionFailure,
  isTransientFailure,
  loopMemberIds,
  normalizeBranches,
  normalizeCanvas,
  normalizeComments,
  normalizeMaxIterations,
  normalizeRefs,
  orderNodes,
  parseConditionDecision,
  parsePayload,
  parseStrictConditionJson,
  parseStrictJsonObject,
  reconcilePausedLeadState,
  upstreamOf,
  validateLoopEdges,
  withoutEntry,
} from './lib/graph.js';
import {
  buildRunSummarySnapshot,
  cleanupStaleCanvasFiles,
  MAX_STORED_SESSIONS,
  pruneMapLRU,
  safeSessionFileBase,
  touchMapLRU,
  writeFileAtomic,
} from './lib/telemetry.js';
import {
  activeRunBySession,
  canvasBySession,
  deliveryBySession,
  runBySession,
} from './lib/state.js';
import {
  bindProfileContext,
  emitRunStateFor,
  loadStore,
  readRunStatePayload,
  publishRunState,
  saveStore,
} from './lib/store.js';
import {
  resolveService,
} from './lib/spawn.js';
import {
  abortSessionNode,
  abortSessionRun,
  executePlan,
  runPlan,
} from './lib/executor.js';
import {
  buildActiveCanvasContext,
  handleCanvasPreset,
  inspectPlan,
  sessionIdFromContext,
  syncPresetsCatalog,
} from './lib/context.js';
import {
  registerCanvasTools,
} from './lib/tools.js';
import {
  recoverPendingDeliveryForSession,
  finalizeDelivery,
  recoverDeliveries,
} from './lib/delivery.js';

/** Agent-facing guide, shipped as a skill so any agent can load it on demand. */
const SKILL_NAME = 'workflow-canvas';

const SKILL_DESCRIPTION = 'Workflow canvas (画布/工作流/预设/条件分支/回环/注释): inspect, switch presets, toggle, draw, edit, annotate, run or cancel a DSH subagent graph. Load before using canvas_inspect, canvas_preset, canvas_generate, canvas_patch or canvas_workflow.';

function skillPath() {
  try {
    return fileURLToPath(new URL('./skills/workflow-canvas/SKILL.md', import.meta.url));
  } catch (_e) {
    return undefined;
  }
}

function readSkillGuide() {
  try {
    const location = skillPath();
    if (!location) return fallbackGuide();
    const raw = readFileSync(location, 'utf8');
    const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(raw);
    return match ? raw.slice(match[0].length).trim() : raw.trim();
  } catch (_e) {
    return fallbackGuide();
  }
}

function fallbackGuide() {
  return '# Workflow canvas\n\nThe bundled guide could not be read from this installation.';
}

export function apply(ctx) {
  bindProfileContext(ctx);
  const storeLoaded = loadStore();
  // Terminal-Lead delivery: the workflow is engine-done at hand-off, but its answer is written
  // by the root conversation afterwards. Reconcile the real `turn/end` outcome when that root
  // Agent goes idle, and recover markers persisted before a Host restart.
  ctx.inject(['sessions'], (scope) => {
    try {
      // The profile context can become resolvable only after services mount; retry once.
      if (!storeLoaded) loadStore();
      if (typeof scope.on === 'function') {
        scope.effect(() => scope.on('agent/status', (payload) => {
          try {
            if (!payload || payload.status !== 'idle') return;
            const sid = payload.agent && payload.agent.id !== undefined ? String(payload.agent.id) : '';
            if (!sid) return;
            if (deliveryBySession.has(sid)) {
              Promise.resolve(finalizeDelivery(scope, sid, { fromIdle: true })).catch(() => {});
              return;
            }
            // HMR/restart can drop the in-memory marker while `.run.json` still says pending.
            Promise.resolve(recoverPendingDeliveryForSession(scope, sid)).catch(() => {});
          } catch (_e) { /* best-effort delivery reconciliation */ }
        }), 'workflow-canvas: delivery finalizer');
      }
      const attemptRecovery = (attempt) => {
        Promise.resolve(recoverDeliveries(scope, { force: attempt >= 4 }))
          .catch(() => {})
          .finally(() => {
            if (deliveryBySession.size && attempt < 4 && typeof setTimeout === 'function') {
              setTimeout(() => attemptRecovery(attempt + 1), 1000);
            }
          });
      };
      attemptRecovery(0);
    } catch (_e) {
      /* delivery reconciliation unavailable */
    }
  });
  ctx.inject(['systemPrompt'], (promptCtx) => {
    try {
      if (promptCtx.systemPrompt && typeof promptCtx.systemPrompt.context === 'function') {
        promptCtx.effect(() => promptCtx.systemPrompt.context({
          name: 'app:workflow-canvas-active',
          order: 950,
          text: (assembleCtx) => buildActiveCanvasContext(sessionIdFromContext(assembleCtx)),
        }), 'workflow-canvas: active context');
      }
    } catch (_e) {
      /* systemPrompt service unavailable */
    }
  });
  ctx.inject(['skills'], (scope) => {
      try {
        scope.effect(() => scope.skills.registerProvider(() => ({
          name: 'dsh-workflow-canvas',
          async list() {
            return {
              candidates: [{
                name: SKILL_NAME,
                description: SKILL_DESCRIPTION,
                invocation: { modelInvocable: true, userInvocable: true },
                provider: 'dsh-workflow-canvas',
                source: 'bundled',
                rank: 0,
                locator: 'dsh-workflow-canvas/skills/workflow-canvas/SKILL.md',
              }],
              complete: true,
            };
          },
          async get(candidate) {
            const { rank, locator, ...summary } = candidate;
            void rank;
            void locator;
            return { ...summary, content: readSkillGuide() };
          },
        })), 'workflow-canvas: skill');
      } catch (_e) {
        /* skill registry unavailable */
      }
    });
  try {
    ctx.inject(['commands'], (scope) => {
      try {
        // Resolve un-injected services (e.g. `sessions`, `subagents`, `agents`) safely across
        // both the child command scope (for mocks) and root `ctx` (for DSH Cordis).
        const cmdServices = { get: (k) => resolveService(scope, k) || resolveService(ctx, k) };
        scope.effect(() => scope.commands.register({
          name: 'canvas-sync',
          description: 'Publish the workflow canvas plan for this session.',
          recordInput: false,
          handler: ({ agent, rawInput }) => {
            try {
              const id = agent && agent.id !== undefined ? String(agent.id) : '';
              if (!id) return { kind: 'error', text: 'no session' };
              const prev = canvasBySession.get(id);
              // A restart loses the in-memory delivery marker; the published `.run.json` still
              // carries it, so preserve and reconcile it instead of overwriting it with idle.
              let pendingDelivery = deliveryBySession.get(id) || null;
              if (!pendingDelivery) {
                try {
                  const snapshot = readRunStatePayload(cmdServices, id);
                  if (snapshot && snapshot.delivery && snapshot.delivery.state === 'pending') {
                    pendingDelivery = snapshot.delivery;
                  }
                } catch (_e) {
                  pendingDelivery = null;
                }
              }
              const next = parsePayload(rawInput);
              if (next && next.presets && typeof next.presets === 'object' && !Array.isArray(next.presets)) {
                syncPresetsCatalog(next.presets);
                delete next.presets;
              }
              if (next && next.comments !== undefined) {
                const normCm = normalizeComments(next.comments);
                if (normCm.length) next.comments = normCm;
                else delete next.comments;
              }
              touchMapLRU(canvasBySession, id, next, MAX_STORED_SESSIONS);
              const curRun = runBySession.get(id);
              const presetSwitched = Boolean(prev && prev.presetName && next && next.presetName && prev.presetName !== next.presetName);
              const sameActivePlan = Boolean(
                !presetSwitched
                && prev && prev.enabled === true && next && next.enabled === true && !next.error
                && prev.plan && next.plan && JSON.stringify(prev.plan) === JSON.stringify(next.plan),
              );
              let pausedPreserved = false;
              if (!activeRunBySession.has(id) && curRun && curRun.waitingLead) {
                if (sameActivePlan) {
                  pausedPreserved = true;
                } else {
                  const rec = reconcilePausedLeadState(
                    curRun.effectivePlan || (prev && prev.plan),
                    next,
                    curRun,
                    {
                      prevPresetName: prev && prev.presetName,
                      nextPresetName: next && next.presetName,
                      prevRawTask: prev && prev.plan ? prev.plan.task : '',
                    },
                  );
                  if (rec.preserved) {
                    runBySession.set(id, rec.state);
                    emitRunStateFor(cmdServices, id, rec.state, 'need-lead', rec.state.waitingLead);
                    pausedPreserved = true;
                  }
                }
              }
              if (!activeRunBySession.has(id) && !pausedPreserved && !pendingDelivery) {
                runBySession.delete(id);
                publishRunState(cmdServices, id, { status: 'idle', decisions: {}, pruned: [], blockedEdges: [], waitingLead: null });
              }
              saveStore();
              if (pendingDelivery) {
                Promise.resolve()
                  .then(() => recoverPendingDeliveryForSession(cmdServices, id))
                  .catch(() => {});
              }
              return { kind: 'success', text: pausedPreserved ? 'canvas synced (paused lead preserved)' : 'canvas synced' };
            } catch (error) {
              return { kind: 'error', text: String((error && error.message) || error) };
            }
          },
        }), 'workflow-canvas: sync command');
        scope.effect(() => scope.commands.register({
          name: 'canvas-stop',
          description: 'Stop the running/paused workflow canvas for this session, or a single running node when passed a nodeId.',
          recordInput: false,
          handler: ({ agent, rawInput }) => {
            try {
              const id = agent && agent.id !== undefined ? String(agent.id) : '';
              if (!id) return { kind: 'error', text: 'no session' };
              const targetNodeId = typeof rawInput === 'string' ? rawInput.trim() : '';
              if (targetNodeId) {
                const res = abortSessionNode(cmdServices, id, targetNodeId);
                return { kind: 'success', text: res.stopped ? ('node stopped: ' + targetNodeId) : ('node not running: ' + targetNodeId) };
              }
              abortSessionRun(cmdServices, id, agent);
              return { kind: 'success', text: 'workflow stopped' };
            } catch (error) {
              return { kind: 'error', text: String((error && error.message) || error) };
            }
          },
        }), 'workflow-canvas: stop command');
      } catch (_e) {
        /* command registry unavailable */
      }
    });

    registerCanvasTools(ctx);
  } catch (_e) {
    /* never fail the plugin load because of the bridge */
  }
}

export {
  orderNodes,
  upstreamOf,
  downstreamLabels,
  parsePayload,
  clipUpstreamOutput,
  briefFor,
  normalizeBranches,
  normalizeRefs,
  normalizeComments,
  applyCommentPatch,
  normalizeMaxIterations,
  loopMemberIds,
  validateLoopEdges,
  extractJsonObjects,
  parseStrictJsonObject,
  parseStrictConditionJson,
  parseConditionDecision,
  clipSafeSlice,
  withoutEntry,
  analyzeCanvasWarnings,
  normalizeCanvas,
  applyPatch,
  reconcilePausedLeadState,
  inspectPlan,
  syncPresetsCatalog,
  handleCanvasPreset,
  sessionIdFromContext,
  buildActiveCanvasContext,
  isPermissionFailure,
  isTransientFailure,
  safeSessionFileBase,
  writeFileAtomic,
  pruneMapLRU,
  touchMapLRU,
  cleanupStaleCanvasFiles,
  buildRunSummarySnapshot,
  abortSessionRun,
  abortSessionNode,
  runPlan,
  executePlan,
};

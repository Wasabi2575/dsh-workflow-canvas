/** The five `canvas_*` tool registrations (called from `apply` inside its try/catch). */
import {
  analyzeCanvasWarnings,
  applyCommentPatch,
  applyPatch,
  DEFAULT_LOOP_ITERATIONS,
  failed,
  normalizeCanvas,
  normalizeMaxIterations,
  normalizeRefs,
  reconcilePausedLeadState,
  withoutEntry,
} from './graph.js';
import {
  MAX_STORED_SESSIONS,
  touchMapLRU,
} from './telemetry.js';
import {
  activeRunBySession,
  canvasBySession,
  deliveryBySession,
  lastRunBySession,
  runBySession,
} from './state.js';
import {
  emitRunStateFor,
  publishCanvas,
  publishRunState,
  readRunStatePayload,
  saveStore,
} from './store.js';
import {
  runPlan,
} from './executor.js';
import {
  handleCanvasPreset,
  inspectPlan,
} from './context.js';

/** A terminal-Lead delivery is still being written by the root conversation. */
function hasPendingDelivery(scope, sid) {
  if (deliveryBySession.has(sid)) return true;
  try {
    const snapshot = readRunStatePayload(scope, sid);
    return Boolean(snapshot && snapshot.delivery && snapshot.delivery.state === 'pending');
  } catch (_e) {
    return false;
  }
}

export function registerCanvasTools(ctx) {
    ctx.inject(['tools', 'subagents', 'sessions'], (scope) => {
      try {
        scope.effect(() => scope.tools.register({
          name: 'canvas_generate',
          description: 'Replace canvas with a node/edge/comment sketch (auto-creates entry id="lead"; load `workflow-canvas` skill for full fields).',
          parameters: {
            type: 'object',
            properties: {
              task: { type: 'string' },
              refs: { type: 'array', items: { type: 'string' } },
              nodes: {
                type: 'array',
                description: 'Non-entry nodes: {id, kind:"agent|lead|condition", label, role, model?, preset?, branches?, refs?, ...}.',
                items: { type: 'object' },
              },
              edges: {
                type: 'array',
                description: '{from, to, type?:"prompt|structured|session-ref", branch?, loop?, maxIterations?}.',
                items: { type: 'object' },
              },
              comments: {
                type: 'array',
                description: 'Frames/notes: {id?, title, body?, color?, fontSize?, nodeIds?}.',
                items: { type: 'object' },
              },
            },
            required: ['nodes'],
          },
          output: {
            schema: {
              type: 'object',
              properties: {
                canvas: { type: 'object' },
                delivered: { type: 'boolean' },
                warnings: { type: 'array', items: { type: 'string' } },
                error: { type: 'string' },
              },
            },
            render: (_args, value) => {
              const v = value || {};
              if (typeof v.error === 'string') return [{ type: 'text', text: v.error }];
              const canvas = v.canvas || {};
              const nodes = Array.isArray(canvas.nodes) ? canvas.nodes : [];
              const edges = Array.isArray(canvas.edges) ? canvas.edges : [];
              const comments = Array.isArray(canvas.comments) ? canvas.comments : [];
              const lines = nodes.map((n) => '- [' + n.id + '] '
                + (n.kind === 'lead' ? '〔Lead〕' : (n.kind === 'condition' ? '〔条件〕' : ''))
                + n.label
                + (n.role ? '：' + n.role : ''));
              const warnBlock = Array.isArray(v.warnings) && v.warnings.length
                ? '\n\n⚠ 结构提示：\n' + v.warnings.map((w) => '- ' + w).join('\n')
                : '';
              return [{
                type: 'text',
                text: '已生成画布：' + nodes.length + ' 个节点、' + edges.length + ' 条连线'
                  + (comments.length ? ('、' + comments.length + ' 条注释') : '') + '\n'
                  + lines.join('\n')
                  + warnBlock
                  + (v.delivered
                    ? '\n\n画布已经自动同步到右侧画布，直接看即可（若没出现，点画布上的「⊡ 全览」）。'
                    : '\n\n**下一步**：点画布右上角「⋯ → ⇩ 导入」，它会把这段画布数据装进当前画布。')
                  + '\n```json canvas\n'
                  + JSON.stringify(canvas) + '\n```',
              }];
            },
          },
          execute: (args, exec) => {
            try {
              const agent = exec && exec.agent;
              const sid = agent && agent.id !== undefined ? String(agent.id) : '';
              if (sid && activeRunBySession.has(sid)) {
                return { error: '当前会话有工作流正在运行中，请等待完成或先终止后再重新生成画布。' };
              }
              const result = normalizeCanvas(args || {});
              if (result.error) return { error: result.error };
              const warnings = Array.isArray(result.warnings) ? result.warnings : [];
              const previous = sid ? canvasBySession.get(sid) : undefined;
              const nextEnabled = previous ? Boolean(previous.enabled) : true;
              const canvas = {
                nodes: result.nodes,
                edges: result.edges,
                ...(Array.isArray(result.comments) && result.comments.length ? { comments: result.comments } : null),
                enabled: nextEnabled,
              };
              const delivered = sid ? publishCanvas(scope, sid, canvas) : false;
              if (sid) {
                const entryNode = canvas.nodes.find((n) => n && n.id === 'lead');
                const planObj = {
                  task: String(result.task || (args && args.task) || ''),
                  nodes: withoutEntry(canvas.nodes),
                  edges: canvas.edges,
                };
                const entryRefs = normalizeRefs(entryNode && entryNode.refs);
                if (entryRefs) planObj.refs = entryRefs;
                touchMapLRU(canvasBySession, sid, {
                  enabled: nextEnabled,
                  plan: planObj,
                  ...(Array.isArray(result.comments) && result.comments.length ? { comments: result.comments } : null),
                }, MAX_STORED_SESSIONS);
                runBySession.delete(sid);
                lastRunBySession.delete(sid);
                // Do not wipe a terminal-Lead delivery that the root conversation is still writing.
                if (!hasPendingDelivery(scope, sid)) {
                  publishRunState(scope, sid, { status: 'idle', decisions: {}, pruned: [], blockedEdges: [], waitingLead: null });
                }
                saveStore();
              }
              return { canvas, delivered, warnings };
            } catch (error) {
              return { error: String((error && error.message) || error) };
            }
          },
        }), 'workflow-canvas: generate tool');
      } catch (_e) {
        /* tool registry unavailable */
      }
    });

    ctx.inject(['tools', 'subagents', 'sessions'], (scope) => {
      try {
        scope.effect(() => scope.tools.register({
          name: 'canvas_patch',
          description: 'Edit canvas in place (keeps layout). Prefer over canvas_generate; call canvas_inspect first if ids unknown.',
          parameters: {
            type: 'object',
            properties: {
              task: { type: 'string' },
              refs: { type: 'array', items: { type: 'string' } },
              nodes: { type: 'array', items: { type: 'object' } },
              removeNodes: { type: 'array', items: { type: 'string' } },
              edges: { type: 'array', items: { type: 'object' } },
              removeEdges: { type: 'array', items: { type: 'object' } },
              comments: { type: 'array', items: { type: 'object' } },
              removeComments: { type: 'array', items: { type: 'string' } },
            },
          },
          output: {
            schema: {
              type: 'object',
              properties: {
                delivered: { type: 'boolean' },
                summary: { type: 'string' },
                preservedPausedLead: { type: 'boolean' },
                resetPausedLead: { type: 'boolean' },
                warnings: { type: 'array', items: { type: 'string' } },
                error: { type: 'string' },
              },
            },
            render: (_a, value) => {
              const v = value || {};
              if (typeof v.error === 'string') return [{ type: 'text', text: v.error }];
              const warnBlock = Array.isArray(v.warnings) && v.warnings.length
                ? '\n⚠ 结构提示：\n' + v.warnings.map((w) => '- ' + w).join('\n')
                : '';
              const pauseNote = v.preservedPausedLead
                ? '（已保留 Lead 暂停进度，继续执行时按新下游生效）'
                : (v.resetPausedLead ? '（改动影响了已完成上游、总任务/全局参考或待拍板 Lead，已重置暂停进度，请去掉 leadResult 重新调用 canvas_workflow 执行）' : '');
              return [{ type: 'text', text: v.summary + (v.delivered ? '（画布已就地更新）' : '（画布不可达，未应用）') + pauseNote + warnBlock }];
            },
          },
          execute: (args, exec) => {
            try {
              const agent = exec && exec.agent;
              const sid = agent && agent.id !== undefined ? String(agent.id) : '';
              const payload = sid ? canvasBySession.get(sid) : undefined;
              if (!payload || !payload.plan) return { error: '当前会话还没有画布数据，先用「启用」同步一次。' };
              const patched = applyPatch(payload.plan, args);
              const nextPlan = patched.plan;
              const planChanged = patched.touched.length > 0 || patched.removed.length > 0
                || patched.taskPatched || patched.refsPatched
                || (Array.isArray(args && args.edges) && args.edges.length > 0)
                || (Array.isArray(args && args.removeEdges) && args.removeEdges.length > 0);
              if (planChanged && sid && activeRunBySession.has(sid)) {
                return { error: '当前会话有工作流正在运行中，请等待完成或先终止后再修改画布结构。' };
              }
              const validNodeIds = new Set(['lead', ...nextPlan.nodes.map((n) => n.id)]);
              const cmPatched = applyCommentPatch(payload.comments, args, validNodeIds);
              const nextSessionRec = {
                enabled: payload.enabled,
                ...(typeof payload.presetName === 'string' && payload.presetName ? { presetName: payload.presetName } : null),
                plan: nextPlan,
                ...(cmPatched.comments.length ? { comments: cmPatched.comments } : null),
              };
              touchMapLRU(canvasBySession, sid, nextSessionRec, MAX_STORED_SESSIONS);
              let preservedPausedLead = false;
              let resetPausedLead = false;
              if (planChanged && !activeRunBySession.has(sid)) {
                const curRun = runBySession.get(sid);
                const wasPausedLead = Boolean(curRun && curRun.waitingLead);
                if (wasPausedLead) {
                  const rec = reconcilePausedLeadState(
                    curRun.effectivePlan || payload.plan,
                    nextSessionRec,
                    curRun,
                    {
                      prevPresetName: payload.presetName,
                      nextPresetName: nextSessionRec.presetName,
                      prevRawTask: payload.plan ? payload.plan.task : '',
                    },
                  );
                  if (rec.preserved) {
                    runBySession.set(sid, rec.state);
                    emitRunStateFor(scope, sid, rec.state, 'need-lead', rec.state.waitingLead);
                    preservedPausedLead = true;
                  }
                }
                if (!preservedPausedLead) {
                  if (wasPausedLead) resetPausedLead = true;
                  runBySession.delete(sid);
                  // The canvas may be edited while the terminal Lead is still being delivered;
                  // keep its marker so the idle finalizer can record the real outcome.
                  if (!hasPendingDelivery(scope, sid)) {
                    publishRunState(scope, sid, { status: 'idle', decisions: {}, pruned: [], blockedEdges: [], waitingLead: null });
                  }
                }
              }
              saveStore();
              const patchDoc = {
                mode: 'merge',
                nodes: nextPlan.nodes,
                edges: nextPlan.edges,
                removeNodes: patched.removed,
                removeEdges: patched.removeEdges,
                ...(!planChanged || preservedPausedLead ? { preserveRunStatus: true } : null),
              };
              if (patched.taskPatched) patchDoc.task = nextPlan.task;
              if (patched.refsPatched) patchDoc.refs = nextPlan.refs || [];
              if (cmPatched.patchItems.length) patchDoc.comments = cmPatched.patchItems;
              if (cmPatched.removed.length) patchDoc.removeComments = cmPatched.removed;
              const delivered = publishCanvas(scope, sid, patchDoc);
              const warnings = [
                ...(Array.isArray(patched.warnings) ? patched.warnings : []),
                ...(Array.isArray(cmPatched.warnings) ? cmPatched.warnings : []),
                ...analyzeCanvasWarnings(nextPlan.nodes, nextPlan.edges),
              ];
              const summary = '已更新 ' + patched.touched.length + ' 个节点'
                + (patched.taskPatched ? '、已更新总任务' : '')
                + '、删除 ' + patched.removed.length + ' 个、连线 ' + nextPlan.edges.length + ' 条'
                + (cmPatched.touched.length ? ('、更新注释 ' + cmPatched.touched.length + ' 条') : '')
                + (cmPatched.removed.length ? ('、删除注释 ' + cmPatched.removed.length + ' 条') : '');
              return {
                delivered,
                summary,
                ...(preservedPausedLead ? { preservedPausedLead: true } : null),
                ...(resetPausedLead ? { resetPausedLead: true } : null),
                warnings,
              };
            } catch (error) {
              return { error: String((error && error.message) || error) };
            }
          },
        }), 'workflow-canvas: patch tool');
      } catch (_e) {
        /* tool registry unavailable */
      }
    });

    ctx.inject(['tools'], (scope) => {
      try {
        scope.effect(() => scope.tools.register({
          name: 'canvas_inspect',
          description: 'Read current session canvas (enabled, preset, task, nodes, links, comments, paused).',
          parameters: {
            type: 'object',
            properties: {},
            additionalProperties: false,
          },
          output: {
            schema: {
              type: 'object',
              properties: {
                hasCanvas: { type: 'boolean' },
                enabled: { type: 'boolean' },
                presetName: { type: 'string' },
                task: { type: 'string' },
                refs: { type: 'array', items: { type: 'string' } },
                nodes: { type: 'array' },
                edges: { type: 'array' },
                comments: { type: 'array' },
                warnings: { type: 'array', items: { type: 'string' } },
                paused: { type: 'boolean' },
                error: { type: 'string' },
              },
            },
            render: (_args, value) => {
              const v = value || {};
              if (!v.hasCanvas) {
                return [{ type: 'text', text: '当前会话尚未同步画布。请让用户在右侧 Workflow 画布点「启用」或「同步」，或直接用 canvas_generate 生成新画布。' }];
              }
              const head = [
                '画布状态：' + (v.enabled ? '● 已启用' : '○ 已禁用')
                  + (v.presetName ? '（预设：' + v.presetName + '）' : '')
                  + (v.paused ? '（当前暂停在 Lead 步骤）' : ''),
                '总任务：' + (v.task || '（未填写，运行时可通过 task 参数指定）'),
              ];
              if (Array.isArray(v.refs) && v.refs.length) {
                head.push('全局参考：' + v.refs.join('；'));
              }
              if (v.error) head.push('校验错误：' + v.error);
              const warnBlock = Array.isArray(v.warnings) && v.warnings.length
                ? '\n\n⚠ 结构提示：\n' + v.warnings.map((w) => '- ' + w).join('\n')
                : '';
              const nodeLines = (v.nodes || []).map((n) => {
                const flags = [];
                if (n.kind === 'lead') flags.push('Lead');
                if (n.kind === 'condition') {
                  flags.push('条件' + (Array.isArray(n.branches) && n.branches.length >= 2
                    ? ':' + n.branches.map((b) => b.label || b.id).join('/')
                    : ''));
                  if (n.multiMatch) flags.push('多选');
                }
                if (Array.isArray(n.refs) && n.refs.length) flags.push('参考×' + n.refs.length);
                if (n.model) flags.push(n.model);
                if (n.reasoning) flags.push('reasoning=' + n.reasoning);
                if (n.preset === 'minimal') flags.push('minimal');
                if (n.keepSession) flags.push('记忆');
                if (n.fallbackModel) flags.push('备用=' + n.fallbackModel);
                return '- [' + n.id + '] ' + n.label
                  + (flags.length ? ' (' + flags.join(', ') + ')' : '')
                  + (n.role ? '：' + n.role : '');
              });
              const edgeLines = (v.edges || []).map((e) => '- ' + e.from
                + ' --(' + e.type + (e.branch ? ':' + e.branch : '')
                + (e.loop ? ', ↺ loop ×' + normalizeMaxIterations(e.maxIterations) : '')
                + ')--> ' + e.to);
              const commentLines = Array.isArray(v.comments) && v.comments.length
                ? v.comments.map((cm) => {
                  const meta = [cm.color || 'gray'];
                  if (Array.isArray(cm.nodeIds) && cm.nodeIds.length) meta.push('包裹: ' + cm.nodeIds.join(', '));
                  else meta.push('独立便签');
                  return '- [' + cm.id + '] ' + (cm.title || '（无标题）') + ' (' + meta.join(', ') + ')'
                    + (cm.body ? '：' + cm.body : '');
                })
                : [];
              return [{
                type: 'text',
                text: head.join('\n')
                  + warnBlock
                  + '\n\n节点（' + nodeLines.length + '）：\n' + (nodeLines.join('\n') || '（无）')
                  + '\n\n连线（' + edgeLines.length + '）：\n' + (edgeLines.join('\n') || '（无）')
                  + (commentLines.length ? ('\n\n注释（' + commentLines.length + '）：\n' + commentLines.join('\n')) : ''),
              }];
            },
          },
          execute: (_args, exec) => {
            const agent = exec && exec.agent;
            const sid = agent && agent.id !== undefined ? String(agent.id) : '';
            return inspectPlan(sid);
          },
        }), 'workflow-canvas: inspect tool');
      } catch (_e) {
        /* tool registry unavailable */
      }
    });

    ctx.inject(['tools', 'sessions'], (scope) => {
      try {
        scope.effect(() => scope.tools.register({
          name: 'canvas_preset',
          description: 'List/apply presets or templates, or toggle canvas ON/OFF (works while disabled).',
          parameters: {
            type: 'object',
            properties: {
              action: { type: 'string', enum: ['list', 'apply', 'toggle'] },
              name: { type: 'string', description: 'Preset/template (apply).' },
              enabled: { type: 'boolean', description: 'ON/OFF state (toggle/apply).' },
              task: { type: 'string', description: 'Task override (apply).' },
            },
            required: ['action'],
          },
          output: {
            schema: {
              type: 'object',
              properties: {
                action: { type: 'string' },
                current: { type: 'object' },
                userPresets: { type: 'array' },
                builtinTemplates: { type: 'array' },
                name: { type: 'string' },
                source: { type: 'string' },
                enabled: { type: 'boolean' },
                delivered: { type: 'boolean' },
                presetName: { type: 'string' },
                nodeCount: { type: 'number' },
                edgeCount: { type: 'number' },
                warnings: { type: 'array', items: { type: 'string' } },
                error: { type: 'string' },
              },
            },
            render: (_args, value) => {
              const v = value || {};
              if (typeof v.error === 'string') return [{ type: 'text', text: v.error }];
              if (v.action === 'list') {
                const cur = v.current || {};
                const curLine = cur.hasCanvas
                  ? ((cur.enabled ? '● 已启用' : '○ 已禁用')
                    + (cur.presetName ? ' · 预设「' + cur.presetName + '」' : '')
                    + ' · ' + (cur.nodeCount || 0) + ' 节点'
                    + (cur.preview ? '（' + cur.preview + '）' : '')
                    + (cur.running ? ' [运行中]' : (cur.paused ? ' [待拍板]' : '')))
                  : '当前会话尚未同步画布';
                const uList = Array.isArray(v.userPresets) && v.userPresets.length
                  ? v.userPresets.map((p) => '- ' + p.name + '（' + p.nodeCount + ' 节点' + (p.preview ? '：' + p.preview : '') + '）').join('\n')
                  : '（暂无已同步的用户预设；在右侧画布保存预设并同步一次后即可跨会话列出）';
                const bList = Array.isArray(v.builtinTemplates)
                  ? v.builtinTemplates.map((t) => '- [' + t.id + '] ' + t.name + '（' + t.nodeCount + ' 节点）').join('\n')
                  : '';
                return [{
                  type: 'text',
                  text: '当前画布：' + curLine
                    + '\n\n用户预设（' + ((v.userPresets && v.userPresets.length) || 0) + '）：\n' + uList
                    + '\n\n内置示例模板（' + ((v.builtinTemplates && v.builtinTemplates.length) || 0) + '）：\n' + bList,
                }];
              }
              if (v.action === 'toggle') {
                return [{
                  type: 'text',
                  text: (v.enabled ? '已启用当前会话画布' : '已禁用当前会话画布')
                    + (v.presetName ? '（预设：' + v.presetName + '）' : '')
                    + (v.delivered ? '（右侧画布已同步）' : '（已更新后端状态）'),
                }];
              }
              const warnBlock = Array.isArray(v.warnings) && v.warnings.length
                ? '\n⚠ 结构提示：\n' + v.warnings.map((w) => '- ' + w).join('\n')
                : '';
              return [{
                type: 'text',
                text: '已切换到' + (v.source === 'builtin' ? '内置模板' : '用户预设')
                  + '「' + v.name + '」（' + v.nodeCount + ' 个节点、' + v.edgeCount + ' 条连线，状态：'
                  + (v.enabled ? '● 已启用' : '○ 已禁用') + '）'
                  + (v.delivered ? '，右侧画布已自动更新。' : '。')
                  + warnBlock,
              }];
            },
          },
          execute: (args, exec) => {
            const agent = exec && exec.agent;
            const sid = agent && agent.id !== undefined ? String(agent.id) : '';
            return handleCanvasPreset(scope, sid, args || {});
          },
        }), 'workflow-canvas: preset tool');
      } catch (_e) {
        /* tool registry unavailable */
      }
    });

    ctx.inject(['tools', 'subagents', 'sessions'], (scope) => {
      try {
        scope.effect(() => scope.tools.register({
          name: 'canvas_workflow',
          description: 'Run, resume (leadResult), retry, or cancel the enabled workflow canvas.',
          parameters: {
            type: 'object',
            properties: {
              leadResult: { type: 'string', description: 'Resume paused Lead.' },
              task: { type: 'string', description: 'Override entry task.' },
              cancel: { type: 'boolean' },
              reset: { type: 'boolean' },
              retryFailed: { type: 'boolean', description: 'Reuse ok cache; re-run failed/stopped.' },
              fromNodes: { type: 'array', items: { type: 'string' } },
              clearMemory: { type: 'boolean' },
              maxParallel: { type: 'integer', minimum: 1, maximum: 8 },
            },
            additionalProperties: false,
          },
          output: {
            schema: {
              type: 'object',
              properties: {
                status: { type: 'string' },
                wasRunning: { type: 'boolean' },
                wasWaiting: { type: 'boolean' },
                node: { type: 'object' },
                finalLead: { type: 'object' },
                results: { type: 'object' },
                labels: { type: 'object' },
                failed: { type: 'array' },
                emptyOutputs: { type: 'array' },
                decisions: { type: 'array' },
                branchSkipped: { type: 'array' },
                loops: { type: 'array' },
                loopExhausted: { type: 'array' },
                sessions: { type: 'array' },
                reused: { type: 'array' },
                skipped: { type: 'array' },
                hint: { type: 'string' },
                error: { type: 'string' },
              },
            },
            render: (_args, value) => {
              const v = value || {};
              if (typeof v.error === 'string' && v.status !== 'halted') return [{ type: 'text', text: v.error }];
              if (v.status === 'cancelled') return [{ type: 'text', text: v.hint || '已终止当前工作流执行。' }];
              const results = v.results || {};
              const labels = v.labels || {};
              const blocks = Object.keys(results).map((id) => {
                const text = typeof results[id] === 'string' ? results[id] : JSON.stringify(results[id]);
                return '## ' + (labels[id] || id) + '\n' + text;
              });
              const body = blocks.length ? blocks.join('\n\n') : '（暂无上游结果）';
              const failedEntries = Array.isArray(v.failed) ? v.failed : [];
              const stoppedItems = failedEntries.filter((f) => f && f.reason === 'stopped-by-user');
              const erroredItems = failedEntries.filter((f) => f && f.reason !== 'stopped-by-user');
              const failedList = (erroredItems.length
                ? '\n\n⚠ 失败节点：' + erroredItems.map((f) => (f.label || f.id) + '（' + (f.reason || 'unknown') + '）').join('、')
                : '')
                + (stoppedItems.length
                  ? '\n\n⏹ 已单独终止节点：' + stoppedItems.map((f) => f.label || f.id).join('、')
                  : '');
              const emptyList = Array.isArray(v.emptyOutputs) && v.emptyOutputs.length
                ? '\n\n⚠ 未返回交付文本的节点（请核查其实际产物，切勿直接当作已完成）：'
                  + v.emptyOutputs.map((e) => e.label || e.id).join('、')
                : '';
              const decisionList = Array.isArray(v.decisions) && v.decisions.length
                ? '\n\n条件分支判决：' + v.decisions.map((d) => {
                  if (d.stopped) {
                    return (d.label || d.id) + ' → ⏹ 已被用户手动终止';
                  }
                  if (d.failed) {
                    return (d.label || d.id) + ' → ⚠ 自身执行失败' + (d.reason ? '（' + d.reason + '）' : '');
                  }
                  const ids = Array.isArray(d.branches) ? d.branches : (d.branch ? [d.branch] : []);
                  const labels = Array.isArray(d.branchLabels) ? d.branchLabels : (d.branchLabel ? [d.branchLabel] : ids);
                  if (!ids.length) {
                    return (d.label || d.id) + ' → 未命中任何分支' + (d.reason ? '（' + d.reason + '）' : '');
                  }
                  const isDefault = ids.length === 1
                    && (ids[0] === 'true' || ids[0] === 'false')
                    && (!labels[0] || labels[0] === '是' || labels[0] === '否' || labels[0] === 'Yes' || labels[0] === 'No');
                  const chosen = isDefault ? (d.pass ? '✓ 是' : '✕ 否') : labels.join(' + ');
                  return (d.label || d.id) + ' → ' + chosen + (d.reason ? '（' + d.reason + '）' : '');
                }).join('；')
                : '';
              const branchSkipNote = Array.isArray(v.branchSkipped) && v.branchSkipped.length
                ? '\n\n条件未命中已跳过：' + v.branchSkipped.join('、')
                : '';
              const loopProgressNote = Array.isArray(v.loops) && v.loops.length
                ? '\n\n回环进度：' + v.loops.map((lp) => {
                  const name = (lp.fromLabel || '') + ' ↺ ' + (lp.toLabel || '');
                  const used = Number(lp.used) || 0;
                  const max = Math.max(1, Number(lp.max) || DEFAULT_LOOP_ITERATIONS);
                  if (lp.active === false) return name + '（未执行 · 重试 0/' + max + '）';
                  const r = Math.max(1, Number(lp.round) || (used + 1));
                  const t = Math.max(max + 1, Number(lp.totalRounds) || (max + 1));
                  const exTag = lp.exhausted
                    ? (lp.globalLimit ? (' · 已达全局上限 ' + lp.globalLimit + ' 次熔断') : ' · 已达上限熔断')
                    : '';
                  return name + '（第 ' + r + '/' + t + ' 轮 · 重试 ' + used + '/' + max + exTag + '）';
                }).join('；')
                : '';
              const loopExNote = Array.isArray(v.loopExhausted) && v.loopExhausted.length
                ? '\n\n⚠ 回环达上限熔断：' + v.loopExhausted.map((lx) => (lx.fromLabel || lx.edgeKey) + ' ↺ ' + (lx.toLabel || '') + '（' + lx.iterations + '/' + lx.maxIterations + '）').join('；')
                : '';
              if (v.status === 'halted') {
                const reusedNote = Array.isArray(v.reused) && v.reused.length
                  ? '\n\n已复用缓存：' + v.reused.join('、')
                  : '';
                return [{
                  type: 'text',
                  text: (v.error || '工作流已停止。')
                    + decisionList
                    + failedList
                    + emptyList
                    + loopProgressNote
                    + loopExNote
                    + (blocks.length ? '\n\n已完成节点结果：\n' + body : '')
                    + branchSkipNote
                    + reusedNote,
                }];
              }
              if (v.status === 'need-lead') {
                const n = v.node || {};
                const refsBlock = Array.isArray(n.refs) && n.refs.length
                  ? '\n参考资料 / 约束：\n' + n.refs.map((r) => '- ' + r).join('\n')
                  : '';
                const handed = Array.isArray(v.sessions) ? v.sessions.filter((s) => s && s.childId) : [];
                const handover = handed.length
                  ? '\n\n可用会话（session 连线）：' + handed.map((s) => s.label + ' → ' + s.childId).join('；')
                    + '\n需要追问时，直接给对应子代理发消息即可，它们仍在上游会话里。'
                  : '';
                return [{
                  type: 'text',
                  text: '需要你（Lead）完成「' + n.label + '」：' + n.role
                    + '\n需要用到：' + ((n.needs && n.needs.length) ? n.needs.join('、') : '（无上游）')
                    + refsBlock
                    + decisionList
                    + failedList
                    + emptyList
                    + '\n\n已完成节点的结果：\n' + body
                    + handover
                    + branchSkipNote
                    + loopProgressNote
                    + loopExNote
                    + '\n\n' + (v.hint || ''),
                }];
              }
              if (v.status === 'done') {
                const skip = Array.isArray(v.skipped) && v.skipped.length
                  ? '\n\n已跳过（未连线）：' + v.skipped.join('、')
                  : '';
                const reusedNote = Array.isArray(v.reused) && v.reused.length
                  ? '\n\n已复用上次成功缓存（未重复消耗）：' + v.reused.join('、')
                  : '';
                if (v.finalLead) {
                  const fl = v.finalLead;
                  const refsBlock = Array.isArray(fl.refs) && fl.refs.length
                    ? '\n参考资料 / 约束：\n' + fl.refs.map((r) => '- ' + r).join('\n')
                    : '';
                  const handed = Array.isArray(v.sessions) ? v.sessions.filter((s) => s && s.childId) : [];
                  const handover = handed.length
                    ? '\n\n可用会话（session 连线）：' + handed.map((s) => s.label + ' → ' + s.childId).join('；')
                      + '\n如需局部追问或返工，可直接给对应子代理发消息。'
                    : '';
                  return [{
                    type: 'text',
                    text: '所有子代理已完成，现在进入终审 Lead 步骤「' + fl.label + '」：' + fl.role
                      + '\n需要用到：' + ((fl.needs && fl.needs.length) ? fl.needs.join('、') : '（无上游）')
                      + refsBlock
                      + decisionList
                      + failedList
                      + emptyList
                      + '\n\n已完成节点的结果：\n' + body
                      + handover
                      + branchSkipNote
                      + loopProgressNote
                      + loopExNote
                      + reusedNote
                      + skip
                      + '\n\n' + (v.hint || ''),
                  }];
                }
                return [{ type: 'text', text: '画布执行完成。' + decisionList + failedList + emptyList + loopProgressNote + loopExNote + '\n\n' + body + branchSkipNote + reusedNote + skip }];
              }
              return [{ type: 'text', text: JSON.stringify(v) }];
            },
          },
          execute: (args, exec) => runPlan(scope, args || {}, exec),
        }), 'workflow-canvas: run tool');
      } catch (_e) {
        /* tool registry unavailable */
      }
    });
}

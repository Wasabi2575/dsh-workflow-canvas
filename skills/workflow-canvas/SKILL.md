---
name: workflow-canvas
description: "Workflow canvas (画布/工作流/预设/条件分支/回环/注释): inspect, switch presets, toggle, draw, edit, annotate, run or cancel a DSH subagent graph. Load before using canvas_inspect, canvas_preset, canvas_generate, canvas_patch or canvas_workflow."
---

# Workflow canvas

A canvas is a DAG of agents the user can see and edit.

## Node kinds

- **Entry Lead** (`id: "lead"`, blue top bar) — created automatically by `canvas_generate` to hold the overall `task`. **Do not author a separate entry Lead node** — wire first-wave nodes directly from `from: "lead"`. The entry Lead **never** triggers `need-lead` (it does not pause before Wave 1).
- **Downstream Lead** (`kind: "lead"`, blue top bar) — performed by the conversation itself, never spawned. Any added non-entry Lead node holds a `role` and pauses the run (`status: "need-lead"`) so you can decide, review, or integrate before continuing. Direct `Lead → Lead` stage chains are supported (zero subagents spawned) as long as each chained Lead has a non-empty `role` describing its main-conversation stage.
- **Subagent** (`kind: "agent"`, green top bar) — spawned as a child agent with its own model, reasoning effort, capability scope, fallback model and memory switch. Wire every subagent's output into a downstream node or final Lead so nothing becomes a dead end.
- **Condition** (`kind: "condition"`, amber top bar) — lightweight read-only (`minimal`) branch judge that evaluates upstream outputs (including failure/incomplete flags) against `role`. Defaults to binary `if/else` (`branch: "true"` / `"false"`, returning `{ pass, reason }`); set `branches: ["通过", "小修", "重做"]` (2+ entries) for multi-way `switch/case` routing (`{ branches: [...], reason }`), with optional `multiMatch: true` to run all matching branches in parallel (and returning `[]` skips all downstream branches when none match). Unchosen branches are pruned automatically without spawning (even when a side `session-ref` wire connects an upstream ancestor into a pruned branch), and branches can converge back into a shared downstream node or terminal Lead.
- **Controlled retry loops** (`edge.loop: true`, `maxIterations: 1..10`, default `3`) — wire any condition branch back to a strict forward ancestor (never entry Lead, no crossing loops) to build a bounded feedback retry loop. On retry, only nodes strictly inside the loop (`descendants(target) ∩ ancestors(source)`) are reset; the entry node receives the condition judge's failure reason (reusing its healthy warm session when available, or opening a fresh session without pinned memory if the prior round crashed/returned empty); hitting `maxIterations` circuit-breaks and hands off all round summaries to the nearest downstream Lead. `canvas_workflow` also returns live/final `loops` progress matching the canvas pills and Run Summary.
- **References** (`refs: string[]`) — attach up to 16 reference file paths, URLs, or shared rules to Entry Lead (global `refs`, injected into every subagent) or any individual node (`node.refs`), cleanly replacing boilerplate read-only loader nodes.
- **Comments / Notes** (`comments: [...]`) — visual group frames or standalone memos that never execute or consume subagent tokens. Pass `{ id?, title, body?, color?, fontSize?, nodeIds? }` (`color`: `gray | blue | green | amber | purple | red`, `fontSize`: `sm | md | lg`) in `canvas_generate` or `canvas_patch` (and `removeComments: [...]` in `canvas_patch`): providing `nodeIds` wraps those nodes automatically in a matching frame; omitting `nodeIds` creates a standalone note (or keeps an existing comment's position on update). Call `canvas_inspect` to read existing comment ids, titles, notes, and wrapped `nodeIds`.

## Which tool to call

| The user asks for | Call |
|---|---|
| inspecting or editing a manually drawn / preset canvas | `canvas_inspect` first to read node ids, models and links |
| listing presets/templates, switching workflows, or enabling/disabling the canvas | `canvas_preset` (`action: "list" \| "apply" \| "toggle"`, works even when disabled) |
| a visual workflow, pipeline, or graph of agents | `canvas_generate` (replaces the canvas) |
| a change to the existing canvas | `canvas_patch` (edits in place, keeps the layout) |
| running the canvas | `canvas_workflow` (supports `leadResult`, `task` override, `reset: true`, `cancel: true`) |

Prefer `canvas_patch` for edits: it merges by node id, so renamed, re-roled or re-modelled nodes keep their position and untouched nodes stay as they are. Call `canvas_inspect` first if you do not already know the current node ids. Regenerating throws the layout away.

## Node fields

`id` (stable handle, never reuse it for a different node), `kind` (`lead`, `agent`, or `condition`), `label` (display name), `role` (what this step must do, or for `condition` nodes the routing rule), `refs` (optional up to 16 reference paths/URLs/rules; also accepted at top level for Entry Lead), `branches` (optional for `condition` nodes: 2–16 branch names for `switch/case`), `multiMatch` (optional boolean for `condition` nodes to allow parallel multi-branch matching), `provider` / `model`, `reasoning` (an effort id declared by that model), `preset` (`standard` or `minimal`), `keepSession`, `fallbackModel` / `fallbackProvider`.

Fill `role` for every node. A node with an empty role still runs, but it invents its own task and may wander.

Capability (`preset`) is a two-state switch:

| value | means | useful for |
|---|---|---|
| `standard` | all tools — filesystem read/write/edit, shells, jobs, schedule, skills, subagents, workflow, web, present, office | steps that actually do work |
| `minimal` | read-only thinking — file read/write/edit disabled, no subagents, no workflow, no web; only image reading, persistent shells and compaction | steps that should only reason: review, classify, estimate, summarise |

## Links

| type | colour | carries |
|---|---|---|
| `prompt` | grey | the upstream result as plain text |
| `structured` | blue | a JSON object; the upstream node is asked for structured output automatically, so do not set that by hand |
| `session-ref` | purple | the upstream child session; the downstream step runs inside it |

Output sockets determine link type; every non-entry node has a single universal left input that accepts any incoming channel (`prompt`, `structured`, `session-ref`, or condition branches). Nodes the entry Lead cannot reach are skipped at run time and drawn dashed.

## Running

1. The canvas must be enabled (the pill over the canvas); `canvas_workflow` refuses while it is disabled. While enabled, the host automatically injects a per-session runtime context reminder on each turn.
2. You may pass `task` to override the entry Lead's task (handy when reusing a preset), `reset: true` to discard a paused run and start from scratch, `cancel: true` to cleanly terminate an active or paused (`need-lead`) run, `retryFailed: true` to reuse succeeded nodes and re-run only failed/empty/unfinished nodes plus their downstream, `fromNodes: [...]` to re-run from specific node ids/labels, `clearMemory: true` to forget saved `keepSession` child sessions, and `maxParallel` (1–8) to adjust concurrency.
3. Keep the graph valid before running: fill a non-empty `role` on every chained Lead, wire every subagent to a downstream node or final Lead (no dangling dead-ends), avoid forward cycles, and fix any `warnings` or broken-loop errors reported by `canvas_generate` / `canvas_patch` / `canvas_inspect` rather than expecting skipped nodes to run.
4. Subagent capability (`preset: standard | minimal`) narrows the toolset within the main chat's permission ceiling; it cannot elevate past the parent session's sandbox/approval mode.
5. Subagent nodes run in a dynamic concurrency pool (default 4, configurable 1–8 via `maxParallel`): as soon as any node finishes, newly unblocked downstream subagents start immediately without waiting for slower siblings.
6. Intermediate downstream Lead nodes pause the run (`status: "need-lead"`). Complete that Lead step yourself, then call `canvas_workflow` again with `leadResult` to resume downstream nodes — do not spawn an agent for it. While paused at a Lead step, editing downstream nodes/edges (via sidebar or `canvas_patch`) preserves completed upstream outputs and applies immediately on resume; editing completed upstream nodes, the entry `task`, preset, or deleting the waiting Lead cleanly resets to `idle`. If the user asks to cancel/abort instead, call `canvas_workflow({ cancel: true })`.
7. A **terminal** Lead node (zero remaining downstream nodes) finishes directly with `status: "done"` and `finalLead`: complete the review/summary and reply directly to the user — no extra `canvas_workflow` callback is needed.
8. When a `session-ref` link points into that Lead node the result lists `sessions: [{ label, childId }]`; you may message those agents directly to follow up.
9. Only assign image/visual inspection roles to models that declare image input support.
10. Live timing, fallback/session badges, and loop retry breakdowns are written purely to local `.run.json` telemetry for the sidebar's zero-token **Run Summary** (`📊 Run summary`) and are never injected into model prompts.

## Failures & verification iron rule

A failing node (unknown model, provider error, a stop reason other than completed) does not abort the run. Its result carries the reason, a node with `fallbackModel` is retried once on that model, and unrecovered failures are listed in `failed: [{ id, label, reason }]` while downstream nodes are warned not to treat the error as valid output. Failed nodes show red in the canvas.

If a subagent finishes with no prose and no structured JSON (`[completed]` / `[no-output]`), it is flagged in `emptyOutputs: [{ id, label }]`. **Never claim a workflow or step succeeded while `failed`, `emptyOutputs`, or `【未完全交付】` is present** — always verify the declared files on disk or follow up with that subagent first.

### Recovery cheat sheet

| Situation | Action |
|---|---|
| Run paused at intermediate Lead (`status: "need-lead"`) | Complete the Lead step, then call `canvas_workflow({ leadResult: "..." })` (you can `canvas_patch` downstream nodes/edges first without losing completed upstream outputs; or pass `{ cancel: true }` if user aborts) |
| Some nodes failed / returned empty / halted on permission | Fix root cause (e.g. ask user to relax permission), then call `canvas_workflow({ retryFailed: true })` to reuse succeeded nodes |
| Only one branch or stage needs a redo | Call `canvas_workflow({ fromNodes: ["nodeIdOrLabel"] })` to re-run from there downstream |
| User wants a clean restart from Wave 1 | Call `canvas_workflow({ reset: true })` (add `clearMemory: true` if saved sessions should also be forgotten) |

## Designing a good workflow (checklist)

1. **Pre-flight before `canvas_workflow`**:
   - Never author a duplicate entry Lead — wire first-wave nodes from `from: "lead"`.
   - Always check `warnings` returned by `canvas_generate` / `canvas_patch` / `canvas_inspect` and fix dead-end subagents (missing out-links) or unreachable nodes before running.
   - Give parallel subagents **strictly disjoint file/directory ownership** in their `role` so two agents never overwrite the same file.
2. **When to add an intermediate Lead gate**:
   - **Add an intermediate Lead** when scope/architecture is not yet locked down (need human/Lead sign-off before coding), or when downstream steps heavily depend on foundation artifacts (e.g. verify scaffold/assets actually exist and pass checks before building levels on top).
   - **End-only Lead is fine** when all shared contracts (file paths, signals, APIs, groups) are already frozen upfront in the entry `task` and you want uninterrupted parallel execution into a final integration/review Lead.
3. **When to use `session-ref` (purple links)**:
   - **Subagent → Subagent**: when an implementer should continue a codebase scanner's warm session instead of re-reading the repo from scratch.
   - **Subagent → final Lead**: wire key implementation nodes into the final review/integration Lead with `session-ref` so if review finds bugs, you can message the original author's warm session to fix them in place.

## Memory

`keepSession: true` reuses that node's child session — across runs, and after a restart through a persisted id (cold resume). If the Host refuses the resume the record is dropped and the node starts fresh.

## Style

Keep labels short and distinct; ids must be unique even when labels repeat. Describe each step by its outcome and exact file ownership, not by internal tool names.

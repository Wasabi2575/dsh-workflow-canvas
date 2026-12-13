---
name: workflow-canvas
description: "Workflow canvas (画布/工作流/预设/条件分支/回环/注释): inspect, switch presets, toggle, draw, edit, annotate, run or cancel a DSH subagent graph. Load before using canvas_inspect, canvas_preset, canvas_generate, canvas_patch or canvas_workflow."
---

# Workflow canvas

Visual DAG of DSH subagents, condition judges, and main-chat Lead gates.

## Node kinds & graph features

- **Entry Lead** (`id: "lead"`, blue): Auto-created by `canvas_generate` to hold `task`. Never author a duplicate entry Lead — wire Wave 1 from `from: "lead"`. Never pauses.
- **Downstream Lead** (`kind: "lead"`, blue): Runs in the main conversation, never spawned. Mid-flow Leads pause (`status: "need-lead"`); terminal Leads finish in one shot (`status: "done"` + `finalLead`). Direct `Lead → Lead` chains work with zero spawns when each Lead has a non-empty `role`.
- **Subagent** (`kind: "agent"`, green): Spawned child session with optional `provider`, `model`, `reasoning`, `preset`, `fallbackModel`/`fallbackProvider`, `keepSession`. Always wire outputs downstream or to a final Lead (no dead ends).
- **Condition** (`kind: "condition"`, amber): Read-only (`minimal`) judge evaluating upstream outputs (including failure flags) against `role`. Defaults to binary `true`/`false` (`{ pass, reason }`); pass `branches: ["通过", "小修", "重做"]` (2–16) for `switch/case` (`{ branches, reason }`), optional `multiMatch: true` for parallel matches. Unmatched branches are pruned automatically (including side `session-ref` wires). Zero matches or condition failure skips intermediate branches and hands off to the nearest downstream Lead.
- **Controlled retry loops** (`edge.loop: true`, `maxIterations: 1..10`, default `3`): Condition branch back to a strict forward ancestor (never `"lead"`, no crossing loops). Resets only strict loop members (`descendants(target) ∩ ancestors(source)`), injects rejection reason into entry (reusing healthy warm session, or fresh session without pinned memory if prior round crashed/empty), and circuit-breaks to nearest Lead at limit.
- **References** (`refs: string[]`, max 16): Attach paths, URLs, or shared rules to Entry Lead (global, injected into all subagents) or any node.
- **Comments / Notes** (`comments: [{ id?, title, body?, color?, fontSize?, nodeIds? }]`): Visual frames/notes (`color`: `gray|blue|green|amber|purple|red`; `fontSize`: `sm|md|lg`). Zero execution tokens. `nodeIds` wraps nodes; omit for standalone note. Use `removeComments` in `canvas_patch`.

## Tool selection

| Intent | Tool |
|---|---|
| Read current ids, models, links, comments, preset | `canvas_inspect` (call before `canvas_patch` if ids unknown) |
| List presets/templates, switch workflow, or toggle ON/OFF | `canvas_preset` (`action: "list" \| "apply" \| "toggle"`, works while disabled) |
| Replace canvas with a new graph | `canvas_generate` |
| Edit nodes/edges/comments in place (keeps layout) | `canvas_patch` (prefer over `canvas_generate`) |
| Execute, resume Lead, retry, or cancel | `canvas_workflow` |

## Node fields & links

- **Fields**: `id` (stable, unique), `kind` (`lead|agent|condition`), `label`, `role` (always fill — describe outcome & exact file ownership), `refs`, `branches`, `multiMatch`, `provider`/`model`, `reasoning`, `preset` (`standard`: all tools; `minimal`: read-only thinking — narrows within main chat permission ceiling), `keepSession`, `fallbackModel`/`fallbackProvider`.
- **Links** (determined by source output; non-entry nodes have one universal input):
  - `prompt` (grey): plain-text upstream output.
  - `structured` (blue): JSON object (`outputSchema` injected automatically on upstream).
  - `session-ref` (purple): continues upstream child session (`Subagent → Subagent`), or exposes `sessions: [{ label, childId }]` for direct follow-up (`Subagent → Lead`).

## Running & recovery

1. Canvas must be **ON** (`canvas_workflow` refuses while disabled). Unreachable or invalid nodes render dashed and are skipped — fix `warnings` or broken-loop errors before running.
2. **Concurrency**: Dynamic pool (`maxParallel: 1..8`, default `4`); newly unblocked downstream nodes launch immediately.
3. **Parameters**:
   - `task`: overrides entry `task` for this run.
   - `retryFailed: true` / `fromNodes: [...]`: reuses succeeded outputs and re-runs failed/empty/user-stopped/target nodes + downstream. Automatically **inherits the prior run's effective `task`** unless a new `task` is passed or canvas `plan.task` changed (in which case stale cache is discarded).
   - `reset: true`: discards paused run and restarts (`clearMemory: true` also forgets saved `keepSession` child IDs).
   - `cancel: true`: terminates active or paused (`need-lead`) run cleanly. Users can also stop a single stalled node from the canvas (`⏹` / `/canvas-stop <nodeId>`) without aborting parallel siblings; stopped nodes show neutral `stopped` status and can be re-run via `retryFailed: true`.
4. **Lead handover**:
   - **Intermediate Lead** (`status: "need-lead"`): complete the step yourself, then call `canvas_workflow({ leadResult: "..." })`. While paused, downstream edits (sidebar or `canvas_patch`) preserve completed upstream outputs and apply on resume; editing completed upstream, entry `task`, global `refs`, preset, or deleting the waiting Lead resets to `idle`.
   - **Terminal Lead** (`status: "done"` + `finalLead`): reply directly to the user — no extra callback.
5. **Errors & verification iron rule**:
   - Real provider/model errors are read from child session logs; `UNSUPPORTED_REASONING_EFFORT` auto-retries once with default effort, and `fallbackModel` retries once on failure.
   - Unrecovered failures appear in `failed`; empty responses appear in `emptyOutputs`. **Never claim success while `failed`, `emptyOutputs`, or `【未完全交付】` is present** — inspect files or follow up first.
6. **Memory & telemetry**: `keepSession: true` persists `nodeId → childId` for cold resume across restarts (stale IDs fall back to fresh sessions). `.run.json` telemetry powers the zero-token **Run Summary** (`📊`), including the terminal-Lead delivery wait, and is never injected into prompts. Only assign visual/image inspection roles to vision-capable models.

## Design checklist

- Give parallel subagents **strictly disjoint file/directory ownership** in `role`.
- Add an **intermediate Lead** when scope/contracts need sign-off mid-run; use an **end-only Lead** when contracts are locked upfront.
- Use **`session-ref`** (purple) when an implementer should reuse a scanner's warm context, or into a final Lead to message authors for in-place fixes.

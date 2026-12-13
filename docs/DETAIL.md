# Workflow canvas

A node-graph canvas for orchestrating DSH subagents, docked in the right
sidebar. Draw a DAG (or load a starter template), enable it, and ask the agent
to run it — subagent nodes are spawned for real, Lead nodes pause the run and
are performed by the conversation itself.

## Canvas

- **Subagent node** (green top bar): spawns a child agent with its own
  `provider` / `model` / `reasoning effort` / capability scope (`standard` or
  `minimal`, bounded by the main chat permission mode). Optional **Memory** reuses
  the node's child session (Latest or pinned past run); optional **Fallback**
  retries once on another model.
- **Lead node** (blue top bar): performed by the conversation, never spawned. The
  entry node carries the overall task; intermediate Lead nodes pause for your
  decision; `Lead → Lead` stage chains are supported with zero subagent spawns
  when `role` is filled; a terminal Lead finishes in one shot without an extra
  callback.
- **Condition node** (amber top bar): lightweight read-only (`minimal`) branch
  judge supporting inline-editable binary `if/else` (`Yes` / `No`), multi-way
  `switch/case` (`+ Case`), and `Single` / `Multi` match modes (including clean
  zero-match full skip when no branch applies). Unchosen paths are pruned
  automatically without spawning, and branches can converge back into a shared
  downstream node or terminal Lead.
- **Controlled retry loops (`↺`)**: wire a condition branch back to a strict
  ancestor (or select connected nodes and right-click **`↺ Create loop`**,
  auto-inserting a condition gate if the tail is a subagent). Loop members get a
  color-coded outer dashed outline and outer bypass rail with a clickable `↺ ×N`
  pill (`1–10` retries), resetting only loop members on retry, injecting failure
  feedback with healthy warm-session reuse, and circuit-breaking to the nearest
  Lead when exhausted.
- **Global & per-node `+ Refs`**: every node's top-right title bar supports up to
  16 reference paths, URLs, or rules automatically deduplicated and injected at
  run time.
- **Typed outputs, universal input**: output sockets pick the channel
  (`prompt` / `structured` / `session` / condition branch); every non-entry node
  exposes a single universal input (`in`) that accepts any wire and inherits the
  source colour. Arbitrary cycles are blocked immediately; drag a connected input
  away to detach its latest forward wire.
- Inactive nodes (unreachable from entry, blank-role solo chained Leads with no
  subagent upstream, or dangling dead-end subagents) are drawn dashed and skipped
  at run time. Reachability stops at inactive Leads unless another active path exists; dangling chains are pruned until stable. Missing links use one yellow badge and a dashed warning border, including on legal terminal agents without disabling them; the tooltip distinguishes warnings from execution exclusions. The yellow badge retains runtime status (including skipped) with truncation to reserve socket-label space. Raw forward cycles and controlled loops broken by inactive-node filtering are reported before execution; runtime traversals cannot pass through skipped Leads.
- **Horizontal / vertical layout & slim narrow-sidebar UI**: toggle `⇄ Horiz` /
  `⇅ Vert` (remembered globally for new sessions, saved with custom presets and
  exported JSON, and undoable; top-in / bottom-out curves + condition `Out R / Out L`);
  toolbar provides compact `↶` / `↷` Undo/Redo buttons; right-click any node,
  edge, or blank canvas for context actions (insert on wire, create loop,
  duplicate/delete, layout, undo/redo) without conflicting with right-drag wire
  cutting (`>= 6px`). Bottom-right floating `⊡ | 100%` pill handles fit and
  scrub zoom, and simultaneous pan + wheel zoom stays anchored without drift.
- **Multi-select, comment boxes & customizable shortcuts**: marquee drag or `Shift`/`Ctrl`+click
  to multi-select nodes and comments; `Shift+A` adds nodes or comments at cursor, `C` wraps selected nodes in a
  real-time geometric comment frame (or creates a standalone note on blank canvas — zero extra
  tokens; new comments default to blue; drag header to move nodes inside, hold `Alt` for box only,
  `📝` for 6 colors / S-M-L size / zoomed-out title scaling, click the header to select with a
  blue outline and `Delete` to remove selected comments, auto-refits on auto-layout & direction
  flip, and persists in presets & JSON export/import), `Shift+D` duplicates selected nodes
  together with internal wires, `Delete` removes selected, `Ctrl+Z` /
  `Ctrl+Shift+Z` (`Ctrl+Y`) undo/redo (including node drags, comments, and layout flips),
  and `Esc` closes popups. Customize bindings under `⋯ → ⌨ Shortcuts`.
- **Live preset sync**: custom presets sync automatically across already-open
  sessions (with a manual `↻` refresh button and `H`/`V` direction tags).
- Click any subagent node's status pill (e.g. `Done ↗`) to jump straight to its
  live subagent chat pane.

## Editing from chat

| Tool | Effect |
|---|---|
| `canvas_inspect` | reads the current session canvas (enabled state, active preset name, task, nodes, links, comments) |
| `canvas_preset` | lists saved user presets & built-in templates (`list`), switches the canvas to a preset/template (`apply`), or enables/disables the canvas in place (`toggle`) — works even while disabled |
| `canvas_generate` | replaces the canvas with a node/edge/comment sketch |
| `canvas_patch` | edits in place: update nodes by id, add/remove nodes, links, and comment frames/notes (downstream edits while paused at a Lead preserve completed upstream outputs) |

`canvas_generate` and `canvas_patch` atomically publish `<workspace>/.dsh/canvas/<session>.json`,
which the panel polls via `remote.workspaceFiles.stat` (`version`-fingerprinted, pausing while collapsed/hidden and backing off when idle) and applies in merge mode so
node positions survive.

## Running

- **Event-driven concurrency & task-aware partial resume**: `canvas_workflow` runs subagents in a dynamic concurrency pool (default 4, configurable 1–8 via `⋯` or `maxParallel`), supporting `task` (override the entry task), `reset: true`, `cancel: true`, `retryFailed: true` / `fromNodes` (automatically inheriting the prior run's effective task & constraints while reusing succeeded cache, and discarding stale cache if the task changes), and `clearMemory: true`. While enabled, a compact per-session runtime context routes tasks to the canvas automatically.
- **Unified & surgical per-node `⏹ Stop` (disabled-canvas isolated)**: A **`⏹ Stop`** button stays visible beside `● ON` (muted while idle or disabled so unrelated main-chat turns never light up Stop or the Entry Lead card; lights up red alongside a compact `⏹` on Entry Lead when an enabled run is active or paused) to interrupt all subagents, cancel the root turn, and clear Lead pauses via `/canvas-stop`. To stop only one stalled node, click the compact red **`⏹`** beside its `● Running ↗` badge (or right-click **`⏹ Stop this node`** → `/canvas-stop <nodeId>`): it marks neutral gray **`Stopped`**, prunes non-Lead exclusive downstream, and lets parallel sibling branches finish and save cache for `retryFailed`.
- **Lead gates & paused hot-edits**: Intermediate Lead nodes pause with `status: "need-lead"` and report `decisions`, `branchSkipped`, `failed`, `emptyOutputs`, `loops`, `sessions`, and merged `refs`. Editing downstream nodes/edges while paused (via sidebar sync or `canvas_patch`) preserves completed upstream outputs and applies immediately on resume; editing completed upstream nodes, entry `task`, global `refs`, preset, or deleting the waiting Lead resets cleanly to `idle`. Terminal Leads complete directly with `status: "done"` and `finalLead`.
- **Live retry loops & zero-token Run Summary**: Loop bypass pills and member corner badges track live retry/round progress from Round 1 (`↺ 0/N`, red `↺ Exhausted N/N` on circuit-break, retained after stop/completion). A bottom-left **Summary** pill (also under `⋯ → 📊 Run summary`) displays elapsed time **including the terminal-Lead delivery wait**, per-node duration bars, fallback/session badges, condition verdicts, and loop history with node focus, child-chat jump, and Markdown export — rendered strictly from local `.run.json` telemetry with zero extra tokens.
- **Terminal-Lead delivery**: `.run.json` `delivery` distinguishes engine completion from a written answer (`delivered` / `aborted` / `failed` / `incomplete` / `empty` / `unknown`), derived by the Host from the root `turn/end.reason`; the canvas shows **Delivering** until then and never offers Stop on a finished run. Finalization extends the published summary total and the terminal Lead's duration by the delivery wait, using `turn/end.time` so cold recovery does not count host downtime.
- **Live model catalog & error recovery**: Node model dropdowns sync live with DSH Settings (`modelDirectories`, falling back to `remote.models.catalog()`), clear incompatible `reasoning` effort on model switch, extract real `turn/end.reason.error` details via `sessionQuery`, and auto-retry once with default effort on `UNSUPPORTED_REASONING_EFFORT`. Provider headers follow DSH's labels/order (localized `DeepSeek 账号`, raw `openai`), with no forced uppercase.

## Memory

`node id → child session id` is persisted on disk, keyed per session. A node
with memory on resumes that child (including cold resume after a Host restart);
if the Host refuses, the record is dropped and the node starts fresh.

## Limits

- Saved presets live in browser storage and do not auto-sync between the Desktop
  app and `dsh web`, nor across machines (use `⋯ → ⇧ Copy JSON` and `⇩ Import`
  to share or migrate them; 5 starter templates including conditional branching &
  retry loop are built in under `☰ Presets`).
- Lead steps have no child session; they show **Runs in chat** (or **Ready** once upstream finishes).
- Concurrency defaults to 4 (configurable 1–8 under `⋯`); controlled loops allow up to 1–10 retries per loop (20 global safety cap).

For architecture diagrams and runtime internals, see [MECHANISM.md](MECHANISM.md) ([中文](MECHANISM.zh.md)).

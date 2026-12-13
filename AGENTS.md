# dsh-workflow-canvas — Agent Rules

Repository-level constraints and architecture map for developing `dsh-workflow-canvas`, a DeepSeek Harness (DSH) sidebar workflow canvas plugin.

> Note: `AGENTS.md` is a repository contributor/dev-agent guide and is excluded from npm publishing by `package.json`'s `"files"` whitelist. Do not confuse it with `skills/workflow-canvas/SKILL.md`, which is the user-facing DSH plugin skill shipped in the package.

## 1. Repository Map

> **Large files**: run `grep -n "// === SECTION"` on `client.js` / `index.js` (or the split modules) to locate regions, then read only the needed line range. Never hard-code line numbers in docs.

- `index.js` — Thin backend DSH Cordis plugin entry: `apply` (systemPrompt context, skill provider, `/canvas-sync` & `/canvas-stop` commands), `SKILL_*`, and the stable re-export list consumed by tests.
- `lib/state.js` — Shared per-process session Maps (`canvasBySession`, `runBySession`, `activeRunBySession`, `lastRunBySession`, `deliveryBySession`, `childByNode`, `liveChild`, `presetsByName`). Dependency order (acyclic): `state → spawn → store → delivery → executor → context/tools → index`.
- `lib/store.js` — Profile store persistence, atomic `.dsh/canvas/*.json` / `.run.json` publish, loop telemetry (owns the `lastSaved*` / `lastPublish*` `let`s — never reassign across modules).
- `lib/spawn.js` — `spawnOnce` / `spawnNode`, child turn error recovery, warm retry & fallback model.
- `lib/executor.js` — `abortSessionRun` / `abortSessionNode`, `runPlan`, `executePlan` (DAG/loop scheduler; see its `executePlan-*` SECTION markers).
- `lib/context.js` — `inspectPlan`, `buildActiveCanvasContext`, `sessionIdFromContext`, `syncPresetsCatalog`, `handleCanvasPreset`.
- `lib/tools.js` — `registerCanvasTools(ctx)`: the 5 `canvas_*` tool registrations and `render()` outputs.
- `lib/graph.js` — Pure ESM graph, condition, loop, prompt clipping, error-classifier, normalization, and patch helpers shared by `index.js`.
- `lib/presets.js` — Pure ESM built-in starter templates, preset resolution, and preset-to-canvas/plan conversion shared by `index.js`.
- `lib/telemetry.js` — Pure ESM zero-token run-summary snapshot builder, LRU map eviction helpers, and throttled stale `.dsh/canvas/*.json` cleanup.
- `lib/delivery.js` — Terminal-Lead delivery reconciliation: `pending` marker → root `turn/end.reason` outcome (`delivered` / `aborted` / `failed` / `incomplete` / `empty` / `unknown`), startup recovery from the persisted log, and summary total / terminal-Lead duration extension using `turn/end.time` (single-flight guarded).
- `src/client/*.js` — **Source of truth** for the frontend sidebar UI (vanilla React via `h`): fragments concatenated in order by `scripts/build-client.mjs` into one shared `factory(require)` scope (no imports between fragments; `npm run map` prints live provides/uses). `20-workflow-canvas.js` holds `CanvasBoundary` + `WorkflowCanvas` (use its `wc-*` SECTION markers); `02-i18n.js` = `I18N`; `04-styles.js` = `C`/`S`; `08-geometry.js` = edge/loop/layout; `09-templates.js`; `10-plan.js` = `buildPlan`; `11-storage.js` = prefs/presets/doc storage; `99-tail.js` = `inject`/`apply`/`__test`.
- `client.js` — **GENERATED** single-file CJS bundle that DSH loads (committed). Never edit it by hand: edit `src/client/*.js`, then `npm run build` (`npm run check` fails on drift). Canvas rendering, pan/zoom/layout (`lr` & `tb`), undo/redo, presets, `I18N` (`zh`/`en`), and `helpBody` all live here after the build.
- `skills/workflow-canvas/SKILL.md` — Runtime DSH plugin skill read by the host agent.
- `docs/DETAIL.md`, `docs/MECHANISM.zh.md`, `docs/MECHANISM.md`, `README.zh.md`, `README.md` — User & architecture docs.
- `locale/zh.json`, `locale/en.json` — Plugin manifest/metadata localization.
- `scripts/check.mjs` — Zero-dependency static health & consistency gate (`npm run check`).
- `test/` — Node built-in test suites (`helpers.mjs`, `executor.test.mjs`, `loops.test.mjs`, `tools.test.mjs`, `parity.test.mjs`, `client.test.mjs`, `delivery.test.mjs`, `store.test.mjs`).

## 2. Verification & Environment

- Static health & consistency gate: `npm run check` (`scripts/check.mjs`: JS syntax, JSON/locale parity, `I18N` parity & dead keys, `S.*` dead styles, local doc links, backward-compatible `inject`, npm tarball size & hygiene)
- Test suite: `npm test` (`node --test`)
- **Client source & build**: edit `src/client/*.js`, then run `npm run build` to regenerate `client.js` (check fails on drift). Fragments share one scope; honor the paste order in `scripts/build-client.mjs`. Keep fragment indentation (4 spaces) so output stays byte-equivalent.
- **`client.js` `vm` sandbox tests**: Arrays/objects returned from the `vm` context have different prototypes — unwrap them (`[...arr]`, `{ ...obj }`) before `assert.deepEqual`.

## 3. DSH Host API Contract (Zero Guessing)

**Never guess unverified DSH host method names, parameter shapes, or `ctx.remote` namespaces.** If a host capability is uncertain, stop and give the user concise, targeted questions to verify against the installed DSH `app.asar` source before writing code.

### Source-Verified DSH 0.3.0-rc.1 APIs

| Layer | Verified API | Contract / Constraints |
| :--- | :--- | :--- |
| Client `ISession` (`ctx.sessions.binding(sid).session`) | `cancel()` | No args. Cancels running turn (`keepInbox: true`). **Root session only** — throws `apiSessionSubagentOwnershipError` on subagents. |
| Client `ctx.remote.session` | `cancel({ sessionId })` | Object argument. Root session only. |
| Client `ctx.remote.subagents` | `interruptByUser(childSessionId)` | Interrupts a live child subagent. |
| Host `ctx.subagents` | `interrupt(childSessionId, { kind: 'user' })` | Fire-and-return interrupt for a live child. (`startActivation({ signal })` only aborts startup, not post-start execution.) |
| Host `ctx.subagents` | `drainDescendants([rootAgent])` | Tears down the entire descendant subtree; fire-and-forget when returning to UI to avoid provider stalls. |
| Host root `Agent` (`invocation.agent` / `ctx.agents.get(sid)`) | `status` (`'idle' \| 'running'`), `cancel({ kind: 'user' }, { keepInbox: true })` | Cancels root turn. Active check is `agent.status === 'running'` (no `agent.running`). Use `ctx.get('service')` in un-injected async callbacks (`ctx.service` throws if uncommitted). |
| Commands (`session.command('/cmd')`) | Concurrent immediate execution; `RemoteResult<{ matched: boolean }>` | Runs immediately even while a turn is active (does not queue) and receives the exact root `agent`. `ISession.command()` compresses the result to `{ ok: true, value: { matched } }` (never exposes handler `kind`/`text`, and `matched: true` does not prove handler success). `recordInput: false` omits `rawInput` args from lifecycle history, **not** the visible command card in chat. |
| Cordis `scope.get(name)` vs `scope[name]` | `scope.get(name)` safe on child scopes | `ctx.inject(['commands'], scope => scope.get('sessions'))` resolves ACTIVE services directly from the store (same implementation as `ctx.get('sessions')`), whereas direct `scope.sessions` throws `cannot get property "sessions" without inject`. Always prefer `.get(name)` and never touch bare property getters on Cordis contexts. |
| Turn-start ordering (`ISession.subscribe` vs `systemPrompt.context`) | No barrier (race) | `wakeDriver` sets `running: true` and emits `agent/status` before `preStep` runs `systemPrompt.assemble` + `systemPrompt.refreshContext`, with no wait barrier for renderer `ISession.subscribe` → `session.command`. There is no awaitable plugin `before-send` hook for normal chat input; deterministic ordering requires plugin-owned `await sync → prompt()` (as in `runFromEntry`). |
| Host `systemPrompt.context` | `assembleCtx.agent?.id` (fallback `assembleCtx.session?.id`) | `assembleCtx.agent` is the active agent (or child agent in subagent steps); 0.3.0 also passes `assembleCtx.session`. `assembleCtx.sessionId` does not exist. Registering on root `ctx` runs globally, so strict id filtering is mandatory. |
| Host `SubagentResult` (`dsh-subagent`) | `{ output, structured?, diagnostic?, stopReason }` | `stopReason` enum is `'completed' \| 'aborted' \| 'error' \| 'max-tokens' \| 'refusal'`. `captureLocalResult()` (`provider: 'spawn'`) never populates `diagnostic` — the real error detail lives in the child session's persisted `turn/end.reason.error`. `outputSchema` is translated into a `structured_output` tool (`minimal` preset does NOT filter it); if the child finishes with text without calling it, DSH rewrites `completed → error` without `diagnostic`. |
| Host `sessionQuery` (`scope.get('sessionQuery')`) | `listEvents(sid)` + `readEvent({ sessionId, seq, before: 0, after: 0 })` / `readSession(sid)` | Optional service (no hard `inject`). Reads resident & persisted cold child logs without mounting them. Exclude inherited parent events via `inheritedEventCount`; target error path is `event.data.reason.error` (`LlmFailure`: `{ code, message, status?, ... }`). Never use deprecated `Session.snapshotEvents` / `ownEvents`. |
| Host `agent/status` (delivery finalizer) | `idle` for the pending root Session | `lib/delivery.js` listens on root `ctx` and filters by the persisted `deliveryBySession` map, so subagent idle events are ignored. On idle it reads the root `turn/end` from the live Session tail (fallback `sessionQuery.readSession`), takes `turn/end.time` as the delivery end, and patches `.run.json` `delivery` while extending the published summary total and terminal-Lead duration by the delivery wait. |
| Terminal-Lead delivery (`.run.json` `delivery`) | `pending` → `delivered \| aborted \| failed \| incomplete \| empty \| unknown` | `delivered` requires `turn/end.reason.kind === 'completed'` **and** a non-empty final assistant text. `aborted` = user/parent cancel, `failed` = `error`/`blocked`, `incomplete` = `max-tokens`/`interrupted`, `empty` = completed with no text, `unknown` = no readable `turn/end`. The marker lives in `.run.json` (and in the profile store when available); client mount-time `/canvas-sync` re-adopts it after a restart, so recovery does not depend on `process.env.DSH_PROFILE_DIR` being visible to the Host. A still-running root Agent is left pending. Finalization is single-flight and patches only when the published `summary.startedAt` still matches the pending run; `delivery.endedAt` / summary `endedAt` use the persisted turn end, never recovery time. |
| Client `modelDirectories` (`ctx.get('modelDirectories')`) | `directoryFor(sid).store.{getSnapshot, subscribe}` | Optional service (no hard `dsh.client.inject`; `directoryFor` throws on unknown sessions). Mirrors DSH Settings provider `models` edits live (`llm/models-updated`, `settings/document-updated`, etc.) and exposes `{ groups, current, pending, ... }` (same `groups` shape as `remote.models.catalog()`). |
| Client `remote.models` | `catalog()` | Settings controller's `models` Remote namespace. `remote.session.modelCatalog()` was removed in 0.2.3-alpha.3, so resolve lazily via `ctx.get('remote.models')` (never a hard `dsh.client.inject` entry). |
| Client `remote.workspaceFiles` | `stat(sid, path, signal)` / `read(sid, path, range, signal)` / `changes` | Resolves `RemoteResult` (never rejects on `workspace-file/not-found`). `stat` returns `{ absolutePath, version, bytes? }` (`version` is an opaque equality token; no `mtimeMs`/`size`/`exists`). |
| Client `ISession.prompt` & `subagentchat` URI | `prompt(parts, 'queue' \| 'steer')` / `dsh-resource://subagentchat/session/<encId>?parent=<sid>&mode=<mode>` | `prompt` resolves `RemoteResult<{ accepted: true }>`. Valid URI `mode` enum is strictly `'one-shot' \| 'continuable' \| 'unknown'` (`'local'` is rejected). |
| Client `@deepseek-ai/dsh-client-locale` (`ctx.get('locale')`) | `getSnapshot().active` / `ctx.on('locale/change', snap => ...)` | Accessible via `ctx.get('locale')` without adding a hard `dsh.client.inject` entry (returns `undefined` if inactive). Built-in codes are short (`'zh'`, `'en'`, `'ja'`, ...; open BCP-47 string). Also syncs `document.documentElement.lang` (`'zh'` → `'zh-CN'`, others verbatim; static HTML starts at `'en'`). Inside `locale/change`, read `snap.active` directly (fires before DOM sync). |
| Right sidebar `keepMounted` hiding (`dsh-client-ui-sidebar-right`) | `[data-dockkit-content]` `aria-hidden` / `inert` | Single non-nested section per tab. Collapsed right sidebar uses `transform + visibility: hidden` (`offsetParent !== null`, `checkVisibility` lags 0.3s on collapse), whereas `[data-dockkit-content]` sets `aria-hidden="true"` and `inert = true` on frame 0 across all 3 hidden states. |
| Plugin loading & client runtime | ESM (`index.js` + `./lib/*.js`) / CJS factory (`client.js`) | Host loads `index.js` via Node native ESM (`./lib/*.js` works in local & npm installs); `client.js` must stay single-file `__ModuleLoader__.load` factory (React 19.3 from the module table, no StrictMode). `sessionId` is not restricted to `[A-Za-z0-9_-]` across all entry points — always sanitize before file naming. |

- **Backward compatibility**: Lazily resolve optional `ctx.remote.*` namespaces at call time instead of adding hard entries to `package.json` `dsh.client.inject`, so older hosts never fail to mount the plugin.

## 4. Core Codebase Invariants

- **`keepMounted` session isolation**:
  - `WorkflowCanvas` must remain keyed by `sessionId` so switching sessions never cross-writes another session's storage.
  - Native `storage` events do not fire across tabs in the same Electron window; cross-tab state (e.g. presets) must broadcast a same-window `CustomEvent` and merge fresh storage before writes/deletes.
- **Authoritative `.run.json` telemetry**:
  - Backend writes terminal/paused states (`halted`, `done`, `idle`, `need-lead`) to `.run.json`.
  - Frontend `deriveLeadStatuses` must treat authoritative `runState.status` as source of truth so stopped/completed runs never falsely re-lock into `Awaiting Lead` from historical subagent statuses.
- **Abort safety & zero zombies**:
  - Guard `signal && signal.aborted` before every subagent activation, warm retry, `session-ref` / `keepSession` fallback, and `fallbackModel` retry.
  - When aborting from `canvas_workflow({ cancel: true })`, pass `cancelRootTurn: false` so the model's own cancellation reply is not cut off.
- **Condition & Loop invariants**:
  - Condition nodes are always forced to `preset: 'minimal'` and excluded from writable standard agent counts (`stdCount` / `hasStandardAgent`).
  - Loop retries must un-prune previously pruned outside descendants reachable from loop members so inner condition branch switches execute on retry rounds.
  - Loop validation must check full-graph runtime loop membership (`descendants(entry) ∩ ancestors(exit)`) for overlap, not just the UI selection.
  - Use `O(V + E)` index cursors instead of `queue.shift()` in graph traversals.
- **Dual-direction & bilingual UI**:
  - Every UI change must be checked in both horizontal (`lr`) and vertical (`tb`) layouts and in both `zh` and `en` (longer English labels must not collide with socket labels or badges).
  - Lift cards to elevated `zIndex` while any popover/dropdown is open.
- **Atomic persistence & path safety**:
  - Every state or bridge file write (`.workflow-canvas-state.json`, `.dsh/canvas/*.json`, `.dsh/canvas/*.run.json`) must go through `writeFileAtomic` (unique temp file + `renameSync` + Windows lock fallback), never raw `writeFileSync`.
  - Always sanitize `sessionId` via `safeSessionFileBase` before building file paths, and keep client/host path candidates aligned.
- **Concurrency, rAF & IME invariants**:
  - `executePlan` must enforce a single-session re-entrancy lock (`activeRunBySession.has(sid)`), while always allowing `cancel: true`.
  - Never auto-push `/canvas-sync` on turn start while `runState.status` is `running`; while `need-lead`, syncing dirty edits is safe because `reconcilePausedLeadState` preserves completed upstream outputs and `waitingLead` for downstream edits (and only resets to `idle` if the waiting Lead, task, preset, or a completed node/upstream input changed).
  - Debounced `localStorage` saves must record the edit timestamp synchronously (`lastLocalEditAtRef`) so concurrent polling never clobbers unflushed edits; skip redundant mount-time writes.
  - `rAF`-coalesced drag `mouseup` handlers must resolve final coordinates directly from the `mouseup` event rather than reading pre-frame React state (`marquee` / `pending`).
  - Global `keydown` listeners must guard `if (ev.isComposing || ev.keyCode === 229) return;` at the top so CJK IME `Escape`/`Enter` never closes modals.
- **No silent drops on invalid inputs**:
  - Validate model/user inputs (`fromNodes`, `nodes`, `edges`, `parsePayload`, clipboard imports) and surface actionable errors or explicit `warnings` instead of silently discarding invalid entries.
- **Proactive unverified-host reporting**:
  - Whenever a change relies on DSH host/Electron behavior not listed in Section 3, proactively attach a concise, copy-pasteable `app.asar` verification prompt for the user's DSH agent rather than waiting to be asked.

## 5. Cross-File Sync Matrix

When adding or changing features, node fields, tools, commands, or UI controls, keep all affected surfaces in sync:

1. **Agent runtime surface (`index.js`, `lib/context.js`, `lib/tools.js`, `lib/presets.js`)**: `buildActiveCanvasContext`, `SKILL_DESCRIPTION` (must match `skills/workflow-canvas/SKILL.md` frontmatter `description`), built-in templates, tool schemas/descriptions, and tool `render()` outputs (`canvas_inspect`, `canvas_preset`, `canvas_workflow`, `canvas_patch`, `canvas_generate`).
2. **Client UI & serialization (`src/client/*.js` → built `client.js`)**: `I18N` (`zh`/`en`), `helpBody` (`zh`/`en`), `buildPlan`, `applyCanvasDoc` (including remote field deletion cleanup), presets, and JSON import/export.
3. **Docs & metadata**: `README.zh.md`, `README.md`, `docs/DETAIL.md`, `docs/MECHANISM.zh.md`, `docs/MECHANISM.md`, `skills/workflow-canvas/SKILL.md`, `locale/zh.json`, `locale/en.json`, `package.json` `description`.
4. **Tests**: Cover new backend logic in `test/executor.test.mjs`, `test/loops.test.mjs`, or `test/tools.test.mjs`, and client helpers in `test/client.test.mjs`; whenever changing shared helpers (`edgeKey`, `safeSessionFileBase`, `loopMemberIds`, `normalizeRefs`, `normalizeMaxIterations`, `buildPlan`/`withoutEntry`, `classifyCanvasNodes`, built-in templates), keep `test/parity.test.mjs` in sync.

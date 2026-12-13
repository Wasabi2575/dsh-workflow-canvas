# Changelog

All notable changes to `dsh-workflow-canvas` are documented here.
This project follows [Semantic Versioning](https://semver.org/) and the
[Keep a Changelog](https://keepachangelog.com/) format.

[中文更新日志](CHANGELOG.zh.md)

## [1.8.0] - 2026-12-14

### Added

- **Terminal-Lead delivery lifecycle**: a workflow that ends at a terminal Lead
  now distinguishes “engine done” from “answer actually delivered”. `.run.json`
  carries `delivery` (`pending` → `delivered` / `aborted` / `failed` /
  `incomplete` / `empty` / `unknown`), the Lead shows **Delivering** until the
  root turn finishes, and the pending marker survives canvas edits, page
  reloads, and Host restarts.
- **Delivery-aware Run Summary**: while a terminal-Lead answer is pending the
  summary keeps counting; after settlement its total elapsed time and the
  terminal Lead's duration include the delivery wait.
- **Comment selection**: marquee-drag or click a comment header to select it,
  `Shift`/`Ctrl`-click for multi-select, blue outline highlight, and `Delete`
  removes selected comments.

### Changed

- **DSH 0.3.x required**: `engines.dsh` is now `^0.3.0-rc.1`; the client uses
  `remote.models.catalog()` instead of the removed `remote.session.modelCatalog()`.
- **DSH-aligned model menu**: provider groups use DSH's labels and order
  (localized `DeepSeek 账号`, `DeepSeek API`, raw `openai`) with no forced
  uppercase; unset model/reasoning shows **Default** (follows the main chat),
  explicit models show their real effort name (`High` for DeepSeek's declared
  default, `Default` when the provider declares none), and DeepSeek's `off`
  level follows the main chat's hiding policy.
- **New comments default to blue**; existing saved colors are preserved.
- **Editing the canvas during delivery is safe**: `canvas_patch`,
  `canvas_generate`, and preset application no longer overwrite the pending
  delivery marker with `idle`.

### Fixed

- **Host profile store**: the Host now resolves the profile directory through
  `profileContext.dir` instead of relying on `DSH_PROFILE_DIR`, which is only
  injected into tool processes. Canvas/delivery state persists reliably.
- **DSH 0.3 session context**: `sessionIdFromContext` falls back to
  `assembleCtx.session.id` when `agent` is absent.
- **Comment regressions**: standalone notes/frames now default to blue,
  marquee selection includes comments, clicking or dragging a comment shows a
  selection outline, and `Delete` works for comment-only selections.
- **Model menu locale**: provider headers now re-localize immediately when DSH
  switches language; previously the label was cached with the model catalog
  and stayed in the old language until a refetch.
- **Delivery finalization hardening**: single-flight finalization prevents
  double-counting the delivery wait; stale or rejected invocations no longer
  erase a pending marker; `.run.json` patches are guarded by the published
  run's `summary.startedAt`; pending-marker recovery is LRU-bounded and never
  downgrades a newer in-memory marker.
- **Recovery safety**: startup recovery no longer writes `unknown` while the
  root turn is still open and its Agent status is unavailable; an idle event
  or a known-idle Agent still settles it. A failed `.run.json` patch now
  retries once after 1s while retaining the pending marker.

### Internal

- Backend split into `lib/{state,store,spawn,executor,context,tools,delivery}.js`;
  client source split into `src/client/*.js` with a generated, drift-checked
  `client.js`.
- New `delivery` / `store` regression suites; full suite **163 tests** and
  static gate **22/22** passing.

[1.8.0]: https://github.com/Wasabi2575/dsh-workflow-canvas/releases/tag/v1.8.0

# 更新日志

记录 `dsh-workflow-canvas` 的重要变更。版本号遵循
[Semantic Versioning](https://semver.org/)，格式参考
[Keep a Changelog](https://keepachangelog.com/)。

[English changelog](CHANGELOG.md)

## [1.8.0] - 2026-12-14

### 新增

- **终审 Lead 交付语义**：流程停在终审 Lead 时，区分“引擎执行完成”和“回复真正交付”。`.run.json` 写入 `delivery`（`pending` → `delivered` / `aborted` / `failed` / `incomplete` / `empty` / `unknown`），Lead 先显示 **交付中**，根回合真正写完才结束；待交付标记可跨画布编辑、页面刷新和 Host 重启恢复。
- **执行复盘计入交付等待**：终审交付期间总耗时继续实时走秒；结算后总时长与终审 Lead 的耗时都包含交付等待。
- **注释选中**：框选或点击注释标题即可选中，`Shift` / `Ctrl` 多选，蓝色描边高亮，`Delete` 删除选中注释。

### 变更

- **要求 DSH 0.3.x**：`engines.dsh` 改为 `^0.3.0-rc.1`；客户端改用 `remote.models.catalog()`，不再依赖已移除的 `remote.session.modelCatalog()`。
- **模型菜单对齐 DSH**：分组标题与顺序沿用 DSH（本地化 `DeepSeek 账号`、`DeepSeek API`、原始 `openai`），不再强制大写；未指定模型/推理显示 **默认**（跟随主对话），显式模型显示真实档位名（DeepSeek 声明默认档位时为 `High`，提供方未声明默认档位时为 `Default`）；DeepSeek 的 `off` 档位继续按主对话策略隐藏。
- **新建注释默认蓝色**；已保存的注释颜色保持不变。
- **交付期间编辑画布安全**：`canvas_patch`、`canvas_generate` 与应用预设不会再用 `idle` 覆盖待交付标记。

### 修复

- **Host 档案存储**：Host 通过 `profileContext.dir` 解析档案目录，不再依赖只注入工具进程的 `DSH_PROFILE_DIR`；画布与交付状态可可靠持久化。
- **DSH 0.3 会话上下文**：`sessionIdFromContext` 在缺少 `agent` 时回退到 `assembleCtx.session.id`。
- **注释回归**：独立便签/分组框默认改为蓝色；框选可命中注释；点击或拖动注释显示选中描边；仅选中注释时 `Delete` 也能删除。
- **模型菜单语言**：DSH 切换语言后，分组标题会立即重新本地化；此前标题随模型目录缓存，必须重新拉取目录才会变。
- **交付终结加固**：单飞终结避免重复累计交付等待；被拒绝的调用不再误删待交付标记；`.run.json` 写入按已发布运行的 `summary.startedAt` 做条件保护；待交付标记恢复受 LRU 限制，且不会被旧标记降级。
- **恢复安全**：启动恢复在根回合仍未结束、且拿不到 Agent 状态时不再写入 `unknown`；idle 事件或已知 idle 的 Agent 仍会正常结算。`.run.json` 写入失败会在 1 秒后重试一次，并保留待交付标记。

### 内部

- 后端拆分为 `lib/{state,store,spawn,executor,context,tools,delivery}.js`；客户端源码拆分为 `src/client/*.js`，由构建脚本生成并校验漂移的 `client.js`。
- 新增 `delivery` / `store` 回归测试；完整测试 **163 项通过**，静态检查 **22/22**。

[1.8.0]: https://github.com/Wasabi2575/dsh-workflow-canvas/releases/tag/v1.8.0

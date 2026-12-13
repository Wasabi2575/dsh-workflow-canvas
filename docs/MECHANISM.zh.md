# 工作机制与架构原理

中文 | [English](MECHANISM.md)

本文说明 **DSH Workflow Canvas** 的底层实现机制：侧边栏画布（Client）如何与 DSH Host 双向同步、DAG 执行器如何按波次调度子代理与暂停交接、三种连线在运行时的真实差异，以及记忆冷恢复、失败降级和实时状态追踪的工作方式。

---

## 1. 整体架构：Client 与 Host 的双向通道

插件由两部分组成：
- **客户端（`client.js`）**：挂载在 DSH 右侧边栏的 `Workflow` 标签页（`keepMounted: true` 且按 `sessionId` 设 `key` 隔离，收起侧边栏时保留画布状态），负责图形编辑、跨会话实时预设同步、通过可选 `modelDirectories` 服务与 DSH 设置页模型目录实时同步（回退 `remote.models.catalog()`）、全局布局偏好、`rAF` 流畅渲染、可见性自适应轮询与实时状态渲染。
- **Host 侧（`index.js` + `lib/*.js`：`graph` / `presets` / `telemetry` / `state` / `store` / `spawn` / `executor` / `context` / `tools`）**：注册技能 `workflow-canvas`、精简会话级强上下文注入 `systemPrompt.context`、两条命令（`/canvas-sync` 与 `/canvas-stop`），以及 5 个工具（`canvas_inspect`、`canvas_preset`、`canvas_generate`、`canvas_patch`、`canvas_workflow`），负责真实调度子代理、上游超长输出头尾智能裁剪、只读节点瞬态错误自动退避重试、统一中止、LRU 内存/磁盘清理与原子持久化。

```mermaid
flowchart LR
    subgraph Client["客户端画布 (client.js)"]
        UI["画布编辑 / 预设 / 状态胶囊 / 终止"]
        LS["localStorage\n(画布草稿 / 预设 / 偏好)"]
        Poll["workspaceFiles 轮询\n(每 1.5s)"]
        Cat["subagentCatalog 投影监听\n(运行中每 700ms)"]
    end

    subgraph Host["Host 插件 (index.js)"]
        Sync["/canvas-sync & /canvas-stop"]
        Store["原子持久化\n.workflow-canvas-state.json"]
        Tools["canvas_inspect / preset / generate / patch"]
        Exec["canvas_workflow\nDAG 波次执行器"]
        Sub["ctx.subagents\n真实子代理会话"]
    end

    UI <--> LS
    UI -- "启用 / 同步 / 终止\n/canvas-sync & /canvas-stop" --> Sync
    Sync --> Store
    Tools -- "写入 .dsh/canvas/<sid>.json" --> Poll
    Poll -- "时间戳比对 + merge 保留排版" --> UI
    Exec <--> Store
    Exec -- "startActivation / interrupt" --> Sub
    Sub -- "状态与 childId" --> Cat
    Cat --> UI
```

### 双向同步与防覆盖机制
1. **画布 → Host（`pushPlan` → `/canvas-sync`）**：
   - 用户点击 **● 已启用**、手动点击 `↥ 同步`，或在已启用且有未同步改动（`dirty`）且当前未处于运行态（`running`）时发送新消息触发轮次切换，客户端会把当前有效执行计划编码后通过 `/canvas-sync` 推送给 Host；
   - Host 存入 LRU 封顶的 `canvasBySession`，并通过唯一临时文件 `writeFileAtomic` **原子落盘**到 `<DSH_PROFILE_DIR>/.workflow-canvas-state.json`；若当前正暂停在中间 Lead 步骤，`/canvas-sync` 与 `canvas_patch` 均通过 `reconcilePausedLeadState` 校验并热合并：仅修改/增删下游节点与连线、Lead 描述或注释时**完整保留已完成上游结果与 `waitingLead`** 并刷新 `.run.json`，而改到已完成上游节点、总任务、预设或删除待拍板 Lead 时自动清空回 `idle`。
2. **Host → 画布（原子桥接文件 + 可见性感知 `stat` 轮询）**：
   - 当对话调用 `canvas_generate` 或 `canvas_patch` 时，Host 更新 `canvasBySession` 并通过 `writeFileAtomic` 原子写入 `<workspace>/.dsh/canvas/<safeSessionId>.json`（单调递增时间戳 `at`）；
   - 客户端面板先通过 `remote.workspaceFiles.stat` 比对不透明 `version` 指纹（未变更或不存在时 0 次 `read` 与 `JSON.parse`），且在右侧边栏折叠、切 Tab 或切会话时依据 `[data-dockkit-content]` 的 `aria-hidden`/`inert` 完全暂停轮询、展开第 0 帧通过 `MutationObserver` 立即唤醒，启用/运行态 1.5s、空闲禁用态 4s；
   - **本地优先防覆盖**：本地编辑同步记录 `lastLocalEditAtRef` 并 250ms 防抖写入 `localStorage.at`，若本地时间不早于远端文件（`>=`），旧文件不会重复覆盖或清空节点状态；
   - **就地合并（`merge` 模式）**：`canvas_patch` 下发 `mode: "merge"` 与 `removeNodes` / `removeEdges`，客户端按节点 ID 就地合并字段，**完整保留用户手摆坐标与当前视角**，仅给新增节点按上游位置智能排布。

---

## 2. DAG 波次执行与 Lead 暂停交接

调用 `canvas_workflow` 时，Host 的 `executePlan` 按以下流水线运行：

1. **入口剥离与任务解析**：剥离作为总任务容器的入口节点 `lead`（永不作为子代理执行）。若调用时传入 `task` 参数，则覆盖入口 Lead 的总任务（方便直接复用空任务预设）。
2. **成环校验与受控回环校验**：`orderNodes` 在**前向边（`!e.loop`）**上用 Kahn 拓扑排序保证主图无环；`validateLoopEdges` 单独校验受控回环边（`e.loop === true`），要求起点必为条件节点、目标必为严格前向祖先（非入口 Lead）且回环互不交叉。
3. **可达性剪枝**：沿前向边按拓扑顺序计算有效入口路径，空分工且无有效子代理直接输入的 Lead 会阻断路径；下游若另有有效路径则保留。无有效路径的节点、上述无效 Lead、以及有效非祖先 Lead 旁的悬空子代理链会显示虚线并列入 `skipped`；悬空链剪枝到稳定后再导出计划。无出边提示与执行资格分离，合法终端子代理仍执行。运行期依赖、条件剪枝、回退路径与回环处理统一使用过滤后的有效图。先拒绝原图前向环；涉及有效节点的回环在有效图上重新校验，失效即报错而非静默删除。按拓扑顺序一次传播 Lead 祖先位集，避免剥叶时重复扫描整条链；客户端按拓扑／类型／分工缓存分类，纯坐标变化不重算。
4. **事件驱动并发池、条件剪枝、受控回环与断点续跑**：
   - 每个会话的运行进度保存在 `runBySession`，每次结束/熔断还会将快照存入 `lastRunBySession`；
   - 执行器维护一个**可调并发上限**（默认 4，可在 `⋯` 菜单或参数中调为 `1–8`）的**动态并发池（`inFlight` + `Promise.race`）**：
     - 只要有任意在跑子代理完成、空出并发槽位，**任何依赖已满足的下游子代理会立刻启动**，不再傻等同层较慢的兄弟节点；
     - 遇到**条件节点（`kind: "condition"`）**时，以轻量只读模式（`minimal`）+ 严格结构化 `outputSchema` 判断命中分支（支持默认 `if/else`、任意多路 `switch/case` 单选与 `multiMatch` 多选并行），随即阻断未命中出边并用祖先感知 BFS 剪枝未命中分支（包括防止上游 `session-ref` 侧线绕过条件）；若所有分支均未命中或条件节点自身失败，则绝不瞎猜分支，直接跳过中间分支转交最近下游 Lead（无下游 Lead 时熔断暂停）；
     - 遇到命中的**受控回环边（`loop: true, maxIterations: 1–10`）**时（`multiMatch` 下回环优先）：若未超单环上限与全局安全上限（`20` 次），精准重置 `descendants(入口) ∩ ancestors(条件)` 环内节点的运行状态（环外旁路不受影响），把打回理由注入回环入口（同时支持子代理与 `Lead` 节点），并在入口上一轮执行健康时自动复用其热子会话发送增量修正提示词（**与记忆钉选 `memoryChildId` 的优先级**：首轮优先进入钉选/记忆会话；若首轮健康完成，重试轮复用同一热会话发送增量修正；若首轮崩溃、空输出或热会话被 Host 拒绝，则该重试轮跳过 `memoryChildId`/`keepSession` 改开干净新会话带完整背景与打回理由重做，避免在损坏上下文里死循环）；若达到上限则熔断停止回跳，汇总 `1..N` 轮失败理由转交最近下游 Lead 拍板；
     - 遇到**中间 Lead 节点**（支持 `Lead → Lead` 阶段串联）时暂停并返回 `status: "need-lead"`；遇到**末尾终审 Lead**（无剩余下游）时直接一步返回 `status: "done"` 与 `finalLead`，无需多余回调轮次；
   - 支持 **`retryFailed: true`** 或 **`fromNodes: [...]`** 局部重跑：若画布原任务未改且未传入新 `task`，自动继承上次生效的覆盖任务（`effectiveTask`）并复用已成功节点的缓存结果（若画布任务变更或传入新 `task`，自动作废旧缓存）；同时 `briefFor` 会把总任务与全局约束一并下发到下游节点。传 `reset: true` 则从头重跑；传 **`cancel: true`** 或通过画布 **`⏹ 终止`** 触发并发命令 **`/canvas-stop`**（亦对齐 DSH 原生聊天停止按钮）时，立即调用 `subagents.interrupt(cid, { kind: 'user' })`、`drainDescendants([rootAgent])` 与 `rootAgent.cancel({ kind: 'user' }, { keepInbox: true })`，以 `abortPromise` 秒级跳出并发池、阻止拉起备用模型重试，同时保留已完成节点缓存并清空 `waitingLead` / `.run.json`；传入节点 ID 的 **`/canvas-stop <nodeId>`**（对应卡片单节点 `⏹`）则仅中止目标节点并标记中性 `stopped` 状态，阻断其出边经 `recomputeBranchPrune` 剪枝独享下游，让并行兄弟分支继续运行并保存缓存。

```mermaid
sequenceDiagram
    participant Chat as 主对话 (Lead)
    participant Exec as Host 执行器 (executePlan)
    participant Sub1 as 子代理 Wave 1 (并行 ≤4)
    participant Sub2 as 子代理 Wave 2 (并行 ≤4)

    Chat->>Exec: canvas_workflow()
    Exec->>Sub1: 并行 startActivation (节点 A, B)
    Sub1-->>Exec: 返回结果 (或结构化 JSON)
    Note over Exec: 遇到中间 Lead 节点，保留进度暂停
    Exec-->>Chat: status="need-lead" + results + sessions(紫线)
    Note over Chat: Lead 拍板（必要时可直接追问紫线子代理）
    Chat->>Exec: canvas_workflow(leadResult="拍板结论")
    Exec->>Sub2: 并行 startActivation (节点 C, D)
    Sub2-->>Exec: 返回结果
    Exec-->>Chat: status="done" + results + failed + skipped
```

---

## 3. 三种连线的底层语义差异

三种连线不只是视觉颜色区分，在 Host 执行器里对应完全不同的数据与会话通道：

| 连线类型 | 颜色 | 运行时底层行为 |
|---|---|---|
| `prompt` | 灰 | 将上游输出文本作为独立 Markdown 章节拼入下游 `briefFor` prompt。 |
| `structured` | 蓝 | `spawnOnce` 检测到节点有 `structured` 出边时，**自动**在 `startActivation` 中注入 JSON `outputSchema`（`type: "object", additionalProperties: true`）；执行完成后通过 `textOf` 优先提取解析后的 `result.structured` 序列化为 JSON，再以 `` ```json `` 代码块交给下游。 |
| `session` (`session-ref`) | 紫 | **指向子代理时**：查找上游节点的 `childId`（优先进程内 `liveChild`，重启后兜底读落盘 `childByNode`），直接作为 `childId` 传入 `startActivation`，下游**在上游的同一个子会话里继续跑**（完整保留上游上下文与工具历史，无需重新读代码库）；<br>**指向 Lead 时**：在 `need-lead` 返回的 `sessions: [{ label, childId }]` 里上报该子会话 ID，主对话可直接给对应子代理发消息追问或下达补修。 |

---

## 4. 记忆冷恢复、备用模型与失败隔离

### 记忆（`keepSession`）与冷恢复
- Host 维护两层 LRU 封顶映射：`liveChild`（当前进程内活跃会话）和 `childByNode`（随 `.workflow-canvas-state.json` 原子落盘，按 `sessionId::nodeId` 隔离）。
- 节点开启记忆后，再次运行时按 **`memoryChildId`（节点下拉显式钉选）→ `childByNode`（持久化记忆槽）→ `liveChild`（进程内最近会话）** 顺序尝试复用旧 `childId`，确保临时关闭记忆的实验不会覆盖已存记忆。
- **Host 重启后的冷恢复**：重启后 `liveChild` 为空，执行器会用落盘的 `childByNode` 尝试冷恢复；如果 Host 拒绝激活（`activation-failed`），插件会自动清除过期记录并无缝改开新会话，不会卡死工作流。

### 失败恢复、真实错误提取、瞬态重试与熔断隔离
- 执行器严格对齐 DSH 0.3.0 `SubagentResult` 与可选 `sessionQuery` 契约：
  1. **真实错误提取与 `UNSUPPORTED_REASONING_EFFORT` 自动重试**：鉴于宿主 `spawn` 本地捕获路径不填充 `diagnostic`，当子代理返回 `stopReason: "error"` 且缺少 `diagnostic` 时，插件通过可选 `scope.get('sessionQuery')`（`listEvents` + `readEvent` / `readSession`，按 `inheritedEventCount` 排除继承事件）回读子会话持久化日志中 `turn/end.data.reason.error` 的真实错误码与消息；若命中 `UNSUPPORTED_REASONING_EFFORT`，自动剥离 `reasoningEffort` 回退到模型默认档位原地重试一次（同时客户端切换模型也会自动清理不兼容的 `reasoning` 档位）；
  2. **首轮严格 JSON 救援**：当条件或 `structured` 节点已输出严格合法的 JSON 文本但未调用 `structured_output` 工具、被宿主改写为 `error`（无 `diagnostic`）时，直接从输出中救援合法 JSON，零额外重试成本；
  3. **只读瞬态重试与无 Schema 降级**：仅对 `minimal` / `condition` 只读节点在 `429/502/503/504/超时` 等瞬态错误时执行 1 次可中断退避重试（`600ms`），或在非 `max-tokens`/`refusal` 的 Schema 报错时降级无 Schema 重试一次；**永不自动重跑可写 `standard` 节点**；
  4. **备用模型降级与熔断**：若配置了 `fallbackModel` / `fallbackProvider` 则用备用模型重试一次（跨模型切换时自动不沿用主模型的不兼容 `reasoning` 档位）；检测到权限/沙箱拒绝或连续 2 次 `activation-failed` 时主动熔断防白耗额度；其余单点失败记入 `failed` 并在下游 prompt 头部插入警告，不中断无关分支。

---

## 5. 实时状态胶囊与点击直达子会话

1. **节点反查标记**：`spawnOnce` 启动子代理时，固定把 `spec.label` 设为 `<节点名>#<nodeId>`。
2. **状态与遥测实时追踪**：客户端在对话运行期间每 700ms（以及挂载与每轮结束时）读取 `sessions.list` 投影中的 `subagentCatalog` 与 `subagentTiming`，用末尾正则 `/#([^\s#]+)$/` 精准反查子代理状态（`running` 具最高优先级，避免多轮重试被历史记录覆盖）与 `childId`；同时轮询 Host 写入的 `<workspace>/.dsh/canvas/<sid>.run.json` 获取条件判决（`decisions`）、剪枝集（`pruned`）、阻断边（`blockedEdges`）、回环实时轮次（`loopCounts` / `nodeAttempts`）、待拍板状态（`waitingLead`）以及零 Token 复盘快照（`summary`：各节点耗时、回退/续接标记、终审交付等待与回环历史，绝不注入模型上下文）。
3. **Lead「待拍板」权威状态、禁用态隔离、统一终止与执行复盘**：优先以 `.run.json` 报告的权威状态为准（`need-lead` 高亮 **`⏸ 待拍板`**，`halted` / `done` / `idle` 绝不误回弹锁死），仅在缺失 `.run.json` 时回退到前向边启发式推导；画布未启用（`!enabled`）时主对话的普通任务绝不会点亮 `⏹ 终止` 或入口 Lead 运行态；左上角 **`⏹ 终止`** 按钮常态可见（空闲灰标、启用且运行或待拍板时亮红）；左下角 **复盘** 胶囊同样常驻可见（运行前呈灰色，运行后亮起并同步 `⋯ → 📊 执行复盘` 展示本地统计与一键导出 Markdown）。
4. **终审 Lead 交付语义**：流程停在终审 Lead 时，`.run.json` 写入 `delivery`（`pending` → `delivered` / `aborted` / `failed` / `incomplete` / `empty` / `unknown`）。Host 在该根 Agent 进入 `idle` 后读取根回合 `turn/end.reason` 判定（`delivered` 还要求最终 assistant 文本非空），因此 Lead 会先显示 **交付中**，真正写完才变绿。交付期间入口显示 **等待本轮回复** 且不提供任何 `⏹`；终态运行不再暴露节点级/全局停止，残留的 `running` 节点会按已发布的 summary 状态收口。交付完成后用 `turn/end.time` 扩展 summary 总时长与终审 Lead 耗时，冷恢复不会把停机时间计入。
5. **一键直达真实子对话**：点击任意子代理节点左下角状态胶囊（如 `进行中 ↗` / `已完成 ↗`），客户端调用 `sidebarRight.openResource('dsh-resource://subagentchat/session/<childId>?parent=<sessionId>&mode=<mode>', { kind: 'subagentchat', preferNewPane: true })`，直接在新侧边窗格打开该子代理的真实对话记录。
6. **分组注释框与独立便签**：注释元数据通过 `/canvas-sync` 与 `.dsh/canvas/<sid>.json` 在端到端间同步（AI 侧仅读写语义字段 `id` / `title` / `body` / `color` / `fontSize` / `nodeIds`，绝不参与 DAG 执行或消耗子代理 Token）。新建注释默认蓝色；框选或点击标题可选中（蓝色描边），`Delete` 删除选中注释。

---

## 6. 会话级强上下文、Skill 与工具引导机制

为了让模型在开启画布后稳定、准确地遵循编排而又不污染其它会话或子代理，插件采用四层协同引导：
1. **会话级 `systemPrompt.context` 强注入**：仅对画布处于「`● 已启用`」的当前主会话（按 `sessionId` 严格匹配，绝不泄漏到子代理）每轮自动注入画布摘要（节点概览、受控回环条数、全局参考数、记忆/权限/断点续跑提示；若暂停在中间 Lead 则注入待拍板说明、`leadResult` / `cancel: true` / `reset: true`、下游热改 `canvas_patch` 提示与回环打回理由）。
2. **Skill 目录注册**：`index.js` 通过 `ctx.skills.registerProvider` 注册内置技能 `workflow-canvas`，摘要中包含中英触发词（`画布 / 工作流 / 预设 / 条件分支 / 回环 / 注释`）与全部 5 个 `canvas_*` 工具名；正文读取自 [skills/workflow-canvas/SKILL.md](../skills/workflow-canvas/SKILL.md)。
3. **工具说明互指**：`canvas_inspect`、`canvas_preset`、`canvas_generate`、`canvas_patch`、`canvas_workflow` 的工具描述协同引导模型按需加载 `workflow-canvas` 技能，而工具定义始终在上下文中。
4. **项目级锁定（可选）**：在项目 `AGENTS.md` 中加一行显式指令，可在任意对话中实现最高触发稳定性。

window.__ModuleLoader__.load({
  // Must stay identical to the published package name; DSH matches the sidebar
  // client bundle by this id and silently skips loading if it drifts.
  id: 'dsh-workflow-canvas',
  factory(require) {
    // === SECTION: prelude — React aliases, LiveElapsedText, dock visibility, workspaceFiles resolver ===
    const React = require('react');
    const h = React.createElement;
    const useState = React.useState;
    const useRef = React.useRef;
    const useEffect = React.useEffect;
    const useMemo = React.useMemo || ((fn) => fn());
    const Component = React.Component;

    /** Isolated 1s elapsed timer so live ticks never re-render the full canvas tree. */
    function LiveElapsedText({ active, startedAt, endedAt, style }) {
      const [now, setNow] = useState(() => Date.now());
      const spanRef = useRef(null);
      useEffect(() => {
        if (!active) return undefined;
        setNow(Date.now());
        const id = setInterval(() => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
          if (isDockElementHidden(spanRef.current)) return;
          setNow(Date.now());
        }, 1000);
        return () => clearInterval(id);
      }, [active, startedAt]);
      if (typeof startedAt !== 'number') return null;
      const ms = Math.max(0, (typeof endedAt === 'number' ? endedAt : now) - startedAt);
      return h('span', { ref: spanRef, style }, ' · ' + formatDurationMs(ms));
    }

    /**
     * Source-verified DSH 0.2.2-rc.5 panel visibility check:
     * - `[data-dockkit-content]` is unique and non-nested per tab, and toggles `aria-hidden="true"`
     *   and `inert = true` on frame 0 across ALL 3 hidden states (tab switch, session switch, collapsed sidebar).
     * - Trusting `dockHost` directly avoids `checkVisibility()`'s 0.3s CSS slide-transition lag on collapse.
     * - Fall back to `offsetParent` / `checkVisibility` only outside a dockkit host container.
     */
    function isDockElementHidden(el) {
      if (!el) return false;
      if (typeof el.closest === 'function') {
        const dockHost = el.closest('[data-dockkit-content]');
        if (dockHost) {
          if (typeof dockHost.getAttribute === 'function' && dockHost.getAttribute('aria-hidden') === 'true') return true;
          if (dockHost.inert === true) return true;
          if (dockHost.hidden === true) return true;
          return false;
        }
      }
      if (el.offsetParent === null) return true;
      if (typeof el.checkVisibility === 'function') {
        try {
          if (!el.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true })) return true;
        } catch (_e) { /* ignore older engines */ }
      }
      return false;
    }

    /** Resolved lazily so a missing namespace can never fail plugin load. */
    let workspaceFilesService = null;
    function resolveWorkspaceFiles(ctx) {
      if (workspaceFilesService) return workspaceFilesService;
      try {
        if (ctx && typeof ctx.get === 'function') {
          workspaceFilesService = ctx.get('remote.workspaceFiles') || null;
        }
      } catch (_e) { /* service absent */ }
      if (!workspaceFilesService) {
        try {
          workspaceFilesService = (ctx && ctx.remote && ctx.remote.workspaceFiles) || null;
        } catch (_e) { /* proxy refuses unknown namespaces */ }
      }
      return workspaceFilesService;
    }

    // === SECTION: constants — tab ids, storage keys, geometry/loop/effect constants, ensureStyles ===
    const TAB_ID = '@local/dsh-workflow-canvas';
    const KIND = 'workflow';
    const STORAGE_PREFIX = 'dsh-workflow-canvas:v1:';
    const PRESET_KEY = STORAGE_PREFIX + 'presets';
    const PRESET_CHANGE_EVENT = 'dsh-wc-presets-changed';
    const DIRECTION_KEY = STORAGE_PREFIX + 'direction';
    const SHORTCUTS_KEY = STORAGE_PREFIX + 'shortcuts';
    const DEFAULT_SHORTCUTS = {
      addNode: 'Shift+A',
      addComment: 'C',
      duplicate: 'Shift+D',
      delete: 'Delete',
      undo: 'Ctrl+Z',
      redo: 'Ctrl+Shift+Z',
      fitView: '',
      autoLayout: '',
      toggleDir: '',
    };
    const SHORTCUT_ORDER = ['addNode', 'addComment', 'duplicate', 'delete', 'undo', 'redo', 'fitView', 'autoLayout', 'toggleDir'];

    const COMMENT_MIN_W = 180;
    const COMMENT_MIN_H = 96;
    const COMMENT_DEFAULT_W = 260;
    const COMMENT_DEFAULT_H = 148;
    const COMMENT_HEADER_H = 30;
    const COMMENT_COLORS = [
      { id: 'gray', accent: '#8a8f98', border: 'rgba(138,143,152,0.52)', bg: 'rgba(138,143,152,0.08)', headBg: 'rgba(138,143,152,0.16)' },
      { id: 'blue', accent: '#2f81f7', border: 'rgba(47,129,247,0.54)', bg: 'rgba(47,129,247,0.08)', headBg: 'rgba(47,129,247,0.16)' },
      { id: 'green', accent: '#3fb950', border: 'rgba(63,185,80,0.54)', bg: 'rgba(63,185,80,0.08)', headBg: 'rgba(63,185,80,0.16)' },
      { id: 'amber', accent: '#d29922', border: 'rgba(210,153,34,0.56)', bg: 'rgba(210,153,34,0.08)', headBg: 'rgba(210,153,34,0.16)' },
      { id: 'purple', accent: '#a371f7', border: 'rgba(163,113,247,0.54)', bg: 'rgba(163,113,247,0.08)', headBg: 'rgba(163,113,247,0.16)' },
      { id: 'red', accent: '#e5534b', border: 'rgba(229,83,75,0.54)', bg: 'rgba(229,83,75,0.08)', headBg: 'rgba(229,83,75,0.16)' },
    ];
    const COMMENT_FONT_SIZES = { sm: 12, md: 15, lg: 19 };

    const NODE_W = 216;
    const NODE_H = 234;
    const PORT = 12;
    const SOCKET_BAND_TOP = 176;
    const ROW_H = 18;
    const COND_ROW_H = 20;
    const BRANCH_COLORS = ['#3fb950', '#e5534b', '#2f81f7', '#d29922', '#a371f7', '#39c5cf', '#f778ba', '#f0883e'];
    const LOOP_COLORS = ['#f0883e', '#39c5cf', '#f778ba', '#a371f7', '#d29922'];
    const MAX_LOOP_ITERATIONS = 10;
    const DEFAULT_LOOP_ITERATIONS = 3;
    const CONTENT_W = 2400;
    const CONTENT_H = 1600;
    /** World origin offset: keeps negative node coordinates inside the scroll area. */
    const WORLD_PAD = 2000;

    const FX_KEY = STORAGE_PREFIX + 'fx';
    const FX_LEVELS = ['minimal', 'standard', 'vivid'];
    const PARALLEL_KEY = STORAGE_PREFIX + 'maxParallel';
    const PARALLEL_STEPS = [1, 2, 4, 6, 8];
    const STYLE_ID = 'dsh-workflow-canvas-styles';

    /** Inject scoped CSS keyframes once; never touches host selectors. */
    function ensureStyles() {
      try {
        if (typeof document === 'undefined' || !document.head) return;
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = [
          '@keyframes dsh-wc-pulse-ring {',
          '  0%, 100% { box-shadow: 0 0 0 1px rgba(47,129,247,0.45), 0 0 10px rgba(47,129,247,0.16); }',
          '  50% { box-shadow: 0 0 0 2px rgba(47,129,247,0.8), 0 0 18px rgba(47,129,247,0.34); }',
          '}',
          '@keyframes dsh-wc-pulse-vivid {',
          '  0%, 100% { box-shadow: 0 0 0 2px rgba(47,129,247,0.55), 0 0 14px rgba(47,129,247,0.28); }',
          '  50% { box-shadow: 0 0 0 3px rgba(47,129,247,0.92), 0 0 28px rgba(47,129,247,0.52); }',
          '}',
          '@keyframes dsh-wc-dash {',
          '  from { stroke-dashoffset: 28; }',
          '  to { stroke-dashoffset: 0; }',
          '}',
          '@keyframes dsh-wc-shimmer {',
          '  0% { background-position: 200% 0; }',
          '  100% { background-position: -200% 0; }',
          '}',
          '@keyframes dsh-wc-dot {',
          '  0%, 100% { opacity: 1; transform: scale(1); }',
          '  50% { opacity: 0.42; transform: scale(0.82); }',
          '}',
          '.dsh-wc-node { transition: box-shadow 180ms ease, border-color 180ms ease, opacity 180ms ease; }',
          '.dsh-wc-node:hover { box-shadow: 0 4px 16px rgba(0,0,0,0.24); }',
          '.dsh-wc-running-std { animation: dsh-wc-pulse-ring 2.1s ease-in-out infinite; }',
          '.dsh-wc-running-vivid { animation: dsh-wc-pulse-vivid 1.65s ease-in-out infinite; }',
          '.dsh-wc-topbar-vivid { background-size: 220% 100% !important; animation: dsh-wc-shimmer 1.8s linear infinite; }',
          '.dsh-wc-edge-flow { stroke-dasharray: 8 6; animation: dsh-wc-dash 0.8s linear infinite; }',
          '.dsh-wc-dot-live { display: inline-block; animation: dsh-wc-dot 1.5s ease-in-out infinite; }',
        ].join('\n');
        document.head.appendChild(style);
      } catch (_e) { /* non-DOM or restricted host */ }
    }

    // One socket per channel type: a link can only join the same type.
    const SOCKET_TYPES = [
      { id: 'prompt', label: 'prompt', color: '#8a8f98' },
      { id: 'structured', label: 'structured', color: '#2f81f7' },
      { id: 'session-ref', label: 'session', color: '#a371f7' },
    ];

    /** Fallback effort ids when the model catalog carries no reasoning metadata. */
    const REASONING_FALLBACK = ['low', 'medium', 'high'];

    const LANG_KEY = STORAGE_PREFIX + 'lang';
    const LANG_CHANGE_EVENT = 'dsh-wc-lang-changed';
    const STARTER_COLLAPSED_KEY = STORAGE_PREFIX + 'starterCollapsed';
    // === SECTION: i18n — I18N zh/en string tables ===
    const I18N = {
      zh: {
        addAgent: '+ 子代理', addLead: '+ Lead', addCond: '+ 条件', undo: '↶ 撤销', redo: '↷ 重做', sync: '↥ 同步',
        enabled: '● 已启用', disabled: '○ 已禁用', save: '☆ 保存',
        presets: '☰ 预设',
        pickModel: '选择模型', loadingModels: '加载中…', defaultEffort: '默认',
        leadThis: 'Lead（本对话）',
        tipSocketOut: '通用输入口（接收 prompt / structured / session / 条件分支）；拖出可断开最近一条连线',
        tipSocketIn: '从这里拖出连线 / 也可以把输入口拖到这里',
        tipCondTrue: '条件满足（pass=true）时走这条分支，连到任意下游节点左侧入口',
        tipCondFalse: '条件不满足（pass=false）时走这条分支，连到任意下游节点左侧入口',
        tipBranchOut: '命中该分支时走这条连线，拖到任意下游节点左侧入口',
        addBranch: '+ 分支',
        branchPh: '分支名',
        delBranchTip: '删除该分支（至少保留 2 路）',
        matchSingle: '单选',
        matchMulti: '多选',
        tipMatchMode: '单选：最多命中 1 条最匹配分支（全不满足则跳过中间分支并直达最近 Lead）；多选：所有满足条件的分支同时并行执行，全不满足则直达最近 Lead',
        tipExpandEdit: '展开大输入框编辑',
        tipExpandBranch: '展开大输入框编辑该分支的条件',
        branchEditTitle: '分支条件',
        condLabel: '条件',
        condPh: '判断条件或分流规则：例如成功走「是」，失败走「否」',
        delNodeTip: '删除节点（可用 ↶ 撤销 找回）',
        deletedNode: '节点已删除，可点「撤销」找回',
        orphanTip: '没有从入口 Lead 连通的有效路径（可能经过无效 Lead），运行时会被跳过',
        syncOff: '自动同步不可用',
        syncNoSession: '无会话 id',
        syncReadFail: '读取失败: ',
        syncApplied: '已应用生成结果',
        syncBadFile: '文件内容无效',
        generated: '已从对话生成画布',
        dupName: '已存在，请换一个名字',
        model: '模型', reason: '推理', role: '分工', task: '任务', taskPh: '本次任务：例如把这批反馈归类并给出建议',
        rolePhLead: '我自己这一步做什么', rolePhAgent: '这个子代理做什么',
        memory: '记忆', scope: '能力',
        sep: ': ', on: '开', off: '关', none: '无',
        scopeMinimal: 'minimal（只读思考）', scopeStandard: 'standard（全部工具）',
        fallbackModel: '备用',
        stPending: '未执行', stRunning: '进行中', stDone: '已完成', stFailed: '失败', stStopped: '已终止',
        stOrphan: '未连通', stLead: '由对话执行', stLeadReady: '待拍板',
        presetEmpty: '保存后可在任意新对话一键载入', del: '删除这个预设',
        presetSaveTitle: '保存当前画布（可在新会话一键载入）',
        presetNamePh: '起个名字后回车保存…',
        myPresets: '我的预设（跨会话复用）',
        needName: '请先给预设起个名字',
        savedPreset: '已保存预设', saveFailed: '保存失败（存储不可用）',
        loadedPreset: '已载入预设', invalidPreset: '预设内容无效', deletedPreset: '已删除预设',
        syncFailed: '同步失败', upToDate: '已是最新', syncedToHost: '已同步到 Host',
        syncedWithStdWarn: '已同步（含可写/命令节点，请确认主对话权限已放开）',
        syncedPausedLead: '已同步（仅调整下游时将保留 Lead 暂停进度）',
        cannotOpen: '无法打开会话', undoDone: '已撤销', undoNone: '没有可撤销的操作', redoDone: '已重做', redoNone: '没有可重做的操作',
        leadLocked: '入口 Lead 不能删除',
        tipLead: 'Lead 步骤在主对话执行（暂停待拍板 / 终审完成状态会同步显示在画布上）',
        tipOrphan: '没有从入口 Lead 连通的有效路径，运行时会被跳过', tipStatus: '子代理节点的运行状态',
        tipResetZoom: '点击回到 100% 并聚焦 Lead；左右拖拽可连续缩放',
        tipLocate: '自适应缩放并居中，让所有节点完整显示在视野内',
        locate: '⊡ 全览',
        importBtn: '⇩ 导入',
        importOk: '已导入画布，共 ',
        tipMore: '更多',
        help: '使用说明',
        helpTitle: '怎么用这个画布',
        close: '关闭',
        cutLinks: '右键划断连线',
        linkCut: '已断开一条连线',
        tipToggle: '启用/禁用此画布（启用后我才能执行它）',
        clearShortcut: '清除快捷键',
        langAuto: '跟随 DSH',
        presetSearchPh: '搜索预设或节点…',
        presetNoMatch: '没有匹配的预设',
        starterToggleTip: '点击折叠 / 展开内置示例模板',
        helpTabStart: '快速上手',
        helpTabNodes: '节点与连线',
        helpTabTips: '快捷键与技巧',
        helpStep1Title: '写清本次目标',
        helpStep1Desc: '在入口 Lead 填写「本次任务」（也可留空，启用后直接在聊天里发任务）。',
        helpStep2Title: '搭建流程',
        helpStep2Desc: '从右上角「☰ 预设」套模板，或按 Shift+A 加节点，把右侧输出口拖到下一节点左侧入口连线。',
        helpStep3Title: '启用并开跑',
        helpStep3Desc: '点「● 已启用」后点入口「▶ 运行」（或对话说「跑一次」）。遇 Lead 暂停拍板时改下游可热生效，随时可点「⏹ 终止」。',
        helpAiTip: '不想手画？直接在对话说「帮我搭一个 XXX 工作流」或「把某节点改成…」，AI 会自动生成或原地微调画布。',
        helpNodesSec: '节点类型',
        helpNodeAgent: '独立子会话，可分别配模型 / 推理 / 能力 / 备用模型 / 记忆 / + 参考',
        helpNodeLead: '主对话直接执行：放中间暂停拍板（可续接 session 子会话），放末尾汇总交付',
        helpNodeCond: '轻量只读裁判：支持「是/否」或「+ 分支」多路分流，分支连回上游即可形成 ↺ 受控重试回环',
        helpLinksSec: '连线类型（由右侧输出口决定，左侧为统一入口）',
        helpLinkPrompt: '灰 · prompt：传递纯文本结果',
        helpLinkStruct: '蓝 · structured：传递结构化 JSON',
        helpLinkSession: '紫 · session：复用上游子代理热会话',
        helpTipAdd: '光标处新建节点',
        helpTipSelectKey: '框选 / Shift',
        helpTipSelect: '空白处左键拖框或 Shift 点选多个节点（可批量移动、套注释框或右键设回环）',
        helpTipDupDel: '复制 / 删除选中节点',
        helpTipComment: '加注释便签 / 给选中节点套分组框（拖标题连带框内节点，按 Alt 只移框）',
        helpTipCutKey: '右键',
        helpTipCut: '按住右键划过断连线；右键点节点/连线/空白开快捷菜单',
        helpTipPan: '中键或 Space + 拖拽平移，滚轮缩放',
        helpTipUndo: '撤销 / 重做（含移动与横竖排切换），Esc 关闭弹窗',
        helpTipInspectKey: '状态 / 复盘',
        helpTipInspect: '点状态胶囊 ↗ 打开子对话，运行中点旁边的 ⏹ 可单独终止该节点（不影响并行分支）；左下角复盘零 Token 查看耗时与分支',
        helpOpenShortcuts: '⌨ 自定义快捷键…',
        openChat: '会话',
        tipOpenRun: '点击打开该子代理的对话记录',
        exportBtn: '⇧ 复制 JSON',
        exportOk: '已复制画布 JSON 到剪贴板',
        exportFail: '复制失败（剪贴板不可用）',
        autoLayoutBtn: '⊞ 自动排版',
        layoutDone: '已自动整理布局',
        clearCanvasBtn: '✕ 清空画布',
        newBlankCanvas: '＋ 新建空白画布',
        clearedCanvas: '已清空画布（可用 ↶ 撤销）',
        cycleBlocked: '不能形成环，已阻止连线',
        leadToLeadBlocked: 'Lead 节点不能直接连到另一个 Lead，请在中间放入子代理',
        builtinTemplates: '内置示例模板',
        duplicatedNodes: '已复制节点',
        deletedNodes: '已删除节点（可用 ↶ 撤销）',
        addMenuTitle: '新建节点 (Shift+A)',
        addMenuLinkTitle: '拖线新建并自动连线',
        stPruned: '已跳过',
        tipPruned: '未被条件分支命中，已跳过执行（不消耗额度）',
        verdictReasonTitle: '条件判决理由',
        verdictMatched: '命中分支：',
        verdictFallback: '已跳过中间分支 → 转交 Lead：',
        verdictNoReason: '（裁判未附额外说明）',
        tipVerdictChip: '点击查看完整判断理由',
        stopSent: '已发送终止指令',
        stopWaitingDone: '已结束等待拍板并终止流程',
        stopFailed: '终止请求失败',
        stopNodeTip: '仅终止此节点（不影响其他并行分支）',
        stopNodeSent: '已发送单节点终止指令',
        stopNodeFailed: '单节点终止失败',
        ctxStopNode: '⏹ 终止此节点',
        presetDirTB: '竖',
        presetDirLR: '横',
        runStarted: '已向当前会话发起画布执行',
        runFailed: '发起运行失败',
        runSendUnavailable: '当前宿主不支持从画布直接发起对话，请在聊天框发送消息启动',
        dirLR: '⇄ 横排',
        dirTB: '⇅ 竖排',
        tipDir: '切换画布流向（横排 → / 竖排 ↓），竖排更适合窄侧边栏，切换时自动重排（可 ↶ 撤销）',
        condSideR: '右出',
        condSideL: '左出',
        tipCondSide: '竖排模式下切换分支输出口在左侧或右侧',
        refsBtn: '参考',
        refsTitleGlobal: '全局参考 / 约束（注入所有节点）',
        refsTitleNode: '节点参考 / 约束',
        refsAdd: '+ 添加参考',
        refsPh: '文件路径、URL 或约束条款，如 src/auth.js',
        refsEmpty: '点击下方按钮添加参考文件、路径或规范约束（最多 16 条）',
        tipRefs: '附加参考文件、目录或约束清单，运行时自动注入提示词',
        delRefTip: '删除该参考项',
        ctxNodeTitle: '节点操作',
        ctxEdgeTitle: '连线操作',
        ctxCanvasTitle: '画布操作',
        ctxDup: '复制节点',
        ctxDelNode: '删除节点',
        ctxOpenChat: '打开子代理对话 ↗',
        ctxEditText: '展开编辑文本',
        ctxManageRefs: '管理参考清单',
        ctxDelEdge: '删除连线',
        ctxInsertAgent: '在此插入子代理',
        ctxInsertCond: '在此插入条件节点',
        ctxLangToggle: '界面语言 / Language',
        ctxMakeLoop: '↺ 设为回环',
        ctxMakeLoopAuto: '↺ 设为回环（自动补条件）',
        ctxEditLoop: '↺ 修改回环次数',
        ctxRemoveLoop: '取消回环',
        loopCreated: '已创建回环（默认最多重试 3 次，点 ↺ 徽章可调）',
        loopCreatedAutoCond: '已自动补条件节点并创建回环（点 ↺ 徽章可调次数）',
        loopOverlap: '不支持交叉或重叠的回环',
        loopModalTitle: '最大重试次数 (1–10)',
        loopTipPill: '点击调整最大回环重试次数（1–10）或取消回环',
        loopAutoCondLabel: '是否通过？',
        loopAutoCondRole: '判断上游步骤是否执行成功并达到预期；全部达标走「是」，未达标或报错走「否」回环重做。',
        loopRetryBranch: '重做',
        loopPrunedNotice: '（内部连线断开，已清理失效回环）',
        shortcutsMenu: '⌨ 快捷键设置',
        shortcutsTitle: '快捷键设置',
        shortcutsHint: '点击右侧按键框后按下新组合键；按 Esc 取消录制，点 × 清除绑定。',
        shortcutsReset: '恢复默认',
        shortcutsPress: '请按键…',
        shortcutsUnset: '未设置',
        shortcutsResetOk: '快捷键已恢复默认',
        shortcutsConflict: '已更新快捷键（原冲突项已清空）',
        scAddNode: '新建节点（光标处）',
        scDuplicate: '复制选中节点与连线',
        scDelete: '删除选中节点',
        scUndo: '撤销',
        scRedo: '重做',
        scFitView: '全览居中',
        scAutoLayout: '自动排版',
        scToggleDir: '切换横排 / 竖排',
        scAddComment: '添加注释 / 框选分组',
        addComment: '💬 注释',
        ctxGroupComment: '💬 用注释框分组',
        ctxAddComment: '💬 添加注释',
        ctxCommentTitle: '注释操作',
        ctxEditComment: '编辑备注与样式',
        ctxRenameComment: '重命名标题',
        ctxDupComment: '复制注释',
        ctxDelComment: '删除注释',
        commentDefaultTitle: '分组注释',
        commentNoteTitle: '备注',
        commentTitlePh: '输入注释标题…',
        commentBodyPh: '输入补充说明、约定或设计备注…',
        commentBodyHint: '点击编辑备注…',
        commentHeaderTip: '点击改标题；按住拖动移动注释框与框内节点（按住 Alt 仅移动注释框）',
        commentStyleTip: '编辑备注、颜色、字号与缩放可读性',
        commentDelTip: '仅删除注释框（保留框内节点）',
        commentResizeTip: '拖动调整注释框大小',
        commentColorLabel: '颜色',
        commentSizeLabel: '字号',
        commentZoomLabel: '缩小时保持标题可读',
        commentSizeSm: '小',
        commentSizeMd: '中',
        commentSizeLg: '大',
        commentDeleted: '已删除注释（可用 ↶ 撤销）',
        commentAdded: '已添加注释',
        fxLabel: '视觉效果',
        fxMinimal: '极简',
        fxStandard: '标准',
        fxVivid: '炫酷',
        maxParallelLabel: '最大并发',
        tipMaxParallel: '默认 4 路并行（可选 1 / 2 / 4 / 6 / 8）。并发过高容易触发 API 限流（429）、增加多子代理同时写同一工作区的文件冲突，并放大单轮报错时的额度消耗；纯只读调研可适当调高。',
        tipLeadReady: '上游节点已全部完成，正等待在对话里拍板继续',
        stDeadEnd: '无出边',
        stNoOutput: '下游无效',
        tipRunState: '运行状态：',
        tipNoOutput: '该节点的下游均不生效，运行时跳过；请将产出连接到有效节点或 Lead',
        tipTerminal: '该节点没有出边，仍可作为终端节点执行；需要传递产出时，请连接下游节点或 Lead',
        tipDeadEnd: '该子代理没有下游连线，运行时不生效；请连入下游节点或终审 Lead',
        stSoloLead: '待填分工',
        tipSoloLead: '该 Lead 阶段未连入子代理且分工为空，填写分工后即可作为主对话阶段运行',
        singleModelHint: '当前仅 1 个可用模型，暂无其它备用路由',
        importNone: '剪贴板里没有可识别的画布数据',
        importBad: '画布数据格式不对',
        tipSync: '把当前画布同步给 Host（会在对话里留一条同步记录）',
        tipUndo: '撤销上一步结构改动', tipRedo: '重做上一步撤销的改动（Ctrl+Shift+Z / Ctrl+Y）', tipSave: '把当前画布保存为预设（可在新会话载入）',
        tipPresets: '保存当前画布、跨会话复用，或载入内置模板', tipModel: '推理等级（默认 = 该模型声明的 defaultEffort）',
        tipMemory: '记忆：复用这个节点上一次的会话（跨运行及重启后可恢复）',
        memLatest: '最新',
        memLatestOpt: '自动（最新记忆）',
        memRunOpt: '第 {n} 次会话',
        memEmpty: '运行后这里会列出可选的历史会话',
        tipMemoryPick: '选择要续接的历史子会话（默认自动沿用最新记忆）',
        tipPreset: '能力范围（点一下切换，受主对话权限上限约束）：standard = 全部工具（读写文件、跑命令、子代理、工作流、网页、办公）；minimal = 只读思考（文件读写关闭，没有子代理/工作流/网页）',
        tipFallback: '失败重试：该节点出错时自动换一个模型再跑一次',
        runSummaryBtn: '复盘',
        runSummaryMenu: '📊 执行复盘',
        runSummaryTitle: '执行复盘摘要',
        runSummaryEmpty: '当前会话还没有运行记录',
        runSummaryCopy: '⧉ 复制 MD',
        runSummaryCopied: '已复制 Markdown 复盘报告',
        runSummaryElapsed: '总耗时',
        runSummaryDone: '已完成',
        runSummaryLoops: '回环重试',
        runSummaryParallel: '并发上限',
        runSummaryNodesHead: '节点耗时与状态',
        runSummaryLoopsHead: '回环记录',
        runSummaryFallback: '备用回退',
        runSummaryContinued: '续接会话',
        runSummaryReused: '缓存复用',
        runSummaryRuns: '{n} 轮',
        runSummaryExhausted: '已达上限',
        runSummaryFocusTip: '点击居中定位到该节点',
        runSummaryOpenChatTip: '打开该子代理会话',
        runSummaryTip: '查看本次工作流耗时、节点状态、条件分支与回环复盘（零额外 Token）',
        runStRunning: '运行中',
        runStDone: '已完成',
        runStWaiting: '待拍板',
        runStHalted: '已终止',
        runStFailed: '失败',
        runStEmpty: '空输出',
        runStPruned: '跳过',
        runStPending: '未启动',
      },
      en: {
        addAgent: '+ Subagent', addLead: '+ Lead', addCond: '+ Condition', undo: '↶ Undo', redo: '↷ Redo', sync: '↥ Sync',
        enabled: '● ON', disabled: '○ OFF', save: '☆ Save',
        presets: '☰ Presets',
        pickModel: 'Pick a model', loadingModels: 'Loading…', defaultEffort: 'default',
        leadThis: 'Lead (this chat)',
        tipSocketOut: 'Universal input (accepts prompt / structured / session / branch); drag away to detach latest link',
        tipSocketIn: 'Drag out to link, or drop an input here',
        tipCondTrue: 'Runs when condition passes (pass=true); connect to any downstream input',
        tipCondFalse: 'Runs when condition fails (pass=false); connect to any downstream input',
        tipBranchOut: 'Runs when this branch matches; connect to any downstream input',
        addBranch: '+ Case',
        branchPh: 'Branch name',
        delBranchTip: 'Remove this branch (minimum 2)',
        matchSingle: 'Single',
        matchMulti: 'Multi',
        tipMatchMode: 'Single: pick at most 1 best-matching branch (if none match, skip branches and jump to nearest Lead). Multi: run all matching branches in parallel (if none match, jump to nearest Lead).',
        tipExpandEdit: 'Expand larger editor',
        tipExpandBranch: 'Expand larger editor for this branch condition',
        branchEditTitle: 'Branch condition',
        condLabel: 'Condition',
        condPh: 'Condition or switch rule, e.g. pass vs minor fix vs rewrite',
        delNodeTip: 'Delete this node (undo with ↶)',
        deletedNode: 'Node deleted, use Undo to restore it',
        orphanTip: 'No active path from entry Lead (possibly blocked by an inactive Lead); skipped at run time',
        syncOff: 'Auto-sync unavailable',
        syncNoSession: 'No session id',
        syncReadFail: 'Read failed: ',
        syncApplied: 'Generated canvas applied',
        syncBadFile: 'File content is invalid',
        generated: 'Canvas generated from chat',
        dupName: 'already exists, pick another name',
        model: 'Model', reason: 'Reasoning', role: 'Role', task: 'Task', taskPh: 'Task, e.g. classify these reports and suggest actions',
        rolePhLead: 'What I do in this step', rolePhAgent: 'What this subagent does',
        memory: 'Memory', scope: 'Scope',
        sep: ': ', on: 'on', off: 'off', none: 'none',
        scopeMinimal: 'minimal (read-only thinking)', scopeStandard: 'standard (all tools)',
        fallbackModel: 'Fallback',
        stPending: 'Pending', stRunning: 'Running', stDone: 'Done', stFailed: 'Failed', stStopped: 'Stopped',
        stOrphan: 'Unlinked', stLead: 'Runs in chat', stLeadReady: 'Ready',
        presetEmpty: 'Saved canvases appear here in every new chat', del: 'Delete this preset',
        presetSaveTitle: 'Save current canvas (reuse in any new chat)',
        presetNamePh: 'Name this canvas…',
        myPresets: 'Saved presets (all sessions)',
        needName: 'Name the preset first',
        savedPreset: 'Saved preset', saveFailed: 'Save failed (storage unavailable)',
        loadedPreset: 'Loaded preset', invalidPreset: 'Preset content is invalid', deletedPreset: 'Deleted preset',
        syncFailed: 'Sync failed', upToDate: 'Already up to date', syncedToHost: 'Synced to host',
        syncedWithStdWarn: 'Synced (has write/tool nodes — check main chat permission mode)',
        syncedPausedLead: 'Synced (downstream edits keep paused Lead progress)',
        cannotOpen: 'Cannot open the session', undoDone: 'Undone', undoNone: 'Nothing to undo', redoDone: 'Redone', redoNone: 'Nothing to redo',
        leadLocked: 'The entry Lead cannot be deleted',
        tipLead: 'Lead steps run in the main chat (paused / completed Lead status syncs to the canvas)',
        tipOrphan: 'No active path from entry Lead; skipped at run time', tipStatus: 'Subagent run status',
        tipResetZoom: 'Click to reset to 100% on Lead; drag left/right to scrub zoom',
        tipLocate: 'Fit all nodes into the visible canvas',
        locate: '⊡ Fit',
        importBtn: '⇩ Import',
        importOk: 'Canvas imported, ',
        tipMore: 'More',
        help: 'How to use',
        helpTitle: 'Using this canvas',
        close: 'Close',
        cutLinks: 'Right-drag to cut links',
        linkCut: 'Link cut',
        tipToggle: 'Enable or disable this canvas (I can only run it while enabled)',
        clearShortcut: 'Clear shortcut',
        langAuto: 'Auto',
        presetSearchPh: 'Search presets or nodes…',
        presetNoMatch: 'No matching presets',
        starterToggleTip: 'Click to collapse / expand starter templates',
        helpTabStart: 'Quick Start',
        helpTabNodes: 'Nodes & Links',
        helpTabTips: 'Shortcuts & Tips',
        helpStep1Title: 'Set the goal',
        helpStep1Desc: 'Write the overall Task in the Entry Lead (or leave it blank and send your prompt in chat).',
        helpStep2Title: 'Build the flow',
        helpStep2Desc: 'Pick a template under ☰ Presets, or press Shift+A to add nodes and drag right sockets to left inputs.',
        helpStep3Title: 'Enable & run',
        helpStep3Desc: 'Toggle ● ON, then click ▶ Run (or ask in chat). At Lead pauses you can hot-edit downstream nodes; click ⏹ Stop anytime.',
        helpAiTip: 'Prefer not to draw? Just tell chat "build a workflow for …" or "update these nodes…" — AI generates or patches in place.',
        helpNodesSec: 'Node types',
        helpNodeAgent: 'Isolated child session with per-node model, reasoning, scope, fallback, memory & + Refs',
        helpNodeLead: 'Runs in main chat: pauses mid-flow for sign-off (can follow up session links) or summarizes at the end',
        helpNodeCond: 'Read-only branch judge (Yes/No or + Case switch); wire a branch back upstream for ↺ bounded retry loops',
        helpLinksSec: 'Link types (set by right output socket; left is universal input)',
        helpLinkPrompt: 'Grey · prompt: plain-text output',
        helpLinkStruct: 'Blue · structured: JSON object',
        helpLinkSession: 'Purple · session: continue upstream warm session',
        helpTipAdd: 'Add a node at cursor',
        helpTipSelectKey: 'Box / Shift',
        helpTipSelect: 'Drag on blank canvas or Shift-click to multi-select nodes (move, group, or loop together)',
        helpTipDupDel: 'Duplicate / delete selected nodes',
        helpTipComment: 'Add note or group selected nodes (drag header moves group; hold Alt for box only)',
        helpTipCutKey: 'R-Click',
        helpTipCut: 'Right-drag across a wire to cut; right-click node/wire/canvas for menu',
        helpTipPan: 'Middle-drag or Space + drag to pan; scroll wheel to zoom',
        helpTipUndo: 'Undo / redo (including drags & layout flips); Esc closes popups',
        helpTipInspectKey: 'Chat / Stats',
        helpTipInspect: 'Click status badge ↗ to open its chat, or ⏹ beside Running to stop only that node; bottom-left Summary shows zero-token timings',
        helpOpenShortcuts: '⌨ Customize shortcuts…',
        openChat: 'Chat',
        tipOpenRun: 'Click to open this subagent conversation',
        exportBtn: '⇧ Copy JSON',
        exportOk: 'Canvas JSON copied to clipboard',
        exportFail: 'Copy failed (clipboard unavailable)',
        autoLayoutBtn: '⊞ Auto layout',
        layoutDone: 'Layout tidied',
        clearCanvasBtn: '✕ Clear canvas',
        newBlankCanvas: '+ New blank canvas',
        clearedCanvas: 'Canvas cleared (use Undo to restore)',
        cycleBlocked: 'Cannot create a cycle',
        leadToLeadBlocked: 'Cannot link a Lead directly to another Lead; place a subagent in between',
        builtinTemplates: 'Starter templates',
        duplicatedNodes: 'Duplicated nodes',
        deletedNodes: 'Deleted nodes (use Undo to restore)',
        addMenuTitle: 'Add node (Shift+A)',
        addMenuLinkTitle: 'Create & connect node',
        stPruned: 'Skipped',
        tipPruned: 'Skipped because no matching condition branch routed here (0 tokens spent)',
        verdictReasonTitle: 'Branch verdict',
        verdictMatched: 'Matched: ',
        verdictFallback: 'Skipped branches → Lead: ',
        verdictNoReason: '(No extra reason provided)',
        tipVerdictChip: 'Click to inspect verdict reason',
        stopSent: 'Stop signal sent',
        stopWaitingDone: 'Cancelled awaiting Lead gate',
        stopFailed: 'Failed to stop workflow',
        stopNodeTip: 'Stop this node only (keeps parallel branches running)',
        stopNodeSent: 'Node stop signal sent',
        stopNodeFailed: 'Failed to stop node',
        ctxStopNode: '⏹ Stop this node',
        presetDirTB: 'V',
        presetDirLR: 'H',
        runStarted: 'Workflow run queued in this chat',
        runFailed: 'Failed to start run',
        runSendUnavailable: 'Direct canvas launch is unavailable in this host; send a message in chat to start',
        dirLR: '⇄ Horiz',
        dirTB: '⇅ Vert',
        tipDir: 'Switch canvas direction (Horizontal → / Vertical ↓). Vertical fits narrow sidebars better and auto-layouts (undoable).',
        condSideR: 'Out R',
        condSideL: 'Out L',
        tipCondSide: 'Flip condition branch sockets between left and right edges in vertical mode',
        refsBtn: 'Refs',
        refsTitleGlobal: 'Global references / rules (all nodes)',
        refsTitleNode: 'Node references / rules',
        refsAdd: '+ Add ref',
        refsPh: 'File path, URL, or rule, e.g. src/auth.js',
        refsEmpty: 'Add reference files, paths, or rules injected into prompts (up to 16)',
        tipRefs: 'Attach reference files, paths, or constraints injected at run time',
        delRefTip: 'Remove this reference',
        ctxNodeTitle: 'Node',
        ctxEdgeTitle: 'Link',
        ctxCanvasTitle: 'Canvas',
        ctxDup: 'Duplicate',
        ctxDelNode: 'Delete',
        ctxOpenChat: 'Open chat ↗',
        ctxEditText: 'Expand editor',
        ctxManageRefs: 'Manage refs',
        ctxDelEdge: 'Delete link',
        ctxInsertAgent: 'Insert Subagent here',
        ctxInsertCond: 'Insert Condition here',
        ctxLangToggle: 'Language / 语言',
        ctxMakeLoop: '↺ Create loop',
        ctxMakeLoopAuto: '↺ Create loop (+ Condition)',
        ctxEditLoop: '↺ Edit loop retries',
        ctxRemoveLoop: 'Remove loop',
        loopCreated: 'Loop created (max 3 retries; click ↺ pill to edit)',
        loopCreatedAutoCond: 'Added condition gate & created loop (click ↺ pill to edit)',
        loopOverlap: 'Overlapping or crossing loops are not supported',
        loopModalTitle: 'Max retries (1–10)',
        loopTipPill: 'Click to adjust max loop retries (1–10) or remove loop',
        loopAutoCondLabel: 'Checks Passed?',
        loopAutoCondRole: 'Return pass=true if upstream succeeded and meets expectations; return pass=false to retry.',
        loopRetryBranch: 'Retry',
        loopPrunedNotice: ' (removed broken loop)',
        shortcutsMenu: '⌨ Shortcuts',
        shortcutsTitle: 'Keyboard Shortcuts',
        shortcutsHint: 'Click a key button then press a new combo. Press Esc to cancel, or × to clear.',
        shortcutsReset: 'Reset defaults',
        shortcutsPress: 'Press keys…',
        shortcutsUnset: 'Unbound',
        shortcutsResetOk: 'Shortcuts reset to defaults',
        shortcutsConflict: 'Shortcut updated (cleared conflict)',
        scAddNode: 'Add node at cursor',
        scDuplicate: 'Duplicate nodes & links',
        scDelete: 'Delete selected nodes',
        scUndo: 'Undo',
        scRedo: 'Redo',
        scFitView: 'Fit all in view',
        scAutoLayout: 'Auto layout',
        scToggleDir: 'Toggle Horiz / Vert layout',
        scAddComment: 'Add comment / group selection',
        addComment: '💬 Comment',
        ctxGroupComment: '💬 Group with comment',
        ctxAddComment: '💬 Add comment',
        ctxCommentTitle: 'Comment',
        ctxEditComment: 'Edit note & style',
        ctxRenameComment: 'Rename title',
        ctxDupComment: 'Duplicate comment',
        ctxDelComment: 'Delete comment',
        commentDefaultTitle: 'Comment',
        commentNoteTitle: 'Note',
        commentTitlePh: 'Comment title…',
        commentBodyPh: 'Add notes, rules, or rationale…',
        commentBodyHint: 'Click to write note…',
        commentHeaderTip: 'Click to rename; drag to move box & nodes inside (hold Alt for box only)',
        commentStyleTip: 'Edit note, color, font size & zoom readability',
        commentDelTip: 'Delete comment box only (keeps nodes inside)',
        commentResizeTip: 'Drag to resize comment box',
        commentColorLabel: 'Color',
        commentSizeLabel: 'Size',
        commentZoomLabel: 'Keep title readable when zoomed out',
        commentSizeSm: 'S',
        commentSizeMd: 'M',
        commentSizeLg: 'L',
        commentDeleted: 'Comment deleted (use Undo to restore)',
        commentAdded: 'Comment added',
        fxLabel: 'Visual effects',
        fxMinimal: 'Minimal',
        fxStandard: 'Standard',
        fxVivid: 'Vivid',
        maxParallelLabel: 'Max parallel',
        tipMaxParallel: 'Default 4 concurrent subagents (1 / 2 / 4 / 6 / 8). Higher concurrency can trigger API rate limits (429), increase workspace file-edit conflicts, and widen token spend on failure; raising it is safest for read-only research.',
        tipLeadReady: 'Upstream steps are done; waiting for Lead in chat',
        stDeadEnd: 'No out-link',
        stNoOutput: 'Inactive output',
        tipRunState: 'Run state: ',
        tipNoOutput: 'All downstream outputs are inactive; this node is skipped. Connect its output to an active node or Lead.',
        tipTerminal: 'No outgoing link: this node can still run as a terminal node. Connect a downstream node or Lead to pass its output on.',
        tipDeadEnd: 'This subagent has no outgoing link and is skipped at run time; wire it into a downstream node or Lead',
        stSoloLead: 'Needs role',
        tipSoloLead: 'This chained Lead stage has no subagent upstream and an empty role; fill in a role to make it active',
        singleModelHint: 'Only 1 model available — no alternate fallback route',
        importNone: 'No canvas data found in the clipboard',
        importBad: 'Canvas data is malformed',
        tipSync: 'Publish this canvas to the host (leaves one sync record in the chat)',
        tipUndo: 'Undo the last structural change', tipRedo: 'Redo the last undone change (Ctrl+Shift+Z / Ctrl+Y)', tipSave: 'Save this canvas as a preset (reusable in new chats)',
        tipPresets: 'Save this canvas for new chats, or load a preset / starter template', tipModel: 'Reasoning effort (default = the model\'s defaultEffort)',
        tipMemory: 'Memory: reuse this node\'s previous session (persisted across runs and restarts)',
        memLatest: 'Latest',
        memLatestOpt: 'Auto (latest)',
        memRunOpt: 'Run #{n}',
        memEmpty: 'Past runs appear here after running',
        tipMemoryPick: 'Pick which past child session to resume (defaults to latest)',
        tipPreset: 'Capability (click to toggle; bounded by the main chat permission mode): standard = all tools (files, shells, subagents, workflow, web, office); minimal = read-only thinking (no file writes, no subagents/workflow/web)',
        tipFallback: 'Retry: when this node fails, rerun it once on another model',
        runSummaryBtn: 'Summary',
        runSummaryMenu: '📊 Run summary',
        runSummaryTitle: 'Run Summary',
        runSummaryEmpty: 'No workflow run recorded in this session yet',
        runSummaryCopy: '⧉ Copy MD',
        runSummaryCopied: 'Copied Markdown run summary',
        runSummaryElapsed: 'Elapsed',
        runSummaryDone: 'Completed',
        runSummaryLoops: 'Loop retries',
        runSummaryParallel: 'Max parallel',
        runSummaryNodesHead: 'Node timeline',
        runSummaryLoopsHead: 'Loop history',
        runSummaryFallback: 'Fallback',
        runSummaryContinued: 'Continued',
        runSummaryReused: 'Cached',
        runSummaryRuns: '{n} runs',
        runSummaryExhausted: 'Exhausted',
        runSummaryFocusTip: 'Click to focus this node on canvas',
        runSummaryOpenChatTip: 'Open child session',
        runSummaryTip: 'Inspect run timing, node status, branch verdicts & retry history (zero extra tokens)',
        runStRunning: 'Running',
        runStDone: 'Completed',
        runStWaiting: 'Awaiting Lead',
        runStHalted: 'Halted',
        runStFailed: 'Failed',
        runStEmpty: 'Empty',
        runStPruned: 'Skipped',
        runStPending: 'Pending',
      },
    };

    // === SECTION: lang — pick(), locale mapping, starter-collapsed pref, preset filtering ===
    /** Bilingual string for text read outside the component (tab titles, guide). */
    function pick(zh, en) {
      return loadLang() === 'en' ? en : zh;
    }

    function mapLocaleToCanvasLang(raw) {
      const s = typeof raw === 'string' ? raw.trim() : '';
      if (!s) return '';
      return /^zh(?:-|$)/i.test(s) ? 'zh' : 'en';
    }

    function loadSavedLang() {
      try {
        const v = window.localStorage.getItem(LANG_KEY);
        return (v === 'en' || v === 'zh') ? v : '';
      } catch (_e) {
        return '';
      }
    }

    function readHostLocaleLang(ctxObj) {
      // 1) DSH `@deepseek-ai/dsh-client-locale` via optional `ctx.get('locale')` (no hard inject).
      try {
        const target = ctxObj || hostCtx;
        if (target && typeof target.get === 'function') {
          const localeSvc = target.get('locale');
          const snap = localeSvc && typeof localeSvc.getSnapshot === 'function'
            ? localeSvc.getSnapshot()
            : (localeSvc && typeof localeSvc.getLocale === 'function' ? localeSvc.getLocale() : null);
          const mapped = mapLocaleToCanvasLang(snap && snap.active);
          if (mapped) return mapped;
        }
      } catch (_e) { /* locale service unavailable */ }
      // 2) Fallback: DOM `<html lang="...">` synced by DSH locale plugin.
      try {
        const docLang = typeof document !== 'undefined' && document.documentElement
          ? document.documentElement.lang
          : '';
        const mapped = mapLocaleToCanvasLang(docLang);
        if (mapped) return mapped;
      } catch (_e) { /* ignore */ }
      // 3) Fallback: browser/Electron `navigator.language`.
      try {
        const navLang = typeof navigator !== 'undefined'
          ? (navigator.language || (Array.isArray(navigator.languages) ? navigator.languages[0] : ''))
          : '';
        const mapped = mapLocaleToCanvasLang(navLang);
        if (mapped) return mapped;
      } catch (_e) { /* ignore */ }
      return 'zh';
    }

    function loadLang(ctxObj) {
      return loadSavedLang() || readHostLocaleLang(ctxObj);
    }

    function loadStarterCollapsed() {
      try {
        return window.localStorage.getItem(STARTER_COLLAPSED_KEY) === '1';
      } catch (_e) {
        return false;
      }
    }

    function saveStarterCollapsed(collapsed) {
      try {
        window.localStorage.setItem(STARTER_COLLAPSED_KEY, collapsed ? '1' : '0');
      } catch (_e) { /* ignore */ }
    }

    function filterPresetEntries(names, presetsMap, templates, query) {
      const q = String(query || '').trim().toLowerCase();
      if (!q) return { matchedNames: names || [], matchedTemplates: templates || [] };
      const matchedNames = (names || []).filter((name) => {
        if (String(name).toLowerCase().includes(q)) return true;
        const item = presetsMap && presetsMap[name];
        const list = item && Array.isArray(item.nodes) ? item.nodes : [];
        return list.some((n) => n && String(n.label || '').toLowerCase().includes(q));
      });
      const matchedTemplates = (templates || []).filter((tpl) => {
        if (!tpl) return false;
        if (String(tpl.name || '').toLowerCase().includes(q) || String(tpl.id || '').toLowerCase().includes(q)) return true;
        const list = Array.isArray(tpl.nodes) ? tpl.nodes : [];
        return list.some((n) => n && String(n.label || '').toLowerCase().includes(q));
      });
      return { matchedNames, matchedTemplates };
    }

    // === SECTION: styles — color palette C and style map S ===
    const C = {
      text: 'var(--dsw-alias-label-primary, inherit)',
      dim: 'var(--dsw-alias-label-tertiary, rgba(140,140,140,0.95))',
      border: 'var(--dsw-alias-border-l2, rgba(128,128,128,0.4))',
      raised: 'var(--dsw-alias-bg-layer-1, rgba(128,128,128,0.10))',
      // Chain through host surface tokens before falling back to CSS Canvas so popups
      // stay readable in both light and dark themes (never hardcode a dark hex fallback).
      elevated: 'var(--dsw-alias-bg-elevated, var(--dsw-alias-bg-popover, var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base, Canvas))))',
      base: 'var(--dsw-alias-bg-base, transparent)',
      hover: 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,0.18))',
      accent: 'var(--dsw-alias-brand-primary, #2f81f7)',
    };

    const S = {
      root: {
        position: 'relative', boxSizing: 'border-box', height: '100%', width: '100%',
        display: 'flex', flexDirection: 'column',
        background: C.base, color: C.text, fontSize: '13px',
      },
      toolbar: {
        display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '5px',
        padding: '5px 8px', minHeight: '38px', boxSizing: 'border-box',
        borderBottom: '1px solid ' + C.border, flex: '0 0 auto',
      },
      btn: {
        padding: '3px 8px', borderRadius: '6px', border: '1px solid ' + C.border,
        background: C.raised, color: C.text, fontSize: '11px', lineHeight: '16px',
        cursor: 'pointer', whiteSpace: 'nowrap',
      },
      btnDirty: {
        padding: '3px 8px', borderRadius: '6px', border: '1px solid ' + C.accent,
        background: C.raised, color: C.accent, fontSize: '11px', lineHeight: '16px', fontWeight: 600,
        cursor: 'pointer', whiteSpace: 'nowrap',
      },
      toolSep: {
        width: '1px', height: '16px', background: C.border, opacity: 0.65,
        flex: '0 0 auto', margin: '0 2px',
      },
      status: {
        fontSize: '11px', lineHeight: '15px', color: C.text,
        padding: '4px 10px', borderRadius: '999px',
        background: C.elevated, border: '1px solid ' + C.border,
        boxShadow: '0 4px 14px rgba(0,0,0,0.22)',
        pointerEvents: 'none', whiteSpace: 'normal', maxWidth: '100%',
      },
      floatTopLeft: {
        position: 'absolute', top: '10px', left: '10px', right: '10px', zIndex: 30,
        display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px',
        pointerEvents: 'none',
      },
      floatOn: {
        padding: '5px 10px', minWidth: '58px', boxSizing: 'border-box', justifyContent: 'center',
        borderRadius: '999px', border: '1px solid ' + C.accent,
        background: C.elevated, color: C.accent, fontSize: '11px', fontWeight: 600,
        cursor: 'pointer', boxShadow: '0 4px 14px rgba(0,0,0,0.35)', pointerEvents: 'auto',
      },
      floatOff: {
        padding: '5px 10px', minWidth: '58px', boxSizing: 'border-box', justifyContent: 'center',
        borderRadius: '999px', border: '1px solid ' + C.border,
        background: C.elevated, color: C.dim, fontSize: '11px', fontWeight: 600,
        cursor: 'pointer', boxShadow: '0 4px 14px rgba(0,0,0,0.35)', pointerEvents: 'auto',
      },
      floatStop: {
        padding: '5px 10px', borderRadius: '999px', border: '1px solid rgba(229,83,75,0.75)',
        background: C.elevated, color: '#e5534b', fontSize: '11px', fontWeight: 600,
        cursor: 'pointer', boxShadow: '0 4px 14px rgba(0,0,0,0.35)',
        display: 'inline-flex', alignItems: 'center', gap: '5px', lineHeight: '14px',
        whiteSpace: 'nowrap',
      },
      floatZoomBar: {
        position: 'absolute', right: '10px', bottom: '10px', zIndex: 30,
        display: 'inline-flex', alignItems: 'center', gap: '4px',
        padding: '3px 5px', borderRadius: '999px',
        background: C.elevated, border: '1px solid ' + C.border,
        boxShadow: '0 4px 14px rgba(0,0,0,0.28)',
      },
      floatZoomBtn: {
        padding: '2px 6px', borderRadius: '999px', border: 'none',
        background: 'transparent', color: C.text, fontSize: '11px',
        cursor: 'pointer', whiteSpace: 'nowrap', lineHeight: '16px',
      },
      floatSummaryBtn: {
        position: 'absolute', left: '10px', bottom: '10px', zIndex: 30,
        display: 'inline-flex', alignItems: 'center', gap: '5px',
        padding: '4px 10px', borderRadius: '999px',
        background: C.elevated, color: C.text, border: '1px solid ' + C.border,
        fontSize: '11px', fontWeight: 600, lineHeight: '16px',
        cursor: 'pointer', boxShadow: '0 4px 14px rgba(0,0,0,0.28)',
        maxWidth: 'calc(100% - 118px)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        fontVariantNumeric: 'tabular-nums',
      },
      summaryKpiRow: {
        display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(84px, 1fr))', gap: '6px',
        marginBottom: '10px', flex: '0 0 auto',
      },
      summaryKpi: {
        padding: '6px 8px', borderRadius: '6px',
        background: C.raised, border: '1px solid ' + C.border,
        display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0,
      },
      summaryRow: {
        padding: '7px 8px', borderRadius: '6px', flex: '0 0 auto',
        background: C.raised, border: '1px solid ' + C.border,
        display: 'flex', flexDirection: 'column', gap: '4px',
      },
      summaryBarTrack: {
        width: '100%', height: '3px', borderRadius: '2px',
        background: C.border, overflow: 'hidden', opacity: 0.75,
      },
      summaryBarFill: {
        height: '100%', borderRadius: '2px',
        transition: 'width 180ms ease',
      },
      summaryChip: {
        display: 'inline-flex', alignItems: 'center', gap: '3px',
        padding: '1px 5px', borderRadius: '4px',
        border: '1px solid ' + C.border, background: C.base,
        color: C.dim, fontSize: '10px', lineHeight: '13px',
        maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      },
      ctxDivider: {
        height: '1px', background: C.border, opacity: 0.65, margin: '3px 4px',
      },
      loopPill: {
        position: 'absolute', transform: 'translate(-50%, -50%)', zIndex: 18,
        padding: '2px 7px', borderRadius: '999px',
        background: C.elevated, color: C.text,
        fontSize: '10px', fontWeight: 600, lineHeight: '14px',
        cursor: 'pointer', whiteSpace: 'nowrap',
        boxShadow: '0 2px 8px rgba(0,0,0,0.28)',
        display: 'inline-flex', alignItems: 'center', gap: '3px',
      },
      loopPopover: {
        position: 'absolute', left: '50%', top: 'calc(100% + 6px)', transform: 'translateX(-50%)',
        zIndex: 60, minWidth: '154px', padding: '8px', borderRadius: '7px',
        background: C.elevated, color: C.text, border: '1px solid ' + C.border,
        boxShadow: '0 10px 26px rgba(0,0,0,0.34)',
      },
      loopStepBtn: {
        width: '24px', height: '24px', padding: 0, borderRadius: '5px',
        border: '1px solid ' + C.border, background: C.base, color: C.text,
        fontSize: '13px', lineHeight: '22px', cursor: 'pointer', textAlign: 'center',
      },
      loopNumInput: {
        width: '44px', height: '24px', boxSizing: 'border-box', textAlign: 'center',
        borderRadius: '5px', border: '1px solid ' + C.border,
        background: C.base, color: C.text, fontSize: '12px', fontWeight: 600,
        outline: 'none', userSelect: 'text',
      },
      loopNodeTag: {
        position: 'absolute', left: '10px', top: '-11px', zIndex: 9,
        padding: '0 5px', height: '15px', lineHeight: '15px', borderRadius: '999px',
        background: C.elevated, fontSize: '9px', fontWeight: 700,
        pointerEvents: 'none', whiteSpace: 'nowrap',
        boxShadow: '0 1px 4px rgba(0,0,0,0.26)',
      },
      canvasWrap: {
        position: 'relative', flex: '1 1 auto', minHeight: '0',
        display: 'flex', flexDirection: 'column',
      },
      moreBar: { position: 'relative', flex: '0 0 auto' },
      moreMenu: {
        position: 'absolute', right: 0, top: '100%', marginTop: '4px', width: '238px', boxSizing: 'border-box',
        background: C.elevated, color: C.text, border: '1px solid ' + C.border, borderRadius: '6px',
        zIndex: 80, padding: '4px', boxShadow: '0 10px 26px rgba(0,0,0,0.28)',
      },
      moreRow: {
        height: '26px', lineHeight: '16px', boxSizing: 'border-box',
        display: 'flex', alignItems: 'center', padding: '0 8px', borderRadius: '4px',
        fontSize: '11px', cursor: 'pointer', whiteSpace: 'nowrap', color: C.text,
        overflow: 'hidden', textOverflow: 'ellipsis',
      },
      addMenu: {
        position: 'absolute', minWidth: '164px',
        background: C.elevated, color: C.text, border: '1px solid ' + C.border, borderRadius: '7px',
        zIndex: 85, padding: '4px', boxShadow: '0 12px 30px rgba(0,0,0,0.28)',
      },
      addMenuHead: {
        padding: '4px 8px 3px', fontSize: '10px', color: C.dim,
        borderBottom: '1px solid ' + C.border, marginBottom: '3px',
      },
      addMenuRow: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px',
        padding: '5px 8px', borderRadius: '4px', fontSize: '11px', cursor: 'pointer',
        color: C.text, whiteSpace: 'nowrap',
      },
      addMenuRowDisabled: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px',
        padding: '5px 8px', borderRadius: '4px', fontSize: '11px', cursor: 'not-allowed',
        color: C.dim, opacity: 0.45, whiteSpace: 'nowrap',
      },
      addMenuHint: { fontSize: '10px', color: C.dim },
      helpOverlay: {
        position: 'absolute', inset: '0', background: 'rgba(0,0,0,0.45)', zIndex: 90,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '12px',
      },
      helpCard: {
        width: '100%', maxWidth: '500px', maxHeight: '100%', overflow: 'auto',
        background: C.elevated, color: C.text, border: '1px solid ' + C.border, borderRadius: '10px',
        boxShadow: '0 16px 40px rgba(0,0,0,0.32)', padding: '16px',
      },
      helpHead: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' },
      helpTitle: { flex: '1 1 auto', fontSize: '15px', fontWeight: 600, color: C.text },
      helpBody: { fontSize: '12.5px', lineHeight: '19px', color: C.dim, display: 'flex', flexDirection: 'column', gap: '9px' },
      helpTabs: {
        display: 'flex', gap: '4px', marginBottom: '12px', padding: '3px',
        borderRadius: '7px', background: C.raised, border: '1px solid ' + C.border,
      },
      helpTab: {
        flex: '1 1 0', padding: '6px 8px', borderRadius: '5px', border: 'none',
        background: 'transparent', color: C.dim, fontSize: '12.5px', fontWeight: 500,
        cursor: 'pointer', whiteSpace: 'nowrap',
      },
      helpTabActive: {
        background: C.elevated, color: C.text, fontWeight: 600,
        boxShadow: '0 1px 3px rgba(0,0,0,0.16)',
      },
      helpStepCard: {
        padding: '9px 11px',
        borderRadius: '7px', background: C.raised, border: '1px solid ' + C.border,
      },
      helpCallout: {
        padding: '9px 11px', borderRadius: '7px', fontSize: '12.5px', lineHeight: '19px',
        background: 'rgba(47,129,247,0.10)', border: '1px solid rgba(47,129,247,0.28)', color: C.text,
      },
      helpSecTitle: { fontSize: '12.5px', fontWeight: 600, color: C.text, marginBottom: '2px' },
      helpRow: {
        display: 'flex', alignItems: 'flex-start', gap: '10px', padding: '7px 9px',
        borderRadius: '6px', background: C.raised, border: '1px solid ' + C.border,
      },
      shortcutRow: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px',
        padding: '8px 4px', borderBottom: '1px solid ' + C.border, fontSize: '12.5px', color: C.text,
      },
      shortcutKeyBtn: {
        minWidth: '98px', padding: '4px 10px', borderRadius: '5px',
        border: '1px solid ' + C.border, background: C.base, color: C.text,
        fontSize: '12px', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        cursor: 'pointer', textAlign: 'center', outline: 'none', whiteSpace: 'nowrap',
      },
      shortcutKeyRec: {
        borderColor: C.accent, background: C.hover, color: C.accent, fontWeight: 600,
      },
      presetBar: {
        marginLeft: 'auto', display: 'flex', alignItems: 'center',
        gap: '6px', position: 'relative', flex: '0 0 auto',
      },
      presetMenu: {
        position: 'absolute', right: 0, top: '100%', marginTop: '4px', width: '272px', boxSizing: 'border-box',
        maxHeight: '320px', overflowY: 'auto', background: C.elevated, color: C.text,
        border: '1px solid ' + C.border, borderRadius: '6px', zIndex: 60, padding: '6px',
        boxShadow: '0 8px 24px rgba(0,0,0,0.28)',
      },
      presetSaveBox: {
        padding: '2px 2px 8px', marginBottom: '6px',
        borderBottom: '1px solid ' + C.border,
      },
      presetSaveTitle: { fontSize: '10px', color: C.dim, marginBottom: '5px' },
      presetSaveRow: { display: 'flex', alignItems: 'center', gap: '5px' },
      presetRow: {
        display: 'flex', alignItems: 'center', gap: '6px', padding: '5px 6px',
        borderRadius: '4px', fontSize: '11px', cursor: 'pointer',
      },
      presetRowText: { flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      presetDel: {
        flex: '0 0 auto', padding: '0 4px', borderRadius: '3px', border: 'none',
        background: 'transparent', color: '#e5534b', fontSize: '11px', cursor: 'pointer',
      },
      presetInput: {
        flex: '1 1 auto', minWidth: '0', padding: '4px 7px', borderRadius: '5px', border: '1px solid ' + C.border,
        background: C.base, color: C.text, fontSize: '11px', outline: 'none', userSelect: 'text',
      },
      presetEmpty: { padding: '6px', fontSize: '10px', color: C.dim },
      syncNote: { fontSize: '10px', color: C.dim, maxWidth: '140px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      canvas: { position: 'relative', flex: '1 1 auto', overflow: 'hidden', minHeight: '0', userSelect: 'none' },
      content: { position: 'absolute', left: 0, top: 0, width: CONTENT_W, height: CONTENT_H },

      node: {
        position: 'absolute', width: NODE_W, height: NODE_H, boxSizing: 'border-box',
        borderRadius: '10px', border: '1px solid ' + C.border,
        background: C.raised, color: C.text, cursor: 'grab',
        boxShadow: '0 2px 8px rgba(0,0,0,0.22)',
      },
      nodeSel: {
        border: '1px solid ' + C.accent,
        boxShadow: '0 0 0 1px ' + C.accent + ', 0 4px 18px rgba(47,129,247,0.22)',
      },
      leadNode: {},
      orphanNode: { border: '1px dashed ' + C.dim, opacity: 0.65 },
      nodeHeader: {
        position: 'absolute', left: 0, right: 0, top: '4px', height: '26px',
        background: 'rgba(128,128,128,0.07)',
        borderBottom: '1px solid rgba(128,128,128,0.18)',
        pointerEvents: 'none', zIndex: 1,
      },
      bandDivider: {
        position: 'absolute', left: '10px', right: '10px', top: (SOCKET_BAND_TOP - 3) + 'px',
        height: '1px', background: 'rgba(128,128,128,0.18)', pointerEvents: 'none', zIndex: 1,
      },

      title: {
        position: 'absolute', left: '10px', right: '62px', top: '8px', height: '18px',
        fontWeight: 600, fontSize: '12px', lineHeight: '18px',
        border: 'none', background: 'transparent', color: C.text, padding: 0, margin: 0,
        outline: 'none', boxSizing: 'border-box', userSelect: 'text', zIndex: 2,
      },
      titleReadonly: {
        position: 'absolute', left: '10px', right: '62px', top: '8px', height: '18px',
        fontWeight: 600, fontSize: '12px', lineHeight: '18px',
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', zIndex: 2,
      },
      nodeChromeClip: {
        position: 'absolute', inset: 0, borderRadius: '9px', overflow: 'hidden',
        pointerEvents: 'none', zIndex: 1,
      },
      topBar: {
        position: 'absolute', left: 0, right: 0, top: 0, height: '4px',
        zIndex: 2, pointerEvents: 'none',
      },
      statusChip: {
        position: 'absolute', left: '10px', bottom: '5px', fontSize: '10px', lineHeight: '14px',
        padding: '1px 6px', borderRadius: '999px',
        color: C.dim, pointerEvents: 'none', zIndex: 3, whiteSpace: 'nowrap',
        display: 'inline-flex', alignItems: 'center', gap: '3px',
      },
      warnChip: {
        position: 'absolute', left: '10px', bottom: '5px', fontSize: '9px', lineHeight: '13px',
        padding: '1px 6px', borderRadius: '999px',
        color: '#d29922', background: 'rgba(210,153,34,0.14)', border: '1px solid rgba(210,153,34,0.55)',
        pointerEvents: 'auto', zIndex: 5, whiteSpace: 'nowrap',
        display: 'inline-flex', alignItems: 'center', gap: '2px',
      },
      statusBtn: {
        position: 'absolute', left: '10px', bottom: '4px', fontSize: '10px', lineHeight: '14px',
        padding: '1px 6px', borderRadius: '999px', border: '1px solid ' + C.border,
        background: C.elevated, color: C.text, cursor: 'pointer', pointerEvents: 'auto',
        zIndex: 7, whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '3px',
        outline: 'none', fontWeight: 500,
      },
      statusRow: {
        position: 'absolute', left: '10px', bottom: '4px', zIndex: 7,
        display: 'inline-flex', alignItems: 'center', gap: '4px',
        pointerEvents: 'none',
      },
      nodeStopBtn: {
        fontSize: '10px', lineHeight: '14px', padding: '1px 6px', borderRadius: '999px',
        border: '1px solid rgba(229,83,75,0.65)', background: 'rgba(229,83,75,0.12)',
        color: '#e5534b', cursor: 'pointer', pointerEvents: 'auto', zIndex: 8,
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        outline: 'none', fontWeight: 600, flex: '0 0 auto',
      },

      fieldModel: { position: 'absolute', left: '10px', right: '10px', top: '35px', height: '22px', display: 'flex', alignItems: 'center', gap: '6px' },
      fieldReason: { position: 'absolute', left: '10px', right: '10px', top: '57px', height: '22px', display: 'flex', alignItems: 'center', gap: '6px' },
      fieldScope: { position: 'absolute', left: '10px', right: '10px', top: '79px', height: '22px', display: 'flex', alignItems: 'center', gap: '6px' },
      fieldFallback: { position: 'absolute', left: '10px', right: '10px', top: '101px', height: '22px', display: 'flex', alignItems: 'center', gap: '6px' },
      fieldMemory: { position: 'absolute', left: '10px', right: '10px', top: '123px', height: '22px', display: 'flex', alignItems: 'center', gap: '6px' },
      fieldRole: { position: 'absolute', left: '10px', right: '10px', top: '145px', height: '22px', display: 'flex', alignItems: 'center', gap: '6px' },

      toggleSwitch: {
        flex: '1 1 auto', width: '100%', height: '18px', boxSizing: 'border-box', padding: '0 5px', borderRadius: '4px',
        border: '1px solid ' + C.border, background: C.base, color: C.text,
        fontSize: '10px', cursor: 'pointer', outline: 'none', textAlign: 'center', lineHeight: '14px',
      },
      toggleSwitchOn: {
        flex: '1 1 auto', width: '100%', height: '18px', boxSizing: 'border-box', padding: '0 5px', borderRadius: '4px',
        border: '1px solid ' + C.accent, background: C.base, color: C.accent,
        fontSize: '10px', cursor: 'pointer', outline: 'none', textAlign: 'center', lineHeight: '14px',
      },
      fieldLabel: { flex: '0 0 30px', width: '30px', fontSize: '9px', color: C.dim, whiteSpace: 'nowrap' },
      fieldLabelEn: { flex: '0 0 46px', width: '46px', fontSize: '9px', color: C.dim, whiteSpace: 'nowrap' },

      input: {
        flex: '1 1 auto', minWidth: '0', padding: '3px 6px', borderRadius: '5px',
        border: '1px solid ' + C.border, background: C.base, color: C.text, fontSize: '12px',
        outline: 'none', userSelect: 'text',
      },
      rolePopover: {
        position: 'absolute', left: '100%', top: '0', marginLeft: '8px', width: '280px',
        background: C.elevated, color: C.text, border: '1px solid ' + C.border, borderRadius: '8px',
        boxShadow: '0 10px 26px rgba(0,0,0,0.28)', padding: '8px', zIndex: 70,
      },
      roleArea: {
        width: '100%', height: '150px', boxSizing: 'border-box', resize: 'vertical',
        background: C.base, color: C.text, fontSize: '11px', lineHeight: '16px',
        border: '1px solid ' + C.border, borderRadius: '5px', padding: '6px 7px',
        outline: 'none', userSelect: 'text',
      },
      leadLabel: {
        position: 'absolute', left: '10px', right: '10px', top: '34px', height: '16px',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      },
      task: {
        position: 'absolute', left: '10px', right: '10px', top: '51px', height: '116px',
        padding: '4px 6px', borderRadius: '5px', border: '1px solid ' + C.border,
        background: C.base, color: C.text, fontSize: '11px', resize: 'none', outline: 'none',
        lineHeight: '14px', boxSizing: 'border-box', userSelect: 'text',
      },
      condLabelRow: {
        position: 'absolute', left: '10px', right: '10px', top: '103px', height: '16px',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px',
      },
      condBtnGroup: { display: 'inline-flex', alignItems: 'center', gap: '3px', flex: '0 0 auto' },
      condAddBtn: {
        padding: '0 4px', height: '16px', borderRadius: '4px',
        border: '1px solid ' + C.border, background: C.base, color: C.dim,
        fontSize: '9px', lineHeight: '14px', cursor: 'pointer', outline: 'none', whiteSpace: 'nowrap',
      },
      condModeBtnOn: {
        padding: '0 4px', height: '16px', borderRadius: '4px',
        border: '1px solid ' + C.accent, background: C.hover, color: C.accent,
        fontSize: '9px', lineHeight: '14px', cursor: 'pointer', outline: 'none', whiteSpace: 'nowrap',
      },
      condArea: {
        position: 'absolute', left: '10px', right: '10px', top: '121px', height: '46px',
        padding: '4px 6px', borderRadius: '5px', border: '1px solid ' + C.border,
        background: C.base, color: C.text, fontSize: '11px', resize: 'none', outline: 'none',
        lineHeight: '14px', boxSizing: 'border-box', userSelect: 'text',
      },
      condBranchRow: {
        position: 'relative', height: COND_ROW_H + 'px',
        display: 'flex', alignItems: 'center', justifyContent: 'flex-end',
      },
      condBranchInput: {
        width: '108px', height: '16px', boxSizing: 'border-box',
        padding: '0 4px', borderRadius: '3px',
        border: '1px solid ' + C.border, background: C.base, color: C.text,
        fontSize: '10px', lineHeight: '14px', textAlign: 'right',
        outline: 'none', userSelect: 'text',
      },
      condBranchExpand: {
        width: '15px', height: '16px', padding: 0, marginRight: '2px',
        border: '1px solid ' + C.border, borderRadius: '3px',
        background: C.base, color: C.dim,
        fontSize: '9px', lineHeight: '14px', cursor: 'pointer', flex: '0 0 auto',
      },
      condBranchDel: {
        width: '14px', height: '16px', padding: 0, marginLeft: '2px',
        border: 'none', background: 'transparent', color: C.dim,
        fontSize: '11px', lineHeight: '14px', cursor: 'pointer', flex: '0 0 auto',
      },
      condBranchDelSpacer: {
        width: '14px', height: '16px', marginLeft: '2px', flex: '0 0 auto',
      },

      selectBtn: {
        flex: '1 1 auto', minWidth: '0', width: '100%', height: '18px', boxSizing: 'border-box',
        display: 'flex', alignItems: 'center', gap: '4px',
        padding: '0 5px', borderRadius: '4px', border: '1px solid ' + C.border,
        background: C.base, color: C.text, fontSize: '10px', cursor: 'pointer', textAlign: 'left',
        lineHeight: '14px',
      },
      selectText: { flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      caret: { flex: '0 0 auto', color: C.dim, fontSize: '9px' },
      menu: {
        position: 'absolute', left: 0, right: 0, top: '100%', marginTop: '4px',
        maxHeight: '220px', overflowY: 'auto', background: C.elevated, color: C.text,
        border: '1px solid ' + C.border, borderRadius: '6px',
        boxShadow: '0 8px 24px rgba(0,0,0,0.28)', zIndex: 50, padding: '4px',
      },
      menuRow: {
        padding: '3px 7px', borderRadius: '4px', fontSize: '10px', cursor: 'pointer',
        color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      },
      menuHead: { padding: '6px 8px 2px', fontSize: '10px', color: C.dim, textTransform: 'uppercase', letterSpacing: '0.04em' },

      band: { position: 'absolute', left: 0, right: 0, top: SOCKET_BAND_TOP + 'px' },
      row: { position: 'relative', height: ROW_H + 'px', display: 'flex', alignItems: 'center', justifyContent: 'center' },
      rowLabel: { fontSize: '9px', color: C.dim, letterSpacing: '0.02em' },
      socket: {
        position: 'absolute', top: (ROW_H - PORT) / 2, width: PORT, height: PORT,
        borderRadius: '50%', background: C.raised, border: '2px solid ' + C.border,
        boxSizing: 'border-box', cursor: 'crosshair', zIndex: 6,
        padding: 0, margin: 0, boxShadow: '0 0 0 3px transparent',
      },
      nodeDelete: {
        position: 'absolute', right: '-8px', top: '-8px', width: '18px', height: '18px',
        borderRadius: '50%', background: C.elevated, border: '1px solid ' + C.border,
        color: '#e5534b', fontSize: '12px', lineHeight: '16px', textAlign: 'center',
        cursor: 'pointer', zIndex: 8, userSelect: 'none',
      },
      verdictChip: {
        position: 'absolute', left: '0', top: 'calc(100% + 5px)', maxWidth: NODE_W + 'px',
        display: 'inline-flex', alignItems: 'center', gap: '4px',
        padding: '2px 8px', borderRadius: '999px', fontSize: '10px', lineHeight: '14px',
        background: C.elevated, border: '1px solid ' + C.border, color: C.text,
        cursor: 'pointer', userSelect: 'none', zIndex: 12,
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        boxShadow: '0 4px 12px rgba(0,0,0,0.32)',
      },
      verdictPopover: {
        position: 'absolute', left: '0', top: 'calc(100% + 28px)', width: '272px',
        background: C.elevated, border: '1px solid ' + C.border, borderRadius: '8px',
        padding: '9px 10px', zIndex: 65, boxShadow: '0 14px 32px rgba(0,0,0,0.52)',
        color: C.text, fontSize: '11px', lineHeight: '1.5', userSelect: 'text',
      },
      refsPopover: {
        position: 'absolute', left: '100%', top: '0', marginLeft: '8px', width: '268px',
        background: C.elevated, color: C.text, border: '1px solid ' + C.border, borderRadius: '8px',
        padding: '8px 9px', zIndex: 72, boxShadow: '0 12px 28px rgba(0,0,0,0.34)',
      },
      refsRow: {
        display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '5px',
      },
      refsInput: {
        flex: '1 1 auto', minWidth: 0, height: '22px', boxSizing: 'border-box',
        padding: '0 6px', borderRadius: '4px', border: '1px solid ' + C.border,
        background: C.base, color: C.text, fontSize: '10px', outline: 'none', userSelect: 'text',
      },
      commentBox: {
        position: 'absolute',
        boxSizing: 'border-box',
        userSelect: 'none',
      },
      commentBody: {
        position: 'absolute',
        left: 0,
        right: 0,
        top: COMMENT_HEADER_H + 'px',
        bottom: 0,
        borderRadius: '0 0 10px 10px',
        boxSizing: 'border-box',
        pointerEvents: 'none',
      },
      commentHeader: {
        position: 'absolute',
        left: 0,
        height: COMMENT_HEADER_H + 'px',
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        gap: '4px',
        padding: '0 8px',
        cursor: 'grab',
        pointerEvents: 'auto',
        userSelect: 'none',
      },
      commentTitleText: {
        flex: '1 1 auto',
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        fontWeight: 600,
        color: C.text,
        lineHeight: '1.25',
      },
      commentTitleInput: {
        flex: '1 1 auto',
        minWidth: 0,
        height: '22px',
        boxSizing: 'border-box',
        padding: '0 5px',
        borderRadius: '4px',
        border: '1px solid ' + C.accent,
        background: C.base,
        color: C.text,
        fontWeight: 600,
        outline: 'none',
        userSelect: 'text',
      },
      commentHeadBtn: {
        flex: '0 0 auto',
        width: '20px',
        height: '20px',
        padding: 0,
        border: 'none',
        borderRadius: '4px',
        background: 'transparent',
        color: C.dim,
        fontSize: '11px',
        lineHeight: '20px',
        textAlign: 'center',
        cursor: 'pointer',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
      },
      commentNoteBody: {
        position: 'absolute',
        left: '10px',
        right: '10px',
        top: (COMMENT_HEADER_H + 8) + 'px',
        bottom: '14px',
        overflowY: 'auto',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        fontSize: '11.5px',
        lineHeight: '1.5',
        color: C.text,
        pointerEvents: 'auto',
        cursor: 'text',
      },
      commentNoteArea: {
        position: 'absolute',
        left: '8px',
        right: '8px',
        top: (COMMENT_HEADER_H + 6) + 'px',
        bottom: '14px',
        boxSizing: 'border-box',
        padding: '6px 7px',
        borderRadius: '6px',
        border: '1px solid ' + C.accent,
        background: C.base,
        color: C.text,
        fontSize: '11.5px',
        lineHeight: '1.5',
        resize: 'none',
        outline: 'none',
        userSelect: 'text',
        pointerEvents: 'auto',
      },
      commentResize: {
        position: 'absolute',
        right: '2px',
        bottom: '2px',
        width: '14px',
        height: '14px',
        cursor: 'nwse-resize',
        pointerEvents: 'auto',
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'flex-end',
        padding: '2px',
        boxSizing: 'border-box',
        color: C.dim,
        opacity: 0.72,
      },
      commentPopover: {
        position: 'absolute',
        top: (COMMENT_HEADER_H + 6) + 'px',
        right: '0',
        width: '256px',
        background: C.elevated,
        color: C.text,
        border: '1px solid ' + C.border,
        borderRadius: '8px',
        padding: '9px 10px',
        zIndex: 74,
        boxShadow: '0 14px 32px rgba(0,0,0,0.42)',
        pointerEvents: 'auto',
      },
      commentColorDot: {
        width: '18px',
        height: '18px',
        borderRadius: '50%',
        padding: 0,
        cursor: 'pointer',
        boxSizing: 'border-box',
      },
      commentPopArea: {
        width: '100%',
        height: '92px',
        boxSizing: 'border-box',
        padding: '6px 7px',
        borderRadius: '5px',
        border: '1px solid ' + C.border,
        background: C.base,
        color: C.text,
        fontSize: '11px',
        lineHeight: '1.5',
        resize: 'vertical',
        outline: 'none',
        userSelect: 'text',
      },
    };

    // === SECTION: comments-selection — host ctx, refs/comments normalization, menu clamp, selection clone ===
    let hostCtx = null;
    let cachedModels = [];

    // Keep aligned with lib/graph.js: normalizeRefs.
    function normalizeRefsUI(rawRefs) {
      if (!Array.isArray(rawRefs) || !rawRefs.length) return [];
      const out = [];
      const seen = new Set();
      for (const r of rawRefs) {
        if (out.length >= 16) break;
        let s = '';
        if (typeof r === 'string') s = r.trim();
        else if (r && typeof r === 'object') {
          s = String(r.text !== undefined ? r.text : (r.path !== undefined ? r.path : '')).trim();
        }
        if (!s || seen.has(s)) continue;
        seen.add(s);
        out.push(s);
      }
      return out;
    }

    function commentPalette(colorId) {
      return COMMENT_COLORS.find((c) => c.id === colorId) || COMMENT_COLORS[0];
    }

    function normalizeCommentsUI(rawComments) {
      if (!Array.isArray(rawComments) || !rawComments.length) return [];
      const out = [];
      const seen = new Set();
      for (let i = 0; i < rawComments.length && out.length < 80; i += 1) {
        const c = rawComments[i];
        if (!c || typeof c !== 'object') continue;
        const id = typeof c.id === 'string' && c.id.trim() ? c.id.trim().slice(0, 80) : ('cm-' + i);
        if (seen.has(id)) continue;
        seen.add(id);
        const x = typeof c.x === 'number' && Number.isFinite(c.x) ? Math.round(c.x) : 0;
        const y = typeof c.y === 'number' && Number.isFinite(c.y) ? Math.round(c.y) : 0;
        const w = typeof c.w === 'number' && Number.isFinite(c.w)
          ? Math.max(COMMENT_MIN_W, Math.min(4000, Math.round(c.w)))
          : COMMENT_DEFAULT_W;
        const h = typeof c.h === 'number' && Number.isFinite(c.h)
          ? Math.max(COMMENT_MIN_H, Math.min(4000, Math.round(c.h)))
          : COMMENT_DEFAULT_H;
        const color = COMMENT_COLORS.some((p) => p.id === c.color) ? c.color : 'gray';
        const fontSize = Object.prototype.hasOwnProperty.call(COMMENT_FONT_SIZES, c.fontSize) ? c.fontSize : 'md';
        out.push({
          id,
          x,
          y,
          w,
          h,
          title: typeof c.title === 'string' ? c.title.slice(0, 120) : '',
          body: typeof c.body === 'string' ? c.body.slice(0, 4000) : '',
          color,
          fontSize,
          zoomScale: c.zoomScale !== false,
        });
      }
      return out;
    }

    /** Real-time geometric membership: nodes whose centers currently lie inside a comment box. */
    function nodesInsideComment(comment, nodes) {
      if (!comment || !Array.isArray(nodes) || !nodes.length) return [];
      const x1 = comment.x;
      const y1 = comment.y;
      const x2 = comment.x + comment.w;
      const y2 = comment.y + comment.h;
      return nodes.filter((n) => {
        if (!n || typeof n.x !== 'number' || typeof n.y !== 'number') return false;
        const cx = n.x + NODE_W / 2;
        const cy = n.y + nodeHeight(n) / 2;
        return cx >= x1 && cx <= x2 && cy >= y1 && cy <= y2;
      });
    }

    /** Compute a padded comment frame around a list of nodes. */
    function boundsForNodes(nodes, pad) {
      const list = Array.isArray(nodes) ? nodes.filter((n) => n && typeof n.x === 'number' && typeof n.y === 'number') : [];
      if (!list.length) return null;
      const padX = (pad && typeof pad.x === 'number') ? pad.x : 24;
      const padTop = (pad && typeof pad.top === 'number') ? pad.top : (COMMENT_HEADER_H + 20);
      const padBottom = (pad && typeof pad.bottom === 'number') ? pad.bottom : 24;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const n of list) {
        if (n.x < minX) minX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.x + NODE_W > maxX) maxX = n.x + NODE_W;
        const ny2 = n.y + nodeHeight(n);
        if (ny2 > maxY) maxY = ny2;
      }
      return {
        x: Math.round(minX - padX),
        y: Math.round(minY - padTop),
        w: Math.max(COMMENT_MIN_W, Math.round(maxX - minX + padX * 2)),
        h: Math.max(COMMENT_MIN_H, Math.round(maxY - minY + padTop + padBottom)),
      };
    }

    /**
     * After `autoLayout` or `toggleDirection`, refit every group comment around the new positions
     * of the nodes that were geometrically inside it right before layout. Standalone notes stay put.
     */
    function refitCommentsAfterLayout(comments, prevNodes, nextNodes) {
      if (!Array.isArray(comments) || !comments.length) return [];
      const nextById = new Map((Array.isArray(nextNodes) ? nextNodes : []).map((n) => [n.id, n]));
      return comments.map((c) => {
        const inside = nodesInsideComment(c, prevNodes);
        if (!inside.length) return { ...c };
        const relocated = inside.map((n) => nextById.get(n.id)).filter(Boolean);
        const box = boundsForNodes(relocated);
        return box ? { ...c, ...box } : { ...c };
      });
    }

    /** Inverse header scale when zoomed out (`view.k < 1`) so comment titles stay readable in overview. */
    function commentHeaderScale(viewK, zoomScale) {
      if (zoomScale === false) return 1;
      const k = typeof viewK === 'number' && Number.isFinite(viewK) && viewK > 0 ? viewK : 1;
      if (k >= 1) return 1;
      return 1 / Math.max(0.38, k);
    }

    /** Compute `{ x, y, w, h }` when resizing a comment box from any edge or corner (`w`/`e`/`s`/`n`/`nw`/`ne`/`sw`/`se`). */
    function resizeCommentBox(orig, dir, dx, dy) {
      const d = String(dir || 'se');
      let x = orig.x;
      let y = orig.y;
      let w = orig.w;
      let h = orig.h;
      if (d.includes('e')) {
        w = Math.max(COMMENT_MIN_W, Math.min(4000, Math.round(orig.w + dx)));
      } else if (d.includes('w')) {
        const right = orig.x + orig.w;
        w = Math.max(COMMENT_MIN_W, Math.min(4000, Math.round(orig.w - dx)));
        x = right - w;
      }
      if (d.includes('s')) {
        h = Math.max(COMMENT_MIN_H, Math.min(4000, Math.round(orig.h + dy)));
      } else if (d.includes('n')) {
        const bottom = orig.y + orig.h;
        h = Math.max(COMMENT_MIN_H, Math.min(4000, Math.round(orig.h - dy)));
        y = bottom - h;
      }
      return { x, y, w, h };
    }

    /**
     * Resolve incoming comments from `canvas_generate` (`!merge`) or `canvas_patch` (`merge`)
     * against the final laid-out/merged `finalNodes`, turning semantic `nodeIds` into exact boxes.
     */
    function mergeCommentsForDoc(existingComments, incomingComments, removeIds, finalNodes, merge, forceRefitByNodeIds) {
      const nodeById = new Map((Array.isArray(finalNodes) ? finalNodes : []).map((n) => [n.id, n]));
      let minX = 60;
      let minY = 80;
      if (Array.isArray(finalNodes) && finalNodes.length) {
        minX = Infinity;
        minY = Infinity;
        for (const n of finalNodes) {
          if (!n || typeof n.x !== 'number' || typeof n.y !== 'number') continue;
          if (n.x < minX) minX = n.x;
          if (n.y < minY) minY = n.y;
        }
        if (!Number.isFinite(minX)) { minX = 60; minY = 80; }
      }
      const noteBaseX = Math.round(minX);
      const noteBaseY = Math.round(minY - COMMENT_DEFAULT_H - 36);
      let noteIdx = 0;

      const sanitizeOne = (raw, prev, idx, usedIds) => {
        let id = typeof raw.id === 'string' && raw.id.trim()
          ? raw.id.trim().slice(0, 80)
          : (prev && prev.id ? prev.id : '');
        if (!id) {
          let seq = idx + 1;
          while (usedIds && usedIds.has('cm-' + seq)) seq += 1;
          id = 'cm-' + seq;
        }
        const matched = Array.isArray(raw.nodeIds) && raw.nodeIds.length
          ? raw.nodeIds.map((nid) => nodeById.get(nid)).filter(Boolean)
          : [];
        const prevMatchesSameSet = (() => {
          if (!prev || !matched.length) return false;
          const prevInside = nodesInsideComment(prev, finalNodes).map((n) => n.id);
          if (prevInside.length !== matched.length) return false;
          const prevSet = new Set(prevInside);
          return matched.every((n) => prevSet.has(n.id));
        })();
        let box = null;
        if (matched.length && (forceRefitByNodeIds || !prev || (!prevMatchesSameSet && typeof raw.x !== 'number' && typeof raw.y !== 'number'))) {
          box = boundsForNodes(matched);
        }
        let x;
        let y;
        let w;
        let h;
        if (box) {
          x = box.x;
          y = box.y;
          w = box.w;
          h = box.h;
        } else if (prev) {
          x = typeof raw.x === 'number' && Number.isFinite(raw.x) ? Math.round(raw.x) : prev.x;
          y = typeof raw.y === 'number' && Number.isFinite(raw.y) ? Math.round(raw.y) : prev.y;
          w = typeof raw.w === 'number' && Number.isFinite(raw.w) ? Math.max(COMMENT_MIN_W, Math.min(4000, Math.round(raw.w))) : prev.w;
          h = typeof raw.h === 'number' && Number.isFinite(raw.h) ? Math.max(COMMENT_MIN_H, Math.min(4000, Math.round(raw.h))) : prev.h;
        } else if (typeof raw.x === 'number' && Number.isFinite(raw.x) && typeof raw.y === 'number' && Number.isFinite(raw.y)) {
          x = Math.round(raw.x);
          y = Math.round(raw.y);
          w = typeof raw.w === 'number' && Number.isFinite(raw.w) ? Math.max(COMMENT_MIN_W, Math.min(4000, Math.round(raw.w))) : COMMENT_DEFAULT_W;
          h = typeof raw.h === 'number' && Number.isFinite(raw.h) ? Math.max(COMMENT_MIN_H, Math.min(4000, Math.round(raw.h))) : COMMENT_DEFAULT_H;
        } else {
          x = noteBaseX + noteIdx * (COMMENT_DEFAULT_W + 24);
          y = noteBaseY;
          w = COMMENT_DEFAULT_W;
          h = COMMENT_DEFAULT_H;
          noteIdx += 1;
        }
        const defaultColor = matched.length ? 'blue' : 'amber';
        const color = COMMENT_COLORS.some((p) => p.id === raw.color)
          ? raw.color
          : ((prev && prev.color) || defaultColor);
        const fontSize = Object.prototype.hasOwnProperty.call(COMMENT_FONT_SIZES, raw.fontSize)
          ? raw.fontSize
          : ((prev && prev.fontSize) || 'md');
        const zoomScale = typeof raw.zoomScale === 'boolean'
          ? raw.zoomScale
          : (prev ? prev.zoomScale !== false : true);
        return {
          id,
          x,
          y,
          w,
          h,
          title: typeof raw.title === 'string' ? raw.title.slice(0, 120) : ((prev && prev.title) || ''),
          body: typeof raw.body === 'string' ? raw.body.slice(0, 4000) : ((prev && prev.body) || ''),
          color,
          fontSize,
          zoomScale,
        };
      };

      const incList = Array.isArray(incomingComments) ? incomingComments.filter((c) => c && typeof c === 'object') : [];
      if (!merge) {
        const out = [];
        const seen = new Set();
        for (let i = 0; i < incList.length && out.length < 80; i += 1) {
          const item = sanitizeOne(incList[i], null, i, seen);
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          out.push(item);
        }
        return out;
      }
      const rmSet = new Set((Array.isArray(removeIds) ? removeIds : []).filter((x) => typeof x === 'string').map((x) => x.trim().slice(0, 80)));
      const cur = (Array.isArray(existingComments) ? existingComments : [])
        .filter((c) => c && !rmSet.has(c.id))
        .map((c) => ({ ...c }));
      const idxById = new Map(cur.map((c, idx) => [c.id, idx]));
      for (let i = 0; i < incList.length; i += 1) {
        const raw = incList[i];
        const rid = typeof raw.id === 'string' ? raw.id.trim().slice(0, 80) : '';
        if (rid && rmSet.has(rid)) continue;
        if (rid && idxById.has(rid)) {
          const idx = idxById.get(rid);
          cur[idx] = sanitizeOne(raw, cur[idx], i, idxById);
        } else if (cur.length < 80) {
          const item = sanitizeOne(raw, null, i, idxById);
          idxById.set(item.id, cur.length);
          cur.push(item);
        }
      }
      return cur;
    }

    /**
     * Clamp a floating context menu inside the canvas wrap, flipping left/up when near the
     * right or bottom edge so menu items never clip off narrow sidebars.
     */
    function clampMenuPos(cx, cy, wrapW, wrapH, menuW, menuH) {
      const pad = 8;
      const sx = (cx + menuW > wrapW - pad)
        ? Math.max(pad, cx - menuW)
        : Math.max(pad, Math.min(wrapW - menuW - pad, cx));
      const sy = (cy + menuH > wrapH - pad)
        ? Math.max(pad, cy - menuH)
        : Math.max(pad, Math.min(wrapH - menuH - pad, cy));
      return { sx, sy };
    }

    /**
     * Clone all selected non-entry nodes and every internal edge connecting two cloned nodes,
     * preserving edge type and condition branch while isolating mutable array fields.
     */
    function cloneSelection(nodes, edges, selectedIds, stampOverride) {
      const selSet = new Set((selectedIds || []).filter((id) => id !== 'lead'));
      const sources = (nodes || []).filter((n) => n && selSet.has(n.id));
      if (!sources.length) return { clones: [], clonedEdges: [] };
      const stamp = stampOverride || Date.now().toString(36);
      const idMap = new Map();
      const clones = sources.map((src, idx) => {
        const { runs: _runs, ...rest } = src;
        const newId = 'n' + stamp + '_' + idx + Math.random().toString(36).slice(2, 4);
        idMap.set(src.id, newId);
        const clone = {
          ...rest,
          id: newId,
          x: (src.x || 0) + 28,
          y: (src.y || 0) + 28,
        };
        if (Array.isArray(src.refs)) clone.refs = src.refs.slice();
        if (Array.isArray(src.branches)) clone.branches = src.branches.map((b) => ({ ...b }));
        return clone;
      });
      const clonedEdges = [];
      let edgeIdx = 0;
      for (const e of edges || []) {
        if (!e || !idMap.has(e.from) || !idMap.has(e.to)) continue;
        const nextEdge = {
          ...e,
          id: 'e' + stamp + '_' + (edgeIdx++) + Math.random().toString(36).slice(2, 4),
          from: idMap.get(e.from),
          to: idMap.get(e.to),
        };
        clonedEdges.push(nextEdge);
      }
      return { clones, clonedEdges };
    }

    /** Compute the next node selection when clicking `id` (Shift/Ctrl toggles membership). */
    function nextSelectionOnNodeClick(selectedIds, id, additive) {
      const cur = Array.isArray(selectedIds) ? selectedIds : [];
      if (additive) {
        if (cur.includes(id)) return { next: cur.filter((x) => x !== id), toggledOff: true };
        return { next: cur.concat([id]), toggledOff: false };
      }
      return { next: cur.includes(id) ? cur : [id], toggledOff: false };
    }

    // === SECTION: run-state-ui — socket helpers, run/stop button state, Lead statuses, loop progress ===
    function socketCenterY(i) {
      return SOCKET_BAND_TOP + i * ROW_H + ROW_H / 2;
    }

    /**
     * Determine which node kinds can legally receive a wire dragged out from `fromNode`.
     * All non-entry targets (agent, lead, condition) are valid, including Lead -> Lead stage chains.
     */
    function compatibleTargetsForWire(_fromNode, _edgeType) {
      return {
        agent: true,
        lead: true,
        condition: true,
        leadBlockedReason: '',
      };
    }

    /** Format a compact verdict pill for a condition node decision snapshot. */
    function conditionVerdictSummary(decision, lang) {
      if (!decision || typeof decision !== 'object') return null;
      if (decision.stopped) return null;
      const en = lang === 'en';
      if (decision.failed) {
        return {
          tone: 'failed',
          text: '⚠ ' + (en ? 'Judge failed' : '判定失败')
            + (decision.fallbackLead ? ' → ' + decision.fallbackLead : ''),
        };
      }
      const labels = Array.isArray(decision.branchLabels) && decision.branchLabels.length
        ? decision.branchLabels
        : (Array.isArray(decision.branches) ? decision.branches : []);
      if (!labels.length) {
        return {
          tone: 'warn',
          text: '⚠ ' + (en ? 'No match' : '未命中')
            + (decision.fallbackLead ? ' → ' + decision.fallbackLead : ''),
        };
      }
      return {
        tone: 'ok',
        text: '→ ' + labels.join(' · '),
      };
    }

    /** Compute the Entry Lead "▶ Run" button state, label, disabled flag, and tooltip. */
    function entryRunButtonState({ enabled, task, sessionRunning, waitingLead, triggering, lang }) {
      const en = lang === 'en';
      if (!enabled) {
        return {
          state: 'disabled',
          disabled: true,
          label: en ? '▶ Run' : '▶ 运行',
          title: en
            ? 'Turn on ● ON in the top-left corner to enable this canvas first'
            : '请先点亮左上角 ● ON 启用画布',
        };
      }
      if (sessionRunning || triggering) {
        return {
          state: 'running',
          disabled: true,
          label: en ? 'Running…' : '进行中…',
          title: en
            ? 'Workflow is currently running; wait for this turn to finish'
            : '工作流正在运行中，请等待本轮结束',
        };
      }
      if (waitingLead) {
        const wName = typeof waitingLead === 'object' && waitingLead && waitingLead.label
          ? waitingLead.label
          : '';
        return {
          state: 'waiting',
          disabled: true,
          label: en ? '⏸ Awaiting Lead' : '⏸ 等待决策',
          title: en
            ? 'Paused at intermediate Lead' + (wName ? ' "' + wName + '"' : '') + '; reply in chat to continue'
            : '当前停在中间 Lead' + (wName ? '「' + wName + '」' : '') + '，请先在聊天室回复拍板继续',
        };
      }
      if (!String(task || '').trim()) {
        return {
          state: 'disabled',
          disabled: true,
          label: en ? '▶ Run' : '▶ 运行',
          title: en
            ? 'Fill in the Entry Lead task before running to avoid an empty run'
            : '请先在入口节点填写任务内容，避免空跑',
        };
      }
      return {
        state: 'ready',
        disabled: false,
        label: en ? '▶ Run' : '▶ 运行',
        title: en
          ? 'Start the enabled workflow directly (auto-syncs unsaved edits). For retryFailed, reset, or clearing node memory, specify in chat.'
          : '直接按当前画布起跑（会自动同步未保存改动）。如需断点续跑（retryFailed）、从头重跑（reset）或清理记忆节点，可在聊天中说明。',
      };
    }

    /** Compute unified Stop button state across idle, running & waitingLead modes. */
    function stopButtonState({ enabled, sessionRunning, runningNodesCount, waitingLead, triggering, stopping, lang }) {
      const en = lang === 'en';
      const canvasEnabled = enabled !== false;
      const hasRunning = Boolean((canvasEnabled && (sessionRunning || triggering)) || Number(runningNodesCount) > 0);
      const hasWaiting = Boolean(canvasEnabled && waitingLead);
      if (!hasRunning && !hasWaiting) {
        return {
          visible: true,
          active: false,
          disabled: true,
          mode: 'idle',
          label: en ? '⏹ Stop' : '⏹ 终止',
          title: en ? 'No running or paused workflow to stop' : '当前没有运行中或等待拍板的任务',
        };
      }
      const mode = hasRunning ? 'running' : 'waiting';
      return {
        visible: true,
        active: true,
        disabled: Boolean(stopping),
        mode,
        label: stopping
          ? (en ? 'Stopping…' : '终止中…')
          : (en ? '⏹ Stop' : '⏹ 终止'),
        title: mode === 'waiting'
          ? (en ? 'Cancel the paused Lead gate and end this workflow run' : '结束当前等待拍板状态并终止本轮流程')
          : (en ? 'Stop all running workflow tasks and subagents' : '一键终止全部正在运行的任务与子代理'),
      };
    }

    /**
     * Derive Lead node ready/done sets cleanly, respecting authoritative `runState.status`
     * (`halted` / `done` / `idle` / `need-lead`) so a stopped or completed workflow can never
     * falsely re-enter "Awaiting Lead" from historical subagent statuses.
     */
    function deriveLeadStatuses({ enabled, nodes, edges, statusById, sessionRunning, runState, reachableIds }) {
      const leadReadyIds = new Set();
      const leadDoneIds = new Set();
      if (!enabled) return { leadReadyIds, leadDoneIds };

      const nodeList = Array.isArray(nodes) ? nodes : [];
      const edgeList = forwardEdgesUI(edges);
      const nodeById = new Map(nodeList.map((n) => [n.id, n]));
      const reach = reachableIds || reachableFrom(nodeList, edgeList);
      const stMap = statusById || {};

      if (runState && Array.isArray(runState.done)) {
        for (const did of runState.done) {
          const dn = nodeById.get(did);
          if (dn && dn.kind === 'lead' && dn.id !== 'lead') leadDoneIds.add(did);
        }
      }
      if (runState && runState.status === 'need-lead' && runState.waitingLead && runState.waitingLead.id) {
        leadReadyIds.add(runState.waitingLead.id);
      } else if (runState && !runState.status && runState.waitingLead && runState.waitingLead.id) {
        leadReadyIds.add(runState.waitingLead.id);
      }

      // If the backend reported a terminal or explicit paused runState, treat it as authoritative
      // instead of guessing ready Leads from historical child statuses.
      const authoritativeStatus = runState && typeof runState.status === 'string' ? runState.status : '';
      if (authoritativeStatus === 'halted' || authoritativeStatus === 'done' || authoritativeStatus === 'idle' || authoritativeStatus === 'need-lead') {
        return { leadReadyIds, leadDoneIds };
      }

      const hasCondNode = nodeList.some((x) => x && x.kind === 'condition');
      for (const n of nodeList) {
        if (!n || n.kind !== 'lead' || n.id === 'lead' || !reach.has(n.id)) continue;
        if (leadReadyIds.has(n.id) || leadDoneIds.has(n.id)) continue;
        const upIds = edgeList
          .filter((e) => e.to === n.id && e.from !== 'lead' && nodeById.has(e.from))
          .map((e) => e.from);
        if (!upIds.length) continue;
        const upAgents = upIds.filter((id) => nodeById.get(id).kind !== 'lead');
        if (!upAgents.length) continue;
        const anyUpRunning = upAgents.some((id) => stMap[id] === 'running');
        const allUpDone = hasCondNode
          ? (!anyUpRunning && upAgents.some((id) => stMap[id] === 'done' || stMap[id] === 'failed'))
          : upAgents.every((id) => stMap[id] === 'done' || stMap[id] === 'failed');
        if (!allUpDone) continue;
        const downIds = edgeList.filter((e) => e.from === n.id).map((e) => e.to);
        if (!downIds.length) {
          if (sessionRunning) leadReadyIds.add(n.id);
          else leadDoneIds.add(n.id);
        } else {
          const anyDownStarted = downIds.some((id) => Boolean(stMap[id]));
          if (!anyDownStarted) leadReadyIds.add(n.id);
          else leadDoneIds.add(n.id);
        }
      }
      return { leadReadyIds, leadDoneIds };
    }

    /**
     * Format unified loop progress labels & tooltips for the loop bypass pill and node corner badge.
     * Idle / legacy `.run.json` without `loopCounts` fall back cleanly to design limits (`↺ ×N` / `↺index`).
     */
    function loopProgressDisplay({ maxIterations, live, runStatus, index, lang }) {
      const max = normalizeMaxIterationsUI(maxIterations);
      const en = lang === 'en';
      const dict = I18N[en ? 'en' : 'zh'];
      const isTerminal = runStatus === 'done' || runStatus === 'halted';
      const editedAfterTerminal = Boolean(
        isTerminal && live && typeof live === 'object' && live.max !== undefined
        && normalizeMaxIterationsUI(live.max) !== max
      );
      const hasLive = Boolean(live && typeof live === 'object' && runStatus && runStatus !== 'idle' && !editedAfterTerminal);
      if (!hasLive) {
        return {
          isLive: false,
          used: 0,
          max,
          round: 0,
          totalRounds: max + 1,
          exhausted: false,
          active: false,
          pillText: '↺ ×' + max,
          nodeTagText: '↺' + (index || 1),
          pillTip: dict['loopTipPill'],
          nodeTip: '',
        };
      }
      const rawUsed = live.count !== undefined ? live.count : live.retry;
      const used = Math.max(0, Number(rawUsed) || 0);
      const effMax = normalizeMaxIterationsUI(live.max !== undefined ? live.max : max);
      const exhausted = Boolean(live.exhausted);
      const active = live.active !== undefined ? Boolean(live.active) : true;
      const round = active ? Math.max(1, Number(live.round) || (used + 1)) : 0;
      const totalRounds = Math.max(effMax + 1, Number(live.totalRounds) || (effMax + 1));
      const globalLimit = typeof live.globalLimit === 'number' && live.globalLimit > 0 ? live.globalLimit : 0;

      let statusLine;
      if (exhausted) {
        if (globalLimit && used < effMax) {
          statusLine = en
            ? ('Loop circuit-broken (global cap ' + globalLimit + '): ran ' + round + '/' + totalRounds + ' rounds (' + used + '/' + effMax + ' retries)')
            : ('已达全局上限（' + globalLimit + ' 次）熔断：共执行第 ' + round + '/' + totalRounds + ' 轮（已重试 ' + used + '/' + effMax + ' 次）');
        } else {
          statusLine = en
            ? ('Loop exhausted: ran ' + round + '/' + totalRounds + ' rounds (' + used + '/' + effMax + ' retries)')
            : ('已达上限熔断：共执行第 ' + round + '/' + totalRounds + ' 轮（已重试 ' + used + '/' + effMax + ' 次）');
        }
      } else if (!active && isTerminal) {
        statusLine = en
          ? ('Not entered (0/' + effMax + ' retries)')
          : ('未执行（已重试 0/' + effMax + ' 次）');
      } else if (!active) {
        statusLine = en
          ? ('Pending round 1/' + totalRounds + ' (0/' + effMax + ' retries)')
          : ('等待进入第 1/' + totalRounds + ' 轮（已重试 0/' + effMax + ' 次）');
      } else if (isTerminal) {
        statusLine = en
          ? ('Finished at round ' + round + '/' + totalRounds + ' (' + used + '/' + effMax + ' retries)')
          : ('最终停在第 ' + round + '/' + totalRounds + ' 轮（已重试 ' + used + '/' + effMax + ' 次）');
      } else {
        statusLine = en
          ? ('Round ' + round + '/' + totalRounds + ' (' + used + '/' + effMax + ' retries)')
          : ('当前第 ' + round + '/' + totalRounds + ' 轮（已重试 ' + used + '/' + effMax + ' 次）');
      }
      const unenteredTerminal = !active && isTerminal && !exhausted;
      return {
        isLive: true,
        used,
        max: effMax,
        round,
        totalRounds,
        exhausted,
        active,
        pillText: unenteredTerminal
          ? ('↺ ×' + effMax)
          : (exhausted
            ? (en ? ('↺ Exhausted ' + used + '/' + effMax) : ('↺ 已用尽 ' + used + '/' + effMax))
            : ('↺ ' + used + '/' + effMax)),
        nodeTagText: unenteredTerminal
          ? ('↺' + (index || 1))
          : (exhausted
            ? ('↺ ' + used + '/' + effMax + '!')
            : ('↺ ' + used + '/' + effMax)),
        pillTip: statusLine + '\n' + dict['loopTipPill'],
        nodeTip: statusLine,
      };
    }

    // === SECTION: run-summary — duration format, run summary view and markdown ===
    /** Format millisecond durations cleanly for badges, KPI cards and Markdown tables. */
    function formatDurationMs(ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '—';
      if (ms < 1000) return Math.round(ms) + 'ms';
      if (ms < 60000) return (ms / 1000).toFixed(1) + 's';
      const totalSec = Math.round(ms / 1000);
      const min = Math.floor(totalSec / 60);
      const sec = totalSec % 60;
      if (min < 60) return min + 'm ' + sec + 's';
      const hr = Math.floor(min / 60);
      const remMin = min % 60;
      return hr + 'h ' + remMin + 'm';
    }

    /**
     * Normalize `.run.json` telemetry into a UI/Markdown view model.
     * Supports both v1.6 `runState.summary` and older `.run.json` files without `summary`.
     */
    function buildRunSummaryView({ runState, nodes, runsById, now, fallbackTiming }) {
      if (!runState || typeof runState !== 'object' || runState.status === 'idle') {
        return { hasData: false };
      }
      const clock = typeof now === 'number' ? now : Date.now();
      const canvasNodes = Array.isArray(nodes) ? nodes : [];
      const byCanvasId = new Map(canvasNodes.map((n) => [n.id, n]));
      const runMap = runsById && typeof runsById === 'object' ? runsById : {};
      const sum = runState.summary && typeof runState.summary === 'object' ? runState.summary : null;
      const status = runState.status || (sum && sum.status) || 'running';
      const waitingLead = runState.waitingLead || null;
      const isLive = status === 'running' || status === 'need-lead';

      let rows = [];
      let minNodeStart = null;
      let maxNodeEnd = null;
      if (sum && Array.isArray(sum.nodes) && sum.nodes.length > 0) {
        rows = sum.nodes.map((entry) => {
          if (typeof entry.startedAt === 'number' && (minNodeStart === null || entry.startedAt < minNodeStart)) {
            minNodeStart = entry.startedAt;
          }
          if (typeof entry.endedAt === 'number' && (maxNodeEnd === null || entry.endedAt > maxNodeEnd)) {
            maxNodeEnd = entry.endedAt;
          }
          const baseMs = typeof entry.durationMs === 'number' ? entry.durationMs : 0;
          const liveExtra = (entry.status === 'running' || entry.status === 'waiting')
            && typeof entry.startedAt === 'number' && !entry.endedAt
            ? Math.max(0, clock - entry.startedAt)
            : 0;
          const totalMs = baseMs + liveExtra;
          const canvasNode = byCanvasId.get(entry.id);
          const childRun = runMap[entry.id] || null;
          const entryStatus = entry.status || 'pending';
          const isUnrun = entryStatus === 'pruned' || (entryStatus === 'pending' && totalMs === 0);
          const isZeroLead = (entry.kind || (canvasNode && canvasNode.kind)) === 'lead' && totalMs === 0 && entryStatus !== 'running' && entryStatus !== 'waiting';
          return {
            id: entry.id,
            label: entry.label || (canvasNode && canvasNode.label) || entry.id,
            kind: entry.kind || (canvasNode && canvasNode.kind) || 'agent',
            status: entryStatus,
            durationMs: (isUnrun || isZeroLead) ? null : totalMs,
            runs: typeof entry.runs === 'number' ? entry.runs : 0,
            model: entry.model || '',
            fallbackUsed: Boolean(entry.fallbackUsed),
            sessionContinued: Boolean(entry.sessionContinued),
            childId: isUnrun ? '' : (entry.childId || (childRun && childRun.childId) || ''),
            reason: entry.reason || '',
            onCanvas: Boolean(canvasNode),
          };
        });
      } else {
        // Graceful fallback for older `.run.json` payloads written before `summary` existed.
        const doneSet = new Set(Array.isArray(runState.done) ? runState.done : []);
        const prunedSet = new Set(Array.isArray(runState.pruned) ? runState.pruned : []);
        const decisions = runState.decisions && typeof runState.decisions === 'object' ? runState.decisions : {};
        rows = canvasNodes.filter((n) => n && n.id !== 'lead').map((n) => {
          const dec = decisions[n.id] || null;
          const childRun = runMap[n.id] || null;
          let st = 'pending';
          if (prunedSet.has(n.id)) st = 'pruned';
          else if (status === 'need-lead' && waitingLead && waitingLead.id === n.id) st = 'waiting';
          else if (dec && dec.failed) st = 'failed';
          else if (doneSet.has(n.id)) st = 'done';
          const branchText = dec
            ? (Array.isArray(dec.branchLabels) && dec.branchLabels.length
              ? dec.branchLabels.join(', ')
              : (dec.branchLabel || ''))
            : '';
          const reason = dec
            ? (branchText && dec.reason ? (branchText + ' — ' + dec.reason) : (branchText || dec.reason || ''))
            : '';
          return {
            id: n.id,
            label: n.label || n.id,
            kind: n.kind || 'agent',
            status: st,
            durationMs: null,
            runs: (!prunedSet.has(n.id) && doneSet.has(n.id)) ? 1 : 0,
            model: n.model || '',
            fallbackUsed: false,
            sessionContinued: false,
            childId: (st === 'pruned' || st === 'pending') ? '' : ((childRun && childRun.childId) || ''),
            reason,
            onCanvas: true,
          };
        });
      }

      if (!rows.length) return { hasData: false };

      let doneCount = 0;
      let failedCount = 0;
      let prunedCount = 0;
      let runningCount = 0;
      let maxNodeMs = 0;
      for (const r of rows) {
        if (r.status === 'done' || r.status === 'reused') doneCount += 1;
        else if (r.status === 'failed' || r.status === 'empty') failedCount += 1;
        else if (r.status === 'pruned') prunedCount += 1;
        else if (r.status === 'running' || r.status === 'waiting') runningCount += 1;
        if (typeof r.durationMs === 'number' && r.durationMs > maxNodeMs) maxNodeMs = r.durationMs;
      }

      const fb = fallbackTiming && typeof fallbackTiming === 'object' ? fallbackTiming : null;
      const startedAt = (sum && typeof sum.startedAt === 'number')
        ? sum.startedAt
        : (minNodeStart !== null ? minNodeStart : (fb && typeof fb.startedAt === 'number' ? fb.startedAt : null));
      const endedAt = (sum && typeof sum.endedAt === 'number')
        ? sum.endedAt
        : (!isLive && maxNodeEnd !== null
          ? maxNodeEnd
          : (!isLive && fb && typeof fb.endedAt === 'number' ? fb.endedAt : null));
      const elapsedMs = startedAt !== null
        ? Math.max(0, (endedAt !== null ? endedAt : (isLive ? clock : (runState.at || clock))) - startedAt)
        : (maxNodeMs > 0 ? maxNodeMs : null);

      const loops = (sum && Array.isArray(sum.loops) ? sum.loops : []).map((lp) => {
        const used = Math.max(0, Number(lp && lp.used) || 0);
        const max = normalizeMaxIterationsUI(lp && lp.max);
        const active = lp && lp.active !== undefined ? Boolean(lp.active) : true;
        const globalLimit = lp && typeof lp.globalLimit === 'number' && lp.globalLimit > 0 ? lp.globalLimit : 0;
        return {
          ...lp,
          used,
          max,
          round: active ? Math.max(1, Number(lp && lp.round) || (used + 1)) : 0,
          totalRounds: Math.max(max + 1, Number(lp && lp.totalRounds) || (max + 1)),
          active,
          exhausted: Boolean(lp && lp.exhausted),
          ...(globalLimit ? { globalLimit } : {}),
        };
      });
      const totalLoops = sum && typeof sum.totalLoops === 'number'
        ? sum.totalLoops
        : loops.reduce((acc, l) => acc + (Number(l && l.used) || 0), 0);

      return {
        hasData: true,
        status,
        isLive,
        waitingLead,
        haltedReason: (sum && sum.haltedReason) || '',
        maxParallel: (sum && typeof sum.maxParallel === 'number') ? sum.maxParallel : null,
        startedAt,
        endedAt,
        elapsedMs,
        totalCount: rows.length,
        doneCount,
        failedCount,
        prunedCount,
        runningCount,
        maxNodeMs,
        totalLoops,
        loops,
        nodes: rows,
      };
    }

    /** Render a deterministic GitHub-Flavored Markdown report from a run summary view. */
    function formatRunSummaryMarkdown(view, lang) {
      if (!view || !view.hasData) return '';
      const en = lang === 'en';
      const dict = I18N[en ? 'en' : 'zh'];
      const statusLabel = (st) => {
        if (st === 'done') return dict.runStDone;
        if (st === 'reused') return dict.runSummaryReused;
        if (st === 'running') return dict.runStRunning;
        if (st === 'waiting' || st === 'need-lead') return dict.runStWaiting;
        if (st === 'stopped') return dict.stStopped;
        if (st === 'halted') return dict.runStHalted;
        if (st === 'failed') return dict.runStFailed;
        if (st === 'empty') return dict.runStEmpty;
        if (st === 'pruned') return dict.runStPruned;
        return dict.runStPending;
      };
      const kindLabel = (k) => (k === 'condition' ? (en ? 'Condition' : '条件') : (k === 'lead' ? 'Lead' : (en ? 'Subagent' : '子代理')));
      const esc = (s) => String(s || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
      const lines = [
        '### ' + dict.runSummaryTitle,
        '',
        '- **' + (en ? 'Status' : '状态') + '**: ' + statusLabel(view.status)
          + (view.waitingLead && view.waitingLead.label ? ' (' + view.waitingLead.label + ')' : ''),
        '- **' + dict.runSummaryElapsed + '**: ' + formatDurationMs(view.elapsedMs),
        '- **' + (en ? 'Nodes' : '节点') + '**: ' + view.doneCount + '/' + view.totalCount
          + (view.failedCount ? ' · ' + view.failedCount + ' ' + dict.runStFailed : '')
          + (view.prunedCount ? ' · ' + view.prunedCount + ' ' + dict.runStPruned : ''),
        '- **' + dict.runSummaryLoops + '**: ' + view.totalLoops
          + (view.maxParallel ? ' · **' + dict.runSummaryParallel + '**: ×' + view.maxParallel : ''),
      ];
      if (view.haltedReason) {
        lines.push('- **' + (en ? 'Halt reason' : '终止原因') + '**: ' + esc(view.haltedReason));
      }
      lines.push('');
      lines.push(en
        ? '| Node | Type | Status | Duration | Runs | Notes |'
        : '| 节点 | 类型 | 状态 | 耗时 | 轮次 | 备注 |');
      lines.push('| :--- | :--- | :--- | ---: | ---: | :--- |');
      for (const n of view.nodes) {
        const notes = [];
        if (n.model) notes.push(n.model);
        if (n.fallbackUsed) notes.push(dict.runSummaryFallback);
        if (n.sessionContinued) notes.push(dict.runSummaryContinued);
        if (n.reason) notes.push(n.reason);
        lines.push(
          '| ' + esc(n.label)
          + ' | ' + kindLabel(n.kind)
          + ' | ' + statusLabel(n.status)
          + ' | ' + formatDurationMs(n.durationMs)
          + ' | ' + (n.runs > 0 ? String(n.runs) : '—')
          + ' | ' + esc(notes.join(' · '))
          + ' |',
        );
      }
      if (view.loops && view.loops.length) {
        lines.push('');
        lines.push('#### ' + dict.runSummaryLoopsHead);
        for (const lp of view.loops) {
          let meta;
          if (lp.active === false) {
            meta = en
              ? ('Not entered · 0/' + lp.max + ' retries')
              : ('未执行 · 重试 0/' + lp.max);
          } else {
            const round = Math.max(1, Number(lp.round) || ((Number(lp.used) || 0) + 1));
            const totalRounds = Math.max((Number(lp.max) || 1) + 1, Number(lp.totalRounds) || ((Number(lp.max) || 3) + 1));
            meta = en
              ? ('Round ' + round + '/' + totalRounds + ' · ' + lp.used + '/' + lp.max + ' retries' + (lp.exhausted ? ' · ' + dict.runSummaryExhausted : ''))
              : ('第 ' + round + '/' + totalRounds + ' 轮 · 重试 ' + lp.used + '/' + lp.max + (lp.exhausted ? ' · ' + dict.runSummaryExhausted : ''));
          }
          lines.push('- **' + esc(lp.fromLabel) + ' ↺ ' + esc(lp.toLabel) + '** (' + meta + ')');
          for (const r of (lp.rounds || [])) {
            lines.push('  - R' + r.round + ': ' + esc(r.reason));
          }
        }
      }
      return lines.join('\n');
    }

    // === SECTION: geometry-loops-layout — branches, socket/edge geometry, loop analysis, topo, layout ===
    function isCustomBranches(node) {
      return Boolean(node && node.kind === 'condition' && Array.isArray(node.branches) && node.branches.length >= 2);
    }

    function conditionBranchesForUI(node, lang) {
      if (isCustomBranches(node)) {
        return node.branches.slice(0, 16).map((item, idx) => {
          const id = typeof item === 'string'
            ? (item.trim() || ('case_' + (idx + 1)))
            : (String((item && (item.id || item.label)) || ('case_' + (idx + 1))).trim());
          const label = typeof item === 'string'
            ? (item.trim() || (lang === 'en' ? 'Case ' + (idx + 1) : '分支 ' + (idx + 1)))
            : (item && item.label !== undefined ? String(item.label) : String((item && item.id) || ''));
          return { id, label, color: BRANCH_COLORS[idx % BRANCH_COLORS.length], custom: true };
        });
      }
      return [
        { id: 'true', label: lang === 'en' ? 'Yes' : '是', color: '#3fb950', custom: false },
        { id: 'false', label: lang === 'en' ? 'No' : '否', color: '#e5534b', custom: false },
      ];
    }

    function nodeHeight(node) {
      if (node && node.kind === 'condition') {
        const count = isCustomBranches(node) ? Math.min(16, node.branches.length) : 2;
        return Math.max(NODE_H, SOCKET_BAND_TOP + count * COND_ROW_H + 24);
      }
      return NODE_H;
    }

    function outputSocketY(fromNode, type, branch) {
      const b = typeof branch === 'string' ? branch.trim() : '';
      if (b || (fromNode && fromNode.kind === 'condition')) {
        const list = conditionBranchesForUI(fromNode);
        const idx = b ? Math.max(0, list.findIndex((x) => x.id === b)) : 0;
        return SOCKET_BAND_TOP + idx * COND_ROW_H + COND_ROW_H / 2;
      }
      const idx = Math.max(0, SOCKET_TYPES.findIndex((t) => t.id === (type || 'prompt')));
      return socketCenterY(idx);
    }

    function outputSocketX(fromNode, type, branch) {
      const b = typeof branch === 'string' ? branch.trim() : '';
      if (b || (fromNode && fromNode.kind === 'condition')) {
        const list = conditionBranchesForUI(fromNode);
        const idx = b ? Math.max(0, list.findIndex((x) => x.id === b)) : 0;
        return Math.round(((idx + 1) / (list.length + 1)) * NODE_W);
      }
      const idx = Math.max(0, SOCKET_TYPES.findIndex((t) => t.id === (type || 'prompt')));
      return Math.round(((idx + 1) / (SOCKET_TYPES.length + 1)) * NODE_W);
    }

    function inputSocketPos(node, direction) {
      if (direction === 'tb') return { x: node.x + NODE_W / 2, y: node.y };
      return { x: node.x, y: node.y + socketCenterY(0, node) };
    }

    /**
     * Find the closest compatible input socket within a zoom-aware magnetic snap radius
     * so users never have to pixel-hunt the 12px port dot when wiring nodes.
     */
    function findNearestInputSnap(pt, nodes, fromId, direction, zoom) {
      if (!pt || !Array.isArray(nodes)) return null;
      const k = Math.max(0.4, Number(zoom) || 1);
      const radius = Math.max(23, Math.min(36, 21 / k));
      let best = null;
      let bestDist = radius;
      for (const n of nodes) {
        if (!n || !n.id || n.id === 'lead' || n.id === fromId) continue;
        const pos = inputSocketPos(n, direction);
        const dist = Math.hypot(pt.x - pos.x, pt.y - pos.y);
        if (dist <= bestDist) {
          bestDist = dist;
          best = { nodeId: n.id, x: pos.x, y: pos.y, dist };
        }
      }
      return best;
    }

    function outputSocketPos(fromNode, type, branch, direction) {
      if (direction === 'tb') {
        const b = typeof branch === 'string' ? branch.trim() : '';
        if (b || (fromNode && fromNode.kind === 'condition')) {
          const onLeft = Boolean(fromNode && fromNode.tbSide === 'left');
          return {
            x: onLeft ? fromNode.x : (fromNode.x + NODE_W),
            y: fromNode.y + outputSocketY(fromNode, type, b),
          };
        }
        return { x: fromNode.x + outputSocketX(fromNode, type, branch), y: fromNode.y + nodeHeight(fromNode) };
      }
      return { x: fromNode.x + NODE_W, y: fromNode.y + outputSocketY(fromNode, type, branch) };
    }

    function edgeColorFor(fromNode, edge) {
      const b = edge && typeof edge.branch === 'string' ? edge.branch.trim() : '';
      if (b) {
        if (fromNode && fromNode.kind === 'condition') {
          const hit = conditionBranchesForUI(fromNode).find((x) => x.id === b);
          if (hit) return hit.color;
        }
        if (b === 'true') return '#3fb950';
        if (b === 'false') return '#e5534b';
        return '#2f81f7';
      }
      return (SOCKET_TYPES.find((sock) => sock.id === (edge && edge.type)) || SOCKET_TYPES[0]).color;
    }

    function defaultNodes() {
      return [
        { id: 'lead', kind: 'lead', x: 40, y: 80, label: 'Lead', task: '', provider: '', model: '', role: '' },
        { id: 'n1', kind: 'agent', x: 340, y: 80, label: pick('步骤 1：分析', 'Step 1: Analyze'), provider: '', model: '', role: pick('拆解任务并给出思路', 'Break down the task and propose an approach') },
        { id: 'n2', kind: 'agent', x: 640, y: 80, label: pick('步骤 2：执行', 'Step 2: Execute'), provider: '', model: '', role: pick('按上游思路完成输出', 'Execute the plan from upstream') },
      ];
    }

    function defaultEdges() {
      return [
        { id: 'e-lead-n1', from: 'lead', to: 'n1', type: 'prompt' },
        { id: 'e-n1-n2', from: 'n1', to: 'n2', type: 'prompt' },
      ];
    }

    /**
     * Older docs used an `output` node as the exit. Its meaning is now "another
     * lead step", so migrate the kind instead of dropping the user's graph.
     */
    function ensureEntry(doc) {
      if (!doc || !Array.isArray(doc.nodes)) return doc;
      for (const n of doc.nodes) {
        if (!n) continue;
        if (n.kind === 'output') {
          n.kind = 'lead';
          if (!n.label || n.label === '输出') n.label = 'Lead';
        } else if (!n.kind) {
          n.kind = n.id === 'lead' ? 'lead' : 'agent';
        }
      }
      if (!doc.nodes.some((n) => n && n.id === 'lead')) {
        doc.nodes.unshift({ id: 'lead', kind: 'lead', x: 30, y: 30, label: 'Lead', task: '', provider: '', model: '', role: '' });
      }
      for (const n of doc.nodes) {
        if (n && n.id === 'lead') n.kind = 'lead';
      }
      return doc;
    }

    // Keep aligned with lib/graph.js: edgeKey.
    function edgeKeyUI(e) {
      return String(e.from) + '->' + String(e.to) + '|' + String(e.type || 'prompt') + '|' + String(e.branch || '');
    }

    function normalizeMaxIterationsUI(val) {
      if (val === null || val === undefined || val === '' || typeof val === 'boolean') return DEFAULT_LOOP_ITERATIONS;
      const n = Number(val);
      if (!Number.isFinite(n)) return DEFAULT_LOOP_ITERATIONS;
      return Math.max(1, Math.min(MAX_LOOP_ITERATIONS, Math.floor(n)));
    }

    function forwardEdgesUI(edges) {
      return (Array.isArray(edges) ? edges : []).filter((e) => e && !e.loop);
    }

    /** Nodes strictly inside a loop edge (`descendants(to) ∩ ancestors(from)` over forward edges). */
    function loopMemberIdsUI(nodes, edges, loopEdge) {
      if (!loopEdge || !loopEdge.from || !loopEdge.to || loopEdge.to === 'lead') return new Set();
      const fwd = new Map();
      const rev = new Map();
      for (const e of forwardEdgesUI(edges)) {
        if (!e.from || !e.to) continue;
        if (!fwd.has(e.from)) fwd.set(e.from, []);
        fwd.get(e.from).push(e.to);
        if (!rev.has(e.to)) rev.set(e.to, []);
        rev.get(e.to).push(e.from);
      }
      const desc = new Set([loopEdge.to]);
      const q1 = [loopEdge.to];
      for (let i = 0; i < q1.length; i += 1) {
        for (const next of fwd.get(q1[i]) || []) {
          if (!desc.has(next)) { desc.add(next); q1.push(next); }
        }
      }
      if (!desc.has(loopEdge.from)) return new Set();
      const anc = new Set([loopEdge.from]);
      const q2 = [loopEdge.from];
      for (let i = 0; i < q2.length; i += 1) {
        for (const prev of rev.get(q2[i]) || []) {
          if (!anc.has(prev)) { anc.add(prev); q2.push(prev); }
        }
      }
      const members = new Set();
      for (const id of desc) {
        if (anc.has(id)) members.add(id);
      }
      return members;
    }

    /** Compute loop visual groups (per-node color & per-edge metadata) from active loop edges. */
    function loopGroupsForUI(nodes, edges) {
      const byNode = new Map();
      const byEdge = new Map();
      let idx = 0;
      for (const e of edges || []) {
        if (!e || e.loop !== true) continue;
        const members = loopMemberIdsUI(nodes, edges, e);
        const color = LOOP_COLORS[idx % LOOP_COLORS.length];
        const info = {
          edge: e,
          color,
          index: idx + 1,
          members,
          maxIterations: normalizeMaxIterationsUI(e.maxIterations),
        };
        byEdge.set(e.id || (e.from + '->' + e.to), info);
        for (const nid of members) {
          if (!byNode.has(nid)) byNode.set(nid, info);
        }
        idx += 1;
      }
      return { byNode, byEdge };
    }

    /** Remove any loop edge whose forward ancestor path was broken by an edge or node deletion. */
    function pruneInvalidLoopEdges(nodes, edges) {
      const list = Array.isArray(nodes) ? nodes : [];
      const all = Array.isArray(edges) ? edges : [];
      let removedCount = 0;
      const kept = all.filter((e) => {
        if (!e || e.loop !== true) return true;
        const ok = loopMemberIdsUI(list, all, e).size > 0;
        if (!ok) removedCount += 1;
        return ok;
      });
      return { edges: kept, removedCount };
    }

    /** Check whether dragging from `fromId` to `toId` is a valid controlled loop back-edge. */
    function canLinkAsLoop(nodes, edges, fromId, toId) {
      const list = Array.isArray(nodes) ? nodes : [];
      const fromNode = list.find((n) => n && n.id === fromId);
      if (!fromNode || fromNode.kind !== 'condition') return { ok: false, reason: 'loopNotCondition' };
      if (!toId || toId === 'lead' || toId === fromId) return { ok: false, reason: 'loopToLead' };
      const members = loopMemberIdsUI(list, edges, { from: fromId, to: toId, loop: true });
      if (!members.size) return { ok: false, reason: 'loopNotAncestor' };
      const existing = loopGroupsForUI(list, edges);
      for (const mid of members) {
        if (existing.byNode.has(mid)) return { ok: false, reason: 'loopOverlap' };
      }
      return { ok: true, members };
    }

    /**
     * Validate a multi-selected (or single non-condition) subgraph for one-click "Create loop".
     * Requires a single-entry, single-exit connected subgraph with no overlap with existing loops.
     */
    function analyzeLoopSelection(nodes, edges, selectedIds) {
      const list = Array.isArray(nodes) ? nodes : [];
      const byId = new Map(list.map((n) => [n.id, n]));
      const selIds = Array.from(new Set((selectedIds || []).filter((id) => id && id !== 'lead' && byId.has(id))));
      if (!selIds.length) return { ok: false, reason: 'loopNeedNodes' };
      const selSet = new Set(selIds);
      const existing = loopGroupsForUI(list, edges);
      for (const id of selIds) {
        if (existing.byNode.has(id)) return { ok: false, reason: 'loopOverlap' };
      }
      if (selIds.length === 1) {
        const only = byId.get(selIds[0]);
        if (only.kind === 'condition') return { ok: false, reason: 'loopCondAlone' };
        return { ok: true, entryId: only.id, exitId: only.id, needsAutoCondition: true };
      }
      const fwd = new Map(selIds.map((id) => [id, []]));
      const rev = new Map(selIds.map((id) => [id, []]));
      const undir = new Map(selIds.map((id) => [id, []]));
      for (const e of forwardEdgesUI(edges)) {
        if (!selSet.has(e.from) || !selSet.has(e.to)) continue;
        fwd.get(e.from).push(e.to);
        rev.get(e.to).push(e.from);
        undir.get(e.from).push(e.to);
        undir.get(e.to).push(e.from);
      }
      // Must be weakly connected
      const visited = new Set([selIds[0]]);
      const q = [selIds[0]];
      for (let i = 0; i < q.length; i += 1) {
        for (const nb of undir.get(q[i]) || []) {
          if (!visited.has(nb)) { visited.add(nb); q.push(nb); }
        }
      }
      if (visited.size !== selIds.length) return { ok: false, reason: 'loopDisconnected' };
      const entries = selIds.filter((id) => (rev.get(id) || []).length === 0);
      const exits = selIds.filter((id) => (fwd.get(id) || []).length === 0);
      if (entries.length !== 1 || exits.length !== 1) return { ok: false, reason: 'loopMultiEnds' };
      const entryId = entries[0];
      const exitId = exits[0];
      // Verify entry reaches exit
      const reach = new Set([entryId]);
      const rq = [entryId];
      for (let i = 0; i < rq.length; i += 1) {
        for (const nx of fwd.get(rq[i]) || []) {
          if (!reach.has(nx)) { reach.add(nx); rq.push(nx); }
        }
      }
      if (!reach.has(exitId)) return { ok: false, reason: 'loopDisconnected' };
      // Verify the full runtime loop body (`descendants(entry) ∩ ancestors(exit)` across the
      // entire graph) never pulls in a node already owned by another loop.
      const fullMembers = loopMemberIdsUI(list, edges, { from: exitId, to: entryId, loop: true });
      for (const mid of fullMembers) {
        if (existing.byNode.has(mid)) return { ok: false, reason: 'loopOverlap' };
      }
      const exitNode = byId.get(exitId);
      return {
        ok: true,
        entryId,
        exitId,
        needsAutoCondition: exitNode.kind !== 'condition',
      };
    }

    /**
     * Build a clean rounded bypass-rail SVG path for a controlled loop back-edge so it
     * routes outside all loop member cards instead of cutting across card bodies.
     */
    function loopEdgeArc(from, to, edge, direction, nodes, edges) {
      const type = (edge && edge.type) || 'prompt';
      const branch = (edge && edge.branch) || '';
      const p1 = outputSocketPos(from, type, branch, direction);
      const p2 = inputSocketPos(to, direction);
      const x1 = p1.x + WORLD_PAD;
      const y1 = p1.y + WORLD_PAD;
      const x2 = p2.x + WORLD_PAD;
      const y2 = p2.y + WORLD_PAD;

      const list = Array.isArray(nodes) ? nodes : [from, to];
      const byId = new Map(list.map((n) => [n.id, n]));
      const memberIds = loopMemberIdsUI(list, edges || [], edge);
      const boxNodes = memberIds.size
        ? Array.from(memberIds).map((id) => byId.get(id)).filter(Boolean)
        : [from, to];
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      for (const n of boxNodes) {
        minX = Math.min(minX, n.x + WORLD_PAD);
        maxX = Math.max(maxX, n.x + WORLD_PAD + NODE_W);
        minY = Math.min(minY, n.y + WORLD_PAD);
      }

      const buildRoundedPath = (pts, radius) => {
        if (pts.length < 2) return '';
        let d = 'M ' + pts[0].x + ' ' + pts[0].y;
        for (let i = 1; i < pts.length - 1; i += 1) {
          const prev = pts[i - 1];
          const cur = pts[i];
          const next = pts[i + 1];
          const d1 = Math.hypot(cur.x - prev.x, cur.y - prev.y);
          const d2 = Math.hypot(next.x - cur.x, next.y - cur.y);
          const r = Math.min(radius, d1 * 0.45, d2 * 0.45);
          if (r < 1) {
            d += ' L ' + cur.x + ' ' + cur.y;
          } else {
            const ax = cur.x - ((cur.x - prev.x) / d1) * r;
            const ay = cur.y - ((cur.y - prev.y) / d1) * r;
            const bx = cur.x + ((next.x - cur.x) / d2) * r;
            const by = cur.y + ((next.y - cur.y) / d2) * r;
            d += ' L ' + ax.toFixed(1) + ' ' + ay.toFixed(1)
              + ' Q ' + cur.x.toFixed(1) + ' ' + cur.y.toFixed(1) + ' ' + bx.toFixed(1) + ' ' + by.toFixed(1);
          }
        }
        const last = pts[pts.length - 1];
        d += ' L ' + last.x + ' ' + last.y;
        return d;
      };

      if (direction === 'tb') {
        const onLeft = Boolean(from && from.tbSide === 'left');
        const railX = onLeft ? (Math.min(x1, minX) - 42) : (Math.max(x1, maxX) + 42);
        const topY = Math.min(y2, minY) - 34;
        const points = [
          { x: x1, y: y1 },
          { x: railX, y: y1 },
          { x: railX, y: topY },
          { x: x2, y: topY },
          { x: x2, y: y2 },
        ];
        return {
          path: buildRoundedPath(points, 16),
          points,
          midX: railX,
          midY: Math.round((y1 + topY) / 2),
        };
      }
      const rightX = Math.max(x1, maxX) + 34;
      const leftX = Math.min(x2, minX) - 34;
      const topY = Math.min(y1, y2, minY) - 38;
      const points = [
        { x: x1, y: y1 },
        { x: rightX, y: y1 },
        { x: rightX, y: topY },
        { x: leftX, y: topY },
        { x: leftX, y: y2 },
        { x: x2, y: y2 },
      ];
      return {
        path: buildRoundedPath(points, 16),
        points,
        midX: Math.round((rightX + leftX) / 2),
        midY: topY,
      };
    }

    /** Control points of one link, in canvas coordinates. Supports horizontal (lr) and vertical (tb) flow. */
    function edgeCurve(from, to, typeOrEdge, direction) {
      const type = (typeOrEdge && typeof typeOrEdge === 'object') ? (typeOrEdge.type || 'prompt') : (typeOrEdge || 'prompt');
      const branch = (typeOrEdge && typeof typeOrEdge === 'object') ? (typeOrEdge.branch || '') : '';
      if (direction === 'tb') {
        const isCondOut = Boolean(branch || (from && from.kind === 'condition'));
        if (isCondOut) {
          const onLeft = Boolean(from && from.tbSide === 'left');
          const x1 = from.x + WORLD_PAD + (onLeft ? 0 : NODE_W);
          const y1 = from.y + WORLD_PAD + outputSocketY(from, type, branch);
          const x2 = to.x + WORLD_PAD + NODE_W / 2;
          const y2 = to.y + WORLD_PAD;
          const outSpan = Math.max(46, Math.abs(x2 - x1) * 0.35);
          const dy = Math.max(46, Math.abs(y2 - y1) * 0.45);
          return {
            x1, y1,
            c1x: onLeft ? (x1 - outSpan) : (x1 + outSpan),
            c1y: y1,
            c2x: x2,
            c2y: y2 - dy,
            x2, y2,
          };
        }
        const x1 = from.x + WORLD_PAD + outputSocketX(from, type, branch);
        const y1 = from.y + WORLD_PAD + nodeHeight(from);
        const x2 = to.x + WORLD_PAD + NODE_W / 2;
        const y2 = to.y + WORLD_PAD;
        const dy = Math.max(40, Math.abs(y2 - y1) * 0.5);
        return { x1, y1, c1x: x1, c1y: y1 + dy, c2x: x2, c2y: y2 - dy, x2, y2 };
      }
      const x1 = from.x + WORLD_PAD + NODE_W;
      const y1 = from.y + WORLD_PAD + outputSocketY(from, type, branch);
      const x2 = to.x + WORLD_PAD;
      const y2 = to.y + WORLD_PAD + socketCenterY(0, to);
      const dx = Math.max(40, Math.abs(x2 - x1) * 0.5);
      return { x1, y1, c1x: x1 + dx, c1y: y1, c2x: x2 - dx, c2y: y2, x2, y2 };
    }

    function edgePath(from, to, typeOrEdge, direction, nodes, edges) {
      if (typeOrEdge && typeof typeOrEdge === 'object' && typeOrEdge.loop) {
        return loopEdgeArc(from, to, typeOrEdge, direction, nodes, edges).path;
      }
      const c = edgeCurve(from, to, typeOrEdge, direction);
      return 'M ' + c.x1 + ' ' + c.y1 + ' C ' + c.c1x + ' ' + c.c1y + ', ' + c.c2x + ' ' + c.c2y + ', ' + c.x2 + ' ' + c.y2;
    }

    /** Shortest distance between a point and one link, sampled along the curve (or bypass rail for loops). */
    function distanceToEdge(point, from, to, typeOrEdge, direction, nodes, edges) {
      if (typeOrEdge && typeof typeOrEdge === 'object' && typeOrEdge.loop) {
        const pts = loopEdgeArc(from, to, typeOrEdge, direction, nodes, edges).points;
        let best = Infinity;
        for (let i = 1; i < pts.length; i += 1) {
          best = Math.min(best, distanceToSegment(point, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y));
        }
        return best;
      }
      const c = edgeCurve(from, to, typeOrEdge, direction);
      let best = Infinity;
      let prevX = c.x1;
      let prevY = c.y1;
      for (let i = 1; i <= 18; i += 1) {
        const t = i / 18;
        const u = 1 - t;
        const bx = u * u * u * c.x1 + 3 * u * u * t * c.c1x + 3 * u * t * t * c.c2x + t * t * t * c.x2;
        const by = u * u * u * c.y1 + 3 * u * u * t * c.c1y + 3 * u * t * t * c.c2y + t * t * t * c.y2;
        best = Math.min(best, distanceToSegment(point, prevX, prevY, bx, by));
        prevX = bx;
        prevY = by;
      }
      return best;
    }

    function distanceToSegment(p, ax, ay, bx, by) {
      const vx = bx - ax;
      const vy = by - ay;
      const len = vx * vx + vy * vy;
      const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - ax) * vx + (p.y - ay) * vy) / len));
      const dx = p.x - (ax + t * vx);
      const dy = p.y - (ay + t * vy);
      return Math.hypot(dx, dy);
    }

    function topoOrder(nodes, edges) {
      const indeg = new Map(nodes.map((n) => [n.id, 0]));
      const adj = new Map(nodes.map((n) => [n.id, []]));
      for (const e of forwardEdgesUI(edges)) {
        if (!indeg.has(e.from) || !indeg.has(e.to)) continue;
        indeg.set(e.to, indeg.get(e.to) + 1);
        adj.get(e.from).push(e.to);
      }
      const queue = nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
      const out = [];
      for (let i = 0; i < queue.length; i += 1) {
        const id = queue[i];
        out.push(id);
        for (const next of adj.get(id)) {
          indeg.set(next, indeg.get(next) - 1);
          if (indeg.get(next) === 0) queue.push(next);
        }
      }
      return out.length === nodes.length ? out : null;
    }

    /** Ids reachable from the entry Lead via O(V + E) BFS over forward edges; every other node is skipped at run time. */
    function reachableFrom(nodes, edges) {
      const adj = new Map();
      for (const e of forwardEdgesUI(edges)) {
        if (!e || !e.from || !e.to) continue;
        if (!adj.has(e.from)) adj.set(e.from, []);
        adj.get(e.from).push(e.to);
      }
      const set = new Set(['lead']);
      const queue = ['lead'];
      for (let i = 0; i < queue.length; i += 1) {
        const cur = queue[i];
        for (const next of adj.get(cur) || []) {
          if (!set.has(next)) { set.add(next); queue.push(next); }
        }
      }
      return set;
    }

    // Keep classification aligned with lib/graph.js: inactiveNodeSets.
    function classifyCanvasNodes(nodes, edges) {
      const rawList = (Array.isArray(nodes) ? nodes : []).filter((n) => n && typeof n === 'object' && n.id && n.id !== 'lead');
      const byId = new Map([{ id: 'lead', kind: 'lead' }, ...rawList].map((n) => [n.id, n]));
      const list = [...byId.values()].filter((n) => n.id !== 'lead');
      const links = (Array.isArray(edges) ? edges : []).filter((e) => e && byId.has(e.from) && byId.has(e.to));
      const fwdLinks = forwardEdgesUI(links);
      const incoming = new Map();
      const children = new Map();
      const indegree = new Map([...byId.keys()].map((id) => [id, 0]));
      for (const e of fwdLinks) {
        if (!incoming.has(e.to)) incoming.set(e.to, []);
        incoming.get(e.to).push(e.from);
        if (!children.has(e.from)) children.set(e.from, []);
        children.get(e.from).push(e.to);
        indegree.set(e.to, indegree.get(e.to) + 1);
      }
      // Resolve effective reachability in topological order. Inactive Leads are
      // barriers; an independent active path may still reach a shared descendant.
      const reachable = new Set(['lead']);
      const soloLeads = new Set();
      const queue = [...byId.keys()].filter((id) => indegree.get(id) === 0);
      for (let i = 0; i < queue.length; i += 1) {
        const id = queue[i];
        const n = byId.get(id);
        const parents = incoming.get(id) || [];
        if (id !== 'lead' && parents.some((p) => reachable.has(p))) {
          const hasAgentUp = parents.some((p) => reachable.has(p) && byId.get(p).kind !== 'lead');
          if (n.kind === 'lead' && !String(n.role || '').trim() && !hasAgentUp) soloLeads.add(id);
          else reachable.add(id);
        }
        for (const next of children.get(id) || []) {
          indegree.set(next, indegree.get(next) - 1);
          if (indegree.get(next) === 0) queue.push(next);
        }
      }
      // A structural warning is not the same as an execution exclusion. Count only
      // forward outgoing edges so loop-only dead islands never mask missing exits.
      const hasOut = new Set(fwdLinks.map((e) => e.from));
      const noOutgoing = new Set(list.filter((n) => n.kind !== 'lead' && reachable.has(n.id) && !hasOut.has(n.id)).map((n) => n.id));
      const activeLeads = list.filter((n) => n.kind === 'lead' && reachable.has(n.id));
      // Cache only Lead ancestry, once in topological order. BigInt bitsets
      // avoid rescanning the full ancestor chain for every peeled leaf.
      const leadBits = new Map(activeLeads.map((n, i) => [n.id, 1n << BigInt(i)]));
      const allLeadBits = (1n << BigInt(activeLeads.length)) - 1n;
      const leadAncestors = new Map();
      if (activeLeads.length) for (const id of queue) {
        if (!reachable.has(id)) continue;
        let bits = 0n;
        for (const p of incoming.get(id) || []) {
          if (reachable.has(p)) bits |= (leadAncestors.get(p) || 0n) | (leadBits.get(p) || 0n);
        }
        leadAncestors.set(id, bits);
      }
      const deadEnds = new Set();
      // Prune dangling chains (over forward edges) to a fixed point before exporting
      // a plan, so dead leaves and loop-only islands peel cleanly on the first pass.
      const activeFwdLinks = fwdLinks.filter((e) => reachable.has(e.from) && reachable.has(e.to));
      const outCount = new Map();
      const allParents = new Map();
      for (const e of activeFwdLinks) {
        outCount.set(e.from, (outCount.get(e.from) || 0) + 1);
        if (!allParents.has(e.to)) allParents.set(e.to, []);
        allParents.get(e.to).push(e.from);
      }
      const leaves = list.filter((n) => n.kind !== 'lead' && reachable.has(n.id) && !outCount.get(n.id)).map((n) => n.id);
      if (activeLeads.length) for (let i = 0; i < leaves.length; i += 1) {
        const id = leaves[i];
        if (leadAncestors.get(id) === allLeadBits) continue;
        deadEnds.add(id);
        for (const p of allParents.get(id) || []) {
          outCount.set(p, outCount.get(p) - 1);
          if (!outCount.get(p) && byId.get(p).kind !== 'lead') leaves.push(p);
        }
      }
      return { reachable, soloLeads, deadEnds, noOutgoing };
    }

    function canvasActivityKey(nodes, edges) {
      return JSON.stringify([nodes.map((n) => [n.id, n.kind, String(n.role || '')]),
        edges.map((e) => [e.from, e.to, e.loop === true])]);
    }

    function soloLeadNodeIds(nodes, edges) {
      return classifyCanvasNodes(nodes, edges).soloLeads;
    }

    function deadEndNodeIds(nodes, edges) {
      return classifyCanvasNodes(nodes, edges).deadEnds;
    }

    function nodeActivityStyle(stateStyle, dashed, dimmed = dashed) {
      const style = {
        ...(dashed ? { border: S.orphanNode.border } : null),
        ...(dimmed ? { opacity: S.orphanNode.opacity } : null),
        ...(stateStyle || null),
      };
      // Keep one border shorthand: mixing border/borderStyle can lose the line
      // style when React removes a longhand during an inactive -> active update.
      if (dashed) {
        const baseBorder = typeof style.border === 'string' && style.border ? style.border : S.orphanNode.border;
        style.border = baseBorder.replace(/\b(?:solid|dotted|dashed|double|none)\b/, 'dashed');
      }
      return style;
    }

    /** True when adding `fromId -> toId` would create a cycle over forward edges or point into entry Lead. */
    function wouldCycle(nodes, edges, fromId, toId) {
      if (!fromId || !toId || fromId === toId || toId === 'lead') return true;
      const adj = new Map();
      for (const e of forwardEdgesUI(edges)) {
        if (!adj.has(e.from)) adj.set(e.from, []);
        adj.get(e.from).push(e.to);
      }
      const seen = new Set([toId]);
      const queue = [toId];
      for (let i = 0; i < queue.length; i += 1) {
        const cur = queue[i];
        if (cur === fromId) return true;
        for (const next of adj.get(cur) || []) {
          if (!seen.has(next)) { seen.add(next); queue.push(next); }
        }
      }
      return false;
    }

    /** Tidy a DAG into symmetrical columns/rows by longest-path depth (ignoring loop back-edges). */
    function layoutGraph(nodes, edges, direction) {
      const list = Array.isArray(nodes) ? nodes : [];
      const linkList = forwardEdgesUI(edges);
      if (!list.length) return [];
      const reachable = reachableFrom(list, linkList);
      const depth = new Map(list.map((n) => [n.id, n.id === 'lead' ? 0 : 1]));
      for (let pass = 0; pass < list.length; pass += 1) {
        let changed = false;
        for (const e of linkList) {
          if (!reachable.has(e.from) || !reachable.has(e.to) || e.to === 'lead') continue;
          const next = Math.min(list.length, (depth.get(e.from) || 0) + 1);
          if (next > (depth.get(e.to) || 0)) { depth.set(e.to, next); changed = true; }
        }
        if (!changed) break;
      }
      let maxDepth = 0;
      for (const n of list) {
        if (reachable.has(n.id)) maxDepth = Math.max(maxDepth, depth.get(n.id) || 0);
      }
      const columns = new Map();
      for (const n of list) {
        const col = reachable.has(n.id) ? (depth.get(n.id) || 0) : maxDepth + 1;
        if (!columns.has(col)) columns.set(col, []);
        columns.get(col).push(n);
      }
      const posById = new Map();
      if (direction === 'tb') {
        const COL_PITCH = 292;
        const ROW_GAP = 68;
        const MID_X = 340;
        const layers = Array.from(columns.keys()).sort((a, b) => a - b);
        let cursorY = 40;
        for (const layer of layers) {
          const layerNodes = columns.get(layer).slice().sort((a, b) => (a.x || 0) - (b.x || 0));
          const totalW = (layerNodes.length - 1) * COL_PITCH + NODE_W;
          const startX = Math.round(MID_X - totalW / 2);
          let maxH = NODE_H;
          layerNodes.forEach((n, idx) => {
            posById.set(n.id, { x: startX + idx * COL_PITCH, y: cursorY });
            maxH = Math.max(maxH, nodeHeight(n));
          });
          cursorY += maxH + ROW_GAP;
        }
      } else {
        const COL_PITCH = 300;
        const ROW_GAP = 28;
        const MID_Y = 320;
        for (const [col, colNodes] of columns.entries()) {
          const ordered = colNodes.slice().sort((a, b) => (a.y || 0) - (b.y || 0));
          const heights = ordered.map((n) => nodeHeight(n));
          const totalH = heights.reduce((sum, hVal) => sum + hVal, 0) + Math.max(0, ordered.length - 1) * ROW_GAP;
          let cursorY = Math.round(MID_Y - totalH / 2);
          ordered.forEach((n, row) => {
            posById.set(n.id, { x: 40 + col * COL_PITCH, y: cursorY });
            cursorY += heights[row] + ROW_GAP;
          });
        }
      }
      return list.map((n) => {
        const p = posById.get(n.id);
        return p ? { ...n, x: p.x, y: p.y } : { ...n };
      });
    }

    // === SECTION: templates — built-in starter templates ===
    /** Starter templates shipped with the plugin so new users can try one click away. */
    function builtinTemplates(lang, direction) {
      const en = lang === 'en';
      const sweNodes = [
        {
          id: 'lead', kind: 'lead', label: 'Lead', y: 0,
          task: en
            ? 'Add a rate-limiting middleware to this service: scan codebase patterns and API constraints in parallel, synthesize a structured change spec, pause for my sign-off, implement core code and tests/docs in parallel, run an independent review, and hand off for final ship check.'
            : '给现有项目新增「请求限流中间件」：先并行摸清代码库结构与接口约束，收敛结构化变更方案，我拍板后并行完成核心实现与单测文档，最后独立审查并交我终审交付。',
          provider: '', model: '', role: '',
        },
        {
          id: 'swe_risk', kind: 'agent', y: 0,
          label: en ? 'Constraints & Risks' : '约束与风险',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false,
          role: en
            ? 'Read-only audit of public APIs, error semantics, config conventions and test gaps; list invariants that must not break.'
            : '只读排查相关接口契约、错误码约定、配置方式与测试覆盖缺口，列出绝不能破坏的边界与不变量（不改文件）。',
        },
        {
          id: 'swe_scan', kind: 'agent', y: 100,
          label: en ? 'Codebase Scan' : '代码库摸底',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: true,
          role: en
            ? 'Read-only scan to locate entry points, middleware chain, key symbols and local conventions; output an impacted file map.'
            : '只读定位相关模块入口、中间件链路、关键符号和代码风格约定，输出受影响文件清单（不改文件，保留会话供实现复用）。',
        },
        {
          id: 'swe_spec', kind: 'agent', y: 0,
          label: en ? 'Change Spec' : '变更方案',
          provider: '', model: '', reasoning: '', preset: 'minimal', keepSession: false,
          role: en
            ? 'Pure reasoning: merge both scans into a structured JSON spec { filesToChange, publicApi, edgeCases, testPlan, nonGoals }.'
            : '纯推理收敛两份摸底结果，输出结构化 JSON 方案（含 filesToChange、publicApi、edgeCases、testPlan 与 nonGoals）。',
        },
        {
          id: 'swe_plan_gate', kind: 'lead', y: 0,
          label: en ? 'Lead Sign-Off' : 'Lead 拍板',
          provider: '', model: '',
          role: en
            ? 'Review the structured spec, lock down scope and non-goals, and split file ownership cleanly for parallel implementation.'
            : '评审结构化变更方案，敲定实现边界与不做的事，明确源码与测试/文档的改动范围后放行。',
        },
        {
          id: 'swe_tests', kind: 'agent', y: 0,
          label: en ? 'Tests & Docs' : '单测与文档',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false,
          role: en
            ? 'Edit test files and docs only (never touch source code): write unit/edge-case tests and usage notes matching the signed-off spec.'
            : '仅修改测试文件与使用文档（绝不改业务源码）：按拍板方案补齐边界单测用例与配置说明，确保无写冲突。',
        },
        {
          id: 'swe_impl', kind: 'agent', y: 100,
          label: en ? 'Core Implement' : '核心实现',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: true,
          role: en
            ? 'Continue inside the Codebase Scan session: edit source files only to implement the approved spec, run checks, and summarize changed files.'
            : '延续「代码库摸底」热会话直接动手（免重复扫库）：仅修改业务源码落实拍板方案，自测并汇报改动清单。',
        },
        {
          id: 'swe_review', kind: 'agent', y: 0,
          label: en ? 'Code Review' : '独立审查',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false,
          role: en
            ? 'Fresh-context review (do not edit code): run the full test suite, inspect git diff for regressions and edge cases, and output a structured JSON verdict.'
            : '全新上下文独立审查（不改代码）：运行完整测试套件并审查 diff，排查回归风险与边界遗漏，输出结构化审查结论。',
        },
        {
          id: 'swe_ship_gate', kind: 'lead', y: 0,
          label: en ? 'Lead Ship Gate' : 'Lead 终审',
          provider: '', model: '',
          role: en
            ? 'Decide ship vs fix from the review verdict; if minor fixes are needed, message the handed-over Core Implement session directly.'
            : '依据结构化审查结论拍板是否交付；若有小问题，直接通过交接的「核心实现」紫线会话下达就地修复。',
        },
      ];
      const sweEdges = [
        { id: 's1', from: 'lead', to: 'swe_risk', type: 'prompt' },
        { id: 's2', from: 'lead', to: 'swe_scan', type: 'prompt' },
        { id: 's3', from: 'swe_risk', to: 'swe_spec', type: 'prompt' },
        { id: 's4', from: 'swe_scan', to: 'swe_spec', type: 'prompt' },
        { id: 's5', from: 'swe_spec', to: 'swe_plan_gate', type: 'structured' },
        { id: 's6', from: 'swe_plan_gate', to: 'swe_tests', type: 'prompt' },
        { id: 's7', from: 'swe_plan_gate', to: 'swe_impl', type: 'prompt' },
        { id: 's8', from: 'swe_scan', to: 'swe_impl', type: 'session-ref' },
        { id: 's9', from: 'swe_tests', to: 'swe_review', type: 'prompt' },
        { id: 's10', from: 'swe_impl', to: 'swe_review', type: 'prompt' },
        { id: 's11', from: 'swe_review', to: 'swe_ship_gate', type: 'structured' },
        { id: 's12', from: 'swe_impl', to: 'swe_ship_gate', type: 'session-ref' },
      ];
      const prdNodes = [
        { id: 'lead', kind: 'lead', label: 'Lead', task: en ? 'Turn this PRD into an implementation plan: run three parallel researches (competitors, feasibility, cost), synthesize a structured plan, pause for my decision, then build code, docs and a test checklist in parallel before my final review.' : '把这份 PRD 变成可实施方案：先并行做三项调研（竞品、技术可行性、成本），合成一份结构化方案，我拍板后并行产出代码与文档、并按方案生成测试清单，最后我终审。', provider: '', model: '', role: '' },
        { id: 'n_comp', kind: 'agent', label: en ? 'Competitors' : '竞品调研', provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false, role: en ? 'Research how similar products solve this and list key trade-offs.' : '调研同类产品的做法，列出优缺点与差异化机会。' },
        { id: 'n_tech', kind: 'agent', label: en ? 'Feasibility' : '技术可行性', provider: '', model: '', reasoning: '', preset: 'standard', keepSession: true, role: en ? 'Assess whether our current stack can support it and identify key risks.' : '评估现有技术栈能否实现，指出核心难点与依赖。' },
        { id: 'n_cost', kind: 'agent', label: en ? 'Cost Estimate' : '成本估算', provider: '', model: '', reasoning: '', preset: 'minimal', keepSession: false, role: en ? 'Estimate effort, timeline, and external dependencies.' : '估算人力、时间与依赖，给出保守与乐观两档评估。' },
        { id: 'n_synth', kind: 'agent', label: en ? 'Plan Synthesis' : '方案合成', provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false, role: en ? 'Merge the three research inputs into one actionable structured plan with options, steps and risks.' : '合并三份调研为一份可执行的结构化方案（含备选路线、steps 与 risks）。' },
        { id: 'n_decide', kind: 'lead', label: en ? 'Lead Decision' : 'Lead 拍板', provider: '', model: '', role: en ? 'Pick one route from the synthesized plan and define scope & non-goals.' : '从合成方案里选定一条路线，写清实施边界与不做的事。' },
        { id: 'n_tests', kind: 'agent', label: en ? 'Test Checklist' : '测试清单', provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false, role: en ? 'Continue from the synthesized plan and derive acceptance tests covering steps & risks.' : '基于方案中的 steps 与 risks 生成可验证的验收测试清单。' },
        { id: 'n_code', kind: 'agent', label: en ? 'Write Code' : '写代码', provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false, role: en ? 'Implement the core changes following the approved plan.' : '按拍板后的方案实现核心改动并自测。' },
        { id: 'n_docs', kind: 'agent', label: en ? 'Write Docs' : '写文档', provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false, role: en ? 'Write user-facing usage notes and changelog.' : '写使用说明与变更记录，面向使用者而非开发者。' },
        { id: 'n_final', kind: 'lead', label: en ? 'Lead Final Review' : 'Lead 终审', provider: '', model: '', role: en ? 'Verify code, docs and test checklist align with the plan and give a ship/no-ship call.' : '核对代码、文档、测试清单三者是否对齐方案，给出能否交付的结论。' },
      ];
      const prdEdges = [
        { id: 't1', from: 'lead', to: 'n_comp', type: 'prompt' },
        { id: 't2', from: 'lead', to: 'n_tech', type: 'prompt' },
        { id: 't3', from: 'lead', to: 'n_cost', type: 'prompt' },
        { id: 't4', from: 'n_comp', to: 'n_synth', type: 'prompt' },
        { id: 't5', from: 'n_tech', to: 'n_synth', type: 'prompt' },
        { id: 't6', from: 'n_cost', to: 'n_synth', type: 'prompt' },
        { id: 't7', from: 'n_synth', to: 'n_decide', type: 'structured' },
        { id: 't8', from: 'n_synth', to: 'n_tests', type: 'session-ref' },
        { id: 't9', from: 'n_decide', to: 'n_code', type: 'prompt' },
        { id: 't10', from: 'n_decide', to: 'n_docs', type: 'prompt' },
        { id: 't11', from: 'n_code', to: 'n_final', type: 'prompt' },
        { id: 't12', from: 'n_tests', to: 'n_final', type: 'prompt' },
        { id: 't13', from: 'n_docs', to: 'n_final', type: 'prompt' },
      ];
      const abNodes = [
        { id: 'lead', kind: 'lead', label: 'Lead', task: '', provider: '', model: '', role: '' },
        { id: 'n_a', kind: 'agent', label: en ? 'Option A (Safe)' : '方案 A（稳健）', provider: '', model: '', reasoning: '', preset: 'minimal', keepSession: false, role: en ? 'Propose a low-risk, minimal-change solution.' : '提出低风险、改动最小的稳健方案。' },
        { id: 'n_b', kind: 'agent', label: en ? 'Option B (Bold)' : '方案 B（创新）', provider: '', model: '', reasoning: '', preset: 'minimal', keepSession: false, role: en ? 'Propose a high-leverage alternative with better long-term payoff.' : '提出上限更高、长期收益更大的进阶方案。' },
        { id: 'n_pick', kind: 'lead', label: en ? 'Lead Pick' : 'Lead 拍板', provider: '', model: '', role: en ? 'Compare both options and pick the direction to execute.' : '对比两份方案，选定最终路线并补充约束。' },
        { id: 'n_exec', kind: 'agent', label: en ? 'Execute' : '执行落地', provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false, role: en ? 'Deliver the chosen solution end to end.' : '按照拍板路线完成最终交付。' },
        { id: 'n_review', kind: 'lead', label: en ? 'Lead Review' : 'Lead 验收', provider: '', model: '', role: en ? 'Verify the deliverable matches the chosen direction and sign off.' : '核对最终产出是否符合拍板方向，确认无误后交付。' },
      ];
      const abEdges = [
        { id: 'a1', from: 'lead', to: 'n_a', type: 'prompt' },
        { id: 'a2', from: 'lead', to: 'n_b', type: 'prompt' },
        { id: 'a3', from: 'n_a', to: 'n_pick', type: 'prompt' },
        { id: 'a4', from: 'n_b', to: 'n_pick', type: 'prompt' },
        { id: 'a5', from: 'n_pick', to: 'n_exec', type: 'prompt' },
        { id: 'a6', from: 'n_exec', to: 'n_review', type: 'prompt' },
      ];
      const condNodes = [
        {
          id: 'lead', kind: 'lead', label: 'Lead', y: 0,
          task: en
            ? 'Run project tests and checks, then route automatically: if everything passes, draft release notes; if anything fails, diagnose root causes and propose a fix patch before final review.'
            : '先运行项目测试与构建自检，再根据结果自动分流：全部通过则整理发布说明；存在失败则定位根因并给出修复方案，最后由我终审。',
          provider: '', model: '', role: '',
        },
        {
          id: 'c_run', kind: 'agent', y: 0,
          label: en ? 'Run & Verify' : '执行与自检',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false,
          role: en
            ? 'Run tests/checks and report exact pass/fail status, error logs, and affected files.'
            : '执行测试或验证命令，如实汇报通过/失败状态、报错日志与受影响文件。',
        },
        {
          id: 'c_gate', kind: 'condition', y: 0,
          label: en ? 'Checks Passed?' : '是否通过？',
          provider: '', model: '', reasoning: '', preset: 'minimal', keepSession: false,
          role: en
            ? 'Return pass=true if upstream tests/checks all passed with no errors; return pass=false on any failure or incomplete delivery.'
            : '判断上游执行与自检是否全部通过且无报错；全部通过返回 true，存在失败或未完全交付返回 false。',
        },
        {
          id: 'c_yes', kind: 'agent', y: 0,
          label: en ? 'Pass: Draft Release' : '通过：整理交付',
          provider: '', model: '', reasoning: '', preset: 'minimal', keepSession: false,
          role: en
            ? 'Summarize verified changes and draft concise release notes ready to ship.'
            : '汇总已验证的改动内容，起草简洁清晰的发布说明与交付清单。',
        },
        {
          id: 'c_no', kind: 'agent', y: 100,
          label: en ? 'Fail: Diagnose & Fix' : '失败：定位修复',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false,
          role: en
            ? 'Inspect the failure logs, identify root causes, and implement or propose a targeted fix.'
            : '排查失败日志、定位根因，并完成或给出最小范围的修复补丁。',
        },
        {
          id: 'c_final', kind: 'lead', y: 0,
          label: en ? 'Lead Final Review' : 'Lead 终审',
          provider: '', model: '',
          role: en
            ? 'Review the chosen branch outcome and decide whether to ship or re-run.'
            : '查看命中的分支产出，确认可直接交付或安排下一轮修复。',
        },
      ];
      const condEdges = [
        { id: 'cd1', from: 'lead', to: 'c_run', type: 'prompt' },
        { id: 'cd2', from: 'c_run', to: 'c_gate', type: 'prompt' },
        { id: 'cd3', from: 'c_gate', to: 'c_yes', type: 'prompt', branch: 'true' },
        { id: 'cd4', from: 'c_gate', to: 'c_no', type: 'prompt', branch: 'false' },
        { id: 'cd5', from: 'c_yes', to: 'c_final', type: 'prompt' },
        { id: 'cd6', from: 'c_no', to: 'c_final', type: 'prompt' },
      ];
      const loopNodes = [
        {
          id: 'lead', kind: 'lead', label: 'Lead', y: 0,
          task: en
            ? 'Ship OAuth login end-to-end: scan codebase and security constraints in parallel, pause for my sign-off, build core code and tests/docs concurrently with an automated retry loop if checks fail, then deliver to final review.'
            : '端到端交付 OAuth 登录模块：先并行摸底代码库与安全约束，我拍板后并行开发实现与文档用例；质量门禁未通过则带反馈自动回环修复（最多 3 轮），通过后直达终审交付。',
          refs: ['AGENTS.md', 'docs/auth-spec.md'],
          provider: '', model: '', role: '',
        },
        {
          id: 'lp_scan', kind: 'agent', y: 0,
          label: en ? 'Codebase Scan' : '代码库摸底',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: true,
          role: en
            ? 'Locate auth routes, session middleware and conventions; keep warm session for Core Implement.'
            : '定位鉴权路由、会话中间件与工程约定，保留热会话供核心实现无缝续接。',
        },
        {
          id: 'lp_risk', kind: 'agent', y: 100,
          label: en ? 'Security Spec' : '安全与约束',
          provider: '', model: '', reasoning: '', preset: 'minimal', keepSession: false,
          refs: ['docs/security.md'],
          role: en
            ? 'Read-only threat check (CSRF, PKCE, token rotation); output structured JSON spec.'
            : '只读梳理 CSRF、PKCE 与令牌轮换约束，输出结构化 JSON 方案。',
        },
        {
          id: 'lp_signoff', kind: 'lead', y: 0,
          label: en ? 'Lead Sign-Off' : 'Lead 拍板',
          provider: '', model: '',
          role: en
            ? 'Review structured spec, confirm scope and non-goals, then release parallel delivery.'
            : '评审结构化安全方案，锁定改动边界与不做的事，放行并行实现。',
        },
        {
          id: 'lp_impl', kind: 'agent', y: 0,
          label: en ? 'Core Implement' : '核心实现与自测',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: true,
          role: en
            ? 'Continue inside scan session to implement OAuth flow and run tests; on retry rounds fix reported defects directly.'
            : '沿用摸底热会话实现 OAuth 流程并跑测试；若被打回则按反馈定点修复。',
        },
        {
          id: 'lp_docs', kind: 'agent', y: 100,
          label: en ? 'Docs & Checklist' : '文档与验收清单',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false,
          role: en
            ? 'Update config docs and acceptance checklist in parallel (never touch source files).'
            : '并行补齐配置文档与验收清单（不改业务源码，与回环实现互不干扰）。',
        },
        {
          id: 'lp_gate', kind: 'condition', y: 0,
          label: en ? 'Quality Gate' : '质量门禁',
          provider: '', model: '', reasoning: '', preset: 'minimal', keepSession: false,
          branches: [
            { id: 'true', label: en ? 'Pass' : '通过' },
            { id: 'false', label: en ? 'Fix Loop' : '打回修复' },
          ],
          role: en
            ? 'Verify test results and security checklist; route to Pass only when clean, otherwise return actionable fix feedback.'
            : '核验测试结果与安全清单；全部通过走「通过」，否则走「打回修复」并附具体修复理由。',
        },
        {
          id: 'lp_final', kind: 'lead', y: 0,
          label: en ? 'Lead Ship Gate' : 'Lead 终审交付',
          provider: '', model: '',
          role: en
            ? 'Combine verified implementation and docs into final release summary.'
            : '汇聚通过门禁的实现与文档，给出最终交付结论。',
        },
      ];
      const loopEdges = [
        { id: 'lp1', from: 'lead', to: 'lp_scan', type: 'prompt' },
        { id: 'lp2', from: 'lead', to: 'lp_risk', type: 'prompt' },
        { id: 'lp3', from: 'lp_scan', to: 'lp_signoff', type: 'prompt' },
        { id: 'lp4', from: 'lp_risk', to: 'lp_signoff', type: 'structured' },
        { id: 'lp5', from: 'lp_signoff', to: 'lp_impl', type: 'prompt' },
        { id: 'lp6', from: 'lp_scan', to: 'lp_impl', type: 'session-ref' },
        { id: 'lp7', from: 'lp_signoff', to: 'lp_docs', type: 'prompt' },
        { id: 'lp8', from: 'lp_impl', to: 'lp_gate', type: 'prompt' },
        { id: 'lp9', from: 'lp_gate', to: 'lp_final', type: 'prompt', branch: 'true' },
        { id: 'lp10', from: 'lp_gate', to: 'lp_impl', type: 'prompt', branch: 'false', loop: true, maxIterations: 3 },
        { id: 'lp11', from: 'lp_docs', to: 'lp_final', type: 'prompt' },
      ];
      // Align the loop pair (lp_impl -> lp_gate) on the outer rail side (top in lr, right in tb)
      // so the dashed loop frame and outer bypass arc never overlap the parallel bypass node lp_docs.
      const loopLaid = layoutGraph(loopNodes, loopEdges, direction).map((n) => ({ ...n }));
      const lpById = new Map(loopLaid.map((n) => [n.id, n]));
      if (direction === 'tb') {
        const leftX = Math.min(lpById.get('lp_impl').x, lpById.get('lp_docs').x);
        const rightX = Math.max(lpById.get('lp_impl').x, lpById.get('lp_docs').x);
        lpById.get('lp_docs').x = leftX;
        lpById.get('lp_impl').x = rightX;
        lpById.get('lp_gate').x = rightX;
      } else {
        lpById.get('lp_gate').y = lpById.get('lp_impl').y - 8;
        lpById.get('lp_docs').y = Math.max(lpById.get('lp_docs').y, lpById.get('lp_gate').y + nodeHeight(lpById.get('lp_gate')) + 64);
      }
      return [
        {
          id: 'tpl-swe',
          name: en ? 'SWE: Scan → Build → Review' : '软件工程：摸底 → 实现 → 审查',
          nodes: layoutGraph(sweNodes, sweEdges, direction),
          edges: sweEdges,
        },
        {
          id: 'tpl-prd',
          name: en ? 'PRD: Research → Build → Ship' : 'PRD：调研 → 拍板 → 产出',
          nodes: layoutGraph(prdNodes, prdEdges, direction),
          edges: prdEdges,
        },
        {
          id: 'tpl-ab',
          name: en ? 'Options: Compare → Pick → Run' : '方案对比：并行 → 拍板 → 执行',
          nodes: layoutGraph(abNodes, abEdges, direction),
          edges: abEdges,
        },
        {
          id: 'tpl-cond',
          name: en ? 'Branch: Run → Gate → Review' : '条件分支：执行 → 分流 → 终审',
          nodes: layoutGraph(condNodes, condEdges, direction),
          edges: condEdges,
        },
        {
          id: 'tpl-loop',
          name: en ? 'Loop: Scan → Build ↺ Gate' : '回环修复：摸底 → 实现 ↺ 门禁',
          nodes: loopLaid,
          edges: loopEdges,
        },
      ];
    }

    // === SECTION: plan — buildPlan (canvas -> host plan) ===
    /** Everything the Host executor needs; no prompts are pre-rendered here. */
    function buildPlan(nodes, edges, opts) {
      const entry = nodes.find((n) => n.id === 'lead');
      if (!entry) return { error: '缺少入口 Lead 节点' };
      const task = String(entry.task || '').trim();
      const rest = nodes.filter((n) => n.id !== 'lead');
      if (!rest.length) return { error: '画布上还没有可执行的节点' };
      if (!topoOrder(nodes, edges)) return { error: '原图存在前向环路，请先删除成环连线（受控回环请使用 loop: true）' };
      // Unconnected nodes, solo Lead-to-Lead nodes, and dangling dead-end agents
      // are shown dashed on the canvas and skipped at run time.
      const { reachable: reachableIds, soloLeads, deadEnds } = classifyCanvasNodes(nodes, edges);
      const isInactive = (n) => !reachableIds.has(n.id) || soloLeads.has(n.id) || deadEnds.has(n.id);

      const skipped = rest.filter((n) => isInactive(n));
      const active = rest.filter((n) => !isInactive(n));
      if (!active.length) {
        return { error: '没有从入口 Lead 连通的有效节点，无法执行' };
      }

      const activeIds = new Set(active.map((n) => n.id));
      const activeById = new Map(active.map((n) => [n.id, n]));
      const candidateEdges = edges.filter((e) => e && (e.from === 'lead' || activeIds.has(e.from)) && activeIds.has(e.to));
      const seenLoopMembers = new Set();
      for (const e of edges) {
        if (!e || e.loop !== true || (!activeIds.has(e.from) && !activeIds.has(e.to))) continue;
        if (!activeIds.has(e.from) || !activeIds.has(e.to)) {
          return { error: '回环 ' + e.from + ' → ' + e.to + ' 跨越无效节点或祖先路径已断开，请修复连线或显式删除该回环' };
        }
        const src = activeById.get(e.from);
        if (!src || src.kind !== 'condition') {
          return { error: '回环 ' + e.from + ' → ' + e.to + ' 的起点必须是条件判断节点，请修复连线或显式删除该回环' };
        }
        const members = loopMemberIdsUI(active, candidateEdges, e);
        if (!members.size) {
          return { error: '回环 ' + e.from + ' → ' + e.to + ' 跨越无效节点或祖先路径已断开，请修复连线或显式删除该回环' };
        }
        for (const mid of members) {
          if (seenLoopMembers.has(mid)) {
            return { error: '回环 ' + e.from + ' → ' + e.to + ' 与其他回环交叉或重叠，请调整或删除其中一个回环' };
          }
        }
        for (const mid of members) seenLoopMembers.add(mid);
      }
      const planEdges = candidateEdges
        .map((e) => {
          const item = { from: e.from, to: e.to, type: e.type || 'prompt' };
          const b = typeof e.branch === 'string' ? e.branch.trim() : '';
          if (b) item.branch = b;
          if (e.loop === true) {
            item.loop = true;
            item.maxIterations = normalizeMaxIterationsUI(e.maxIterations);
          }
          return item;
        });

      const rawMaxP = opts ? opts.maxParallel : undefined;
      const maxParallel = rawMaxP !== null && rawMaxP !== undefined && rawMaxP !== '' && typeof rawMaxP !== 'boolean' && Number.isFinite(Number(rawMaxP))
        ? Math.max(1, Math.min(8, Math.floor(Number(rawMaxP))))
        : 4;

      const entryRefs = normalizeRefsUI(entry.refs);
      const planOut = {
        task,
        maxParallel,
        skipped: skipped.map((n) => n.label || n.id),
        nodes: active.map((n) => {
          const kind = n.kind === 'lead' ? 'lead' : (n.kind === 'condition' ? 'condition' : 'agent');
          const out = {
            id: n.id,
            kind,
            label: n.label || n.id,
            role: n.role || '',
            provider: n.provider || '',
            model: n.model || '',
            reasoning: n.reasoning || '',
            preset: kind === 'condition' ? 'minimal' : (n.preset === 'minimal' ? 'minimal' : 'standard'),
            keepSession: kind === 'condition' ? false : Boolean(n.keepSession),
            memoryChildId: kind === 'condition' ? '' : (n.memoryChildId || ''),
            // A structured link is the only thing that decides this: no separate switch.
            structured: planEdges.some((e) => e.from === n.id && e.type === 'structured'),
            fallbackModel: n.fallbackModel || '',
            fallbackProvider: n.fallbackProvider || '',
          };
          if (kind === 'condition' && isCustomBranches(n)) {
            out.branches = conditionBranchesForUI(n).map((b) => ({ id: b.id, label: b.label }));
          }
          if (kind === 'condition' && n.multiMatch) {
            out.multiMatch = true;
          }
          const nodeRefs = normalizeRefsUI(n.refs);
          if (nodeRefs.length) out.refs = nodeRefs;
          return out;
        }),
        edges: planEdges,
      };
      if (entryRefs.length) planOut.refs = entryRefs;
      return { plan: planOut };
    }

    // === SECTION: prefs-storage — cut/fx/parallel prefs, shortcuts, zoom math, presets, doc storage, sessionFace ===
    function loadCutMode() {
      try {
        return window.localStorage.getItem(STORAGE_PREFIX + 'cut') !== 'off';
      } catch (_e) {
        return true;
      }
    }

    function saveCutMode(on) {
      try {
        window.localStorage.setItem(STORAGE_PREFIX + 'cut', on ? 'on' : 'off');
      } catch (_e) { /* ignore */ }
    }

    function loadEffectLevel() {
      try {
        const saved = window.localStorage.getItem(FX_KEY);
        if (FX_LEVELS.includes(saved)) return saved;
        if (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
          && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          return 'minimal';
        }
      } catch (_e) { /* ignore */ }
      return 'standard';
    }

    function saveEffectLevel(level) {
      try {
        if (FX_LEVELS.includes(level)) window.localStorage.setItem(FX_KEY, level);
      } catch (_e) { /* ignore */ }
    }

    function nextEffectLevel(cur) {
      const idx = FX_LEVELS.indexOf(cur);
      return FX_LEVELS[(idx + 1) % FX_LEVELS.length];
    }

    function loadMaxParallel() {
      try {
        const raw = Number(window.localStorage.getItem(PARALLEL_KEY));
        if (Number.isFinite(raw) && raw >= 1 && raw <= 8) return Math.floor(raw);
      } catch (_e) { /* ignore */ }
      return 4;
    }

    function saveMaxParallel(n) {
      try {
        if (Number.isFinite(n) && n >= 1 && n <= 8) window.localStorage.setItem(PARALLEL_KEY, String(Math.floor(n)));
      } catch (_e) { /* ignore */ }
    }

    function nextMaxParallel(cur) {
      const idx = PARALLEL_STEPS.indexOf(Number(cur));
      return PARALLEL_STEPS[(idx + 1) % PARALLEL_STEPS.length];
    }

    /** Canonicalize a shortcut string like "shift+d" or "cmd+z" -> "Shift+D" / "Ctrl+Z". */
    function normalizeShortcut(raw) {
      if (typeof raw !== 'string') return '';
      const trimmed = raw.trim();
      if (!trimmed) return '';
      const parts = trimmed.split('+').map((p) => p.trim()).filter(Boolean);
      let ctrl = false;
      let alt = false;
      let shift = false;
      let key = '';
      for (const p of parts) {
        const low = p.toLowerCase();
        if (low === 'ctrl' || low === 'control' || low === 'cmd' || low === 'meta' || low === 'mod') ctrl = true;
        else if (low === 'alt' || low === 'option') alt = true;
        else if (low === 'shift') shift = true;
        else if (low === 'del' || low === 'delete') key = 'Delete';
        else if (low === 'backspace') key = 'Backspace';
        else if (low === 'space' || p === ' ') key = 'Space';
        else if (low === 'enter' || low === 'return') key = 'Enter';
        else if (low === 'tab') key = 'Tab';
        else if (/^f\d{1,2}$/i.test(p)) key = p.toUpperCase();
        else if (p.length === 1) key = p.toUpperCase();
        else key = p.charAt(0).toUpperCase() + p.slice(1);
      }
      if (!key || key === 'Escape') return '';
      return (ctrl ? 'Ctrl+' : '') + (alt ? 'Alt+' : '') + (shift ? 'Shift+' : '') + key;
    }

    /** Extract a canonical shortcut string from a KeyboardEvent, or null for bare modifiers / Esc. */
    function formatShortcutFromEvent(ev) {
      if (!ev) return null;
      const rawKey = typeof ev.key === 'string' ? ev.key : '';
      if (!rawKey || rawKey === 'Control' || rawKey === 'Shift' || rawKey === 'Alt' || rawKey === 'Meta' || rawKey === 'Escape') {
        return null;
      }
      const code = typeof ev.code === 'string' ? ev.code : '';
      let key = '';
      if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
      else if (/^Digit[0-9]$/.test(code)) key = code.slice(5);
      else if (rawKey === ' ') key = 'Space';
      else if (rawKey === 'Delete' || rawKey === 'Backspace' || rawKey === 'Enter' || rawKey === 'Tab') key = rawKey;
      else if (/^F\d{1,2}$/i.test(rawKey)) key = rawKey.toUpperCase();
      else if (rawKey.length === 1) key = rawKey.toUpperCase();
      else key = rawKey;
      const ctrl = Boolean(ev.ctrlKey || ev.metaKey);
      const alt = Boolean(ev.altKey);
      const shift = Boolean(ev.shiftKey);
      return normalizeShortcut((ctrl ? 'Ctrl+' : '') + (alt ? 'Alt+' : '') + (shift ? 'Shift+' : '') + key) || null;
    }

    function matchesShortcut(ev, binding) {
      const target = normalizeShortcut(binding);
      if (!target) return false;
      const actual = formatShortcutFromEvent(ev);
      return Boolean(actual) && actual === target;
    }

    function applyShortcutBinding(map, actionId, combo) {
      const next = { ...DEFAULT_SHORTCUTS, ...(map || {}) };
      const norm = normalizeShortcut(combo);
      let clearedConflict = false;
      if (norm) {
        for (const k of SHORTCUT_ORDER) {
          if (k !== actionId && normalizeShortcut(next[k]) === norm) {
            next[k] = '';
            clearedConflict = true;
          }
        }
      }
      next[actionId] = norm;
      return { next, clearedConflict };
    }

    function loadShortcuts() {
      try {
        const raw = window.localStorage.getItem(SHORTCUTS_KEY);
        if (!raw) return { ...DEFAULT_SHORTCUTS };
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ...DEFAULT_SHORTCUTS };
        const out = { ...DEFAULT_SHORTCUTS };
        for (const k of SHORTCUT_ORDER) {
          if (k in parsed) out[k] = normalizeShortcut(parsed[k]);
        }
        return out;
      } catch (_e) {
        return { ...DEFAULT_SHORTCUTS };
      }
    }

    function saveShortcuts(map) {
      try {
        window.localStorage.setItem(SHORTCUTS_KEY, JSON.stringify(map));
      } catch (_e) { /* ignore */ }
    }

    /** Pick 'left' or 'right' anchor so a wrapped toolbar dropdown never clips off the pane edge. */
    function dropdownAlign(btnRect, containerRect, menuWidth) {
      if (!btnRect || !containerRect) return 'right';
      const need = Number(menuWidth) || 200;
      const availLeft = btnRect.right - containerRect.left;
      const availRight = containerRect.right - btnRect.left;
      if (availLeft < need && availRight >= availLeft) return 'left';
      return 'right';
    }

    /** Compute the next `{ k, x, y }` keeping the content point under `(mx, my)` fixed. */
    function zoomAroundPoint(cur, mx, my, deltaY, deltaMode) {
      if (!deltaY) return cur;
      let dy = deltaY;
      if (deltaMode === 1) dy *= 32;
      else if (deltaMode === 2) dy *= 300;
      dy = Math.max(-150, Math.min(150, dy));
      const factor = Math.pow(1.0012, -dy);
      const k = Math.min(3, Math.max(0.2, cur.k * factor));
      if (k === cur.k) return cur;
      const lx = (mx - cur.x) / cur.k;
      const ly = (my - cur.y) / cur.k;
      return { k, x: mx - lx * k, y: my - ly * k };
    }

    /** Compute `{ k, x, y }` when scrubbing zoom horizontally by `dx` around `(cx, cy)`. */
    function scrubZoom(startView, cx, cy, dx) {
      const k = Math.min(3, Math.max(0.2, startView.k * Math.pow(1.005, dx)));
      if (k === startView.k) return startView;
      const lx = (cx - startView.x) / startView.k;
      const ly = (cy - startView.y) / startView.k;
      return { k, x: cx - lx * k, y: cy - ly * k };
    }

    /**
     * Apply one incremental pan step on top of the latest live `curView` so concurrent
     * wheel zoom anchor shifts are never overwritten by stale drag origins.
     */
    function applyPanStep(curView, pan, clientX, clientY) {
      const dx = clientX - pan.lastX;
      const dy = clientY - pan.lastY;
      return {
        view: { k: curView.k, x: curView.x + dx, y: curView.y + dy },
        pan: { lastX: clientX, lastY: clientY },
      };
    }

    function normalizeDirection(val) {
      return val === 'tb' ? 'tb' : 'lr';
    }

    function loadDefaultDirection() {
      try {
        return normalizeDirection(window.localStorage.getItem(DIRECTION_KEY));
      } catch (_e) {
        return 'lr';
      }
    }

    function saveDefaultDirection(dir) {
      try {
        window.localStorage.setItem(DIRECTION_KEY, normalizeDirection(dir));
      } catch (_e) { /* ignore */ }
    }

    function loadPresets() {
      try {
        const raw = window.localStorage.getItem(PRESET_KEY);
        if (!raw) return {};
        const doc = JSON.parse(raw);
        return doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : {};
      } catch (_e) {
        return {};
      }
    }

    function savePresets(presets) {
      try {
        window.localStorage.setItem(PRESET_KEY, JSON.stringify(presets));
        // Native `storage` events only fire across separate windows, not across keepMounted
        // session tabs inside the same Electron window; broadcast a custom event for instant sync.
        try {
          if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
            const ev = typeof CustomEvent === 'function'
              ? new CustomEvent(PRESET_CHANGE_EVENT)
              : { type: PRESET_CHANGE_EVENT };
            window.dispatchEvent(ev);
          }
        } catch (_evErr) { /* ignore in non-DOM test env */ }
        return true;
      } catch (_e) {
        return false;
      }
    }

    const WINDOWS_RESERVED_FILE_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
    function sanitizeSessionFileBaseUI(raw) {
      const cleaned = String(raw || '').trim()
        .replace(/[^A-Za-z0-9._-]/g, '_')
        .replace(/\.\.+/g, '_')
        .replace(/^\.+/, '_')
        .slice(0, 180);
      if (!cleaned) return '';
      if (WINDOWS_RESERVED_FILE_RE.test(cleaned)) return ('_' + cleaned).slice(0, 180);
      return cleaned;
    }

    /** Extract a canvas JSON document from clipboard text (fenced json block first, else balanced `{...}` scan). */
    function extractCanvasJsonFromText(text) {
      if (!text || typeof text !== 'string') return null;
      const isCanvasCandidate = (obj) => {
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
        const payload = obj.canvas && typeof obj.canvas === 'object' ? obj.canvas : obj;
        return Array.isArray(payload.nodes);
      };
      const fencedRe = /```(?:json(?:\s+canvas)?)?\s*\r?\n([\s\S]*?)```/gi;
      const fencedMatches = [];
      let m;
      while ((m = fencedRe.exec(text)) !== null) {
        fencedMatches.push(m[1]);
      }
      for (let i = fencedMatches.length - 1; i >= 0; i -= 1) {
        try {
          const parsed = JSON.parse(fencedMatches[i].trim());
          if (isCanvasCandidate(parsed)) return parsed;
        } catch (_e) { /* keep scanning */ }
      }
      // Scan balanced `{...}` spans (skipping string literals & escapes) and pick the last valid canvas object.
      const candidates = [];
      let depth = 0;
      let start = -1;
      let inStr = false;
      let escaped = false;
      for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (inStr) {
          if (escaped) { escaped = false; continue; }
          if (ch === '\\') { escaped = true; continue; }
          if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') { inStr = true; continue; }
        if (ch === '{') {
          if (depth === 0) start = i;
          depth += 1;
        } else if (ch === '}') {
          if (depth > 0) {
            depth -= 1;
            if (depth === 0 && start !== -1) {
              candidates.push(text.slice(start, i + 1));
              start = -1;
            }
          }
        }
      }
      for (let i = candidates.length - 1; i >= 0; i -= 1) {
        try {
          const parsed = JSON.parse(candidates[i]);
          if (isCanvasCandidate(parsed)) return parsed;
        } catch (_e) { /* keep scanning */ }
      }
      return null;
    }

    function storageKey(sessionId) {
      return STORAGE_PREFIX + (sessionId || '__global__');
    }

    function loadDoc(sessionId) {
      try {
        const raw = window.localStorage.getItem(storageKey(sessionId));
        if (!raw) return null;
        const doc = JSON.parse(raw);
        if (!doc || !Array.isArray(doc.nodes) || !Array.isArray(doc.edges)) return null;
        return ensureEntry(doc);
      } catch (_e) {
        return null;
      }
    }

    const MAX_STORED_CANVAS_SESSIONS = 80;
    const RESERVED_STORAGE_SUFFIXES = new Set(['presets', 'direction', 'shortcuts', 'lang', 'cut', 'fx', 'maxParallel']);
    let storagePrunedOnce = false;
    let lastStoragePruneAt = 0;

    /** Evict oldest session canvas entries from localStorage so months of chats never fill quota. */
    function pruneSessionStorage(keepKey, maxSessions = MAX_STORED_CANVAS_SESSIONS) {
      try {
        const ls = window.localStorage;
        if (!ls || typeof ls.length !== 'number' || typeof ls.key !== 'function' || typeof ls.removeItem !== 'function') return 0;
        const entries = [];
        for (let i = 0; i < ls.length; i += 1) {
          const k = ls.key(i);
          if (!k || !k.startsWith(STORAGE_PREFIX)) continue;
          const suffix = k.slice(STORAGE_PREFIX.length);
          if (RESERVED_STORAGE_SUFFIXES.has(suffix)) continue;
          if (k === keepKey) continue;
          let at = 0;
          try {
            const parsed = JSON.parse(ls.getItem(k) || 'null');
            if (parsed && typeof parsed.at === 'number') at = parsed.at;
          } catch (_e) { /* treat corrupt entry as oldest */ }
          entries.push({ key: k, at });
        }
        const limit = Math.max(1, maxSessions - (keepKey ? 1 : 0));
        if (entries.length <= limit) return 0;
        entries.sort((a, b) => a.at - b.at);
        const dropCount = entries.length - limit;
        for (let i = 0; i < dropCount; i += 1) {
          try { ls.removeItem(entries[i].key); } catch (_e) { /* ignore */ }
        }
        return dropCount;
      } catch (_e) {
        return 0;
      }
    }

    function saveDoc(sessionId, doc, stamp) {
      const key = storageKey(sessionId);
      const serialized = JSON.stringify({ ...doc, at: typeof stamp === 'number' ? stamp : Date.now() });
      try {
        const ls = window.localStorage;
        const now = Date.now();
        const isNewKey = Boolean(ls && typeof ls.getItem === 'function' && ls.getItem(key) === null);
        if (!storagePrunedOnce || isNewKey || (now - lastStoragePruneAt > 5 * 60 * 1000)) {
          storagePrunedOnce = true;
          lastStoragePruneAt = now;
          pruneSessionStorage(key);
        }
        ls.setItem(key, serialized);
      } catch (_e) {
        // Retry once after evicting older sessions in case QuotaExceededError triggered.
        try {
          lastStoragePruneAt = Date.now();
          pruneSessionStorage(key, 30);
          window.localStorage.setItem(key, serialized);
        } catch (_retryErr) {
          /* storage unavailable */
        }
      }
    }

    function sessionFace(sessionId) {
      try {
        const sessions = hostCtx && hostCtx.sessions;
        if (!sessions || typeof sessions.binding !== 'function' || !sessionId) return undefined;
        const binding = sessions.binding(sessionId);
        return binding && binding.session;
      } catch (_e) {
        return undefined;
      }
    }

    // === SECTION: error-boundary — CanvasBoundary ===
    /**
     * Keeps a rendering failure visible: without this the whole tab renders as
     * an empty box and the reason is lost.
     */
    class CanvasBoundary extends Component {
      constructor(props) {
        super(props);
        this.state = { error: null };
      }

      static getDerivedStateFromError(error) {
        return { error };
      }

      componentDidCatch(error, info) {
        try {
          console.error('[workflow-canvas] render failed', error, info);
        } catch (_e) { /* ignore */ }
      }

      render() {
        const error = this.state.error;
        if (!error) return this.props.children;
        const message = String((error && error.message) || error);
        const stack = String((error && error.stack) || '').slice(0, 900);
      return h('div', {
          style: {
            padding: '12px', fontFamily: 'ui-monospace, monospace', fontSize: '11px',
            color: '#e5534b', whiteSpace: 'pre-wrap', overflow: 'auto', height: '100%',
          },
        }, '画布渲染出错：\n' + message + '\n\n' + stack);
      }
    }

    // === SECTION: workflow-canvas — WorkflowCanvas component: refs, state, effects, handlers, render ===
    function WorkflowCanvas(props) {
      const sessionId = props && props.sessionId;
      const stored = useRef(loadDoc(sessionId));
      const initial = stored.current;
      const initialDir = (initial && (initial.direction === 'tb' || initial.direction === 'lr'))
        ? initial.direction
        : loadDefaultDirection();

      const [nodes, setNodes] = useState(() => {
        if (initial) return initial.nodes;
        const dn = defaultNodes();
        return initialDir === 'tb' ? layoutGraph(dn, defaultEdges(), 'tb') : dn;
      });
      const [edges, setEdges] = useState(() => (initial ? initial.edges : defaultEdges()));
      const [comments, setComments] = useState(() => normalizeCommentsUI(initial && initial.comments));
      const [commentEditFor, setCommentEditFor] = useState(null);
      const [commentTitleEditId, setCommentTitleEditId] = useState(null);
      const [commentBodyEditId, setCommentBodyEditId] = useState(null);
      const [nodeTitleEditId, setNodeTitleEditId] = useState(null);
      const [selectedIds, setSelectedIds] = useState([]);
      const [marquee, setMarquee] = useState(null);
      const [dragging, setDragging] = useState(false);
      const [syncNote, setSyncNote] = useState('');
      const [roleEditFor, setRoleEditFor] = useState(null);
      const [menuOpen, setMenuOpen] = useState(false);
      const [menuAlign, setMenuAlign] = useState('right');
      const [presetAlign, setPresetAlign] = useState('right');
      const [helpOpen, setHelpOpen] = useState(false);
      const [helpTab, setHelpTab] = useState('start');
      const [presetSearch, setPresetSearch] = useState('');
      const [starterCollapsed, setStarterCollapsed] = useState(loadStarterCollapsed);
      const [summaryOpen, setSummaryOpen] = useState(false);
      const [summaryNow, setSummaryNow] = useState(() => Date.now());
      const clientRunTimingRef = useRef({ startedAt: null, endedAt: null, prevStatus: '', runAt: null });
      const [shortcuts, setShortcuts] = useState(loadShortcuts);
      const shortcutsRef = useRef(shortcuts);
      shortcutsRef.current = shortcuts;
      const [shortcutsOpen, setShortcutsOpen] = useState(false);
      const [recordingAction, setRecordingAction] = useState(null);
      const [cutMode, setCutMode] = useState(loadCutMode);
      const [fxLevel, setFxLevel] = useState(loadEffectLevel);
      const [maxParallel, setMaxParallel] = useState(loadMaxParallel);
      const maxParallelRef = useRef(maxParallel);
      maxParallelRef.current = maxParallel;
      // === SECTION: wc-effects-persist — styles, presets, debounced localStorage save, dirty tracking ===
      useEffect(() => { ensureStyles(); }, []);
      const cutRef = useRef(null);
      /** Timestamp of the remote document being applied, so saving it does not bump the clock. */
      const applyStamp = useRef(null);
      const [cutPath, setCutPath] = useState([]);
      const [cutVictims, setCutVictims] = useState([]);
      const cutHits = useRef(new Set());
      const [pending, setPending] = useState(null);
      const [status, setStatus] = useState('');
      const [models, setModels] = useState(() => cachedModels);
      const [modelsLoading, setModelsLoading] = useState(() => cachedModels.length === 0);
      const [openModelFor, setOpenModelFor] = useState(null);
      const [enabled, setEnabled] = useState(() => Boolean(initial && initial.enabled));
      const [direction, setDirection] = useState(initialDir);
      const directionRef = useRef(direction);
      directionRef.current = direction;

      const rootElRef = useRef(null);
      const canvasWrapRef = useRef(null);
      const contentRef = useRef(null);
      const canvasElRef = useRef(null);
      const pointerInsideRoot = useRef(false);
      const lastMouseRef = useRef(null);
      const [addMenu, setAddMenu] = useState(null);
      const [ctxMenu, setCtxMenu] = useState(null);
      const [loopEditEdgeId, setLoopEditEdgeId] = useState(null);
      const [loopDraft, setLoopDraft] = useState('');
      const rightClickRef = useRef(null);
      const nodeDrag = useRef(null);
      const commentDrag = useRef(null);
      const commentResize = useRef(null);
      const panDrag = useRef(null);
      const zoomScrubbing = useRef(false);
      const [panning, setPanning] = useState(false);
      const spaceDown = useRef(false);
      const [spaceHeld, setSpaceHeld] = useState(false);
      const statusTimer = useRef(null);
      const dropdownRef = useRef(null);
      const lastSync = useRef('');
      const historyRef = useRef([]);
      const redoRef = useRef([]);
      const [dirty, setDirty] = useState(() => Boolean(initial && initial.enabled));
      const [view, setView] = useState({ k: 1, x: 0, y: 0 });
      const viewRef = useRef(view);
      viewRef.current = view;
      const [statusById, setStatusById] = useState({});
      const [runsById, setRunsById] = useState({});
      const [runState, setRunState] = useState(null);
      const runStateRef = useRef(null);
      runStateRef.current = runState;
      const [decisionViewFor, setDecisionViewFor] = useState(null);
      const [refsEditFor, setRefsEditFor] = useState(null);
      const [sessionRunning, setSessionRunning] = useState(false);
      const [runTriggering, setRunTriggering] = useState(false);
      const runTriggeringRef = useRef(false);
      const [stopping, setStopping] = useState(false);
      const stoppingRef = useRef(false);
      const pendingHandledRef = useRef(false);
      const lastNodePrefsRef = useRef({ provider: '', model: '', reasoning: '', preset: 'standard' });
      const [presets, setPresets] = useState(loadPresets);
      const [presetOpen, setPresetOpen] = useState(null);
      const [presetName, setPresetName] = useState('');

      const refreshPresets = () => {
        const latest = loadPresets();
        setPresets(latest);
        return latest;
      };

      // Keep preset list fresh across mounted session tabs (same window + cross-window).
      useEffect(() => {
        const sync = () => setPresets(loadPresets());
        const onStorage = (ev) => {
          if (!ev || ev.key === PRESET_KEY || ev.key === null) sync();
        };
        const onVis = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') sync();
        };
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('storage', onStorage);
          window.addEventListener(PRESET_CHANGE_EVENT, sync);
          window.addEventListener('focus', sync);
        }
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', onVis);
        }
        sync();
        return () => {
          if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('storage', onStorage);
            window.removeEventListener(PRESET_CHANGE_EVENT, sync);
            window.removeEventListener('focus', sync);
          }
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', onVis);
          }
        };
      }, [sessionId]);
      const [langPref, setLangPref] = useState(loadSavedLang);
      const [lang, setLang] = useState(() => loadLang());
      useEffect(() => {
        const syncLang = () => {
          const saved = loadSavedLang();
          setLangPref(saved);
          setLang(saved || readHostLocaleLang());
        };
        const onStorage = (e) => {
          if (!e || e.key === LANG_KEY || e.key === null) syncLang();
        };
        let dispose;
        if (hostCtx && typeof hostCtx.on === 'function') {
          try {
            dispose = hostCtx.on('locale/change', (snapshot) => {
              if (loadSavedLang()) return;
              const mapped = mapLocaleToCanvasLang(snapshot && snapshot.active);
              if (mapped) setLang(mapped);
            });
          } catch (_e) { dispose = undefined; }
        }
        // Re-check once after subscribing so any locale change between initial render and mount is not missed.
        syncLang();
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener(LANG_CHANGE_EVENT, syncLang);
          window.addEventListener('storage', onStorage);
        }
        return () => {
          if (typeof dispose === 'function') { try { dispose(); } catch (_e) { /* ignore */ } }
          if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener(LANG_CHANGE_EVENT, syncLang);
            window.removeEventListener('storage', onStorage);
          }
        };
      }, []);
      const t = (key) => (I18N[lang] && I18N[lang][key]) || I18N.zh[key] || key;
      const toggleLang = () => {
        // 3-state cycle: Auto (follow DSH) -> zh -> en -> Auto
        const nextPref = langPref === '' ? 'zh' : (langPref === 'zh' ? 'en' : '');
        setLangPref(nextPref);
        try {
          if (nextPref) window.localStorage.setItem(LANG_KEY, nextPref);
          else window.localStorage.removeItem(LANG_KEY);
        } catch (_e) { /* ignore */ }
        setLang(nextPref || readHostLocaleLang());
        try {
          if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
            const ev = typeof CustomEvent === 'function'
              ? new CustomEvent(LANG_CHANGE_EVENT)
              : { type: LANG_CHANGE_EVENT };
            window.dispatchEvent(ev);
          }
        } catch (_e) { /* ignore */ }
      };
      const nodesRef = useRef(nodes);
      nodesRef.current = nodes;
      const edgesRef = useRef(edges);
      edgesRef.current = edges;
      const commentsRef = useRef(comments);
      commentsRef.current = comments;
      const selectedIdsRef = useRef(selectedIds);
      selectedIdsRef.current = selectedIds;
      const skipDirtyOnce = useRef(false);
      const syncAfterRemoteRef = useRef(false);
      const staleChildIds = useRef(new Set());
      const stoppedChildByNodeRef = useRef({});
      const liveModelDirRef = useRef(false);
      const pollWakeRef = useRef(null);

      // Debounce localStorage persistence so high-frequency node drags & typing do not
      // synchronously serialize JSON on every pointer pixel; skip initial mount write
      // (preventing untouched tabs from polluting localStorage or stamping over pending
      // Host-generated canvases) and track `lastLocalEditAtRef` immediately so a remote
      // poll during the 250ms window can never clobber an unflushed local edit.
      const pendingSaveRef = useRef(null);
      const didInitSaveRef = useRef(false);
      const activePresetRef = useRef((initial && typeof initial.presetName === 'string') ? initial.presetName : '');
      const lastSyncedPresetsRef = useRef('');
      const lastSyncedPresetNameRef = useRef(activePresetRef.current);
      const lastSyncedCommentsRef = useRef('');
      const lastLocalEditAtRef = useRef(initial && typeof initial.at === 'number' ? initial.at : 0);
      useEffect(() => {
        if (!didInitSaveRef.current) {
          didInitSaveRef.current = true;
          return undefined;
        }
        const stamp = applyStamp.current;
        applyStamp.current = null;
        const payload = {
          nodes,
          edges,
          ...(comments.length ? { comments } : null),
          enabled,
          direction,
          presetName: activePresetRef.current || '',
        };
        if (pendingSaveRef.current && pendingSaveRef.current.timer) {
          clearTimeout(pendingSaveRef.current.timer);
        }
        const flush = () => {
          const rec = pendingSaveRef.current;
          if (!rec) return;
          if (rec.timer) clearTimeout(rec.timer);
          pendingSaveRef.current = null;
          saveDoc(rec.sessionId, rec.payload, rec.stamp);
        };
        if (stamp !== null) {
          lastLocalEditAtRef.current = Math.max(lastLocalEditAtRef.current, stamp);
          pendingSaveRef.current = null;
          saveDoc(sessionId, payload, stamp);
          return undefined;
        }
        const editAt = Date.now();
        lastLocalEditAtRef.current = editAt;
        const timer = setTimeout(flush, 250);
        pendingSaveRef.current = { sessionId, payload, stamp: editAt, timer };
        return undefined;
      }, [sessionId, nodes, edges, comments, enabled, direction]);

      useEffect(() => {
        const flushNow = () => {
          const rec = pendingSaveRef.current;
          if (!rec) return;
          if (rec.timer) clearTimeout(rec.timer);
          pendingSaveRef.current = null;
          saveDoc(rec.sessionId, rec.payload, rec.stamp);
        };
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('beforeunload', flushNow);
        }
        return () => {
          if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('beforeunload', flushNow);
          }
          flushNow();
        };
      }, [sessionId]);

      // Plan signature excludes visual (x, y) coordinates so dragging nodes does
      // not trigger false "unsaved changes" warnings; `skipDirtyOnce` suppresses
      // the dirty flag when applying a canvas written by the Host itself.
      const planSig = (nextEnabled, curNodes, curEdges, overrideParallel) => {
        const mp = typeof overrideParallel === 'number' ? overrideParallel : maxParallelRef.current;
        const res = buildPlan(curNodes, curEdges, { maxParallel: mp });
        const payload = res.error
          ? { enabled: nextEnabled, error: res.error }
          : { enabled: nextEnabled, plan: res.plan };
        return JSON.stringify(payload);
      };

      // Any structural edit after enabling leaves the Host copy stale,
      // except pure position drags (same plan signature) or updates from Host.
      useEffect(() => {
        if (skipDirtyOnce.current) {
          skipDirtyOnce.current = false;
          if (syncAfterRemoteRef.current) {
            syncAfterRemoteRef.current = false;
            lastSync.current = planSig(enabled, nodes, edges);
            lastSyncedPresetNameRef.current = activePresetRef.current || '';
          }
          return;
        }
        if (!enabled || nodeDrag.current || commentDrag.current) return;
        const sig = planSig(true, nodes, edges);
        if (lastSync.current && sig === lastSync.current) {
          setDirty(false);
          return;
        }
        setDirty(true);
      }, [nodes, edges]);

      // A disabled canvas shows no run status at all.
      useEffect(() => {
        if (!enabled) setStatusById({});
      }, [enabled]);

      const flattenModelGroups = (groups) => {
        const flat = [];
        for (const group of (Array.isArray(groups) ? groups : [])) {
          for (const model of (group && Array.isArray(group.models) ? group.models : [])) {
            flat.push({
              provider: group.id,
              providerName: group.name,
              model: model.id,
              modelName: model.name,
              efforts: (model.reasoning && model.reasoning.efforts) || [],
              defaultEffort: model.reasoning && model.reasoning.defaultEffort,
            });
          }
        }
        return flat;
      };

      const fetchRemoteModelCatalog = (isAlive) => {
        const remote = hostCtx && hostCtx.remote && hostCtx.remote.session;
        if (!remote || typeof remote.modelCatalog !== 'function') {
          if (isAlive()) setModelsLoading(false);
          return;
        }
        remote.modelCatalog().then((res) => {
          if (!isAlive() || !res || !res.ok) return;
          const flat = flattenModelGroups(res.value && res.value.groups);
          cachedModels = flat;
          setModels(flat);
        }).catch(() => {}).finally(() => {
          if (isAlive()) setModelsLoading(false);
        });
      };

      useEffect(() => {
        let alive = true;
        const isAlive = () => alive;
        // Prefer DSH's reactive `modelDirectories` service (no hard inject) so edits
        // to provider model lists in DSH Settings sync live into every canvas dropdown.
        let unsubDir = null;
        liveModelDirRef.current = false;
        try {
          const mdSvc = hostCtx && typeof hostCtx.get === 'function' ? hostCtx.get('modelDirectories') : null;
          const dir = (mdSvc && sessionId && typeof mdSvc.directoryFor === 'function')
            ? mdSvc.directoryFor(sessionId)
            : null;
          if (dir && dir.store && typeof dir.store.getSnapshot === 'function') {
            const applySnap = () => {
              if (!alive) return;
              try {
                const snap = dir.store.getSnapshot();
                if (snap && Array.isArray(snap.groups)) {
                  const flat = flattenModelGroups(snap.groups);
                  if (flat.length > 0 || !snap.pending) {
                    cachedModels = flat;
                    setModels(flat);
                  }
                }
                if (!snap || !snap.pending) setModelsLoading(false);
              } catch (_e) { /* ignore transient store error */ }
            };
            applySnap();
            if (typeof dir.store.subscribe === 'function') {
              unsubDir = dir.store.subscribe(applySnap);
              liveModelDirRef.current = typeof unsubDir === 'function';
            }
          }
        } catch (_e) {
          unsubDir = null;
          liveModelDirRef.current = false;
        }
        // Fallback for older hosts or sessions not yet registered in `modelDirectories`.
        if (!unsubDir) fetchRemoteModelCatalog(isAlive);
        return () => {
          alive = false;
          liveModelDirRef.current = false;
          if (typeof unsubDir === 'function') {
            try { unsubDir(); } catch (_e) { /* ignore */ }
          }
        };
      }, [sessionId]);

      useEffect(() => {
        if (!openModelFor) return undefined;
        let alive = true;
        // Refresh catalog on dropdown open when we do not hold a live `modelDirectories`
        // subscription (older hosts or sessions that hydrated after initial mount).
        if (!liveModelDirRef.current) {
          let syncedFromDir = false;
          try {
            const mdSvc = hostCtx && typeof hostCtx.get === 'function' ? hostCtx.get('modelDirectories') : null;
            const dir = (mdSvc && sessionId && typeof mdSvc.directoryFor === 'function')
              ? mdSvc.directoryFor(sessionId)
              : null;
            if (dir && dir.store && typeof dir.store.getSnapshot === 'function') {
              const snap = dir.store.getSnapshot();
              if (snap && Array.isArray(snap.groups)) {
                const flat = flattenModelGroups(snap.groups);
                if (flat.length > 0 || !snap.pending) {
                  cachedModels = flat;
                  setModels(flat);
                  setModelsLoading(false);
                  syncedFromDir = true;
                }
              }
            }
          } catch (_e) { /* fall back to remote modelCatalog */ }
          if (!syncedFromDir) fetchRemoteModelCatalog(() => alive);
        }
        const onDown = (ev) => {
          if (dropdownRef.current && !dropdownRef.current.contains(ev.target)) setOpenModelFor(null);
        };
        document.addEventListener('mousedown', onDown);
        return () => {
          alive = false;
          document.removeEventListener('mousedown', onDown);
        };
      }, [openModelFor, sessionId]);

      const serializeWireComments = (curComments, curNodes) => (Array.isArray(curComments) ? curComments : []).map((c) => {
        const inside = nodesInsideComment(c, curNodes).map((n) => n.id);
        return { ...c, ...(inside.length ? { nodeIds: inside } : null) };
      });

      // === SECTION: wc-host-sync — publish/sync to host, turn-start sync, live node status ===
      // Publishing renders a command card in chat (`recordInput: false` only omits the
      // encoded payload args from history), so it only runs on enable, preset/import/clear,
      // manual Sync, Entry Run, or turn-start when `enabled && dirty`.
      const pushPlan = (nextEnabled, overrideNodes, overrideEdges, overrideParallel, overrideComments, syncOpts) => {
        try {
          const face = sessionFace(sessionId);
          if (!face || typeof face.command !== 'function') { flash(t('syncFailed')); return Promise.resolve(false); }
          const curNodes = Array.isArray(overrideNodes) ? overrideNodes : nodesRef.current;
          const curEdges = Array.isArray(overrideEdges) ? overrideEdges : edgesRef.current;
          const curComments = Array.isArray(overrideComments) ? overrideComments : commentsRef.current;
          const sig = planSig(nextEnabled, curNodes, curEdges, overrideParallel);
          const curPresets = loadPresets();
          const presetsSig = JSON.stringify(curPresets);
          const curPresetName = activePresetRef.current || '';
          const wireComments = serializeWireComments(curComments, curNodes);
          const commentsSig = JSON.stringify(wireComments);
          const forceResetRun = Boolean(syncOpts && syncOpts.forceResetRun);
          if (!forceResetRun && sig === lastSync.current && presetsSig === lastSyncedPresetsRef.current && curPresetName === lastSyncedPresetNameRef.current && commentsSig === lastSyncedCommentsRef.current) {
            setDirty(false);
            flash(t('upToDate'));
            return Promise.resolve(true);
          }
          const wireObj = JSON.parse(sig);
          if (curPresetName) wireObj.presetName = curPresetName;
          if (wireComments.length) wireObj.comments = wireComments;
          wireObj.presets = curPresets;
          const curRunState = runStateRef.current;
          const waitingLeadId = curRunState && curRunState.status === 'need-lead' && curRunState.waitingLead && curRunState.waitingLead.id
            ? curRunState.waitingLead.id
            : '';
          const presetChanged = Boolean(curPresetName && lastSyncedPresetNameRef.current && curPresetName !== lastSyncedPresetNameRef.current);
          const keepLocalPausedLead = Boolean(
            nextEnabled
            && !forceResetRun
            && !wireObj.error
            && waitingLeadId
            && !presetChanged
            && curNodes.some((n) => n && n.id === waitingLeadId && n.kind === 'lead'),
          );
          const line = '/canvas-sync ' + encodeURIComponent(JSON.stringify(wireObj));
          const hasStandardAgent = nextEnabled && curNodes.some((n) => n && n.kind !== 'lead' && n.kind !== 'condition' && (n.preset || 'standard') !== 'minimal');
          return face.command(line).then((ack) => {
            if (ack && ack.ok) {
              lastSync.current = sig;
              lastSyncedPresetsRef.current = presetsSig;
              lastSyncedPresetNameRef.current = curPresetName;
              lastSyncedCommentsRef.current = commentsSig;
              setDirty(false);
              if (!keepLocalPausedLead) {
                setRunState({ status: 'idle', waitingLead: null });
                setDecisionViewFor(null);
                snapshotStaleCatalog();
              } else if (pollWakeRef.current) {
                pollWakeRef.current();
              }
              flash(keepLocalPausedLead ? t('syncedPausedLead') : (hasStandardAgent ? t('syncedWithStdWarn') : t('syncedToHost')));
              return true;
            }
            flash(t('syncFailed'));
            return false;
          }, () => { flash(t('syncFailed')); return false; });
        } catch (_e) {
          flash(t('syncFailed'));
          return Promise.resolve(false);
        }
      };

      const runFromEntry = async () => {
        if (runTriggeringRef.current || sessionRunning) return;
        const entry = nodesRef.current.find((n) => n.id === 'lead');
        const taskText = String((entry && entry.task) || '').trim();
        const waitingLead = runState
          ? (runState.waitingLead || null)
          : (leadReadyIds.size > 0 ? { id: Array.from(leadReadyIds)[0] } : null);
        const btn = entryRunButtonState({
          enabled,
          task: taskText,
          sessionRunning,
          waitingLead,
          triggering: runTriggeringRef.current,
          lang,
        });
        if (btn.disabled) { flash(btn.title); return; }
        const face = sessionFace(sessionId);
        const canPrompt = Boolean(face && typeof face.prompt === 'function');
        const canConvSend = Boolean(hostCtx && hostCtx.conversation && typeof hostCtx.conversation.send === 'function');
        if (!canPrompt && !canConvSend) { flash(t('runSendUnavailable')); return; }
        runTriggeringRef.current = true;
        setRunTriggering(true);
        let succeeded = false;
        try {
          if (dirty) {
            const ok = await pushPlan(true);
            if (!ok) {
              runTriggeringRef.current = false;
              setRunTriggering(false);
              return;
            }
          }
          const promptText = lang === 'en'
            ? 'Run the enabled workflow canvas for this task:\n' + taskText
            : '按当前已启用的画布执行以下任务：\n' + taskText;
          if (canPrompt) {
            const res = await face.prompt([{ type: 'text', text: promptText }], 'queue');
            if (res && res.ok === false) {
              throw new Error((res.error && res.error.message) || 'prompt failed');
            }
          } else {
            await hostCtx.conversation.send(promptText);
          }
          succeeded = true;
          flash(t('runStarted'));
        } catch (err) {
          flash(t('runFailed') + (err && err.message ? ': ' + String(err.message).slice(0, 60) : ''));
        } finally {
          if (!succeeded) {
            runTriggeringRef.current = false;
            setRunTriggering(false);
          } else {
            setTimeout(() => {
              runTriggeringRef.current = false;
              setRunTriggering(false);
            }, 1200);
          }
        }
      };

      /**
       * Unified Stop action for both in-flight executions (#11) and paused Lead gates (#13),
       * using DSH 0.2.2 verified APIs:
       *   - `face.command('/canvas-stop')` (executes concurrently even while running; triggers
       *     backend `subagents.interrupt` + `drainDescendants([agent])` + `agent.cancel` + clears waitingLead)
       *   - `remote.subagents.interruptByUser(childId)` for every live subagent
       *   - `face.cancel()` / `remote.session.cancel({ sessionId })` for the root session turn
       */
      const stopWorkflow = async () => {
        if (stoppingRef.current) return;
        stoppingRef.current = true;
        setStopping(true);
        const wasWaitingOnly = !sessionRunning && !runTriggeringRef.current
          && !Object.values(statusById).some((s) => s === 'running');
        // Resolved lazily rather than via hard `inject` so missing namespaces on older hosts never block plugin load.
        const resolveRemoteSubagents = () => {
          try {
            if (hostCtx && typeof hostCtx.get === 'function') {
              const svc = hostCtx.get('remote.subagents');
              if (svc) return svc;
            }
          } catch (_e) { /* absent */ }
          try {
            return (hostCtx && hostCtx.remote && hostCtx.remote.subagents) || null;
          } catch (_e) {
            return null;
          }
        };
        try {
          const runningChildIds = new Set();
          try {
            const sessions = hostCtx && hostCtx.sessions;
            if (sessions && sessionId && sessions.list && typeof sessions.list.getSnapshot === 'function') {
              const snap = sessions.list.getSnapshot();
              const proj = snap && snap.projectionsBySession && snap.projectionsBySession[sessionId];
              const catalog = proj && proj.values && proj.values.subagentCatalog;
              if (Array.isArray(catalog)) {
                for (const entry of catalog) {
                  if (!entry || !entry.id) continue;
                  const child = snap.byId && snap.byId[entry.id];
                  if (child && child.running) runningChildIds.add(String(entry.id));
                }
              }
            }
          } catch (_e) { /* ignore */ }
          for (const [nid, st] of Object.entries(statusById)) {
            if (st === 'running' && runsById[nid] && runsById[nid].childId) {
              runningChildIds.add(String(runsById[nid].childId));
            }
          }

          const face = sessionFace(sessionId);
          const tasks = [];

          // 1) Fire `/canvas-stop` immediately (runs concurrently even while a turn is active).
          if (face && typeof face.command === 'function') {
            tasks.push(Promise.resolve().then(() => face.command('/canvas-stop')).catch(() => {}));
          }

          // 2) Interrupt every running child subagent via `remote.subagents.interruptByUser(childId)`.
          const remoteSub = resolveRemoteSubagents();
          if (remoteSub && typeof remoteSub.interruptByUser === 'function') {
            for (const cid of runningChildIds) {
              tasks.push(Promise.resolve().then(() => remoteSub.interruptByUser(cid)).catch(() => {}));
            }
          }

          // 3) Cancel the running root session turn (never call session.cancel on subagents).
          if (sessionRunning || runTriggeringRef.current) {
            if (face && typeof face.cancel === 'function') {
              tasks.push(Promise.resolve().then(() => face.cancel()).catch(() => {}));
            } else {
              const remoteSess = hostCtx && hostCtx.remote && hostCtx.remote.session;
              if (remoteSess && typeof remoteSess.cancel === 'function' && sessionId) {
                tasks.push(Promise.resolve().then(() => remoteSess.cancel({ sessionId })).catch(() => {}));
              }
            }
          }

          await Promise.all(tasks);
          runTriggeringRef.current = false;
          setRunTriggering(false);
          const stopNow = Date.now();
          setRunState((prev) => ({
            ...(prev || {}),
            status: 'halted',
            waitingLead: null,
            ...(prev && prev.summary
              ? { summary: { ...prev.summary, status: 'halted', endedAt: prev.summary.endedAt || stopNow } }
              : {}),
          }));
          setStatusById((prev) => {
            const next = {};
            for (const [k, v] of Object.entries(prev || {})) {
              if (v !== 'running') next[k] = v;
            }
            return next;
          });
          flash(wasWaitingOnly ? t('stopWaitingDone') : t('stopSent'));
        } catch (_err) {
          flash(t('stopFailed'));
        } finally {
          stoppingRef.current = false;
          setStopping(false);
        }
      };

      const stoppingNodesRef = useRef({});
      const [stoppingNodeIds, setStoppingNodeIds] = useState({});
      const stopSingleNode = async (node) => {
        if (!node || !node.id || !sessionId) return;
        const nid = String(node.id);
        if (stoppingNodesRef.current[nid]) return;
        stoppingNodesRef.current[nid] = true;
        setStoppingNodeIds((prev) => ({ ...prev, [nid]: true }));
        try {
          const face = sessionFace(sessionId);
          let sent = false;
          // 1) Fire `/canvas-stop <nodeId>` first so the backend aborts only this node's
          //    controller (preventing fallback/transient retries) without touching siblings.
          if (face && typeof face.command === 'function') {
            try {
              const res = await face.command('/canvas-stop ' + nid);
              if (res && res.ok !== false && (!res.value || res.value.matched !== false)) {
                sent = true;
              }
            } catch (_e) { /* fall through to direct child interrupt */ }
          }
          // 2) Best-effort direct child interrupt for THIS node's live child only.
          const cid = runsById[nid] && runsById[nid].childId ? String(runsById[nid].childId) : '';
          if (cid) {
            let remoteSub = null;
            try {
              if (hostCtx && typeof hostCtx.get === 'function') remoteSub = hostCtx.get('remote.subagents') || null;
            } catch (_e) { /* absent */ }
            if (!remoteSub) {
              try { remoteSub = (hostCtx && hostCtx.remote && hostCtx.remote.subagents) || null; } catch (_e) { /* absent */ }
            }
            if (remoteSub && typeof remoteSub.interruptByUser === 'function') {
              try {
                const res = await remoteSub.interruptByUser(cid);
                if (!res || res.ok !== false) sent = true;
              } catch (_e) { /* ignore */ }
            }
          }
          if (sent) {
            stoppedChildByNodeRef.current[nid] = cid;
            setStatusById((prev) => (prev && prev[nid] === 'running' ? { ...prev, [nid]: 'stopped' } : prev));
            if (pollWakeRef.current) pollWakeRef.current();
            flash(t('stopNodeSent') + (node.label ? ': ' + node.label : ''));
          } else {
            flash(t('stopNodeFailed'));
          }
        } catch (_err) {
          flash(t('stopNodeFailed'));
        } finally {
          delete stoppingNodesRef.current[nid];
          setStoppingNodeIds((prev) => {
            if (!prev || !prev[nid]) return prev;
            const next = { ...prev };
            delete next[nid];
            return next;
          });
        }
      };

      // Sync the moment a user message starts a turn, so this turn's tool call
      // already sees the latest canvas. Falls back to the turn end if the start
      // edge was missed; `dirty` clears on success so only one fires.
      // Never auto-sync while subagents are actively running (`running`).
      // While paused at a Lead step (`need-lead`), syncing dirty edits is safe:
      // the host reconciles downstream edits in place while keeping completed upstream
      // outputs, and only resets to `idle` if the waiting Lead or completed upstream changed.
      const runStatusForSync = runState && typeof runState.status === 'string' ? runState.status : '';
      const liveRef = useRef({ enabled, dirty, pushPlan, runStatus: runStatusForSync });
      liveRef.current = { enabled, dirty, pushPlan, runStatus: runStatusForSync };

      useEffect(() => {
        const face = sessionFace(sessionId);
        if (!face || typeof face.subscribe !== 'function' || typeof face.getSnapshot !== 'function') return undefined;
        let wasRunning = false;
        try { wasRunning = Boolean(face.getSnapshot().running); } catch (_e) { wasRunning = false; }
        const onSnapshot = () => {
          let running = false;
          try { running = Boolean(face.getSnapshot().running); } catch (_e) { running = false; }
          if (running !== wasRunning) {
            const live = liveRef.current;
            const runBusy = live.runStatus === 'running';
            if (live.enabled && live.dirty && !runBusy) live.pushPlan(true);
          }
          wasRunning = running;
        };
        let unsub;
        try { unsub = face.subscribe(onSnapshot); } catch (_e) { unsub = undefined; }
        return () => {
          if (typeof unsub === 'function') { try { unsub(); } catch (_e) { /* ignore */ } }
        };
      }, [sessionId]);

      const flash = (msg) => {
        setStatus(msg);
        if (statusTimer.current) clearTimeout(statusTimer.current);
        statusTimer.current = setTimeout(() => setStatus(''), 3200);
      };

      const NODE_MARK = /#([^\s#]+)$/;

      /** Mark existing historical subagent sessions as stale before a fresh run. */
      const snapshotStaleCatalog = () => {
        stoppedChildByNodeRef.current = {};
        try {
          const sessions = hostCtx && hostCtx.sessions;
          if (sessions && sessionId) {
            const state = sessions.list.getSnapshot();
            const proj = state && state.projectionsBySession && state.projectionsBySession[sessionId];
            const catalog = proj && proj.values && proj.values.subagentCatalog;
            if (Array.isArray(catalog)) {
              const stale = new Set();
              for (const entry of catalog) {
                if (entry && entry.id) stale.add(entry.id);
              }
              staleChildIds.current = stale;
            }
          }
        } catch (_e) { /* ignore */ }
        setStatusById({});
      };

      const readCatalog = () => {
        try {
          const sessions = hostCtx && hostCtx.sessions;
          if (!sessions || !sessionId) return { status: null, runs: null };
          const state = sessions.list.getSnapshot();
          const proj = state && state.projectionsBySession && state.projectionsBySession[sessionId];
          const catalog = proj && proj.values && proj.values.subagentCatalog;
          if (!Array.isArray(catalog)) return { status: null, runs: null };
          const known = new Set(nodesRef.current.map((n) => n.id));
          const nextStatus = {};
          const nextRuns = {};
          for (const entry of catalog) {
            const label = String(entry.label || entry.name || entry.description || '');
            const m = NODE_MARK.exec(label);
            if (!m || !known.has(m[1])) continue;
            const nodeId = m[1];
            const child = state.byId && state.byId[entry.id];
            const timingProj = state.projectionsBySession && state.projectionsBySession[entry.id];
            const timing = timingProj && timingProj.values && timingProj.values.subagentTiming;
            if (entry.id) {
              const prev = nextRuns[nodeId];
              const prevHistory = prev && Array.isArray(prev.history) ? prev.history : [];
              const exists = prevHistory.some((hItem) => hItem.childId === entry.id);
              const history = exists
                ? prevHistory
                : prevHistory.concat([{ childId: entry.id, label, index: prevHistory.length + 1 }]);
              nextRuns[nodeId] = {
                childId: entry.id,
                label,
                mode: entry.mode || 'continuable',
                count: history.length,
                history,
              };
            }
            if (child && child.running) {
              if (entry.id) staleChildIds.current.delete(entry.id);
              nextStatus[nodeId] = 'running';
            } else if (nextStatus[nodeId] !== 'running' && (!entry.id || !staleChildIds.current.has(entry.id))) {
              // Keep 'running' sticky across catalog entries so prior retry rounds never mask an active child.
              if (timing && timing.lastTurnCompleted === false) nextStatus[nodeId] = 'failed';
              else nextStatus[nodeId] = 'done';
            }
          }
          for (const [nid, stoppedCid] of Object.entries(stoppedChildByNodeRef.current || {})) {
            const latestCid = nextRuns[nid] && nextRuns[nid].childId ? String(nextRuns[nid].childId) : '';
            if (stoppedCid && latestCid && latestCid !== stoppedCid) {
              delete stoppedChildByNodeRef.current[nid];
              continue;
            }
            if (nextStatus[nid] === 'done') {
              delete stoppedChildByNodeRef.current[nid];
              continue;
            }
            if (nextStatus[nid] === 'running' || nextStatus[nid] === 'failed') {
              nextStatus[nid] = 'stopped';
            }
          }
          return { status: nextStatus, runs: nextRuns };
        } catch (_e) {
          return { status: null, runs: null };
        }
      };

      // Live node status & child session links for subagent nodes only: the
      // catalog lists children by `label#nodeId`. Lead steps run inside the
      // conversation, so the canvas cannot observe them and must not pretend to.
      useEffect(() => {
        staleChildIds.current = new Set();
        stoppedChildByNodeRef.current = {};
        const sessions = hostCtx && hostCtx.sessions;
        const face = sessionFace(sessionId);
        if (!sessions || !sessionId || !face || typeof face.subscribe !== 'function') return undefined;
        let alive = true;
        let timer = null;
        const shallowEqualStatus = (a, b) => {
          const ka = Object.keys(a);
          const kb = Object.keys(b);
          if (ka.length !== kb.length) return false;
          for (const k of ka) {
            if (a[k] !== b[k]) return false;
          }
          return true;
        };
        const shallowEqualRuns = (a, b) => {
          const ka = Object.keys(a);
          const kb = Object.keys(b);
          if (ka.length !== kb.length) return false;
          for (const k of ka) {
            const va = a[k];
            const vb = b[k];
            if (!va || !vb || va.childId !== vb.childId || va.mode !== vb.mode || va.label !== vb.label) return false;
          }
          return true;
        };
        const read = () => {
          if (!alive) return;
          const { status: nextStatus, runs: nextRuns } = readCatalog();
          if (nextStatus) setStatusById((prev) => (shallowEqualStatus(prev, nextStatus) ? prev : nextStatus));
          if (nextRuns) setRunsById((prev) => (shallowEqualRuns(prev, nextRuns) ? prev : nextRuns));
        };
        const stop = () => { if (timer) { clearInterval(timer); timer = null; } };
        let wasRunning = false;
        try { wasRunning = Boolean(face.getSnapshot().running); } catch (_e) { wasRunning = false; }
        const readIfVisible = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
          if (isDockElementHidden(canvasWrapRef.current)) return;
          read();
        };
        setSessionRunning(wasRunning);
        read();
        if (wasRunning) timer = setInterval(readIfVisible, 700);
        const onSnapshot = () => {
          if (!alive) return;
          let running = false;
          try { running = Boolean(face.getSnapshot().running); } catch (_e) { running = false; }
          const finished = !running && wasRunning;
          wasRunning = running;
          setSessionRunning(running);
          if (running && !timer) { read(); timer = setInterval(readIfVisible, 700); }
          if (!running && timer) { stop(); read(); }
          if (finished && typeof sessions.refreshProjections === 'function') {
            Promise.resolve(sessions.refreshProjections(sessionId)).then(() => { if (alive) read(); }, () => {});
          }
        };
        let unsub;
        try { unsub = face.subscribe(onSnapshot); } catch (_e) { unsub = undefined; }
        return () => {
          alive = false;
          stop();
          if (typeof unsub === 'function') { try { unsub(); } catch (_e) { /* ignore */ } }
        };
      }, [sessionId]);

      /** Synchronously update `viewRef` and schedule React render so rapid events never read stale state. */
      const commitView = (next) => {
        viewRef.current = next;
        setView(next);
      };

      // === SECTION: wc-viewport — wheel zoom, initial fit ===
      // Zoom with the wheel, anchored on the cursor: the content point under the
      // pointer stays under it while the scale changes. Also absorbs any browser
      // focus-induced scroll on the hidden-overflow canvas so coordinates never drift.
      useEffect(() => {
        const el = canvasElRef.current;
        if (!el) return undefined;
        const absorbScroll = () => {
          if (el.scrollLeft === 0 && el.scrollTop === 0) return;
          const sx = el.scrollLeft;
          const sy = el.scrollTop;
          el.scrollLeft = 0;
          el.scrollTop = 0;
          const cur = viewRef.current;
          commitView({ k: cur.k, x: cur.x - sx, y: cur.y - sy });
        };
        const findScrollableChild = (target, dy) => {
          let node = target instanceof Element ? target : null;
          while (node && node !== el) {
            const overflowY = window.getComputedStyle ? window.getComputedStyle(node).overflowY : '';
            const scrollable = (node.tagName === 'TEXTAREA' || overflowY === 'auto' || overflowY === 'scroll')
              && node.scrollHeight > node.clientHeight + 1;
            if (scrollable) {
              const atTop = node.scrollTop <= 0;
              const atBottom = node.scrollTop + node.clientHeight >= node.scrollHeight - 1;
              if ((dy < 0 && !atTop) || (dy > 0 && !atBottom)) return node;
            }
            node = node.parentElement;
          }
          return null;
        };
        const onWheel = (e) => {
          if (!e.deltaY || zoomScrubbing.current) return;
          if (!e.ctrlKey && findScrollableChild(e.target, e.deltaY)) return;
          e.preventDefault();
          absorbScroll();
          setCtxMenu(null);
          setLoopEditEdgeId(null);
          const rect = el.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          const my = e.clientY - rect.top;
          const cur = viewRef.current;
          const next = zoomAroundPoint(cur, mx, my, e.deltaY, e.deltaMode);
          if (next !== cur) commitView(next);
        };
        el.addEventListener('scroll', absorbScroll);
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => {
          el.removeEventListener('scroll', absorbScroll);
          el.removeEventListener('wheel', onWheel);
        };
      }, []);

      const pointTo = (e) => {
        const rect = contentRef.current.getBoundingClientRect();
        const k = viewRef.current.k || 1;
        return {
          x: (e.clientX - rect.left) / k - WORLD_PAD,
          y: (e.clientY - rect.top) / k - WORLD_PAD,
        };
      };

      /** Put a world point at the middle of the visible canvas. */
      const centerOn = (wx, wy, nextK) => {
        const el = canvasElRef.current;
        if (!el) return;
        const k = nextK || viewRef.current.k || 1;
        const cw = el.clientWidth || 1;
        const chh = el.clientHeight || 1;
        el.scrollLeft = 0;
        el.scrollTop = 0;
        commitView({
          k,
          x: cw / 2 - (wx + WORLD_PAD) * k,
          y: chh / 2 - (wy + WORLD_PAD) * k,
        });
      };

      /** World coordinate currently sitting in the middle of the viewport. */
      const viewportCenterWorld = () => {
        const el = canvasElRef.current;
        const k = viewRef.current.k || 1;
        const cw = (el && el.clientWidth) || 800;
        const chh = (el && el.clientHeight) || 600;
        return {
          x: (cw / 2 - viewRef.current.x) / k - WORLD_PAD,
          y: (chh / 2 - viewRef.current.y) / k - WORLD_PAD,
        };
      };

      const focusLead = (nextK) => {
        const lead = nodes.find((n) => n.id === 'lead');
        if (!lead) return;
        centerOn(lead.x + NODE_W / 2, lead.y + NODE_H / 2, nextK);
      };

      const focusNode = (nodeId) => {
        const target = nodesRef.current.find((n) => n.id === nodeId);
        if (!target) return;
        setSelectedIds([target.id]);
        centerOn(target.x + NODE_W / 2, target.y + nodeHeight(target) / 2);
      };

      /** Horizontal drag scrubber on the percentage pill; pure click resets to 100% on Lead. */
      const onZoomPillDown = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const el = canvasElRef.current;
        const cx = ((el && el.clientWidth) || 800) / 2;
        const cy = ((el && el.clientHeight) || 600) / 2;
        const startX = e.clientX;
        const startView = { ...viewRef.current };
        let moved = false;
        zoomScrubbing.current = true;
        const prevCursor = typeof document !== 'undefined' && document.body ? document.body.style.cursor : '';
        const onMove = (ev) => {
          const dx = ev.clientX - startX;
          if (!moved && Math.abs(dx) < 3) return;
          if (!moved) {
            moved = true;
            if (typeof document !== 'undefined' && document.body) document.body.style.cursor = 'ew-resize';
          }
          commitView(scrubZoom(startView, cx, cy, dx));
        };
        const onUp = () => {
          zoomScrubbing.current = false;
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          window.removeEventListener('blur', onBlurScrub);
          if (typeof document !== 'undefined' && document.body) document.body.style.cursor = prevCursor;
          if (!moved) focusLead(1);
        };
        const onBlurScrub = () => {
          moved = true;
          onUp();
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        window.addEventListener('blur', onBlurScrub);
      };

      /** Zoom and pan so every node and comment sits comfortably inside the viewport. */
      const fitView = (targetNodes, targetComments) => {
        const el = canvasElRef.current;
        const list = Array.isArray(targetNodes) && targetNodes.length ? targetNodes : nodesRef.current;
        const cmList = Array.isArray(targetComments) ? targetComments : commentsRef.current;
        if (!el || (!list.length && !cmList.length)) return;
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const n of list) {
          if (!n || typeof n.x !== 'number' || typeof n.y !== 'number') continue;
          if (n.x < minX) minX = n.x;
          if (n.y < minY) minY = n.y;
          if (n.x + NODE_W > maxX) maxX = n.x + NODE_W;
          const nh = nodeHeight(n);
          if (n.y + nh > maxY) maxY = n.y + nh;
        }
        for (const c of cmList) {
          if (!c || typeof c.x !== 'number' || typeof c.y !== 'number') continue;
          if (c.x < minX) minX = c.x;
          if (c.y < minY) minY = c.y;
          if (c.x + c.w > maxX) maxX = c.x + c.w;
          if (c.y + c.h > maxY) maxY = c.y + c.h;
        }
        if (!Number.isFinite(minX)) return;
        const hasLoopEdges = edgesRef.current.some((e) => e && e.loop === true);
        const isTB = directionRef.current === 'tb';
        const cw = el.clientWidth || 1;
        const chh = el.clientHeight || 1;
        const padLeft = 36;
        const padRight = hasLoopEdges && isTB ? 84 : 36;
        const padTop = hasLoopEdges && !isTB ? 78 : 44;
        const padBottom = 36;
        const availW = Math.max(80, cw - padLeft - padRight);
        const availH = Math.max(80, chh - padTop - padBottom);
        const bw = Math.max(NODE_W, maxX - minX);
        const bh = Math.max(NODE_H, maxY - minY);
        const k = Math.max(0.2, Math.min(1, Math.min(availW / bw, availH / bh)));
        const cx = (minX + maxX) / 2;
        const cy = (minY + maxY) / 2;
        el.scrollLeft = 0;
        el.scrollTop = 0;
        commitView({
          k,
          x: padLeft + (cw - padLeft - padRight) / 2 - (cx + WORLD_PAD) * k,
          y: padTop + (chh - padTop - padBottom) / 2 - (cy + WORLD_PAD) * k,
        });
      };

      // The world origin is padded, so the initial viewport would otherwise show
      // empty space. Fit all nodes into view the first time the pane mounts.
      const didCenter = useRef(false);
      useEffect(() => {
        if (didCenter.current) return;
        if (!nodesRef.current.length) return;
        didCenter.current = true;
        const raf = typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame(() => fitView(nodesRef.current))
          : setTimeout(() => fitView(nodesRef.current), 0);
        return () => {
          if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
          else clearTimeout(raf);
        };
      }, []);

      // === SECTION: wc-edit-actions — history snapshots, node/edge/comment/loop edit handlers ===
      // Snapshot before every structural change so a mis-click can be undone/redone.
      const pushSnapshot = () => {
        historyRef.current.push({
          nodes: nodesRef.current,
          edges: edgesRef.current,
          comments: commentsRef.current.map((c) => ({ ...c })),
          direction: directionRef.current,
        });
        if (historyRef.current.length > 50) historyRef.current.shift();
        redoRef.current = [];
      };

      const undo = () => {
        const prev = historyRef.current.pop();
        if (!prev) { flash(t('undoNone')); return; }
        redoRef.current.push({
          nodes: nodesRef.current,
          edges: edgesRef.current,
          comments: commentsRef.current.map((c) => ({ ...c })),
          direction: directionRef.current,
        });
        if (redoRef.current.length > 50) redoRef.current.shift();
        if (prev.direction === 'tb' || prev.direction === 'lr') {
          directionRef.current = prev.direction;
          setDirection(prev.direction);
        }
        setNodes(prev.nodes);
        setEdges(prev.edges);
        setComments(Array.isArray(prev.comments) ? prev.comments : []);
        setCommentEditFor(null);
        setCommentTitleEditId(null);
        setCommentBodyEditId(null);
        setNodeTitleEditId(null);
        setSelectedIds([]);
        flash(t('undoDone'));
      };

      const redo = () => {
        const next = redoRef.current.pop();
        if (!next) { flash(t('redoNone')); return; }
        historyRef.current.push({
          nodes: nodesRef.current,
          edges: edgesRef.current,
          comments: commentsRef.current.map((c) => ({ ...c })),
          direction: directionRef.current,
        });
        if (historyRef.current.length > 50) historyRef.current.shift();
        if (next.direction === 'tb' || next.direction === 'lr') {
          directionRef.current = next.direction;
          setDirection(next.direction);
        }
        setNodes(next.nodes);
        setEdges(next.edges);
        setComments(Array.isArray(next.comments) ? next.comments : []);
        setCommentEditFor(null);
        setCommentTitleEditId(null);
        setCommentBodyEditId(null);
        setNodeTitleEditId(null);
        setSelectedIds([]);
        flash(t('redoDone'));
      };

      const openRun = (node, run) => {
        try {
          const sr = hostCtx && hostCtx.sidebarRight;
          if (!sr || typeof sr.openResource !== 'function') { flash(t('cannotOpen')); return; }
          const addr = 'dsh-resource://subagentchat/session/' + encodeURIComponent(run.childId)
            + '?parent=' + encodeURIComponent(sessionId)
            + '&mode=' + encodeURIComponent(run.mode || 'continuable');
          sr.openResource(addr, { kind: 'subagentchat', preferNewPane: true });
        } catch (_e) {
          flash(t('cannotOpen'));
        }
      };

      const openNodeSession = async (node, fallbackChildId) => {
        let run = runsById[node.id];
        if (!run) {
          const sessions = hostCtx && hostCtx.sessions;
          if (sessions && sessionId && typeof sessions.refreshProjections === 'function') {
            try { await sessions.refreshProjections(sessionId); } catch (_e) { /* ignore */ }
          }
          const { status: nextStatus, runs: nextRuns } = readCatalog();
          if (nextStatus) setStatusById(nextStatus);
          if (nextRuns) {
            setRunsById(nextRuns);
            run = nextRuns[node.id];
          }
        }
        if (!run && fallbackChildId) {
          run = { childId: fallbackChildId, mode: 'continuable', label: node.label || node.id };
        }
        if (!run) { flash(t('cannotOpen')); return; }
        openRun(node, run);
      };

      const addNode = (kind, atWorld, linkFrom) => {
        const normKind = kind === 'lead' ? 'lead' : (kind === 'condition' ? 'condition' : 'agent');
        if (linkFrom && linkFrom.fromId) {
          const srcNode = nodesRef.current.find((n) => n.id === linkFrom.fromId);
          const compat = compatibleTargetsForWire(srcNode, linkFrom.type);
          if ((normKind === 'lead' && !compat.lead)
            || (normKind === 'agent' && !compat.agent)
            || (normKind === 'condition' && !compat.condition)) {
            flash(t(compat.leadBlockedReason || 'leadToLeadBlocked'));
            return;
          }
        }
        pushSnapshot();
        const newId = 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4);
        const prefs = lastNodePrefsRef.current || {};
        setNodes((ns) => {
          const i = ns.length;
          const center = viewportCenterWorld();
          const x = atWorld && typeof atWorld.x === 'number'
            ? (linkFrom ? (directionRef.current === 'tb' ? Math.round(atWorld.x - NODE_W / 2) : Math.round(atWorld.x)) : Math.round(atWorld.x - NODE_W / 2))
            : center.x + 40 + (ns.length % 3) * 30;
          const y = atWorld && typeof atWorld.y === 'number'
            ? (linkFrom ? (directionRef.current === 'tb' ? Math.round(atWorld.y) : Math.round(atWorld.y - socketCenterY(0))) : Math.round(atWorld.y - NODE_H / 2))
            : center.y - NODE_H / 2 + (ns.length % 3) * 40;
          const defaultLabel = normKind === 'lead'
            ? 'Lead 步骤 ' + i
            : (normKind === 'condition' ? (lang === 'en' ? 'Condition ' + i : '条件判断 ' + i) : 'Node ' + i);
          const nextNode = {
            id: newId,
            kind: normKind,
            x,
            y,
            label: defaultLabel,
            provider: normKind === 'lead' ? '' : (prefs.provider || ''),
            model: normKind === 'lead' ? '' : (prefs.model || ''),
            reasoning: normKind === 'lead' ? '' : (prefs.reasoning || ''),
            preset: normKind === 'condition' ? 'minimal' : (prefs.preset || 'standard'),
            role: '',
          };
          return [...ns, nextNode];
        });
        if (linkFrom && linkFrom.fromId) {
          const type = linkFrom.type || 'prompt';
          const b = typeof linkFrom.branch === 'string' ? linkFrom.branch.trim() : '';
          setEdges((es) => {
            const nextEdge = {
              id: 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4),
              from: linkFrom.fromId,
              to: newId,
              type,
            };
            if (b) nextEdge.branch = b;
            return [...es, nextEdge];
          });
        }
        setSelectedIds([newId]);
        setAddMenu(null);
        setCtxMenu(null);
      };

      const deleteEdgeById = (edgeId) => {
        pushSnapshot();
        const remaining = edgesRef.current.filter((e) => e.id !== edgeId);
        const { edges: cleaned, removedCount } = pruneInvalidLoopEdges(nodesRef.current, remaining);
        setEdges(cleaned);
        setCtxMenu(null);
        setLoopEditEdgeId(null);
        flash(t('linkCut') + ' ×1' + (removedCount > 0 ? t('loopPrunedNotice') : ''));
      };

      const openLoopEditor = (edge) => {
        if (!edge) { setLoopEditEdgeId(null); return; }
        setLoopDraft(String(normalizeMaxIterationsUI(edge.maxIterations)));
        setLoopEditEdgeId(edge.id);
      };

      const updateLoopMaxIterations = (edgeId, nextVal) => {
        const clamped = normalizeMaxIterationsUI(nextVal);
        const cur = edgesRef.current.find((e) => e.id === edgeId);
        setLoopDraft(String(clamped));
        if (cur && cur.loop === true && normalizeMaxIterationsUI(cur.maxIterations) === clamped) return;
        pushSnapshot();
        setEdges((es) => es.map((e) => (e.id === edgeId ? { ...e, loop: true, maxIterations: clamped } : e)));
      };

      const createLoopFromSelection = (selIds) => {
        const curNodes = nodesRef.current;
        const curEdges = edgesRef.current;
        const check = analyzeLoopSelection(curNodes, curEdges, selIds);
        if (!check.ok) {
          flash(check.reason === 'loopOverlap' ? t('loopOverlap') : t('cycleBlocked'));
          setCtxMenu(null);
          return;
        }
        pushSnapshot();
        const stamp = Date.now().toString(36);
        const exitNode = curNodes.find((n) => n.id === check.exitId);
        if (!exitNode) { setCtxMenu(null); return; }

        if (check.needsAutoCondition) {
          const condId = 'n' + stamp + Math.random().toString(36).slice(2, 4);
          const isTB = directionRef.current === 'tb';
          const condX = isTB ? (exitNode.x || 0) : ((exitNode.x || 0) + 292);
          const condY = isTB ? ((exitNode.y || 0) + nodeHeight(exitNode) + 64) : (exitNode.y || 0);
          const prefs = lastNodePrefsRef.current || {};
          const condNode = {
            id: condId,
            kind: 'condition',
            x: condX,
            y: condY,
            label: t('loopAutoCondLabel'),
            provider: prefs.provider || '',
            model: prefs.model || '',
            reasoning: prefs.reasoning || '',
            preset: 'minimal',
            role: t('loopAutoCondRole'),
          };
          setNodes((ns) => ns.concat([condNode]));
          setEdges((es) => {
            const updated = [];
            let seq = 0;
            for (const e of es) {
              if (!e.loop && e.from === check.exitId) {
                if (e.type === 'session-ref') {
                  // Preserve warm session-ref from exitNode as a condition-gated side channel,
                  // and add a clean prompt wire from the new condition's `true` branch.
                  updated.push(e);
                  updated.push({ id: 'e' + stamp + 't' + (seq++), from: condId, to: e.to, type: 'prompt', branch: 'true' });
                } else {
                  updated.push({ ...e, from: condId, type: 'prompt', branch: 'true' });
                }
              } else {
                updated.push(e);
              }
            }
            return updated.concat([
              { id: 'e' + stamp + 'f', from: check.exitId, to: condId, type: 'prompt' },
              {
                id: 'e' + stamp + 'l',
                from: condId,
                to: check.entryId,
                type: 'prompt',
                branch: 'false',
                loop: true,
                maxIterations: DEFAULT_LOOP_ITERATIONS,
              },
            ]);
          });
          setSelectedIds([condId]);
          setCtxMenu(null);
          flash(t('loopCreatedAutoCond'));
          return;
        }

        const branches = conditionBranchesForUI(exitNode, lang);
        const usedBranchIds = new Set(curEdges.filter((e) => e.from === exitNode.id).map((e) => (e.branch || branches[0].id)));
        let chosenBranchId = '';
        if (!isCustomBranches(exitNode) && !usedBranchIds.has('false')) {
          chosenBranchId = 'false';
        } else {
          for (let i = branches.length - 1; i >= 0; i -= 1) {
            if (!usedBranchIds.has(branches[i].id)) { chosenBranchId = branches[i].id; break; }
          }
        }
        if (!chosenBranchId) {
          chosenBranchId = 'c' + stamp.slice(-4);
          const nextBranches = branches.map((b) => ({ id: b.id, label: b.label }))
            .concat([{ id: chosenBranchId, label: t('loopRetryBranch') }]);
          setNodes((ns) => ns.map((n) => (n.id === exitNode.id ? { ...n, branches: nextBranches } : n)));
        }
        setEdges((es) => es.concat([{
          id: 'e' + stamp + 'l',
          from: exitNode.id,
          to: check.entryId,
          type: 'prompt',
          branch: chosenBranchId,
          loop: true,
          maxIterations: DEFAULT_LOOP_ITERATIONS,
        }]));
        setCtxMenu(null);
        flash(t('loopCreated'));
      };

      const insertNodeOnEdge = (edgeId, kind, atWorld) => {
        const edge = edgesRef.current.find((e) => e.id === edgeId);
        if (!edge) { setCtxMenu(null); return; }
        pushSnapshot();
        const normKind = kind === 'condition' ? 'condition' : 'agent';
        const newId = 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4);
        const prefs = lastNodePrefsRef.current || {};
        setNodes((ns) => {
          const i = ns.length;
          const x = atWorld && typeof atWorld.x === 'number' ? Math.round(atWorld.x - NODE_W / 2) : 200;
          const y = atWorld && typeof atWorld.y === 'number' ? Math.round(atWorld.y - NODE_H / 2) : 140;
          const defaultLabel = normKind === 'condition'
            ? (lang === 'en' ? 'Condition ' + i : '条件判断 ' + i)
            : 'Node ' + i;
          return [...ns, {
            id: newId,
            kind: normKind,
            x,
            y,
            label: defaultLabel,
            provider: prefs.provider || '',
            model: prefs.model || '',
            reasoning: prefs.reasoning || '',
            preset: normKind === 'condition' ? 'minimal' : (prefs.preset || 'standard'),
            role: '',
          }];
        });
        setEdges((es) => {
          const kept = es.filter((e) => e.id !== edgeId);
          const e1 = {
            id: 'e' + Date.now().toString(36) + 'a',
            from: edge.from,
            to: newId,
            type: edge.type || 'prompt',
          };
          if (edge.branch) e1.branch = edge.branch;
          const e2 = {
            id: 'e' + Date.now().toString(36) + 'b',
            from: newId,
            to: edge.to,
            type: 'prompt',
          };
          if (normKind === 'condition') e2.branch = 'true';
          return kept.concat([e1, e2]);
        });
        setSelectedIds([newId]);
        setCtxMenu(null);
      };

      const updateNode = (id, patch) => {
        if (patch && ('provider' in patch || 'model' in patch || 'reasoning' in patch || 'preset' in patch)) {
          const cur = nodesRef.current.find((n) => n.id === id);
          if (cur && cur.kind !== 'lead') {
            const prev = lastNodePrefsRef.current || {};
            const modelChanged = 'model' in patch || 'provider' in patch;
            lastNodePrefsRef.current = {
              provider: 'provider' in patch ? (patch.provider || '') : prev.provider,
              model: 'model' in patch ? (patch.model || '') : prev.model,
              reasoning: 'reasoning' in patch
                ? (patch.reasoning || '')
                : (modelChanged ? (cur.reasoning || '') : prev.reasoning),
              preset: cur.kind === 'agent' && 'preset' in patch ? (patch.preset || 'standard') : prev.preset,
            };
          }
        }
        setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, ...patch } : n)));
      };

      const deleteNode = (id) => {
        if (id === 'lead') { flash(t('leadLocked')); return; }
        pushSnapshot();
        const nextNodes = nodesRef.current.filter((n) => n.id !== id);
        const remainingEdges = edgesRef.current.filter((e) => e.from !== id && e.to !== id);
        const { edges: cleaned } = pruneInvalidLoopEdges(nextNodes, remainingEdges);
        setNodes(nextNodes);
        setEdges(cleaned);
        setSelectedIds([]);
        setLoopEditEdgeId(null);
        setNodeTitleEditId(null);
        flash(t('deletedNode'));
      };

      const deleteSelected = () => {
        const curSel = selectedIdsRef.current;
        if (!curSel.length) return;
        const targets = curSel.filter((id) => id !== 'lead');
        if (!targets.length) { flash(t('leadLocked')); return; }
        const drop = new Set(targets);
        pushSnapshot();
        const nextNodes = nodesRef.current.filter((n) => !drop.has(n.id));
        const remainingEdges = edgesRef.current.filter((e) => !drop.has(e.from) && !drop.has(e.to));
        const { edges: cleaned } = pruneInvalidLoopEdges(nextNodes, remainingEdges);
        setNodes(nextNodes);
        setEdges(cleaned);
        setSelectedIds([]);
        setLoopEditEdgeId(null);
        setNodeTitleEditId(null);
        flash(targets.length === 1 ? t('deletedNode') : t('deletedNodes') + ' ×' + targets.length);
      };

      const duplicateSelected = () => {
        const { clones, clonedEdges } = cloneSelection(nodesRef.current, edgesRef.current, selectedIdsRef.current);
        if (!clones.length) return;
        pushSnapshot();
        setNodes((ns) => ns.concat(clones));
        if (clonedEdges.length) setEdges((es) => es.concat(clonedEdges));
        setSelectedIds(clones.map((c) => c.id));
        flash(t('duplicatedNodes') + ' ×' + clones.length);
      };

      const autoLayout = (overrideDir) => {
        const curNodes = nodesRef.current;
        const curEdges = edgesRef.current;
        if (!curNodes.length) return;
        const dir = overrideDir || directionRef.current;
        pushSnapshot();
        const next = layoutGraph(curNodes, curEdges, dir);
        const nextComments = refitCommentsAfterLayout(commentsRef.current, curNodes, next);
        setNodes(next);
        setComments(nextComments);
        setTimeout(() => fitView(next, nextComments), 0);
        flash(t('layoutDone'));
      };

      const toggleDirection = () => {
        const nextDir = directionRef.current === 'tb' ? 'lr' : 'tb';
        const curNodes = nodesRef.current;
        const curEdges = edgesRef.current;
        if (curNodes.length) pushSnapshot();
        directionRef.current = nextDir;
        setDirection(nextDir);
        saveDefaultDirection(nextDir);
        if (curNodes.length) {
          const next = layoutGraph(curNodes, curEdges, nextDir);
          const nextComments = refitCommentsAfterLayout(commentsRef.current, curNodes, next);
          setNodes(next);
          setComments(nextComments);
          setTimeout(() => fitView(next, nextComments), 0);
        }
      };

      const clearCanvas = () => {
        const blank = [{ id: 'lead', kind: 'lead', x: 40, y: 203, label: 'Lead', task: '', provider: '', model: '', role: '' }];
        pushSnapshot();
        activePresetRef.current = '';
        if (enabled) {
          skipDirtyOnce.current = true;
          setEnabled(false);
          setDirty(false);
          pushPlan(false, blank, [], undefined, []);
        }
        setNodes(blank);
        setEdges([]);
        setComments([]);
        setCommentEditFor(null);
        setCommentTitleEditId(null);
        setCommentBodyEditId(null);
        setNodeTitleEditId(null);
        setSelectedIds([]);
        setRoleEditFor(null);
        setOpenModelFor(null);
        setPresetOpen(null);
        setMenuOpen(false);
        snapshotStaleCatalog();
        setRunsById({});
        setTimeout(() => centerOn(40 + NODE_W / 2, 203 + NODE_H / 2, 1), 0);
        flash(t('clearedCanvas'));
      };

      const copyTextToClipboard = (text, okMsg) => {
        const fallbackCopy = () => {
          try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand && document.execCommand('copy');
            document.body.removeChild(ta);
            flash(ok ? okMsg : t('exportFail'));
          } catch (_e) {
            flash(t('exportFail'));
          }
        };
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(() => flash(okMsg), fallbackCopy);
            return;
          }
        } catch (_e) { /* fall through */ }
        fallbackCopy();
      };

      const exportToClipboard = () => {
        const cleanNodes = nodesRef.current.map((n) => {
          const { runs: _runs, ...rest } = n;
          return rest;
        });
        const doc = {
          nodes: cleanNodes,
          edges: edgesRef.current,
          ...(commentsRef.current.length ? { comments: commentsRef.current } : null),
          direction: directionRef.current,
        };
        const text = JSON.stringify(doc, null, 2);
        copyTextToClipboard(text, t('exportOk'));
      };

      const copyRunSummary = (view) => {
        const md = formatRunSummaryMarkdown(view, lang);
        if (!md) { flash(t('runSummaryEmpty')); return; }
        copyTextToClipboard(md, t('runSummaryCopied'));
      };

      const addComment = (atWorld, wrapNodeIds) => {
        const ids = Array.isArray(wrapNodeIds) ? wrapNodeIds : [];
        const wrapped = ids.length ? nodesRef.current.filter((n) => ids.includes(n.id)) : [];
        let box = wrapped.length ? boundsForNodes(wrapped) : null;
        if (!box) {
          const pt = (atWorld && typeof atWorld.x === 'number' && typeof atWorld.y === 'number')
            ? atWorld
            : viewportCenterWorld();
          box = {
            x: Math.round(pt.x - COMMENT_DEFAULT_W / 2),
            y: Math.round(pt.y - 24),
            w: COMMENT_DEFAULT_W,
            h: COMMENT_DEFAULT_H,
          };
        }
        const next = {
          id: 'cm-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5),
          x: box.x,
          y: box.y,
          w: box.w,
          h: box.h,
          title: wrapped.length ? t('commentDefaultTitle') : t('commentNoteTitle'),
          body: '',
          color: wrapped.length ? 'blue' : 'amber',
          fontSize: 'md',
          zoomScale: true,
        };
        pushSnapshot();
        setComments((cs) => cs.concat([next]));
        setAddMenu(null);
        setCtxMenu(null);
        setMenuOpen(false);
        setPresetOpen(null);
        setOpenModelFor(null);
        setRoleEditFor(null);
        setRefsEditFor(null);
        setDecisionViewFor(null);
        setLoopEditEdgeId(null);
        setCommentEditFor(null);
        setCommentBodyEditId(null);
        setNodeTitleEditId(null);
        setCommentTitleEditId(next.id);
        flash(t('commentAdded'));
      };

      const addCommentSmart = () => {
        if (selectedIdsRef.current.length > 0) {
          addComment(null, selectedIdsRef.current);
          return;
        }
        const wrap = canvasWrapRef.current;
        const content = contentRef.current;
        const mouse = lastMouseRef.current;
        if (wrap && content && mouse) {
          const wr = wrap.getBoundingClientRect();
          if (mouse.clientX >= wr.left && mouse.clientX <= wr.right && mouse.clientY >= wr.top && mouse.clientY <= wr.bottom) {
            const cr = content.getBoundingClientRect();
            const k = viewRef.current.k || 1;
            addComment({ x: (mouse.clientX - cr.left) / k - WORLD_PAD, y: (mouse.clientY - cr.top) / k - WORLD_PAD }, null);
            return;
          }
        }
        addComment(viewportCenterWorld(), null);
      };

      const updateComment = (id, patch, recordHistory) => {
        if (recordHistory) pushSnapshot();
        setComments((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
      };

      const deleteComment = (id) => {
        pushSnapshot();
        setComments((cs) => cs.filter((c) => c.id !== id));
        setCommentEditFor((cur) => (cur === id ? null : cur));
        setCommentTitleEditId((cur) => (cur === id ? null : cur));
        setCommentBodyEditId((cur) => (cur === id ? null : cur));
        setCtxMenu(null);
        flash(t('commentDeleted'));
      };

      const duplicateComment = (id) => {
        const src = commentsRef.current.find((c) => c.id === id);
        if (!src) return;
        const copy = {
          ...src,
          id: 'cm-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5),
          x: src.x + 28,
          y: src.y + 28,
        };
        pushSnapshot();
        setComments((cs) => cs.concat([copy]));
        setCtxMenu(null);
        flash(t('commentAdded'));
      };

      const onCommentHeaderDown = (e, cm, clickAction) => {
        if (e.button === 2) {
          e.stopPropagation();
          return;
        }
        if (e.button !== 0 || spaceDown.current) return;
        if (!contentRef.current) return;
        e.preventDefault();
        e.stopPropagation();
        setOpenModelFor(null);
        setAddMenu(null);
        setCtxMenu(null);
        setLoopEditEdgeId(null);
        setCommentEditFor(null);
        setCommentTitleEditId(null);
        setCommentBodyEditId(null);
        setNodeTitleEditId(null);
        const p = pointTo(e);
        const moveNodes = e.altKey
          ? []
          : nodesInsideComment(cm, nodesRef.current).map((n) => ({ id: n.id, x: n.x, y: n.y }));
        commentDrag.current = {
          id: cm.id,
          startX: p.x,
          startY: p.y,
          startClientX: e.clientX,
          startClientY: e.clientY,
          origX: cm.x,
          origY: cm.y,
          moved: false,
          clickAction: clickAction || '',
          moveNodes,
        };
        setDragging(true);
      };

      const onCommentResizeDown = (e, cm, dir) => {
        if (e.button !== 0 || spaceDown.current) return;
        if (!contentRef.current) return;
        e.preventDefault();
        e.stopPropagation();
        setOpenModelFor(null);
        setAddMenu(null);
        setCtxMenu(null);
        setLoopEditEdgeId(null);
        setCommentEditFor(null);
        setCommentTitleEditId(null);
        setCommentBodyEditId(null);
        setNodeTitleEditId(null);
        const p = pointTo(e);
        commentResize.current = {
          id: cm.id,
          dir: dir || 'se',
          startX: p.x,
          startY: p.y,
          origX: cm.x,
          origY: cm.y,
          origW: cm.w,
          origH: cm.h,
          moved: false,
        };
        setDragging(true);
      };

      const onCommentContextMenu = (e, cm) => {
        const tag = e.target && e.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        e.preventDefault();
        e.stopPropagation();
        rightClickRef.current = null;
        const wrap = canvasWrapRef.current;
        if (!wrap) return;
        const wrapRect = wrap.getBoundingClientRect();
        const pos = clampMenuPos(e.clientX - wrapRect.left, e.clientY - wrapRect.top, wrapRect.width, wrapRect.height, 180, 156);
        const world = pointTo(e);
        setCtxMenu({ kind: 'comment', commentId: cm.id, sx: pos.sx, sy: pos.sy, wx: world.x, wy: world.y });
        setAddMenu(null);
        setMenuOpen(false);
        setPresetOpen(null);
        setOpenModelFor(null);
        setRoleEditFor(null);
        setDecisionViewFor(null);
        setRefsEditFor(null);
        setLoopEditEdgeId(null);
      };

      const openAddMenuAtCursor = () => {
        const wrap = canvasWrapRef.current;
        const content = contentRef.current;
        if (!wrap || !content) return;
        const wrapRect = wrap.getBoundingClientRect();
        const contentRect = content.getBoundingClientRect();
        const k = viewRef.current.k || 1;
        const mouse = lastMouseRef.current;
        const insideWrap = mouse
          && mouse.clientX >= wrapRect.left && mouse.clientX <= wrapRect.right
          && mouse.clientY >= wrapRect.top && mouse.clientY <= wrapRect.bottom;
        const cx = insideWrap ? mouse.clientX : (wrapRect.left + wrapRect.width / 2);
        const cy = insideWrap ? mouse.clientY : (wrapRect.top + wrapRect.height / 2);
        const sx = Math.max(8, Math.min(wrapRect.width - 176, cx - wrapRect.left));
        const sy = Math.max(8, Math.min(wrapRect.height - 96, cy - wrapRect.top));
        const wx = (cx - contentRect.left) / k - WORLD_PAD;
        const wy = (cy - contentRect.top) / k - WORLD_PAD;
        setAddMenu({ sx, sy, wx, wy });
        setMenuOpen(false);
        setPresetOpen(null);
        setOpenModelFor(null);
      };

      /** Dragging any selected node moves the whole selection together. */
      const onNodeDown = (e, id, opts) => {
        if (e.button === 2) {
          const tag = e.target && e.target.tagName;
          if (tag !== 'INPUT' && tag !== 'TEXTAREA') e.stopPropagation();
          return;
        }
        if (e.button !== 0 || spaceDown.current) return;
        if (!contentRef.current) return;
        const node = nodes.find((n) => n.id === id);
        if (!node) return;
        const p = pointTo(e);
        const additive = Boolean(e.shiftKey || e.ctrlKey || e.metaKey);
        const { next: group, toggledOff } = nextSelectionOnNodeClick(selectedIds, id, additive);
        setSelectedIds(group);
        setOpenModelFor(null);
        setAddMenu(null);
        setCtxMenu(null);
        setLoopEditEdgeId(null);
        setCommentEditFor(null);
        setCommentTitleEditId(null);
        setCommentBodyEditId(null);
        setNodeTitleEditId(null);
        e.preventDefault();
        e.stopPropagation();
        if (toggledOff) return;
        const origins = group
          .map((nid) => nodes.find((n) => n.id === nid))
          .filter(Boolean)
          .map((n) => ({ id: n.id, x: n.x, y: n.y }));
        nodeDrag.current = {
          origins,
          startX: p.x,
          startY: p.y,
          startClientX: e.clientX,
          startClientY: e.clientY,
          moved: false,
          clickTitleId: (opts && opts.clickTitle && !additive && id !== 'lead') ? id : '',
        };
        setDragging(true);
      };

      const onNodeContextMenu = (e, node) => {
        const tag = e.target && e.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        e.preventDefault();
        e.stopPropagation();
        rightClickRef.current = null;
        const wrap = canvasWrapRef.current;
        if (!wrap) return;
        if (!selectedIdsRef.current.includes(node.id)) setSelectedIds([node.id]);
        const wrapRect = wrap.getBoundingClientRect();
        const pos = clampMenuPos(e.clientX - wrapRect.left, e.clientY - wrapRect.top, wrapRect.width, wrapRect.height, 180, 176);
        const world = pointTo(e);
        setCtxMenu({ kind: 'node', nodeId: node.id, sx: pos.sx, sy: pos.sy, wx: world.x, wy: world.y });
        setAddMenu(null);
        setMenuOpen(false);
        setPresetOpen(null);
        setOpenModelFor(null);
        setRoleEditFor(null);
        setDecisionViewFor(null);
        setRefsEditFor(null);
        setLoopEditEdgeId(null);
      };

      const addNodeRef = (node) => {
        const cur = Array.isArray(node.refs) ? node.refs.slice() : [];
        if (cur.length >= 16) return;
        pushSnapshot();
        updateNode(node.id, { refs: cur.concat(['']) });
      };

      const updateNodeRef = (node, idx, text) => {
        const cur = Array.isArray(node.refs) ? node.refs.slice() : [];
        cur[idx] = text;
        updateNode(node.id, { refs: cur });
      };

      const removeNodeRef = (node, idx) => {
        const cur = Array.isArray(node.refs) ? node.refs.slice() : [];
        pushSnapshot();
        cur.splice(idx, 1);
        updateNode(node.id, { refs: cur });
      };

      const addConditionBranch = (node) => {
        const current = isCustomBranches(node)
          ? conditionBranchesForUI(node, lang).map((b) => ({ id: b.id, label: b.label }))
          : [
              { id: 'true', label: lang === 'en' ? 'Yes' : '是' },
              { id: 'false', label: lang === 'en' ? 'No' : '否' },
            ];
        if (current.length >= 16) return;
        pushSnapshot();
        const used = new Set(current.map((b) => b.id));
        let n = current.length + 1;
        while (used.has('case_' + n)) n += 1;
        const next = current.concat([{
          id: 'case_' + n,
          label: lang === 'en' ? 'Case ' + n : '分支 ' + n,
        }]);
        updateNode(node.id, { branches: next });
      };

      const renameConditionBranch = (node, branchId, nextLabel) => {
        const current = isCustomBranches(node)
          ? conditionBranchesForUI(node, lang).map((b) => ({ id: b.id, label: b.label }))
          : [
              { id: 'true', label: lang === 'en' ? 'Yes' : '是' },
              { id: 'false', label: lang === 'en' ? 'No' : '否' },
            ];
        const next = current.map((b) => (b.id === branchId ? { ...b, label: nextLabel } : b));
        updateNode(node.id, { branches: next });
      };

      const removeConditionBranch = (node, branchId) => {
        if (!isCustomBranches(node)) return;
        const current = conditionBranchesForUI(node, lang).map((b) => ({ id: b.id, label: b.label }));
        if (current.length <= 2) return;
        pushSnapshot();
        const next = current.filter((b) => b.id !== branchId);
        const nextNodes = nodesRef.current.map((n) => (n.id === node.id ? { ...n, branches: next } : n));
        const remainingEdges = edgesRef.current.filter((e) => !(e.from === node.id && e.branch === branchId));
        const { edges: cleaned } = pruneInvalidLoopEdges(nextNodes, remainingEdges);
        setNodes(nextNodes);
        setEdges(cleaned);
        setLoopEditEdgeId(null);
      };

      const onOutputDown = (e, id, type, branch) => {
        const node = nodes.find((n) => n.id === id);
        if (!node) return;
        const b = typeof branch === 'string' ? branch.trim() : '';
        const pos = outputSocketPos(node, type, b, directionRef.current);
        const sx = pos.x;
        const sy = pos.y;
        const color = edgeColorFor(node, { type, branch: b });
        setPending({ dir: 'out', fromId: id, type, branch: b, color, sx, sy, x: sx, y: sy });
        setDragging(true);
        e.preventDefault();
        e.stopPropagation();
      };

      const tryAddEdge = (fromId, toId, type, branch, preferredMaxIter) => {
        if (!fromId || !toId || fromId === toId) return;
        const b = typeof branch === 'string' ? branch.trim() : '';
        if (wouldCycle(nodesRef.current, edgesRef.current, fromId, toId)) {
          const loopOk = canLinkAsLoop(nodesRef.current, edgesRef.current, fromId, toId);
          if (loopOk.ok) {
            pushSnapshot();
            const loopBranch = b || 'false';
            const maxIter = normalizeMaxIterationsUI(preferredMaxIter);
            setEdges((es) => {
              if (es.some((x) => x.from === fromId && x.to === toId && (x.branch || '') === loopBranch)) return es;
              return [...es, {
                id: 'e' + Date.now().toString(36),
                from: fromId,
                to: toId,
                type: 'prompt',
                branch: loopBranch,
                loop: true,
                maxIterations: maxIter,
              }];
            });
            flash(t('loopCreated'));
          } else {
            flash(loopOk.reason === 'loopOverlap' ? t('loopOverlap') : t('cycleBlocked'));
          }
          return;
        }
        pushSnapshot();
        setEdges((es) => {
          if (es.some((x) => x.from === fromId && x.to === toId && x.type === type && (x.branch || '') === b)) return es;
          const nextEdge = { id: 'e' + Date.now().toString(36), from: fromId, to: toId, type };
          if (b) nextEdge.branch = b;
          return [...es, nextEdge];
        });
      };

      /** Release over an output socket: completes a drag that started at the unified left input. */
      const onOutputUp = (e, id, type, branch) => {
        if (!pending || pending.dir !== 'in') return;
        pendingHandledRef.current = true;
        e.preventDefault();
        e.stopPropagation();
        tryAddEdge(id, pending.toId, type || 'prompt', branch, pending.maxIterations);
        setPending(null);
        setDragging(false);
      };

      // Unified left input: dragging a connected input detaches the latest forward wire
      // (preferring non-loop incoming links so loop back-edges aren't accidentally pulled);
      // dragging a free input starts a reverse wire that adopts whichever right output it drops onto.
      const onInputDown = (e, id) => {
        e.preventDefault();
        e.stopPropagation();
        const incoming = edges.filter((x) => x.to === id);
        const forwardIncoming = incoming.filter((x) => !x.loop);
        const link = forwardIncoming.length ? forwardIncoming[forwardIncoming.length - 1] : incoming[incoming.length - 1];
        if (!link) {
          const node = nodes.find((n) => n.id === id);
          if (!node) return;
          const pos = inputSocketPos(node, directionRef.current);
          const sx = pos.x;
          const sy = pos.y;
          setPending({ dir: 'in', toId: id, type: 'prompt', branch: '', color: '#8a8f98', sx, sy, x: sx, y: sy });
          setDragging(true);
          return;
        }
        pushSnapshot();
        const remaining = edgesRef.current.filter((x) => x.id !== link.id);
        const { edges: cleaned } = pruneInvalidLoopEdges(nodesRef.current, remaining);
        setEdges(cleaned);
        const from = nodes.find((n) => n.id === link.from);
        if (!from) return;
        const b = typeof link.branch === 'string' ? link.branch.trim() : '';
        const linkType = link.type || 'prompt';
        const pos = outputSocketPos(from, linkType, b, directionRef.current);
        const sx = pos.x;
        const sy = pos.y;
        const color = edgeColorFor(from, link);
        setPending({
          dir: 'out',
          fromId: link.from,
          type: linkType,
          branch: b,
          maxIterations: link.loop ? normalizeMaxIterationsUI(link.maxIterations) : undefined,
          color,
          sx,
          sy,
          x: sx,
          y: sy,
        });
        setDragging(true);
      };

      const onInputUp = (e, id) => {
        if (!pending || pending.dir !== 'out') return;
        pendingHandledRef.current = true;
        e.preventDefault();
        e.stopPropagation();
        tryAddEdge(pending.fromId, id, pending.type || 'prompt', pending.branch, pending.maxIterations);
        setPending(null);
        setDragging(false);
      };

      // === SECTION: wc-input — pan, shortcuts, summary tick, drag listeners ===
      // Middle-mouse drag (or Space + left-drag) pans the canvas from anywhere inside it.
      useEffect(() => {
        const inside = (ev) => {
          const el = canvasElRef.current;
          return Boolean(el) && ev.target instanceof Node && el.contains(ev.target);
        };
        const isEditable = (target) => {
          if (!target || !(target instanceof HTMLElement)) return false;
          const tag = target.tagName;
          return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
        };
        const onDown = (ev) => {
          if (!inside(ev)) return;
          const wantPan = ev.button === 1 || (ev.button === 0 && spaceDown.current);
          if (!wantPan) return;
          ev.preventDefault();
          ev.stopPropagation();
          try { window.getSelection().removeAllRanges(); } catch (_sel) { /* ignore */ }
          panDrag.current = { lastX: ev.clientX, lastY: ev.clientY };
          setPanning(true);
          setDragging(true);
        };
        const onAuxClick = (ev) => {
          if (ev.button === 1 && inside(ev)) ev.preventDefault();
        };
        const onKeyDown = (ev) => {
          if (ev.isComposing || ev.keyCode === 229 || isDockElementHidden(rootElRef.current)) return;
          if (ev.code === 'Space' && !isEditable(ev.target)) {
            spaceDown.current = true;
            setSpaceHeld(true);
          }
        };
        const onKeyUp = (ev) => {
          if (ev.code === 'Space') {
            spaceDown.current = false;
            setSpaceHeld(false);
          }
        };
        const onBlur = () => {
          spaceDown.current = false;
          setSpaceHeld(false);
        };
        window.addEventListener('mousedown', onDown, true);
        window.addEventListener('auxclick', onAuxClick, true);
        window.addEventListener('keydown', onKeyDown);
        window.addEventListener('keyup', onKeyUp);
        window.addEventListener('blur', onBlur);
        return () => {
          window.removeEventListener('mousedown', onDown, true);
          window.removeEventListener('auxclick', onAuxClick, true);
          window.removeEventListener('keydown', onKeyDown);
          window.removeEventListener('keyup', onKeyUp);
          window.removeEventListener('blur', onBlur);
        };
      }, []);

      // Configurable canvas keyboard shortcuts (defaults: Shift+A, C, Shift+D, Delete, Ctrl+Z, Esc).
      const keyActionsRef = useRef(null);
      keyActionsRef.current = {
        undo, redo, deleteSelected, duplicateSelected, openAddMenuAtCursor, addNode, addComment, addCommentSmart, fitView, autoLayout, toggleDirection, flash, t,
        addMenu, ctxMenu, loopEditEdgeId, roleEditFor, openModelFor, menuOpen, presetOpen, helpOpen, summaryOpen, shortcutsOpen, recordingAction, decisionViewFor, refsEditFor,
        commentEditFor, commentTitleEditId, commentBodyEditId, nodeTitleEditId,
        setAddMenu, setCtxMenu, setLoopEditEdgeId, setRoleEditFor, setOpenModelFor, setMenuOpen, setPresetOpen, setHelpOpen, setSummaryOpen, setShortcutsOpen, setRecordingAction, setShortcuts, setDecisionViewFor, setRefsEditFor,
        setCommentEditFor, setCommentTitleEditId, setCommentBodyEditId, setNodeTitleEditId,
      };
      const summaryIsLive = Boolean(runState && (runState.status === 'running' || runState.status === 'need-lead'));
      // Only tick root `summaryNow` while the Run Summary modal is actually open;
      // the bottom-left pill uses its own isolated `LiveElapsedText` timer so the canvas stays idle.
      useEffect(() => {
        if (!summaryIsLive || !summaryOpen) return undefined;
        setSummaryNow(Date.now());
        const timer = setInterval(() => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
          if (isDockElementHidden(rootElRef.current)) return;
          setSummaryNow(Date.now());
        }, 1000);
        return () => clearInterval(timer);
      }, [summaryIsLive, summaryOpen]);
      useEffect(() => {
        const isEditable = (target) => {
          if (!target || !(target instanceof HTMLElement)) return false;
          const tag = target.tagName;
          return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
        };
        const onKey = (ev) => {
          // Ignore IME composition events (e.g. pressing Escape/Enter while selecting Chinese candidates)
          // and ignore shortcuts while this keepMounted session tab is hidden.
          if (ev.isComposing || ev.keyCode === 229 || isDockElementHidden(rootElRef.current)) return;
          const act = keyActionsRef.current;
          if (!act) return;
          if (act.recordingAction) {
            ev.preventDefault();
            ev.stopPropagation();
            if (ev.key === 'Escape') {
              act.setRecordingAction(null);
              return;
            }
            const combo = formatShortcutFromEvent(ev);
            if (!combo) return;
            const { next, clearedConflict } = applyShortcutBinding(shortcutsRef.current, act.recordingAction, combo);
            shortcutsRef.current = next;
            saveShortcuts(next);
            act.setShortcuts(next);
            act.setRecordingAction(null);
            if (clearedConflict) act.flash(act.t('shortcutsConflict'));
            return;
          }
          if (ev.key === 'Escape') {
            if (act.addMenu || act.ctxMenu || act.loopEditEdgeId || act.roleEditFor || act.openModelFor || act.menuOpen || act.presetOpen || act.helpOpen || act.summaryOpen || act.shortcutsOpen || act.decisionViewFor || act.refsEditFor || act.commentEditFor || act.commentTitleEditId || act.commentBodyEditId || act.nodeTitleEditId) {
              ev.preventDefault();
              act.setAddMenu(null);
              act.setCtxMenu(null);
              act.setLoopEditEdgeId(null);
              act.setRoleEditFor(null);
              act.setOpenModelFor(null);
              act.setMenuOpen(false);
              act.setPresetOpen(null);
              act.setHelpOpen(false);
              act.setSummaryOpen(false);
              act.setShortcutsOpen(false);
              act.setRecordingAction(null);
              act.setDecisionViewFor(null);
              act.setRefsEditFor(null);
              act.setCommentEditFor(null);
              act.setCommentTitleEditId(null);
              act.setCommentBodyEditId(null);
              act.setNodeTitleEditId(null);
            }
            return;
          }
          if (act.shortcutsOpen || act.summaryOpen || act.helpOpen) return;
          if (isEditable(ev.target)) return;
          if (act.addMenu) {
            const lf = act.addMenu.linkFrom || null;
            if (ev.key === '1' || ev.key === 'Enter') {
              ev.preventDefault();
              act.addNode('agent', { x: act.addMenu.wx, y: act.addMenu.wy }, lf);
              return;
            }
            if (ev.key === '2') {
              ev.preventDefault();
              act.addNode('lead', { x: act.addMenu.wx, y: act.addMenu.wy }, lf);
              return;
            }
            if (ev.key === '3') {
              ev.preventDefault();
              act.addNode('condition', { x: act.addMenu.wx, y: act.addMenu.wy }, lf);
              return;
            }
            if (ev.key === '4' && !lf) {
              ev.preventDefault();
              act.addComment({ x: act.addMenu.wx, y: act.addMenu.wy }, null);
              return;
            }
          }
          const root = rootElRef.current;
          const activeInRoot = Boolean(root && document.activeElement && root.contains(document.activeElement));
          if (!pointerInsideRoot.current && !activeInRoot) return;
          const sc = shortcutsRef.current || DEFAULT_SHORTCUTS;
          if (matchesShortcut(ev, sc.addNode)) {
            ev.preventDefault();
            act.openAddMenuAtCursor();
            return;
          }
          if (matchesShortcut(ev, sc.addComment)) {
            ev.preventDefault();
            act.addCommentSmart();
            return;
          }
          const allBound = Object.values(sc).map(normalizeShortcut);
          if (matchesShortcut(ev, sc.undo)) {
            ev.preventDefault();
            act.undo();
            return;
          }
          if (matchesShortcut(ev, sc.redo)
            || (normalizeShortcut(sc.redo) === 'Ctrl+Shift+Z' && !allBound.includes('Ctrl+Y') && matchesShortcut(ev, 'Ctrl+Y'))) {
            ev.preventDefault();
            act.redo();
            return;
          }
          if (matchesShortcut(ev, sc.duplicate)) {
            ev.preventDefault();
            act.duplicateSelected();
            return;
          }
          if (matchesShortcut(ev, sc.fitView)) {
            ev.preventDefault();
            act.fitView();
            return;
          }
          if (matchesShortcut(ev, sc.autoLayout)) {
            ev.preventDefault();
            act.autoLayout();
            return;
          }
          if (matchesShortcut(ev, sc.toggleDir)) {
            ev.preventDefault();
            act.toggleDirection();
            return;
          }
          const delHit = matchesShortcut(ev, sc.delete)
            || (normalizeShortcut(sc.delete) === 'Delete' && !allBound.includes('Backspace') && matchesShortcut(ev, 'Backspace'));
          if (delHit) {
            if (selectedIdsRef.current.length) {
              ev.preventDefault();
              act.deleteSelected();
            }
          }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, []);

      // Attach drag listeners once per drag gesture (never churn on marquee/pending pixels)
      // and coalesce pointer moves to one animation frame for 120Hz+/high-DPI mice.
      const dragHandlersRef = useRef({ move: null, up: null });
      useEffect(() => {
        if (!dragging) return undefined;
        let rafId = 0;
        let queuedEv = null;
        const cancelRaf = () => {
          if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
          rafId = 0;
          queuedEv = null;
        };
        const move = (ev) => {
          queuedEv = ev;
          if (typeof requestAnimationFrame !== 'function') {
            const hdl = dragHandlersRef.current.move;
            if (hdl) hdl(ev);
            return;
          }
          if (rafId) return;
          rafId = requestAnimationFrame(() => {
            rafId = 0;
            const latest = queuedEv;
            queuedEv = null;
            const hdl = dragHandlersRef.current.move;
            if (latest && hdl) hdl(latest);
          });
        };
        const up = (ev) => {
          const latest = queuedEv;
          cancelRaf();
          if (latest && dragHandlersRef.current.move) dragHandlersRef.current.move(latest);
          const hdl = dragHandlersRef.current.up;
          if (hdl) hdl(ev);
        };
        const cancelDrag = () => {
          cancelRaf();
          panDrag.current = null;
          nodeDrag.current = null;
          commentDrag.current = null;
          commentResize.current = null;
          rightClickRef.current = null;
          cutRef.current = null;
          cutHits.current = new Set();
          pendingHandledRef.current = false;
          setPanning(false);
          setCutPath([]);
          setCutVictims([]);
          setMarquee(null);
          setPending(null);
          setDragging(false);
        };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
        window.addEventListener('blur', cancelDrag);
        return () => {
          cancelRaf();
          window.removeEventListener('mousemove', move);
          window.removeEventListener('mouseup', up);
          window.removeEventListener('blur', cancelDrag);
        };
      }, [dragging]);

      const onCanvasDown = (e) => {
        if (e.button === 2) {
          e.preventDefault();
          try { window.getSelection().removeAllRanges(); } catch (_sel) { /* ignore */ }
          const start = pointTo(e);
          rightClickRef.current = { clientX: e.clientX, clientY: e.clientY, start, moved: false };
          setDragging(true);
          return;
        }
        if (e.button !== 0) return;
        if (roleEditFor) setRoleEditFor(null);
        if (decisionViewFor) setDecisionViewFor(null);
        if (refsEditFor) setRefsEditFor(null);
        if (commentEditFor) setCommentEditFor(null);
        if (commentTitleEditId) setCommentTitleEditId(null);
        if (commentBodyEditId) setCommentBodyEditId(null);
        if (nodeTitleEditId) setNodeTitleEditId(null);
        if (menuOpen) setMenuOpen(false);
        if (addMenu) setAddMenu(null);
        if (ctxMenu) setCtxMenu(null);
        if (loopEditEdgeId) setLoopEditEdgeId(null);
        if (presetOpen) setPresetOpen(null);
        e.preventDefault();
        try { window.getSelection().removeAllRanges(); } catch (_sel) { /* ignore */ }
        const p = pointTo(e);
        setMarquee({ x1: p.x, y1: p.y, x2: p.x, y2: p.y });
        setDragging(true);
        if (selectedIds.length) setSelectedIds([]);
        setOpenModelFor(null);
      };

      const onCanvasMove = (e) => {
        if (panDrag.current) {
          const stepped = applyPanStep(viewRef.current, panDrag.current, e.clientX, e.clientY);
          panDrag.current = stepped.pan;
          commitView(stepped.view);
          return;
        }
        if (rightClickRef.current && !rightClickRef.current.moved) {
          if (Math.hypot(e.clientX - rightClickRef.current.clientX, e.clientY - rightClickRef.current.clientY) >= 6) {
            rightClickRef.current.moved = true;
            if (cutMode) {
              cutRef.current = rightClickRef.current.start;
              cutHits.current = new Set();
              setCutPath([rightClickRef.current.start]);
              setCutVictims([]);
            }
          }
        }
        if (commentDrag.current) {
          const drag = commentDrag.current;
          if (!drag.moved) {
            if (Math.hypot(e.clientX - drag.startClientX, e.clientY - drag.startClientY) < 4) return;
            pushSnapshot();
            drag.moved = true;
          }
          const p = pointTo(e);
          const dx = p.x - drag.startX;
          const dy = p.y - drag.startY;
          setComments((cs) => cs.map((c) => (c.id === drag.id
            ? { ...c, x: Math.round(drag.origX + dx), y: Math.round(drag.origY + dy) }
            : c)));
          if (drag.moveNodes.length) {
            const byId = new Map(drag.moveNodes.map((o) => [o.id, o]));
            setNodes((ns) => ns.map((n) => {
              const origin = byId.get(n.id);
              return origin ? { ...n, x: origin.x + dx, y: origin.y + dy } : n;
            }));
          }
          return;
        }
        if (commentResize.current) {
          const p = pointTo(e);
          const rs = commentResize.current;
          const dx = p.x - rs.startX;
          const dy = p.y - rs.startY;
          if (!rs.moved && (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5)) {
            pushSnapshot();
            rs.moved = true;
          }
          const nextRect = resizeCommentBox(
            { x: rs.origX, y: rs.origY, w: rs.origW, h: rs.origH },
            rs.dir,
            dx,
            dy,
          );
          setComments((cs) => cs.map((c) => (c.id === rs.id ? { ...c, ...nextRect } : c)));
          return;
        }
        if (nodeDrag.current) {
          const drag = nodeDrag.current;
          // 4px screen-pixel hysteresis so pure clicks on node title enter rename cleanly without jitter.
          if (!drag.moved) {
            if (Math.hypot(e.clientX - drag.startClientX, e.clientY - drag.startClientY) < 4) return;
            pushSnapshot();
            drag.moved = true;
          }
          const p = pointTo(e);
          const dx = p.x - drag.startX;
          const dy = p.y - drag.startY;
          const byId = new Map(drag.origins.map((o) => [o.id, o]));
          setNodes((ns) => ns.map((n) => {
            const origin = byId.get(n.id);
            return origin ? { ...n, x: origin.x + dx, y: origin.y + dy } : n;
          }));
        } else if (cutRef.current) {
          const p = pointTo(e);
          const threshold = 12 / (viewRef.current.k || 1);
          const from = cutRef.current;
          const steps = Math.max(1, Math.ceil(Math.hypot(p.x - from.x, p.y - from.y) / 6));
          const nodeMap = new Map(nodes.map((n) => [n.id, n]));
          for (let step = 1; step <= steps; step += 1) {
            const t = step / steps;
            const canvasSpot = {
              x: from.x + (p.x - from.x) * t + WORLD_PAD,
              y: from.y + (p.y - from.y) * t + WORLD_PAD,
            };
            for (const edge of edges) {
              if (cutHits.current.has(edge.id)) continue;
              const source = nodeMap.get(edge.from);
              const target = nodeMap.get(edge.to);
              if (!source || !target) continue;
              if (distanceToEdge(canvasSpot, source, target, edge, directionRef.current, nodes, edges) <= threshold) {
                cutHits.current.add(edge.id);
              }
            }
          }
          setCutPath((path) => path.concat([{ x: p.x, y: p.y }]).slice(-60));
          setCutVictims(Array.from(cutHits.current));
          cutRef.current = p;
        } else if (marquee) {
          const p = pointTo(e);
          const next = { x1: marquee.x1, y1: marquee.y1, x2: p.x, y2: p.y };
          setMarquee(next);
          // Live preview: highlight what the band currently covers.
          setSelectedIds(hitTest(next));
        } else if (pending) {
          const p = pointTo(e);
          const snap = pending.dir === 'out'
            ? findNearestInputSnap(p, nodesRef.current, pending.fromId, directionRef.current, viewRef.current.k)
            : null;
          setPending((prev) => (prev
            ? {
                ...prev,
                x: p.x,
                y: p.y,
                snapNodeId: snap ? snap.nodeId : '',
                snapX: snap ? snap.x : undefined,
                snapY: snap ? snap.y : undefined,
              }
            : prev));
        }
      };

      const onCanvasUp = (ev) => {
        if (rightClickRef.current) {
          const rc = rightClickRef.current;
          rightClickRef.current = null;
          if (!rc.moved) {
            const wrap = canvasWrapRef.current;
            if (wrap) {
              const wrapRect = wrap.getBoundingClientRect();
              const cx = rc.clientX - wrapRect.left;
              const cy = rc.clientY - wrapRect.top;
              const canvasSpot = { x: rc.start.x + WORLD_PAD, y: rc.start.y + WORLD_PAD };
              const threshold = Math.max(10, 14 / (viewRef.current.k || 1));
              const nodeMap = new Map(nodesRef.current.map((n) => [n.id, n]));
              let hitEdge = null;
              let bestDist = Infinity;
              for (const edge of edgesRef.current) {
                const source = nodeMap.get(edge.from);
                const target = nodeMap.get(edge.to);
                if (!source || !target) continue;
                const dist = distanceToEdge(canvasSpot, source, target, edge, directionRef.current, nodesRef.current, edgesRef.current);
                if (dist <= threshold && dist < bestDist) {
                  bestDist = dist;
                  hitEdge = edge;
                }
              }
              setAddMenu(null);
              setMenuOpen(false);
              setPresetOpen(null);
              setOpenModelFor(null);
              setRoleEditFor(null);
              setDecisionViewFor(null);
              setRefsEditFor(null);
              setLoopEditEdgeId(null);
              if (hitEdge) {
                const pos = clampMenuPos(cx, cy, wrapRect.width, wrapRect.height, 180, 120);
                setCtxMenu({ kind: 'edge', edgeId: hitEdge.id, sx: pos.sx, sy: pos.sy, wx: rc.start.x, wy: rc.start.y });
              } else {
                const pos = clampMenuPos(cx, cy, wrapRect.width, wrapRect.height, 186, 322);
                setCtxMenu({ kind: 'canvas', sx: pos.sx, sy: pos.sy, wx: rc.start.x, wy: rc.start.y });
              }
            }
            setDragging(false);
            return;
          }
        }
        if (cutRef.current) {
          cutRef.current = null;
          setDragging(false);
          const victims = Array.from(cutHits.current);
          const victimIds = new Set(victims);
          cutHits.current = new Set();
          if (victims.length) {
            pushSnapshot();
            const remaining = edgesRef.current.filter((x) => !victimIds.has(x.id));
            const { edges: cleaned, removedCount } = pruneInvalidLoopEdges(nodesRef.current, remaining);
            setEdges(cleaned);
            flash(t('linkCut') + ' ×' + victims.length + (removedCount > 0 ? t('loopPrunedNotice') : ''));
          }
        }
        setCutPath((p) => (p.length ? [] : p));
        setCutVictims((v) => (v.length ? [] : v));
        // Recompute drop coordinates directly from the mouseup event so a fast <16ms flick
        // whose final mousemove was just flushed synchronously never reads stale React state.
        const endPt = (ev && typeof ev.clientX === 'number' && (marquee || pending)) ? pointTo(ev) : null;
        if (marquee) {
          const finalRect = endPt
            ? { x1: marquee.x1, y1: marquee.y1, x2: endPt.x, y2: endPt.y }
            : marquee;
          setSelectedIds(hitTest(finalRect));
          setMarquee(null);
        }
        if (panDrag.current) {
          panDrag.current = null;
          setPanning(false);
        }
        const finishedNodeDrag = nodeDrag.current;
        const finishedCmDrag = commentDrag.current;
        nodeDrag.current = null;
        commentDrag.current = null;
        commentResize.current = null;
        if (finishedNodeDrag && !finishedNodeDrag.moved && finishedNodeDrag.clickTitleId) {
          setNodeTitleEditId(finishedNodeDrag.clickTitleId);
        }
        if (finishedCmDrag && !finishedCmDrag.moved) {
          if (finishedCmDrag.clickAction === 'title') {
            setCommentBodyEditId(null);
            setCommentTitleEditId(finishedCmDrag.id);
          } else if (finishedCmDrag.clickAction === 'body') {
            setCommentTitleEditId(null);
            setCommentBodyEditId(finishedCmDrag.id);
          }
        }
        const handled = pendingHandledRef.current;
        pendingHandledRef.current = false;
        if (!handled && pending && pending.dir === 'out') {
          const px = endPt ? endPt.x : pending.x;
          const py = endPt ? endPt.y : pending.y;
          const snap = findNearestInputSnap({ x: px, y: py }, nodesRef.current, pending.fromId, directionRef.current, viewRef.current.k);
          if (snap) {
            tryAddEdge(pending.fromId, snap.nodeId, pending.type || 'prompt', pending.branch, pending.maxIterations);
          } else {
            const dist = Math.hypot(px - pending.sx, py - pending.sy);
            const wrap = canvasWrapRef.current;
            if (dist >= 16 && wrap) {
              const wrapRect = wrap.getBoundingClientRect();
              const cx = ev && typeof ev.clientX === 'number' ? ev.clientX : (wrapRect.left + wrapRect.width / 2);
              const cy = ev && typeof ev.clientY === 'number' ? ev.clientY : (wrapRect.top + wrapRect.height / 2);
              const sx = Math.max(8, Math.min(wrapRect.width - 176, cx - wrapRect.left));
              const sy = Math.max(8, Math.min(wrapRect.height - 110, cy - wrapRect.top));
              setAddMenu({
                sx,
                sy,
                wx: px,
                wy: py,
                linkFrom: {
                  fromId: pending.fromId,
                  type: pending.type || 'prompt',
                  branch: pending.branch || '',
                  color: pending.color || '#8a8f98',
                  sx: pending.sx,
                  sy: pending.sy,
                  x: px,
                  y: py,
                },
              });
              setMenuOpen(false);
              setPresetOpen(null);
              setOpenModelFor(null);
              setDecisionViewFor(null);
            }
          }
        }
        setPending(null);
        setDragging(false);
      };
      dragHandlersRef.current = { move: onCanvasMove, up: onCanvasUp };

      const savePresetNow = () => {
        const name = presetName.trim();
        if (!name) { flash(t('needName')); return; }
        const latest = loadPresets();
        if (Object.prototype.hasOwnProperty.call(latest, name)) {
          setPresets(latest);
          flash('"' + name + '" ' + t('dupName'));
          return;
        }
        const savedNodes = nodesRef.current.map((n) => ({
          ...n,
          ...(Array.isArray(n.refs) ? { refs: n.refs.slice() } : null),
          ...(Array.isArray(n.branches) ? { branches: n.branches.map((b) => ({ ...b })) } : null),
        }));
        const savedEdges = edgesRef.current.map((e) => ({ ...e }));
        const savedComments = commentsRef.current.map((c) => ({ ...c }));
        const next = {
          ...latest,
          [name]: {
            nodes: savedNodes,
            edges: savedEdges,
            ...(savedComments.length ? { comments: savedComments } : null),
            direction: directionRef.current,
          },
        };
        if (!savePresets(next)) { flash(t('saveFailed')); return; }
        activePresetRef.current = name;
        setPresets(next);
        setPresetName('');
        flash(t('savedPreset') + ': ' + name);
      };

      /** Load a canvas document produced by the model. */
      const applyCanvasDoc = (doc, remoteAt, fromRemote) => {
        if (!doc || !Array.isArray(doc.nodes)) return false;
        const merge = doc.mode === 'merge';
        if (!merge && !doc.nodes.length) return false;
        if (!doc.nodes.every((n) => n && typeof n === 'object' && typeof n.id === 'string' && n.id.trim())) return false;
        if (doc.edges !== undefined && (!Array.isArray(doc.edges)
          || !doc.edges.every((e) => e && typeof e === 'object' && typeof e.from === 'string' && typeof e.to === 'string'))) {
          return false;
        }
        // Pure remote enable/disable toggle (`canvas_preset({ action: "toggle" })`):
        // flip enabled state in place without pushing an undo entry or wiping node run badges.
        const isPureRemoteToggle = merge && fromRemote
          && doc.nodes.length === 0
          && (!Array.isArray(doc.edges) || doc.edges.length === 0)
          && (!Array.isArray(doc.removeNodes) || doc.removeNodes.length === 0)
          && (!Array.isArray(doc.removeEdges) || doc.removeEdges.length === 0)
          && (!Array.isArray(doc.comments) || doc.comments.length === 0)
          && (!Array.isArray(doc.removeComments) || doc.removeComments.length === 0)
          && doc.task === undefined && doc.refs === undefined
          && typeof doc.enabled === 'boolean';
        if (isPureRemoteToggle) {
          applyStamp.current = typeof remoteAt === 'number' ? remoteAt : null;
          setEnabled(doc.enabled);
          lastSync.current = planSig(doc.enabled, nodesRef.current, edgesRef.current);
          setDirty(false);
          return 'toggled';
        }
        const normalizedDoc = merge
          ? doc
          : ensureEntry({ ...doc, nodes: doc.nodes.map((n) => ({ ...n })) });
        pushSnapshot();
        // Only preserve remote timestamp when applying a Host bridge file; local JSON
        // imports/presets must stamp Date.now() so an older workspace file never clobbers them.
        const stamp = fromRemote && typeof remoteAt === 'number' ? remoteAt : null;
        applyStamp.current = stamp;
        if (!merge) {
          activePresetRef.current = typeof normalizedDoc.presetName === 'string' ? normalizedDoc.presetName : '';
        } else if (typeof normalizedDoc.presetName === 'string') {
          activePresetRef.current = normalizedDoc.presetName;
        }
        if (fromRemote) {
          skipDirtyOnce.current = true;
          syncAfterRemoteRef.current = true;
          lastSyncedPresetNameRef.current = activePresetRef.current || '';
          setDirty(false);
        }
        if (typeof normalizedDoc.enabled === 'boolean') {
          setEnabled(normalizedDoc.enabled);
        }
        const hasExplicitDir = !merge && (normalizedDoc.direction === 'tb' || normalizedDoc.direction === 'lr');
        const allHaveCoords = !merge && normalizedDoc.nodes.every((n) => n && typeof n.x === 'number' && typeof n.y === 'number');
        if (hasExplicitDir) {
          directionRef.current = normalizedDoc.direction;
          setDirection(normalizedDoc.direction);
        }
        const removedNodes = new Set(normalizedDoc.removeNodes || []);
        const rawIncomingEdges = Array.isArray(normalizedDoc.edges) ? normalizedDoc.edges : [];
        const existingNodes = nodesRef.current;
        const byId = new Map(existingNodes.map((n) => [n.id, n]));
        const placed = new Map(existingNodes.map((n) => [n.id, { x: n.x, y: n.y }]));
        let addedCount = 0;
        const isTB = directionRef.current === 'tb';
        const incomingNodes = normalizedDoc.nodes.map((n, i) => {
          const prev = byId.get(n.id) || {};
          let x = typeof n.x === 'number' ? n.x : prev.x;
          let y = typeof n.y === 'number' ? n.y : prev.y;
          if (typeof x !== 'number' || typeof y !== 'number') {
            // Place a newly patched node downstream of its first upstream node,
            // respecting the active horizontal (lr) or vertical (tb) flow direction.
            const parentEdge = rawIncomingEdges.find((e) => e && e.to === n.id && placed.has(e.from));
            if (parentEdge) {
              const parentPos = placed.get(parentEdge.from);
              const parentNode = byId.get(parentEdge.from);
              if (isTB) {
                const targetY = parentPos.y + nodeHeight(parentNode) + 68;
                const siblingCount = Array.from(placed.values()).filter((p) => Math.abs(p.y - targetY) < 40).length;
                x = parentPos.x + siblingCount * 292;
                y = targetY;
              } else {
                const siblingCount = Array.from(placed.values()).filter((p) => Math.abs(p.x - (parentPos.x + 300)) < 40).length;
                x = parentPos.x + 300;
                y = parentPos.y + siblingCount * 240;
              }
            } else {
              const leadPos = placed.get('lead') || { x: 40, y: 80 };
              if (isTB) {
                x = merge ? leadPos.x + addedCount * 292 : 40 + i * 292;
                y = merge ? leadPos.y + NODE_H + 68 : 80;
              } else {
                x = merge ? leadPos.x + 300 : 60 + i * 300;
                y = merge ? leadPos.y + (addedCount + 1) * 240 : 80;
              }
            }
            addedCount += 1;
          }
          placed.set(n.id, { x, y });
          if (merge && fromRemote) {
            // Host merge patches deliver complete canonical node fields; explicitly clear
            // optional fields that were deleted by `canvas_patch` while keeping visual state.
            const merged = { ...prev, ...n, x, y };
            if (!('refs' in n)) delete merged.refs;
            if (!('branches' in n)) delete merged.branches;
            if (!('multiMatch' in n)) delete merged.multiMatch;
            return merged;
          }
          return { ...prev, ...n, x, y };
        });
        const relaidOut = !merge && (!allHaveCoords || (isTB && !hasExplicitDir));
        const finalNodes = !merge
          ? (relaidOut ? layoutGraph(incomingNodes, rawIncomingEdges, directionRef.current) : incomingNodes)
          : (() => {
              const touched = new Set(incomingNodes.map((n) => n.id));
              const kept = existingNodes
                .filter((n) => !touched.has(n.id) && !removedNodes.has(n.id))
                .map((n) => {
                  if (n.id !== 'lead') return n;
                  const patch = {};
                  if (typeof doc.task === 'string') patch.task = doc.task;
                  if (Array.isArray(doc.refs)) patch.refs = doc.refs;
                  return Object.keys(patch).length ? { ...n, ...patch } : n;
                });
              return kept.concat(incomingNodes);
            })();
        setNodes(finalNodes);
        setEdges((existing) => {
          const incoming = rawIncomingEdges.map((e, i) => {
            const item = {
              id: e.id || 'e' + i + '-' + Math.random().toString(36).slice(2, 6),
              from: e.from,
              to: e.to,
              type: e.type || 'prompt',
            };
            const b = typeof e.branch === 'string' ? e.branch.trim() : '';
            if (b) item.branch = b;
            if (e.loop === true) {
              item.loop = true;
              item.maxIterations = normalizeMaxIterationsUI(e.maxIterations);
            }
            return item;
          });
          if (!merge) return incoming;
          const rawDrops = Array.isArray(doc.removeEdges) ? doc.removeEdges : [];
          const matchesDrop = (e) => rawDrops.some((r) => r
            && String(r.from) === e.from
            && String(r.to) === e.to
            && (!r.type || r.type === e.type)
            && (!r.branch || r.branch === e.branch));
          const keyOf = (e) => e.from + '>' + e.to + '|' + e.type + '|' + (e.branch || '');
          const incomingByKey = new Map(incoming.map((e) => [keyOf(e), e]));
          const kept = existing
            .filter((e) => !matchesDrop(e) && !removedNodes.has(e.from) && !removedNodes.has(e.to))
            .map((e) => {
              const inc = incomingByKey.get(keyOf(e));
              if (!inc) return e;
              if (inc.loop) return { ...e, loop: true, maxIterations: inc.maxIterations };
              if (e.loop && !inc.loop) {
                const { loop: _l, maxIterations: _m, ...rest } = e;
                return rest;
              }
              return e;
            });
          const seen = new Set(kept.map(keyOf));
          const added = incoming.filter((e) => !removedNodes.has(e.from) && !removedNodes.has(e.to) && !seen.has(keyOf(e)));
          return kept.concat(added);
        });
        setSelectedIds([]);
        const keepRemoteRunBadges = Boolean(
          merge && fromRemote && (doc.preserveRunStatus === true
            || (runStateRef.current && runStateRef.current.status === 'need-lead')),
        );
        if (!keepRemoteRunBadges) snapshotStaleCatalog();
        if (!merge) {
          const nextComments = mergeCommentsForDoc([], normalizedDoc.comments, [], finalNodes, false, relaidOut);
          setComments(nextComments);
          if (fromRemote) {
            lastSyncedCommentsRef.current = JSON.stringify(serializeWireComments(nextComments, finalNodes));
          }
          setCommentEditFor(null);
          setCommentTitleEditId(null);
          setCommentBodyEditId(null);
          setNodeTitleEditId(null);
          setRunsById({});
          setTimeout(() => fitView(finalNodes, nextComments), 0);
        } else if (Array.isArray(normalizedDoc.comments) || Array.isArray(normalizedDoc.removeComments)) {
          const nextComments = mergeCommentsForDoc(
            commentsRef.current,
            normalizedDoc.comments,
            normalizedDoc.removeComments,
            finalNodes,
            true,
            false,
          );
          setComments(nextComments);
          if (fromRemote) {
            lastSyncedCommentsRef.current = JSON.stringify(serializeWireComments(nextComments, finalNodes));
          }
        }
        return true;
      };

      // === SECTION: wc-file-poll — host-written canvas file polling, model catalog, dropdown helpers ===
      // The Host writes generated canvases where the workspace Remote can read
      // them; polling that file is the only Host -> canvas channel available.
      // Pause polling while the window or keepMounted tab is hidden, cache matched
      // path prefixes (6 IPC reads -> 2), and back off while disabled & idle.
      const AUTO_CANVAS = true;
      const pollActiveRef = useRef(false);
      pollActiveRef.current = Boolean(enabled || sessionRunning);
      useEffect(() => {
        if ((enabled || sessionRunning) && pollWakeRef.current) {
          pollWakeRef.current();
        }
      }, [enabled, sessionRunning]);
      useEffect(() => {
        if (!AUTO_CANVAS) return undefined;
        let remote;
        try { remote = hostCtx && hostCtx.remote; } catch (_e) { remote = undefined; }
        let wf = resolveWorkspaceFiles(hostCtx);
        if (!wf) {
          try { wf = remote && remote.workspaceFiles; } catch (_e) { wf = undefined; }
        }
        if (!wf || typeof wf.read !== 'function') { setSyncNote(t('syncOff')); return undefined; }
        if (!sessionId) { setSyncNote(t('syncNoSession')); return undefined; }
        // The Host names the file after the sanitized agent id (session-<uuid>); the
        // pane prop may carry either form, so try them until one hits, then cache it.
        const trimmedSid = String(sessionId).trim();
        const bare = trimmedSid.replace(/^session-/, '');
        const rawCandidates = [trimmedSid, bare ? ('session-' + bare) : '', bare];
        const safeBases = rawCandidates
          .map((c) => sanitizeSessionFileBaseUI(c))
          .filter((v, i, all) => v && all.indexOf(v) === i);
        if (!safeBases.length) { setSyncNote(t('syncNoSession')); return undefined; }
        const paths = safeBases.map((b) => '.dsh/canvas/' + b + '.json');
        const runPaths = safeBases.map((b) => '.dsh/canvas/' + b + '.run.json');
        setRunState(null);
        setDecisionViewFor(null);
        let alive = true;
        let busy = false;
        let timer = null;
        let lastText = '';
        let lastRunText = '';
        let lastCanvasStatSig = '';
        let lastRunStatSig = '';
        let cachedCanvasPath = '';
        let cachedRunPath = '';
        let canStat = typeof wf.stat === 'function';

        const isPaneVisible = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
          if (isDockElementHidden(canvasWrapRef.current)) return false;
          return true;
        };

        // Source-verified DSH 0.2.2-rc.5 `WorkspaceFileStat`: `{ absolutePath, version, bytes? }`.
        // `version` is an opaque freshness token ("never parsed") suitable for exact equality checks.
        const statFingerprint = (val) => {
          if (!val || typeof val !== 'object') return '';
          if (typeof val.version === 'string' && val.version) return val.version;
          return '';
        };

        const readFirstMatch = async (candidates, cached, prevStatSig, onErr) => {
          const order = cached ? [cached, ...candidates.filter((p) => p !== cached)] : candidates;
          let lastErr = null;
          for (const p of order) {
            let nextStatSig = '';
            if (canStat) {
              try {
                const stRes = await wf.stat(sessionId, p, new AbortController().signal);
                if (!alive) return { text: '', hit: cached, statSig: prevStatSig, unchanged: false };
                if (stRes && stRes.ok === false) {
                  const code = stRes.error && stRes.error.code;
                  if (code === 'workspace-file/not-found' || code === 'workspace-file/not-regular-file') {
                    continue;
                  }
                  // Unexpected stat error (e.g. older host / permission / transient): fall back to `read`.
                } else {
                  const stVal = stRes && stRes.value !== undefined ? stRes.value : stRes;
                  nextStatSig = statFingerprint(stVal);
                  if (nextStatSig && p === cached && nextStatSig === prevStatSig) {
                    return { text: '', hit: p, statSig: nextStatSig, unchanged: true };
                  }
                }
              } catch (_statErr) {
                // Disable stat optimization if the host rejects/throws on `stat` and fall back to `read`.
                canStat = false;
              }
            }
            try {
              const res = await wf.read(sessionId, p, {}, new AbortController().signal);
              if (!alive) return { text: '', hit: cached, statSig: prevStatSig, unchanged: false };
              if (res && res.ok === false) {
                const code = res.error && res.error.code;
                if (code !== 'workspace-file/not-found' && res.error) lastErr = res.error;
                continue;
              }
              const payload = res && res.value !== undefined ? res.value : res;
              const read = payload && (typeof payload.text === 'string' ? payload.text : '');
              if (read) return { text: read, hit: p, statSig: nextStatSig, unchanged: false };
            } catch (err) {
              lastErr = err;
            }
          }
          if (lastErr && onErr) onErr(lastErr);
          return { text: '', hit: cached, statSig: prevStatSig, unchanged: false };
        };

        const schedule = (visibleHint) => {
          if (!alive) return;
          if (timer) clearTimeout(timer);
          const visible = visibleHint !== undefined ? visibleHint : isPaneVisible();
          const delay = (visible && pollActiveRef.current) ? 1500 : 4000;
          timer = setTimeout(tick, delay);
        };

        const tick = async () => {
          if (!alive) return;
          if (!isPaneVisible()) {
            schedule(false);
            return;
          }
          if (busy) {
            schedule(true);
            return;
          }
          busy = true;
          try {
            try {
              const { text, hit, statSig, unchanged } = await readFirstMatch(paths, cachedCanvasPath, lastCanvasStatSig, (err) => {
                setSyncNote(t('syncReadFail') + String((err && err.message) || err).slice(0, 80));
              });
              if (!alive) return;
              if (hit) {
                cachedCanvasPath = hit;
                if (!cachedRunPath) {
                  const pairedRun = hit.replace(/\.json$/, '.run.json');
                  if (runPaths.includes(pairedRun)) cachedRunPath = pairedRun;
                }
              }
              if (!unchanged && text && text !== lastText) {
                const doc = JSON.parse(text);
                lastText = text;
                if (statSig) lastCanvasStatSig = statSig;
                const canvas = doc && doc.canvas;
                // A canvas the user has edited more recently wins over an old file;
                // also check `lastLocalEditAtRef` so unflushed debounced edits are never clobbered.
                let staleLocal = false;
                try {
                  const raw = window.localStorage.getItem(storageKey(sessionId));
                  const local = raw ? JSON.parse(raw) : null;
                  const effectiveLocalAt = Math.max(
                    (local && typeof local.at === 'number') ? local.at : 0,
                    lastLocalEditAtRef.current || 0,
                  );
                  if (effectiveLocalAt > 0 && typeof doc.at === 'number' && effectiveLocalAt >= doc.at) {
                    staleLocal = true;
                  }
                } catch (_e) { /* ignore */ }
                if (!staleLocal) {
                  const valid = canvas && Array.isArray(canvas.nodes)
                    && (canvas.mode === 'merge' || canvas.nodes.length > 0)
                    && canvas.nodes.every((n) => n && typeof n.id === 'string');
                  const applied = valid ? applyCanvasDoc(canvas, doc.at, true) : false;
                  if (applied) {
                    flash(applied === 'toggled'
                      ? (canvas.enabled ? t('enabled') : t('disabled'))
                      : (canvas.presetName ? (t('loadedPreset') + ': ' + canvas.presetName) : t('generated')));
                    setSyncNote(t('syncApplied'));
                    setTimeout(() => setSyncNote(''), 4000);
                  }
                  else setSyncNote(t('syncBadFile'));
                }
              } else if (!unchanged && text && text === lastText && statSig) {
                lastCanvasStatSig = statSig;
              }
            } catch (_e) { /* file absent or not readable yet */ }
            try {
              const { text: runText, hit: runHit, statSig: runStatSig, unchanged: runUnchanged } = await readFirstMatch(runPaths, cachedRunPath, lastRunStatSig);
              if (!alive) return;
              if (runHit) {
                cachedRunPath = runHit;
                if (!cachedCanvasPath) {
                  const pairedCanvas = runHit.replace(/\.run\.json$/, '.json');
                  if (paths.includes(pairedCanvas)) cachedCanvasPath = pairedCanvas;
                }
              }
              if (!runUnchanged && runText && runText !== lastRunText) {
                const parsed = JSON.parse(runText);
                lastRunText = runText;
                if (runStatSig) lastRunStatSig = runStatSig;
                if (parsed && typeof parsed === 'object') {
                  // Keep authoritative `status: 'idle'` in `runState` (never erase to `null`),
                  // and stale historical subagent badges when transitioning out of an active/paused run.
                  const prevSt = runStateRef.current && typeof runStateRef.current.status === 'string'
                    ? runStateRef.current.status
                    : '';
                  if (parsed.status === 'idle' && prevSt && prevSt !== 'idle') {
                    snapshotStaleCatalog();
                    setDecisionViewFor(null);
                  }
                  setRunState(parsed);
                }
              } else if (!runUnchanged && runText && runText === lastRunText && runStatSig) {
                lastRunStatSig = runStatSig;
              }
            } catch (_e) { /* run state file absent or not readable yet */ }
          } finally {
            busy = false;
            schedule();
          }
        };

        const wake = () => {
          if (!alive || !isPaneVisible()) return;
          if (timer) { clearTimeout(timer); timer = null; }
          tick();
        };
        pollWakeRef.current = wake;
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', wake);
        }
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('focus', wake);
        }
        let io = null;
        if (typeof IntersectionObserver === 'function' && canvasWrapRef.current) {
          try {
            io = new IntersectionObserver((entries) => {
              if (entries && entries.some((e) => e.isIntersecting)) wake();
            });
            io.observe(canvasWrapRef.current);
          } catch (_e) { io = null; }
        }
        // Watch `[data-dockkit-content]` aria-hidden/inert so expanding a collapsed right
        // sidebar wakes polling on frame 0 instead of waiting for CSS slide transition.
        let mo = null;
        if (typeof MutationObserver === 'function' && canvasWrapRef.current && typeof canvasWrapRef.current.closest === 'function') {
          try {
            const dockHost = canvasWrapRef.current.closest('[data-dockkit-content]');
            if (dockHost) {
              mo = new MutationObserver(() => {
                if (isPaneVisible()) wake();
              });
              mo.observe(dockHost, { attributes: true, attributeFilter: ['aria-hidden', 'inert'] });
            }
          } catch (_e) { mo = null; }
        }
        tick();
        return () => {
          alive = false;
          if (pollWakeRef.current === wake) pollWakeRef.current = null;
          if (timer) clearTimeout(timer);
          if (io) try { io.disconnect(); } catch (_e) { /* ignore */ }
          if (mo) try { mo.disconnect(); } catch (_e) { /* ignore */ }
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', wake);
          }
          if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('focus', wake);
          }
        };
      }, [sessionId]);

      const importFromClipboard = () => {
        const finish = (text) => {
          if (!text || typeof text !== 'string') { flash(t('importNone')); return; }
          if (text.length > 2 * 1024 * 1024) { flash(t('importBad')); return; }
          const doc = extractCanvasJsonFromText(text);
          if (!doc) { flash(t('importBad')); return; }
          const payload = doc && (doc.canvas || doc);
          if (!payload || !applyCanvasDoc(payload)) { flash(t('importBad')); return; }
          if (enabled) setTimeout(() => pushPlan(true), 0);
          flash(t('importOk') + payload.nodes.length);
        };
        try {
          if (navigator.clipboard && navigator.clipboard.readText) {
            navigator.clipboard.readText().then(finish, () => flash(t('importNone')));
            return;
          }
        } catch (_e) { /* fall through */ }
        flash(t('importNone'));
      };

      const applyPreset = (name) => {
        const latest = loadPresets();
        const preset = latest[name] || presets[name];
        if (!preset || !Array.isArray(preset.nodes) || !Array.isArray(preset.edges)
          || !preset.nodes.every((n) => n && typeof n === 'object' && typeof n.id === 'string' && n.id.trim())
          || !preset.edges.every((e) => e && typeof e === 'object' && typeof e.from === 'string' && typeof e.to === 'string')) {
          flash(t('invalidPreset'));
          return;
        }
        const clonedNodes = ensureEntry({
          nodes: preset.nodes.map((n) => ({
            ...n,
            ...(Array.isArray(n.refs) ? { refs: n.refs.slice() } : null),
            ...(Array.isArray(n.branches) ? { branches: n.branches.map((b) => ({ ...b })) } : null),
          })),
        }).nodes;
        const clonedEdges = preset.edges.map((e) => ({ ...e }));
        const clonedComments = normalizeCommentsUI(preset.comments);
        pushSnapshot();
        activePresetRef.current = name;
        if (preset.direction === 'tb' || preset.direction === 'lr') {
          directionRef.current = preset.direction;
          setDirection(preset.direction);
        }
        if (enabled) {
          skipDirtyOnce.current = true;
          pushPlan(true, clonedNodes, clonedEdges, undefined, clonedComments, { forceResetRun: true });
        }
        setNodes(clonedNodes);
        setEdges(clonedEdges);
        setComments(clonedComments);
        setCommentEditFor(null);
        setCommentTitleEditId(null);
        setCommentBodyEditId(null);
        setNodeTitleEditId(null);
        setSelectedIds([]);
        snapshotStaleCatalog();
        setRunsById({});
        setPresetOpen(null);
        setTimeout(() => fitView(clonedNodes, clonedComments), 0);
        flash(t('loadedPreset') + ': ' + name);
      };

      const applyTemplate = (tpl) => {
        if (!tpl || !Array.isArray(tpl.nodes) || !Array.isArray(tpl.edges)) return;
        const clonedNodes = tpl.nodes.map((n) => ({ ...n }));
        const clonedEdges = tpl.edges.map((e) => ({ ...e }));
        pushSnapshot();
        activePresetRef.current = tpl.name || tpl.id || '';
        if (enabled) {
          skipDirtyOnce.current = true;
          pushPlan(true, clonedNodes, clonedEdges, undefined, [], { forceResetRun: true });
        }
        setNodes(clonedNodes);
        setEdges(clonedEdges);
        setComments([]);
        setCommentEditFor(null);
        setCommentTitleEditId(null);
        setCommentBodyEditId(null);
        setNodeTitleEditId(null);
        setSelectedIds([]);
        snapshotStaleCatalog();
        setRunsById({});
        setPresetOpen(null);
        setTimeout(() => fitView(clonedNodes, []), 0);
        flash(t('loadedPreset') + ': ' + tpl.name);
      };

      const deletePreset = (name) => {
        const latest = loadPresets();
        const next = { ...latest };
        delete next[name];
        savePresets(next);
        setPresets(next);
        flash(t('deletedPreset') + ': ' + name);
      };

      const toggleEnabled = () => {
        const next = !enabled;
        setEnabled(next);
        setDirty(false);
        pushPlan(next);
      };

      const modelValue = (node) => (node.provider ? node.provider + '::' : '') + (node.model || '');
      const modelEntry = (node) => {
        if (!node || !node.model) return undefined;
        if (node.provider) {
          const exact = models.find((m) => m.provider === node.provider && m.model === node.model);
          if (exact) return exact;
        }
        return models.find((m) => m.model === node.model);
      };
      const modelLabel = (node) => {
        const hit = modelEntry(node);
        return hit ? (hit.modelName || hit.model) : (node.model || t('pickModel'));
      };
      // Reasoning ids are adapter-declared per model; '' means "use the model default".
      const reasoningOptions = (node) => {
        const hit = modelEntry(node);
        const ids = ((hit && hit.efforts) || []).map((e) => e.id);
        return ['', ...(ids.length ? ids : REASONING_FALLBACK)];
      };

      const scopeToggle = (node) => {
        const wide = (node.preset || 'standard') !== 'minimal';
        return h('button', {
          style: wide ? S.toggleSwitchOn : S.toggleSwitch,
          type: 'button',
          title: t('tipPreset'),
          onMouseDown: (e) => e.stopPropagation(),
          onClick: () => updateNode(node.id, { preset: wide ? 'minimal' : 'standard' }),
        }, wide ? t('scopeStandard') : t('scopeMinimal'));
      };
      const fallbackControl = (node) => {
        const key = 'f:' + node.id;
        const isOpen = openModelFor === key;
        const current = node.fallbackModel;
        const shown = current
          ? ((node.fallbackProvider && models.find((m) => m.provider === node.fallbackProvider && m.model === current))
            || models.find((m) => m.model === current))
          : undefined;
        const rows = [];
        rows.push(h('div', {
          key: 'none',
          style: current ? S.menuRow : { ...S.menuRow, background: C.hover, color: C.accent },
          onClick: () => { updateNode(node.id, { fallbackModel: '', fallbackProvider: '' }); setOpenModelFor(null); },
        }, t('none')));
        let lastProvider = null;
        for (const m of models) {
          if (m.provider !== lastProvider) {
            rows.push(h('div', { key: 'h-' + m.provider, style: S.menuHead }, m.providerName || m.provider));
            lastProvider = m.provider;
          }
          const picked = shown ? (m.provider === shown.provider && m.model === shown.model) : (m.model === current);
          rows.push(h('div', {
            key: m.provider + '::' + m.model,
            style: picked ? { ...S.menuRow, background: C.hover, color: C.accent } : S.menuRow,
            onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
            onMouseLeave: (e) => { e.currentTarget.style.background = picked ? C.hover : 'transparent'; },
            onClick: () => { updateNode(node.id, { fallbackModel: m.model, fallbackProvider: m.provider }); setOpenModelFor(null); },
          }, m.modelName || m.model));
        }
        if (models.length === 1) {
          rows.push(h('div', { key: 'single-hint', style: S.presetEmpty }, t('singleModelHint')));
        }
      return h('div', { ref: isOpen ? dropdownRef : undefined, style: { position: 'relative', flex: '1 1 auto', minWidth: 0 } },
          h('button', {
            style: S.selectBtn,
            type: 'button',
            title: t('tipFallback'),
            onMouseDown: (e) => e.stopPropagation(),
            onClick: () => setOpenModelFor(isOpen ? null : key),
          },
            h('span', { style: S.selectText }, shown ? (shown.modelName || shown.model) : t('none')),
            h('span', { style: S.caret }, '▾'),
          ),
          isOpen && h('div', { style: S.menu, onMouseDown: (e) => e.stopPropagation() }, rows),
        );
      };
      const memoryToggle = (node) => {
        const runInfo = runsById[node.id];
        const history = (runInfo && Array.isArray(runInfo.history)) ? runInfo.history : [];
        const isOn = Boolean(node.keepSession);
        const key = 'm:' + node.id;
        const isOpen = isOn && openModelFor === key;
        const pickedItem = node.memoryChildId
          ? history.find((item) => item.childId === node.memoryChildId)
          : undefined;
        const pickLabel = !node.memoryChildId
          ? t('memLatest')
          : (pickedItem ? ('#' + pickedItem.index) : String(node.memoryChildId).slice(-6));
        const toggleBtn = h('button', {
          style: isOn ? S.toggleSwitchOn : S.toggleSwitch,
          type: 'button',
          title: t('tipMemory'),
          onMouseDown: (e) => e.stopPropagation(),
          onClick: () => {
            if (isOn && openModelFor === key) setOpenModelFor(null);
            updateNode(node.id, { keepSession: !isOn });
          },
        }, isOn ? t('on') : t('off'));
        const rows = [
          h('div', {
            key: 'latest',
            style: !node.memoryChildId ? { ...S.menuRow, background: C.hover, color: C.accent } : S.menuRow,
            onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
            onMouseLeave: (e) => { e.currentTarget.style.background = !node.memoryChildId ? C.hover : 'transparent'; },
            onClick: () => { updateNode(node.id, { memoryChildId: '' }); setOpenModelFor(null); },
          }, t('memLatestOpt')),
          ...history.map((item) => {
            const selectedRow = node.memoryChildId === item.childId;
      return h('div', {
              key: item.childId,
              style: selectedRow ? { ...S.menuRow, background: C.hover, color: C.accent } : S.menuRow,
              title: item.childId,
              onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
              onMouseLeave: (e) => { e.currentTarget.style.background = selectedRow ? C.hover : 'transparent'; },
              onClick: () => { updateNode(node.id, { memoryChildId: item.childId }); setOpenModelFor(null); },
            }, t('memRunOpt').replace('{n}', String(item.index)) + ' (' + String(item.childId).slice(-5) + ')');
          }),
          !history.length && h('div', { key: 'mem-empty', style: S.presetEmpty }, t('memEmpty')),
        ];
      return h('div', { style: { display: 'flex', alignItems: 'center', gap: '4px', flex: '1 1 auto', minWidth: 0 } },
          toggleBtn,
          h('div', { ref: isOpen ? dropdownRef : undefined, style: { position: 'relative', flex: '0 0 64px', width: '64px' } },
            h('button', {
              style: isOn
                ? { ...S.selectBtn, borderColor: C.accent }
                : { ...S.selectBtn, borderColor: C.border, color: C.dim, opacity: 0.55, cursor: 'not-allowed' },
              type: 'button',
              disabled: !isOn,
              title: t('tipMemoryPick'),
              onMouseDown: (e) => e.stopPropagation(),
              onClick: () => { if (isOn) setOpenModelFor(isOpen ? null : key); },
            },
              h('span', { style: S.selectText }, pickLabel),
              h('span', { style: S.caret }, '▾'),
            ),
            isOpen && h('div', {
              style: { ...S.menu, left: 'auto', right: 0, minWidth: '150px' },
              onMouseDown: (e) => e.stopPropagation(),
            }, rows),
          ),
        );
      };

      const reasoningControl = (node) => {
        const key = 'r:' + node.id;
        const isOpen = openModelFor === key;
        const entry = modelEntry(node);
        const labelOf = (id) => {
          if (!id) return t('defaultEffort');
          const found = entry && entry.efforts ? entry.efforts.find((e) => e.id === id) : undefined;
          return (found && (found.name || found.id)) || id;
        };
        const rows = reasoningOptions(node).map((id, i) => h('div', {
          key: 'r' + i,
          style: node.reasoning === id ? { ...S.menuRow, background: C.hover, color: C.accent } : S.menuRow,
          onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
          onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
          onClick: () => { updateNode(node.id, { reasoning: id }); setOpenModelFor(null); },
        }, labelOf(id)));
      return h('div', { ref: isOpen ? dropdownRef : undefined, style: { position: 'relative', flex: '1 1 auto', minWidth: 0 } },
          h('button', {
            style: S.selectBtn,
            type: 'button',
            title: t('tipModel'),
            onMouseDown: (e) => e.stopPropagation(),
            onClick: () => setOpenModelFor(isOpen ? null : key),
          },
            h('span', { style: S.selectText }, labelOf(node.reasoning)),
            h('span', { style: S.caret }, '▾'),
          ),
          isOpen && h('div', { style: S.menu, onMouseDown: (e) => e.stopPropagation() }, rows),
        );
      };

      const modelControl = (node) => {
        if (!models.length) {
          if (modelsLoading) {
            return h('button', {
              type: 'button',
              disabled: true,
              style: { ...S.selectBtn, color: C.dim, cursor: 'default' },
              onMouseDown: (e) => e.stopPropagation(),
            },
              h('span', { style: S.selectText }, node.model || t('loadingModels')),
              h('span', { style: S.caret }, '▾'),
            );
          }
          return h('input', {
            style: S.input,
            value: node.model || '',
            placeholder: 'model id',
            onMouseDown: (e) => e.stopPropagation(),
            onChange: (e) => updateNode(node.id, { model: e.target.value }),
          });
        }
        const current = modelValue(node);
        const matched = modelEntry(node);
        const isOpen = openModelFor === node.id;
        const rows = [];
        let lastProvider = null;
        for (const m of models) {
          if (m.provider !== lastProvider) {
            rows.push(h('div', { key: 'h-' + m.provider, style: S.menuHead }, m.providerName || m.provider));
            lastProvider = m.provider;
          }
          const selectedRow = matched
            ? (m.provider === matched.provider && m.model === matched.model)
            : (m.provider + '::' + m.model === current);
          rows.push(h('div', {
            key: m.provider + '::' + m.model,
            style: selectedRow ? { ...S.menuRow, background: C.hover, color: C.accent } : S.menuRow,
            onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
            onMouseLeave: (e) => { e.currentTarget.style.background = selectedRow ? C.hover : 'transparent'; },
            onClick: () => {
              const supported = Array.isArray(m.efforts) && m.efforts.length
                ? m.efforts.some((ef) => ef && ef.id === node.reasoning)
                : false;
              const patch = { provider: m.provider, model: m.model };
              if (node.reasoning && !supported) patch.reasoning = '';
              updateNode(node.id, patch);
              setOpenModelFor(null);
            },
          }, m.modelName || m.model));
        }
      return h('div', { ref: isOpen ? dropdownRef : undefined, style: { position: 'relative', flex: '1 1 auto', minWidth: 0 } },
          h('button', {
            style: S.selectBtn,
            type: 'button',
            onMouseDown: (e) => e.stopPropagation(),
            onClick: () => setOpenModelFor(isOpen ? null : node.id),
          },
            h('span', { style: S.selectText }, modelLabel(node)),
            h('span', { style: S.caret }, '▾'),
          ),
          isOpen && h('div', {
            style: S.menu,
            onMouseDown: (e) => e.stopPropagation(),
          }, rows),
        );
      };

      const fxName = (level) => (level === 'minimal' ? t('fxMinimal') : (level === 'vivid' ? t('fxVivid') : t('fxStandard')));
      const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
      // === SECTION: wc-derived-state — classification cache, lead/run status derivation, timing ===
      // Cache classification independently of geometry; other graph metadata still
      // refreshes on node edits while pan/zoom and status polls reuse both caches.
      const activityKey = canvasActivityKey(nodes, edges);
      const activity = useMemo(() => classifyCanvasNodes(nodes, edges), [activityKey]);
      const graphMeta = useMemo(() => {
        const nodeById = new Map(nodes.map((n) => [n.id, n]));
        const inColorByNode = new Map();
        const inCountByNode = new Map();
        const inPriority = (e) => (e.loop ? 0.5 : (e.type === 'session-ref' ? 3 : (e.type === 'structured' ? 2 : (e.branch ? 1.5 : 1))));
        const inPrioByNode = new Map();
        const connectedOut = new Set();
        for (const e of edges) {
          const type = e.type || 'prompt';
          const b = typeof e.branch === 'string' ? e.branch.trim() : '';
          connectedOut.add(e.from + '|' + (b ? 'branch:' + b : type));
          inCountByNode.set(e.to, (inCountByNode.get(e.to) || 0) + 1);
          const prio = inPriority(e);
          if (!inPrioByNode.has(e.to) || prio >= inPrioByNode.get(e.to)) {
            inPrioByNode.set(e.to, prio);
            inColorByNode.set(e.to, edgeColorFor(nodeById.get(e.from), e));
          }
        }
        return {
          nodeById,
          inColorByNode,
          inCountByNode,
          connectedOut,
          reachableIds: activity.reachable,
          soloLeadIds: activity.soloLeads,
          deadEndIds: activity.deadEnds,
          noOutgoingIds: activity.noOutgoing,
          loopGroups: loopGroupsForUI(nodes, edges),
        };
      }, [nodes, edges, activity]);
      const { nodeById, inColorByNode, inCountByNode, connectedOut, reachableIds, soloLeadIds, deadEndIds, noOutgoingIds, loopGroups } = graphMeta;

      // Lead nodes are never spawned, so their status is derived via `deriveLeadStatuses`,
      // honoring authoritative backend `runState.status` (`halted` / `done` / `need-lead`).
      const { leadReadyIds, leadDoneIds } = deriveLeadStatuses({
        enabled,
        nodes,
        edges,
        statusById,
        sessionRunning,
        runState,
        reachableIds,
      });
      const activeWaitingLead = runState
        ? (runState.waitingLead || null)
        : (leadReadyIds.size > 0 ? { id: Array.from(leadReadyIds)[0] } : null);
      const decisionsById = (enabled && runState && runState.decisions && typeof runState.decisions === 'object')
        ? runState.decisions
        : {};
      const prunedSet = new Set(enabled && runState && Array.isArray(runState.pruned) ? runState.pruned : []);
      const stoppedByUserIds = new Set(
        enabled && runState && runState.summary && Array.isArray(runState.summary.nodes)
          ? runState.summary.nodes
            .filter((sn) => {
              if (!sn || !sn.id) return false;
              const isStoppedRow = sn.status === 'stopped'
                || (sn.status === 'failed' && typeof sn.reason === 'string' && sn.reason.startsWith('stopped-by-user'));
              if (!isStoppedRow) return false;
              const liveRun = runsById[sn.id];
              if (sn.childId && liveRun && liveRun.childId && liveRun.childId !== sn.childId) return false;
              if ((runState.status === 'done' || runState.status === 'halted') && statusById[sn.id] === 'running') return false;
              return true;
            })
            .map((sn) => sn.id)
          : [],
      );
      const runningNodesCount = enabled
        ? Object.entries(statusById).filter(([id, s]) => s === 'running' && !stoppedByUserIds.has(id)).length
        : 0;
      const stopBtn = stopButtonState({
        enabled,
        sessionRunning,
        runningNodesCount,
        waitingLead: activeWaitingLead,
        triggering: runTriggering,
        stopping,
        lang,
      });
      const blockedEdgeSet = new Set(enabled && runState && Array.isArray(runState.blockedEdges) ? runState.blockedEdges : []);
      const loopCountsMap = (enabled && runState && runState.loopCounts && typeof runState.loopCounts === 'object')
        ? runState.loopCounts
        : {};
      const nodeAttemptsMap = (enabled && runState && runState.nodeAttempts && typeof runState.nodeAttempts === 'object')
        ? runState.nodeAttempts
        : {};
      // Client-side fallback wall-clock tracking in case an older backend `.run.json` omits `summary.startedAt`.
      // Never synthesize startedAt from `runState.at` (which is the write/finish timestamp of `.run.json`).
      (() => {
        const curSt = runState && typeof runState.status === 'string' ? runState.status : '';
        const curAt = runState && typeof runState.at === 'number' ? runState.at : null;
        const tr = clientRunTimingRef.current;
        if (!curSt || curSt === 'idle') {
          tr.startedAt = null;
          tr.endedAt = null;
          tr.runAt = null;
          tr.prevStatus = curSt;
        } else if (curSt === 'running' && tr.prevStatus !== 'running' && tr.prevStatus !== 'need-lead') {
          tr.startedAt = (runState && runState.summary && typeof runState.summary.startedAt === 'number')
            ? runState.summary.startedAt
            : Date.now();
          tr.endedAt = null;
          tr.runAt = curAt;
          tr.prevStatus = curSt;
        } else if (curSt === 'done' || curSt === 'halted') {
          if (tr.prevStatus === 'running' || tr.prevStatus === 'need-lead') {
            if (tr.startedAt !== null) {
              tr.endedAt = (runState && runState.summary && typeof runState.summary.endedAt === 'number')
                ? runState.summary.endedAt
                : Date.now();
              tr.runAt = curAt;
            }
          } else if (curAt !== null && tr.runAt !== null && curAt !== tr.runAt) {
            // A fresh terminal `.run.json` arrived without observing a `running` poll in between:
            // drop any prior run's client clock rather than mixing two different runs.
            tr.startedAt = null;
            tr.endedAt = null;
            tr.runAt = curAt;
          }
          tr.prevStatus = curSt;
        } else {
          tr.prevStatus = curSt;
        }
      })();
      const runSummary = buildRunSummaryView({
        runState,
        nodes,
        runsById,
        now: summaryNow,
        fallbackTiming: clientRunTimingRef.current,
      });
      const edgeKeyForState = edgeKeyUI;
      const loopPillItems = [];

      const edgeEls = edges.map((edge) => {
        const from = nodeById.get(edge.from);
        const to = nodeById.get(edge.to);
        if (!from || !to) return null;
        const isLoop = edge.loop === true;
        const loopInfo = isLoop ? loopGroups.byEdge.get(edge.id || (edge.from + '->' + edge.to)) : null;
        const color = isLoop ? ((loopInfo && loopInfo.color) || '#f0883e') : edgeColorFor(from, edge);
        const loopArc = isLoop ? loopEdgeArc(from, to, edge, direction, nodes, edges) : null;
        const d = loopArc ? loopArc.path : edgePath(from, to, edge, direction, nodes, edges);
        const highlighted = cutVictims.includes(edge.id);
        const isPrunedEdge = !highlighted && (blockedEdgeSet.has(edgeKeyForState(edge)) || prunedSet.has(edge.from) || prunedSet.has(edge.to));
        if (loopArc) {
          const live = loopCountsMap[edge.id] || loopCountsMap[edgeKeyForState(edge)] || null;
          loopPillItems.push({
            edge,
            color,
            midX: loopArc.midX,
            midY: loopArc.midY,
            maxIterations: normalizeMaxIterationsUI(edge.maxIterations),
            live,
            dimmed: isPrunedEdge,
          });
        }
        const hasSel = selectedSet.size > 0;
        const linkedToSel = hasSel && (selectedSet.has(edge.from) || selectedSet.has(edge.to));
        const toRunning = enabled && statusById[edge.to] === 'running' && !stoppedByUserIds.has(edge.to);
        const fromReady = edge.from === 'lead'
          || from.kind === 'lead'
          || statusById[edge.from] === 'done'
          || statusById[edge.from] === 'failed';
        const isFlowing = enabled && !highlighted && !isPrunedEdge && (
          (toRunning && fromReady)
          || (leadReadyIds.has(edge.to) && (statusById[edge.from] === 'done' || statusById[edge.from] === 'failed'))
        );
        const fromSettled = edge.from === 'lead'
          || statusById[edge.from] === 'done'
          || statusById[edge.from] === 'failed'
          || leadDoneIds.has(edge.from);
        const toSettled = statusById[edge.to] === 'done'
          || statusById[edge.to] === 'running'
          || statusById[edge.to] === 'failed'
          || leadReadyIds.has(edge.to)
          || leadDoneIds.has(edge.to);
        const isCompletedLink = enabled && !highlighted && !isPrunedEdge && fromSettled && toSettled;
        const dimmed = isPrunedEdge || (hasSel && !linkedToSel && !highlighted && !isFlowing);
        const strokeColor = highlighted ? '#e5534b' : color;
        const baseWidth = highlighted ? 3 : (linkedToSel || isFlowing || isLoop ? 2.4 : 2);
        const baseOpacity = isPrunedEdge ? 0.22 : (dimmed ? 0.26 : (isFlowing || linkedToSel || isLoop ? 0.96 : (isCompletedLink ? 0.92 : 0.78)));
        const useGlow = fxLevel === 'vivid' && !dimmed;
        const showDashFlow = isFlowing && fxLevel !== 'minimal';
        const showBead = isFlowing && fxLevel === 'vivid';
        // Arrowhead on loop entry point so the retry direction is unmistakable
        let loopArrow = null;
        if (loopArc && loopArc.points.length >= 2) {
          const endPt = loopArc.points[loopArc.points.length - 1];
          const prevPt = loopArc.points[loopArc.points.length - 2];
          const ang = Math.atan2(endPt.y - prevPt.y, endPt.x - prevPt.x);
          const sz = 7;
          const ax1 = endPt.x - sz * Math.cos(ang - 0.5);
          const ay1 = endPt.y - sz * Math.sin(ang - 0.5);
          const ax2 = endPt.x - sz * Math.cos(ang + 0.5);
          const ay2 = endPt.y - sz * Math.sin(ang + 0.5);
          loopArrow = endPt.x.toFixed(1) + ',' + endPt.y.toFixed(1) + ' ' + ax1.toFixed(1) + ',' + ay1.toFixed(1) + ' ' + ax2.toFixed(1) + ',' + ay2.toFixed(1);
        }

        return h('g', { key: edge.id, style: { pointerEvents: 'none' } },
          // Vector halo layers instead of an SVG objectBoundingBox <filter>, which
          // Chromium clips to 0px height on strictly horizontal links (from.y === to.y).
          useGlow && h('path', {
            d,
            stroke: strokeColor,
            strokeWidth: baseWidth + 7,
            strokeOpacity: showDashFlow ? 0.1 : 0.16,
            strokeLinecap: 'round',
            fill: 'none',
          }),
          useGlow && h('path', {
            d,
            stroke: strokeColor,
            strokeWidth: baseWidth + 3.2,
            strokeOpacity: showDashFlow ? 0.18 : 0.3,
            strokeLinecap: 'round',
            fill: 'none',
          }),
          h('path', {
            d,
            stroke: strokeColor,
            strokeWidth: baseWidth,
            strokeOpacity: showDashFlow ? 0.35 : baseOpacity,
            strokeDasharray: isLoop ? '6 4' : (isPrunedEdge ? '4 4' : undefined),
            fill: 'none',
          }),
          loopArrow && h('polygon', {
            points: loopArrow,
            fill: strokeColor,
            fillOpacity: baseOpacity,
          }),
          showDashFlow && fxLevel === 'vivid' && h('path', {
            d,
            className: 'dsh-wc-edge-flow',
            stroke: color,
            strokeWidth: 6.4,
            strokeOpacity: 0.28,
            strokeLinecap: 'round',
            fill: 'none',
          }),
          showDashFlow && h('path', {
            d,
            className: 'dsh-wc-edge-flow',
            stroke: color,
            strokeWidth: fxLevel === 'vivid' ? 2.8 : 2.4,
            strokeLinecap: 'round',
            fill: 'none',
          }),
          showBead && h('g', null,
            h('circle', { r: 6.5, fill: color, fillOpacity: 0.28 }),
            h('circle', { r: 3.3, fill: color }),
            h('animateMotion', {
              dur: '1.25s',
              repeatCount: 'indefinite',
              path: d,
            }),
          ),
        );
      });

      const renderBand = (node) => {
        const isEntry = node.id === 'lead';
        const isTB = direction === 'tb';
        const inColor = inColorByNode.get(node.id) || null;
        const inCount = inCountByNode.get(node.id) || 0;
        const inText = inCount > 1 ? 'in ×' + inCount : 'in';
        const bandH = nodeHeight(node) - SOCKET_BAND_TOP;
        const isSnapTarget = Boolean(pending && pending.dir === 'out' && pending.snapNodeId === node.id);
        const snapColor = isSnapTarget ? (pending.color || C.accent) : null;
        const unifiedInSocket = !isEntry && h('div', {
          style: {
            ...S.socket,
            top: isTB ? (-SOCKET_BAND_TOP - PORT / 2) : ((ROW_H - PORT) / 2),
            left: isTB ? (NODE_W / 2 - PORT / 2) : (-PORT / 2),
            borderColor: snapColor || inColor || C.border,
            background: snapColor || inColor || C.elevated,
            transform: isSnapTarget ? 'scale(1.18)' : undefined,
            transition: 'transform 100ms ease, box-shadow 100ms ease',
            boxShadow: isSnapTarget
              ? ('0 0 0 2px ' + snapColor + '33')
              : (inColor
                ? (fxLevel === 'vivid' ? '0 0 6px ' + inColor : '0 0 0 2px ' + C.elevated)
                : '0 0 0 3px transparent'),
          },
          title: t('tipSocketOut'),
          onMouseDown: (e) => onInputDown(e, node.id),
          onMouseUp: (e) => onInputUp(e, node.id),
        });
        if (node.kind === 'condition') {
          const branches = conditionBranchesForUI(node, lang);
          const condDec = decisionsById[node.id] || null;
          const matchedBranchIds = condDec && Array.isArray(condDec.branches) ? new Set(condDec.branches) : null;
          const onLeft = isTB && node.tbSide === 'left';
      return h('div', { style: S.band },
            unifiedInSocket,
            !isTB && h('span', { style: { ...S.rowLabel, position: 'absolute', left: '12px', top: '3px', pointerEvents: 'none' } }, inText),
            branches.map((b) => {
              const outLinked = connectedOut.has(node.id + '|branch:' + b.id);
              const isMatchedBranch = Boolean(matchedBranchIds && matchedBranchIds.has(b.id));
              const isUnmatchedBranch = Boolean(matchedBranchIds && !matchedBranchIds.has(b.id));
              const outTip = !b.custom
                ? (b.id === 'true' ? t('tipCondTrue') : t('tipCondFalse'))
                : t('tipBranchOut');
              const editKey = 'branch:' + node.id + ':' + b.id;
      return h('div', {
                key: b.id,
                style: {
                  ...S.condBranchRow,
                  justifyContent: onLeft ? 'flex-start' : 'flex-end',
                  opacity: isUnmatchedBranch ? 0.48 : 1,
                },
              },
                h('div', {
                  style: {
                    display: 'flex',
                    alignItems: 'center',
                    marginLeft: onLeft ? '10px' : 0,
                    marginRight: onLeft ? 0 : '10px',
                    gap: '2px',
                  },
                  onMouseDown: (e) => e.stopPropagation(),
                },
                  h('input', {
                    style: {
                      ...S.condBranchInput,
                      textAlign: onLeft ? 'left' : 'right',
                      borderColor: isMatchedBranch ? b.color : C.border,
                      ...(onLeft ? { borderLeft: '2px solid ' + b.color } : { borderRight: '2px solid ' + b.color }),
                    },
                    value: b.label,
                    placeholder: t('branchPh'),
                    onFocus: () => setSelectedIds([node.id]),
                    onChange: (e) => renameConditionBranch(node, b.id, e.target.value),
                  }),
                  h('button', {
                    type: 'button',
                    style: { ...S.condBranchExpand, marginRight: 0 },
                    title: t('tipExpandBranch'),
                    onMouseEnter: (e) => { e.currentTarget.style.color = C.text; e.currentTarget.style.borderColor = b.color; },
                    onMouseLeave: (e) => { e.currentTarget.style.color = C.dim; e.currentTarget.style.borderColor = C.border; },
                    onClick: () => setRoleEditFor(roleEditFor === editKey ? null : editKey),
                  }, '⤢'),
                  branches.length > 2 && h('button', {
                    type: 'button',
                    style: { ...S.condBranchDel, marginLeft: 0 },
                    title: t('delBranchTip'),
                    onMouseEnter: (e) => { e.currentTarget.style.color = '#e5534b'; },
                    onMouseLeave: (e) => { e.currentTarget.style.color = C.dim; },
                    onClick: () => removeConditionBranch(node, b.id),
                  }, '×'),
                ),
                roleEditFor === editKey && h('div', {
                  style: { ...S.rolePopover, top: '-8px' },
                  onMouseDown: (e) => e.stopPropagation(),
                },
                  h('div', {
                    style: { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px', fontSize: '10px', color: C.dim },
                  },
                    h('span', { style: { width: '7px', height: '7px', borderRadius: '50%', background: b.color, flex: '0 0 auto' } }),
                    h('span', null, t('branchEditTitle')),
                  ),
                  h('textarea', {
                    style: S.roleArea,
                    value: b.label,
                    placeholder: t('branchPh'),
                    autoFocus: true,
                    onChange: (e) => renameConditionBranch(node, b.id, e.target.value),
                  }),
                ),
                h('div', {
                  style: {
                    ...S.socket,
                    top: (COND_ROW_H - PORT) / 2,
                    ...(onLeft ? { left: -PORT / 2 } : { right: -PORT / 2 }),
                    borderColor: b.color,
                    background: outLinked ? b.color : C.elevated,
                    boxShadow: outLinked
                      ? (fxLevel === 'vivid' ? '0 0 6px ' + b.color : '0 0 0 2px ' + C.elevated)
                      : '0 0 0 3px transparent',
                  },
                  title: outTip,
                  onMouseDown: (e) => onOutputDown(e, node.id, 'prompt', b.id),
                  onMouseUp: (e) => onOutputUp(e, node.id, 'prompt', b.id),
                }),
              );
            }),
          );
        }
        if (isTB) {
          return h('div', { style: S.band },
            unifiedInSocket,
            SOCKET_TYPES.map((sock) => {
              const outLinked = connectedOut.has(node.id + '|' + sock.id);
              const sx = outputSocketX(node, sock.id);
              return h(React.Fragment, { key: sock.id },
                h('span', {
                  style: {
                    ...S.rowLabel,
                    position: 'absolute',
                    left: sx + 'px',
                    top: (bandH - 23) + 'px',
                    transform: 'translateX(-50%)',
                    pointerEvents: 'none',
                    whiteSpace: 'nowrap',
                  },
                }, sock.label),
                h('div', {
                  style: {
                    ...S.socket,
                    top: bandH - PORT / 2,
                    left: sx - PORT / 2,
                    borderColor: sock.color,
                    background: outLinked ? sock.color : C.elevated,
                    boxShadow: outLinked
                      ? (fxLevel === 'vivid' ? '0 0 6px ' + sock.color : '0 0 0 2px ' + C.elevated)
                      : '0 0 0 3px transparent',
                  },
                  title: t('tipSocketIn'),
                  onMouseDown: (e) => onOutputDown(e, node.id, sock.id),
                  onMouseUp: (e) => onOutputUp(e, node.id, sock.id),
                }),
              );
            }),
          );
        }
        return h('div', { style: S.band },
          unifiedInSocket,
          !isEntry && h('span', { style: { ...S.rowLabel, position: 'absolute', left: '12px', top: '3px', pointerEvents: 'none' } }, inText),
          SOCKET_TYPES.map((sock) => {
            const outLinked = connectedOut.has(node.id + '|' + sock.id);
      return h('div', { key: sock.id, style: S.row },
              h('span', { style: { ...S.rowLabel, position: 'absolute', right: '12px' } }, sock.label),
              h('div', {
                style: {
                  ...S.socket,
                  right: -PORT / 2,
                  borderColor: sock.color,
                  background: outLinked ? sock.color : C.elevated,
                  boxShadow: outLinked
                    ? (fxLevel === 'vivid' ? '0 0 6px ' + sock.color : '0 0 0 2px ' + C.elevated)
                    : '0 0 0 3px transparent',
                },
                title: t('tipSocketIn'),
                onMouseDown: (e) => onOutputDown(e, node.id, sock.id),
                onMouseUp: (e) => onOutputUp(e, node.id, sock.id),
              }),
            );
          }),
        );
      };

      // === SECTION: wc-render-world — canvas world sizing and node/edge rendering prep ===
      // The canvas grows with its nodes and comments so links/notes past the original size are
      // still painted instead of being clipped by the SVG viewport.
      const contentW = Math.max(CONTENT_W, WORLD_PAD + Math.max(0, ...nodes.map((n) => n.x + NODE_W), ...comments.map((c) => c.x + c.w)) + 400);
      const contentH = Math.max(CONTENT_H, WORLD_PAD + Math.max(0, ...nodes.map((n) => n.y + nodeHeight(n)), ...comments.map((c) => c.y + c.h)) + 400);

      const hitTest = (m) => {
        const left = Math.min(m.x1, m.x2);
        const right = Math.max(m.x1, m.x2);
        const top = Math.min(m.y1, m.y2);
        const bottom = Math.max(m.y1, m.y2);
        return nodes
          .filter((n) => n.x + NODE_W >= left && n.x <= right && n.y + nodeHeight(n) >= top && n.y <= bottom)
          .map((n) => n.id);
      };

      /** Compact "+ 参考" trigger docked cleanly in the top-right of every node header bar. */
      const refsControlBtn = (node) => {
        const count = normalizeRefsUI(node.refs).length;
        const isOpen = refsEditFor === node.id;
        return h('button', {
          type: 'button',
          style: {
            ...(count > 0 || isOpen ? S.condModeBtnOn : S.condAddBtn),
            position: 'absolute',
            top: '9px',
            right: '10px',
            zIndex: 7,
            whiteSpace: 'nowrap',
            flex: '0 0 auto',
          },
          title: t('tipRefs'),
          onMouseDown: (e) => e.stopPropagation(),
          onClick: (e) => {
            e.stopPropagation();
            setRoleEditFor(null);
            setRefsEditFor(isOpen ? null : node.id);
          },
        }, count > 0 ? (t('refsBtn') + '×' + count) : ('+ ' + t('refsBtn')));
      };

      const refsPopoverEl = (node) => {
        if (refsEditFor !== node.id) return null;
        const list = Array.isArray(node.refs) ? node.refs : [];
        const isGlobal = node.id === 'lead';
        return h('div', {
          style: S.refsPopover,
          onMouseDown: (e) => e.stopPropagation(),
        },
          h('div', {
            style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px', fontSize: '10px', fontWeight: 600, color: C.dim },
          },
            h('span', null, (isGlobal ? t('refsTitleGlobal') : t('refsTitleNode')) + ' (' + list.length + '/16)'),
            h('button', {
              type: 'button',
              style: { background: 'transparent', border: 'none', color: C.dim, cursor: 'pointer', fontSize: '12px', padding: '0 2px' },
              onClick: () => setRefsEditFor(null),
            }, '×'),
          ),
          list.length === 0
            ? h('div', { style: { fontSize: '10px', color: C.dim, marginBottom: '6px', lineHeight: '1.4' } }, t('refsEmpty'))
            : h('div', { style: { maxHeight: '168px', overflowY: 'auto', marginBottom: '4px' } },
                list.map((val, idx) => h('div', { key: 'ref-' + idx, style: S.refsRow },
                  h('input', {
                    style: S.refsInput,
                    value: typeof val === 'string' ? val : '',
                    placeholder: t('refsPh'),
                    autoFocus: idx === list.length - 1 && val === '',
                    onKeyDown: (e) => {
                      if ((e.nativeEvent && e.nativeEvent.isComposing) || e.keyCode === 229) return;
                      if (e.key === 'Enter' && list.length < 16) {
                        e.preventDefault();
                        addNodeRef(node);
                      }
                    },
                    onChange: (e) => updateNodeRef(node, idx, e.target.value),
                  }),
                  h('button', {
                    type: 'button',
                    style: S.condBranchDel,
                    title: t('delRefTip'),
                    onMouseEnter: (e) => { e.currentTarget.style.color = '#e5534b'; },
                    onMouseLeave: (e) => { e.currentTarget.style.color = C.dim; },
                    onClick: () => removeNodeRef(node, idx),
                  }, '×'),
                )),
              ),
          list.length < 16 && h('button', {
            type: 'button',
            style: { ...S.btn, width: '100%', padding: '3px 8px', fontSize: '10px', textAlign: 'center' },
            onClick: () => addNodeRef(node),
          }, t('refsAdd')),
        );
      };

      return h('div', {
        ref: rootElRef,
        style: S.root,
        onMouseEnter: () => { pointerInsideRoot.current = true; },
        onMouseLeave: () => { pointerInsideRoot.current = false; },
      },
        h('div', { style: S.toolbar },
          h('button', { style: S.btn, onClick: () => addNode('agent'), type: 'button' }, t('addAgent')),
          h('button', { style: S.btn, onClick: () => addNode('lead'), type: 'button' }, t('addLead')),
          h('button', { style: S.btn, onClick: () => addNode('condition'), type: 'button' }, t('addCond')),
          h('span', { style: S.toolSep }),
          (() => {
            const canUndo = historyRef.current.length > 0;
            const canRedo = redoRef.current.length > 0;
            const undoHint = shortcuts.undo ? (' (' + shortcuts.undo + ')') : '';
            const redoHint = shortcuts.redo ? (' (' + shortcuts.redo + ')') : '';
            return h(React.Fragment, null,
              h('button', {
                style: {
                  ...S.btn,
                  padding: '4px 6px',
                  opacity: canUndo ? 1 : 0.42,
                  cursor: canUndo ? 'pointer' : 'default',
                },
                disabled: !canUndo,
                onClick: undo,
                type: 'button',
                title: t('tipUndo') + undoHint,
              }, '↶'),
              h('button', {
                style: {
                  ...S.btn,
                  padding: '4px 6px',
                  opacity: canRedo ? 1 : 0.42,
                  cursor: canRedo ? 'pointer' : 'default',
                },
                disabled: !canRedo,
                onClick: redo,
                type: 'button',
                title: t('tipRedo') + redoHint,
              }, '↷'),
            );
          })(),
          h('span', { style: S.toolSep }),
          h('button', {
            style: enabled && dirty ? S.btnDirty : S.btn,
            onClick: () => pushPlan(enabled),
            type: 'button',
            title: t('tipSync'),
          }, t('sync')),
          h('button', {
            style: S.btn,
            onClick: toggleDirection,
            type: 'button',
            title: t('tipDir'),
          }, direction === 'tb' ? t('dirTB') : t('dirLR')),
          syncNote ? h('span', { style: S.syncNote, title: syncNote }, syncNote) : null,
          h('div', { style: S.presetBar },
            (() => {
              const names = Object.keys(presets);
              return h('button', {
                style: S.btn,
                onClick: (e) => {
                  const next = presetOpen === 'menu' ? null : 'menu';
                  if (next) {
                    refreshPresets();
                    setPresetSearch('');
                    setMenuOpen(false);
                    setCtxMenu(null);
                    setLoopEditEdgeId(null);
                    setOpenModelFor(null);
                    const rootRect = rootElRef.current && rootElRef.current.getBoundingClientRect();
                    const btnRect = e.currentTarget && e.currentTarget.getBoundingClientRect();
                    setPresetAlign(dropdownAlign(btnRect, rootRect, 272));
                  }
                  setPresetOpen(next);
                },
                type: 'button',
                title: t('tipPresets'),
              }, t('presets') + (names.length ? ' (' + names.length + ')' : ''));
            })(),
            presetOpen === 'menu' && (() => {
              const names = Object.keys(presets);
              const templates = builtinTemplates(lang, direction);
              const showSearch = names.length >= 4;
              const activeQuery = showSearch ? presetSearch : '';
              const hasSearch = Boolean(activeQuery.trim());
              const { matchedNames, matchedTemplates } = filterPresetEntries(names, presets, templates, activeQuery);
              const showTemplates = hasSearch || !starterCollapsed;
              return h('div', {
                style: {
                  ...S.presetMenu,
                  left: presetAlign === 'left' ? 0 : 'auto',
                  right: presetAlign === 'left' ? 'auto' : 0,
                },
                onMouseDown: (e) => e.stopPropagation(),
              },
                h('div', { style: S.presetSaveBox },
                  h('div', { style: S.presetSaveTitle }, t('presetSaveTitle')),
                  h('div', { style: S.presetSaveRow },
                    h('input', {
                      style: S.presetInput,
                      value: presetName,
                      placeholder: t('presetNamePh'),
                      onMouseDown: (e) => e.stopPropagation(),
                      onChange: (e) => setPresetName(e.target.value),
                      onKeyDown: (e) => {
                        if ((e.nativeEvent && e.nativeEvent.isComposing) || e.keyCode === 229) return;
                        if (e.key === 'Enter') savePresetNow();
                      },
                    }),
                    h('button', {
                      style: { ...S.btn, padding: '4px 8px', fontSize: '11px' },
                      onClick: savePresetNow,
                      type: 'button',
                      title: t('tipSave'),
                    }, t('save')),
                  ),
                ),
                h('div', {
                  style: { ...S.presetRow, color: C.accent, fontWeight: 500, borderBottom: '1px solid ' + C.border, marginBottom: '4px', paddingBottom: '6px', borderRadius: '4px 4px 0 0' },
                  onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                  onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                  onClick: () => clearCanvas(),
                }, h('span', { style: S.presetRowText }, t('newBlankCanvas'))),
                showSearch && h('div', { style: { display: 'flex', alignItems: 'center', gap: '4px', padding: '2px 4px 6px' } },
                  h('input', {
                    style: { ...S.presetInput, fontSize: '11px', padding: '3px 6px' },
                    value: presetSearch,
                    placeholder: t('presetSearchPh'),
                    onMouseDown: (e) => e.stopPropagation(),
                    onChange: (e) => setPresetSearch(e.target.value),
                  }),
                  hasSearch && h('button', {
                    type: 'button',
                    style: { ...S.presetDel, opacity: 0.75, padding: '0 4px' },
                    onClick: () => setPresetSearch(''),
                  }, '×'),
                ),
                h('div', { style: S.menuHead },
                  t('myPresets') + (names.length ? ' (' + matchedNames.length + (hasSearch ? '/' + names.length : '') + ')' : ''),
                ),
                matchedNames.length
                  ? matchedNames.map((name) => {
                      const pItem = presets[name];
                      const pDir = pItem && (pItem.direction === 'tb' || pItem.direction === 'lr') ? pItem.direction : '';
                      return h('div', {
                        key: name,
                        style: S.presetRow,
                        onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                        onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                      },
                        h('span', { style: S.presetRowText, onClick: () => applyPreset(name) }, name),
                        pDir && h('span', {
                          style: {
                            flex: '0 0 auto', fontSize: '9px', lineHeight: '13px',
                            padding: '0 4px', borderRadius: '3px',
                            border: '1px solid ' + C.border, color: C.dim,
                          },
                          title: pDir === 'tb' ? t('dirTB') : t('dirLR'),
                        }, pDir === 'tb' ? t('presetDirTB') : t('presetDirLR')),
                        h('button', { style: S.presetDel, type: 'button', title: t('del'), onClick: () => deletePreset(name) }, '×'),
                      );
                    })
                  : h('div', { style: S.presetEmpty }, hasSearch ? t('presetNoMatch') : t('presetEmpty')),
                h('div', {
                  style: { ...S.menuHead, display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: hasSearch ? 'default' : 'pointer', userSelect: 'none' },
                  title: hasSearch ? undefined : t('starterToggleTip'),
                  onClick: () => {
                    if (hasSearch) return;
                    const nextCollapsed = !starterCollapsed;
                    setStarterCollapsed(nextCollapsed);
                    saveStarterCollapsed(nextCollapsed);
                  },
                },
                  h('span', null, t('builtinTemplates') + ' (' + matchedTemplates.length + ')'),
                  h('span', { style: S.caret }, '▾'),
                ),
                showTemplates && (matchedTemplates.length
                  ? matchedTemplates.map((tpl) => h('div', {
                      key: tpl.id,
                      style: S.presetRow,
                      onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                      onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                      onClick: () => applyTemplate(tpl),
                    }, h('span', { style: S.presetRowText, title: tpl.name }, tpl.name)))
                  : h('div', { style: S.presetEmpty }, t('presetNoMatch'))),
              );
            })(),
            h('div', { style: S.moreBar },
              h('button', {
                style: S.btn,
                type: 'button',
                title: t('tipMore'),
                onMouseDown: (e) => e.stopPropagation(),
                onClick: (e) => {
                  const next = !menuOpen;
                  if (next) {
                    setPresetOpen(null);
                    setCtxMenu(null);
                    setLoopEditEdgeId(null);
                    setOpenModelFor(null);
                    const rootRect = rootElRef.current && rootElRef.current.getBoundingClientRect();
                    const btnRect = e.currentTarget && e.currentTarget.getBoundingClientRect();
                    setMenuAlign(dropdownAlign(btnRect, rootRect, 238));
                  }
                  setMenuOpen(next);
                },
              }, '⋯'),
              menuOpen && h('div', {
                style: {
                  ...S.moreMenu,
                  left: menuAlign === 'left' ? 0 : 'auto',
                  right: menuAlign === 'left' ? 'auto' : 0,
                },
                onMouseDown: (e) => e.stopPropagation(),
              },
                h('div', {
                  style: S.moreRow,
                  title: t('tipUndo'),
                  onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                  onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                  onClick: () => { setMenuOpen(false); undo(); },
                }, t('undo')),
                h('div', {
                  style: S.moreRow,
                  title: t('tipRedo'),
                  onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                  onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                  onClick: () => { setMenuOpen(false); redo(); },
                }, t('redo')),
                h('div', {
                  style: S.moreRow,
                  title: t('tipLocate'),
                  onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                  onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                  onClick: () => { setMenuOpen(false); fitView(); },
                }, t('locate')),
                h('div', { style: S.ctxDivider }),
                h('div', {
                  style: S.moreRow,
                  onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                  onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                  onClick: () => { setMenuOpen(false); importFromClipboard(); },
                }, t('importBtn')),
                h('div', {
                  style: S.moreRow,
                  onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                  onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                  onClick: () => { setMenuOpen(false); exportToClipboard(); },
                }, t('exportBtn')),
                h('div', {
                  style: S.moreRow,
                  onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                  onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                  onClick: () => { setMenuOpen(false); autoLayout(); },
                }, t('autoLayoutBtn')),
                h('div', {
                  style: { ...S.moreRow, color: '#e5534b' },
                  onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                  onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                  onClick: () => { clearCanvas(); },
                }, t('clearCanvasBtn')),
                h('div', { style: S.ctxDivider }),
                h('div', {
                  style: S.moreRow,
                  onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                  onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                  onClick: () => {
                    const next = nextEffectLevel(fxLevel);
                    setFxLevel(next);
                    saveEffectLevel(next);
                    flash(t('fxLabel') + t('sep') + fxName(next));
                  },
                }, t('fxLabel') + t('sep') + fxName(fxLevel)),
                h('div', {
                  style: { ...S.moreRow, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' },
                  title: t('tipMaxParallel'),
                  onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                  onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                  onClick: () => {
                    const next = nextMaxParallel(maxParallel);
                    setMaxParallel(next);
                    maxParallelRef.current = next;
                    saveMaxParallel(next);
                    if (enabled) pushPlan(true, undefined, undefined, next);
                    else flash(t('maxParallelLabel') + t('sep') + next);
                  },
                },
                  h('span', null, t('maxParallelLabel') + t('sep') + maxParallel),
                  h('span', {
                    title: t('tipMaxParallel'),
                    style: {
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      width: '14px', height: '14px', borderRadius: '50%',
                      border: '1px solid ' + (maxParallel > 4 ? '#d29922' : C.dim),
                      color: maxParallel > 4 ? '#d29922' : C.dim,
                      fontSize: '10px', fontWeight: 700, lineHeight: '12px', flex: '0 0 auto',
                    },
                  }, '!'),
                ),
                h('div', {
                  style: S.moreRow,
                  onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                  onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                  onClick: () => {
                    const next = !cutMode;
                    setCutMode(next);
                    saveCutMode(next);
                  },
                }, t('cutLinks') + t('sep') + (cutMode ? t('on') : t('off'))),
                h('div', {
                  style: S.moreRow,
                  onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                  onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                  onClick: () => { toggleLang(); },
                }, t('ctxLangToggle') + t('sep') + (langPref === 'zh' ? '中文' : (langPref === 'en' ? 'EN' : t('langAuto') + ' (' + (lang === 'zh' ? '中文' : 'EN') + ')'))),
                h('div', {
                  style: S.moreRow,
                  onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                  onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                  onClick: () => { setMenuOpen(false); setSummaryNow(Date.now()); setSummaryOpen(true); },
                }, t('runSummaryMenu')),
                h('div', {
                  style: S.moreRow,
                  onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                  onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                  onClick: () => { setMenuOpen(false); setRecordingAction(null); setShortcutsOpen(true); },
                }, t('shortcutsMenu')),
                h('div', {
                  style: S.moreRow,
                  onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                  onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                  onClick: () => { setMenuOpen(false); setHelpOpen(true); },
                }, t('help')),
              ),
            ),
          ),
        ),
        helpOpen && h('div', {
          style: S.helpOverlay,
          onMouseDown: (e) => { e.stopPropagation(); if (e.target === e.currentTarget) setHelpOpen(false); },
        },
          h('div', { style: S.helpCard },
            h('div', { style: S.helpHead },
              h('span', { style: S.helpTitle }, t('helpTitle')),
              h('button', { style: S.btn, type: 'button', onClick: () => setHelpOpen(false) }, t('close')),
            ),
            h('div', { style: S.helpTabs },
              [
                ['start', '🚀 ' + t('helpTabStart')],
                ['nodes', '🔗 ' + t('helpTabNodes')],
                ['tips', '⌨ ' + t('helpTabTips')],
              ].map(([id, label]) => h('button', {
                key: id,
                type: 'button',
                style: helpTab === id ? { ...S.helpTab, ...S.helpTabActive } : S.helpTab,
                onClick: () => setHelpTab(id),
              }, label)),
            ),
            helpTab === 'start' && h('div', { style: S.helpBody },
              [
                ['1', t('helpStep1Title'), t('helpStep1Desc')],
                ['2', t('helpStep2Title'), t('helpStep2Desc')],
                ['3', t('helpStep3Title'), t('helpStep3Desc')],
              ].map(([num, title, desc]) => h('div', { key: num, style: S.helpStepCard },
                h('div', { style: { fontWeight: 600, color: C.text, marginBottom: '3px' } }, num + '. ' + title),
                h('div', null, desc),
              )),
              h('div', { style: S.helpCallout }, '💡 ' + t('helpAiTip')),
            ),
            helpTab === 'nodes' && h('div', { style: S.helpBody },
              h('div', { style: S.helpSecTitle }, t('helpNodesSec')),
              [
                ['#3fb950', t('kindAgent'), t('helpNodeAgent')],
                ['#2f81f7', 'Lead', t('helpNodeLead')],
                ['#d29922', t('kindCondition'), t('helpNodeCond')],
              ].map(([dot, name, desc]) => h('div', { key: name, style: S.helpRow },
                h('span', { style: { width: '8px', height: '8px', borderRadius: '999px', background: dot, flex: '0 0 auto', marginTop: '4px' } }),
                h('div', { style: { flex: '1 1 auto', minWidth: 0 } },
                  h('b', { style: { color: C.text } }, name + t('sep')),
                  desc,
                ),
              )),
              h('div', { style: { ...S.helpSecTitle, marginTop: '4px' } }, t('helpLinksSec')),
              [
                ['#8b949e', t('helpLinkPrompt')],
                ['#2f81f7', t('helpLinkStruct')],
                ['#a371f7', t('helpLinkSession')],
              ].map(([dot, desc]) => h('div', { key: desc, style: S.helpRow },
                h('span', { style: { width: '8px', height: '8px', borderRadius: '999px', background: dot, flex: '0 0 auto', marginTop: '4px' } }),
                h('span', null, desc),
              )),
            ),
            helpTab === 'tips' && h('div', { style: S.helpBody },
              [
                ['Shift+A', t('helpTipAdd')],
                [t('helpTipSelectKey'), t('helpTipSelect')],
                ['Shift+D / Del', t('helpTipDupDel')],
                ['C', t('helpTipComment')],
                [t('helpTipCutKey'), t('helpTipCut')],
                ['Space', t('helpTipPan')],
                ['Ctrl+Z', t('helpTipUndo')],
                [t('helpTipInspectKey'), t('helpTipInspect')],
              ].map(([k, desc]) => h('div', { key: k, style: S.helpRow },
                h('span', { style: { ...S.shortcutKeyBtn, minWidth: '88px', padding: '2px 7px', fontSize: '11.5px', cursor: 'default' } }, k),
                h('span', { style: { flex: '1 1 auto', minWidth: 0 } }, desc),
              )),
              h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: '2px' } },
                h('button', {
                  type: 'button',
                  style: S.btn,
                  onClick: () => { setHelpOpen(false); setRecordingAction(null); setShortcutsOpen(true); },
                }, t('helpOpenShortcuts')),
              ),
            ),
          ),
        ),
        summaryOpen && (() => {
          const stVisual = (st) => {
            if (st === 'done') return { icon: '✓', color: '#3fb950', label: t('runStDone') };
            if (st === 'reused') return { icon: '⚡', color: '#3fb950', label: t('runSummaryReused') };
            if (st === 'running') return { icon: '●', color: '#2f81f7', label: t('runStRunning') };
            if (st === 'waiting' || st === 'need-lead') return { icon: '⏸', color: '#2f81f7', label: t('runStWaiting') };
            if (st === 'halted') return { icon: '⏹', color: '#e5534b', label: t('runStHalted') };
            if (st === 'stopped') return { icon: '⏹', color: C.dim, label: t('stStopped') };
            if (st === 'failed') return { icon: '✕', color: '#e5534b', label: t('runStFailed') };
            if (st === 'empty') return { icon: '⚠', color: '#d29922', label: t('runStEmpty') };
            if (st === 'pruned') return { icon: '↷', color: C.dim, label: t('runStPruned') };
            return { icon: '○', color: C.dim, label: t('runStPending') };
          };
          const topSt = runSummary.hasData ? stVisual(runSummary.status) : null;
          return h('div', {
            style: S.helpOverlay,
            onMouseDown: (e) => { e.stopPropagation(); if (e.target === e.currentTarget) setSummaryOpen(false); },
          },
            h('div', { style: { ...S.helpCard, maxWidth: '460px', display: 'flex', flexDirection: 'column', maxHeight: '82%', overflow: 'hidden' } },
              h('div', { style: { ...S.helpHead, flex: '0 0 auto' } },
                h('span', { style: { ...S.helpTitle, display: 'inline-flex', alignItems: 'center', gap: '6px', minWidth: 0 } },
                  h('span', null, t('runSummaryTitle')),
                  topSt && h('span', {
                    style: {
                      fontSize: '10px', fontWeight: 600, padding: '1px 6px', borderRadius: '999px',
                      color: topSt.color, border: '1px solid ' + topSt.color,
                      whiteSpace: 'nowrap',
                    },
                  }, topSt.icon + ' ' + topSt.label),
                ),
                runSummary.hasData && h('button', {
                  style: S.btn,
                  type: 'button',
                  onClick: () => copyRunSummary(runSummary),
                }, t('runSummaryCopy')),
                h('button', {
                  style: S.btn,
                  type: 'button',
                  onClick: () => setSummaryOpen(false),
                }, t('close')),
              ),
              !runSummary.hasData
                ? h('div', { style: { padding: '18px 8px', textAlign: 'center', color: C.dim, fontSize: '12px' } }, t('runSummaryEmpty'))
                : h(React.Fragment, null,
                    h('div', { style: S.summaryKpiRow },
                      h('div', { style: S.summaryKpi },
                        h('span', { style: { fontSize: '10px', color: C.dim } }, t('runSummaryElapsed')),
                        h('span', { style: { fontSize: '13px', fontWeight: 600, color: C.text, fontVariantNumeric: 'tabular-nums' } }, formatDurationMs(runSummary.elapsedMs)),
                      ),
                      h('div', { style: S.summaryKpi },
                        h('span', { style: { fontSize: '10px', color: C.dim } }, t('runSummaryDone')),
                        h('span', { style: { fontSize: '13px', fontWeight: 600, color: runSummary.failedCount ? '#e5534b' : '#3fb950', fontVariantNumeric: 'tabular-nums' } },
                          runSummary.doneCount + '/' + runSummary.totalCount),
                      ),
                      h('div', { style: S.summaryKpi },
                        h('span', { style: { fontSize: '10px', color: C.dim } }, t('runSummaryLoops')),
                        h('span', { style: { fontSize: '13px', fontWeight: 600, color: runSummary.totalLoops ? '#d29922' : C.text, fontVariantNumeric: 'tabular-nums' } }, String(runSummary.totalLoops)),
                      ),
                      h('div', { style: S.summaryKpi },
                        h('span', { style: { fontSize: '10px', color: C.dim } }, t('runSummaryParallel')),
                        h('span', { style: { fontSize: '13px', fontWeight: 600, color: C.text, fontVariantNumeric: 'tabular-nums' } }, '×' + (runSummary.maxParallel || maxParallel)),
                      ),
                    ),
                    h('div', { style: { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px', paddingRight: '2px' } },
                    runSummary.haltedReason && h('div', {
                      style: {
                        flex: '0 0 auto', padding: '6px 8px', borderRadius: '6px', fontSize: '11px', lineHeight: '1.45',
                        color: '#e5534b', background: 'rgba(229,83,75,0.12)', border: '1px solid rgba(229,83,75,0.4)',
                      },
                    }, '⏹ ' + runSummary.haltedReason),
                    runSummary.status === 'need-lead' && runSummary.waitingLead && h('div', {
                      style: {
                        flex: '0 0 auto', padding: '6px 8px', borderRadius: '6px', fontSize: '11px', lineHeight: '1.45',
                        color: '#2f81f7', background: 'rgba(47,129,247,0.12)', border: '1px solid rgba(47,129,247,0.4)',
                      },
                    }, '⏸ ' + t('runStWaiting') + ': ' + (runSummary.waitingLead.label || runSummary.waitingLead.id)),
                    h('div', { style: { flex: '0 0 auto', fontSize: '11px', fontWeight: 600, color: C.dim } }, t('runSummaryNodesHead')),
                    h('div', { style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
                      runSummary.nodes.map((n) => {
                        const sv = stVisual(n.status);
                        const barPct = (typeof n.durationMs === 'number' && n.durationMs > 0 && runSummary.maxNodeMs > 0)
                          ? Math.max(4, Math.min(100, Math.round((n.durationMs / runSummary.maxNodeMs) * 100)))
                          : 0;
                        const kindMeta = n.kind === 'condition'
                          ? { label: lang === 'en' ? 'Cond' : '条件', color: '#d29922', border: 'rgba(210,153,34,0.45)' }
                          : n.kind === 'lead'
                            ? { label: 'Lead', color: '#2f81f7', border: 'rgba(47,129,247,0.45)' }
                            : { label: lang === 'en' ? 'Agent' : '子代理', color: '#3fb950', border: 'rgba(63,185,80,0.45)' };
                        return h('div', { key: n.id, style: S.summaryRow },
                          h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 } },
                            h('span', { style: { color: sv.color, fontSize: '11px', fontWeight: 700, flex: '0 0 auto' }, title: sv.label }, sv.icon),
                            h('button', {
                              type: 'button',
                              disabled: !n.onCanvas,
                              title: n.onCanvas ? t('runSummaryFocusTip') : undefined,
                              style: {
                                flex: '1 1 auto', minWidth: 0, textAlign: 'left', padding: 0,
                                border: 'none', background: 'transparent', color: C.text,
                                fontSize: '11px', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                                cursor: n.onCanvas ? 'pointer' : 'default',
                              },
                              onClick: () => { if (n.onCanvas) { focusNode(n.id); setSummaryOpen(false); } },
                            }, n.label),
                            h('span', { style: { ...S.summaryChip, color: kindMeta.color, borderColor: kindMeta.border, flex: '0 0 auto' } }, kindMeta.label),
                            h('span', { style: { fontSize: '11px', color: C.dim, fontVariantNumeric: 'tabular-nums', flex: '0 0 auto' } }, formatDurationMs(n.durationMs)),
                            n.childId && h('button', {
                              type: 'button',
                              title: t('runSummaryOpenChatTip'),
                              style: { ...S.condAddBtn, padding: '0 5px', height: '18px', flex: '0 0 auto' },
                              onClick: () => {
                                setSummaryOpen(false);
                                const targetNode = nodeById.get(n.id) || { id: n.id, label: n.label };
                                openNodeSession(targetNode, n.childId);
                              },
                            }, '↗'),
                          ),
                          barPct > 0 && h('div', { style: S.summaryBarTrack },
                            h('div', { style: { ...S.summaryBarFill, width: barPct + '%', background: sv.color } }),
                          ),
                          (n.model || n.fallbackUsed || n.sessionContinued || n.runs > 1 || n.status === 'reused' || n.reason) && h('div', {
                            style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px' },
                          },
                            n.model && h('span', { style: S.summaryChip }, n.model),
                            n.runs > 1 && h('span', { style: { ...S.summaryChip, color: '#d29922' } }, t('runSummaryRuns').replace('{n}', String(n.runs))),
                            n.fallbackUsed && h('span', { style: { ...S.summaryChip, color: '#d29922' } }, t('runSummaryFallback')),
                            n.sessionContinued && h('span', { style: { ...S.summaryChip, color: '#a371f7' } }, t('runSummaryContinued')),
                            n.status === 'reused' && h('span', { style: { ...S.summaryChip, color: '#3fb950' } }, t('runSummaryReused')),
                            n.reason && h('span', {
                              style: {
                                fontSize: '10px', lineHeight: '1.35',
                                color: n.status === 'failed' ? '#e5534b' : C.dim,
                                wordBreak: 'break-word',
                              },
                            }, n.reason),
                          ),
                        );
                      }),
                    ),
                    runSummary.loops.length > 0 && h(React.Fragment, null,
                      h('div', { style: { flex: '0 0 auto', fontSize: '11px', fontWeight: 600, color: C.dim, marginTop: '2px' } }, t('runSummaryLoopsHead')),
                      h('div', { style: { display: 'flex', flexDirection: 'column', gap: '5px', flex: '0 0 auto' } },
                        runSummary.loops.map((lp, idx) => {
                          const lpUnentered = lp.active === false;
                          const lpRound = lpUnentered ? 0 : Math.max(1, Number(lp.round) || ((Number(lp.used) || 0) + 1));
                          const lpTotal = Math.max((Number(lp.max) || 1) + 1, Number(lp.totalRounds) || ((Number(lp.max) || 3) + 1));
                          const lpBadge = lpUnentered
                            ? (lang === 'en' ? ('Not entered · 0/' + lp.max) : ('未执行 · 0/' + lp.max))
                            : (lang === 'en'
                              ? ('R' + lpRound + '/' + lpTotal + ' · ' + lp.used + '/' + lp.max + (lp.exhausted ? ' · ' + t('runSummaryExhausted') : ''))
                              : ('第 ' + lpRound + '/' + lpTotal + ' 轮 · ' + lp.used + '/' + lp.max + (lp.exhausted ? ' · ' + t('runSummaryExhausted') : '')));
                          const lpColor = lp.exhausted ? '#e5534b' : (lpUnentered ? C.dim : '#d29922');
                          return h('div', { key: idx, style: S.summaryRow },
                            h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } },
                              h('span', { style: { fontSize: '11px', fontWeight: 600, color: lpColor, flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                                lp.fromLabel + ' ↺ ' + lp.toLabel),
                              h('span', { style: { ...S.summaryChip, color: lpColor, fontVariantNumeric: 'tabular-nums' } },
                                lpBadge),
                            ),
                            (lp.rounds || []).map((r, rIdx) => h('div', {
                              key: rIdx,
                              style: { fontSize: '10px', color: C.dim, lineHeight: '1.4', paddingLeft: '6px', borderLeft: '2px solid ' + C.border },
                            }, 'R' + r.round + ': ' + r.reason)),
                          );
                        }),
                      ),
                    ),
                    ),
                  ),
            ),
          );
        })(),
        shortcutsOpen && (() => {
          const actionLabels = {
            addNode: t('scAddNode'),
            addComment: t('scAddComment'),
            duplicate: t('scDuplicate'),
            delete: t('scDelete'),
            undo: t('scUndo'),
            redo: t('scRedo'),
            fitView: t('scFitView'),
            autoLayout: t('scAutoLayout'),
            toggleDir: t('scToggleDir'),
          };
          return h('div', {
            style: S.helpOverlay,
            onMouseDown: (e) => {
              e.stopPropagation();
              if (e.target === e.currentTarget) {
                setRecordingAction(null);
                setShortcutsOpen(false);
              }
            },
          },
            h('div', { style: { ...S.helpCard, maxWidth: '440px' } },
              h('div', { style: S.helpHead },
                h('span', { style: S.helpTitle }, t('shortcutsTitle')),
                h('button', {
                  style: S.btn,
                  type: 'button',
                  onClick: () => {
                    const resetMap = { ...DEFAULT_SHORTCUTS };
                    shortcutsRef.current = resetMap;
                    saveShortcuts(resetMap);
                    setShortcuts(resetMap);
                    setRecordingAction(null);
                    flash(t('shortcutsResetOk'));
                  },
                }, t('shortcutsReset')),
                h('button', {
                  style: S.btn,
                  type: 'button',
                  onClick: () => { setRecordingAction(null); setShortcutsOpen(false); },
                }, t('close')),
              ),
              h('div', { style: { fontSize: '10px', color: C.dim, marginBottom: '8px', lineHeight: '1.45' } }, t('shortcutsHint')),
              SHORTCUT_ORDER.map((actionId, idx) => {
                const binding = shortcuts[actionId] || '';
                const isRec = recordingAction === actionId;
                return h('div', {
                  key: actionId,
                  style: idx === SHORTCUT_ORDER.length - 1 ? { ...S.shortcutRow, borderBottom: 'none' } : S.shortcutRow,
                },
                  h('span', null, actionLabels[actionId] || actionId),
                  h('div', { style: { display: 'inline-flex', alignItems: 'center', gap: '4px' } },
                    h('button', {
                      type: 'button',
                      style: isRec ? { ...S.shortcutKeyBtn, ...S.shortcutKeyRec } : (binding ? S.shortcutKeyBtn : { ...S.shortcutKeyBtn, color: C.dim }),
                      onClick: () => setRecordingAction(isRec ? null : actionId),
                    }, isRec ? t('shortcutsPress') : (binding || t('shortcutsUnset'))),
                    binding
                      ? h('button', {
                          type: 'button',
                          style: S.condBranchDel,
                          title: t('clearShortcut'),
                          onMouseEnter: (e) => { e.currentTarget.style.color = '#e5534b'; },
                          onMouseLeave: (e) => { e.currentTarget.style.color = C.dim; },
                          onClick: () => {
                            const { next } = applyShortcutBinding(shortcutsRef.current, actionId, '');
                            shortcutsRef.current = next;
                            saveShortcuts(next);
                            setShortcuts(next);
                            if (recordingAction === actionId) setRecordingAction(null);
                          },
                        }, '×')
                      : h('span', { style: S.condBranchDelSpacer }),
                  ),
                );
              }),
            ),
          );
        })(),
        h('div', {
          ref: canvasWrapRef,
          style: S.canvasWrap,
          onMouseMove: (e) => { lastMouseRef.current = { clientX: e.clientX, clientY: e.clientY }; },
          onContextMenu: (e) => {
            const tag = e.target && e.target.tagName;
            if (tag !== 'INPUT' && tag !== 'TEXTAREA') e.preventDefault();
          },
        },
          h('div', { style: S.floatTopLeft, onMouseDown: (e) => e.stopPropagation() },
            h('button', {
              style: enabled
                ? {
                    ...S.floatOn,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    lineHeight: '14px',
                    boxShadow: fxLevel === 'vivid'
                      ? '0 0 14px rgba(47,129,247,0.35), 0 4px 14px rgba(0,0,0,0.35)'
                      : S.floatOn.boxShadow,
                  }
                : { ...S.floatOff, display: 'inline-flex', alignItems: 'center', gap: '6px', lineHeight: '14px' },
              type: 'button',
              onClick: toggleEnabled,
              title: t('tipToggle'),
            },
              h('span', {
                className: enabled && fxLevel === 'vivid' ? 'dsh-wc-dot-live' : undefined,
                style: enabled
                  ? { width: '7px', height: '7px', borderRadius: '50%', background: C.accent, flex: '0 0 auto' }
                  : { width: '7px', height: '7px', borderRadius: '50%', border: '1.5px solid ' + C.dim, boxSizing: 'border-box', flex: '0 0 auto' },
              }),
              h('span', null, (enabled ? t('enabled') : t('disabled')).replace(/^[●○]\s*/, '')),
            ),
            stopBtn.visible && h('button', {
              type: 'button',
              disabled: stopBtn.disabled,
              style: stopBtn.active
                ? {
                    ...S.floatStop,
                    pointerEvents: 'auto',
                    opacity: stopBtn.disabled ? 0.6 : 1,
                    cursor: stopBtn.disabled ? 'not-allowed' : 'pointer',
                  }
                : {
                    ...S.floatStop,
                    pointerEvents: 'auto',
                    border: '1px solid ' + C.border,
                    color: C.dim,
                    opacity: 0.55,
                    cursor: 'not-allowed',
                  },
              title: stopBtn.title,
              onMouseEnter: (e) => { if (stopBtn.active && !stopBtn.disabled) e.currentTarget.style.background = 'rgba(229,83,75,0.18)'; },
              onMouseLeave: (e) => { e.currentTarget.style.background = C.elevated; },
              onClick: () => { if (stopBtn.active && !stopBtn.disabled) stopWorkflow(); },
            }, stopBtn.label),
            status && h('span', {
              style: S.status,
              title: status,
            }, status),
          ),
          addMenu && (() => {
            const lf = addMenu.linkFrom || null;
            const srcNode = lf && lf.fromId ? nodeById.get(lf.fromId) : null;
            const compat = lf ? compatibleTargetsForWire(srcNode, lf.type) : { agent: true, lead: true, condition: true, leadBlockedReason: '' };
      // === SECTION: wc-render — main return: top bar, canvas, menus, modals ===
      return h('div', {
              style: { ...S.addMenu, left: addMenu.sx + 'px', top: addMenu.sy + 'px' },
              onMouseDown: (e) => e.stopPropagation(),
            },
              h('div', { style: S.addMenuHead }, lf ? t('addMenuLinkTitle') : t('addMenuTitle')),
              h('div', {
                style: S.addMenuRow,
                onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                onClick: () => addNode('agent', { x: addMenu.wx, y: addMenu.wy }, lf),
              }, h('span', null, t('addAgent')), h('span', { style: S.addMenuHint }, '1')),
              h('div', {
                style: compat.lead ? S.addMenuRow : S.addMenuRowDisabled,
                title: compat.lead ? undefined : t(compat.leadBlockedReason || 'leadToLeadBlocked'),
                onMouseEnter: (e) => { if (compat.lead) e.currentTarget.style.background = C.hover; },
                onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                onClick: () => { if (compat.lead) addNode('lead', { x: addMenu.wx, y: addMenu.wy }, lf); },
              }, h('span', null, t('addLead')), h('span', { style: S.addMenuHint }, '2')),
              h('div', {
                style: S.addMenuRow,
                onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                onClick: () => addNode('condition', { x: addMenu.wx, y: addMenu.wy }, lf),
              }, h('span', null, t('addCond')), h('span', { style: S.addMenuHint }, '3')),
              !lf && h('div', {
                style: S.addMenuRow,
                onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                onClick: () => addComment({ x: addMenu.wx, y: addMenu.wy }, null),
              }, h('span', null, t('addComment')), h('span', { style: S.addMenuHint }, '4')),
            );
          })(),
          ctxMenu && (() => {
            const menuRow = (key, label, onClick, opts) => {
              const danger = opts && opts.danger;
              const hint = opts && opts.hint;
              return h('div', {
                key,
                style: danger ? { ...S.addMenuRow, color: '#e5534b' } : S.addMenuRow,
                onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
                onClick,
              }, h('span', null, label), hint ? h('span', { style: S.addMenuHint }, hint) : null);
            };
            if (ctxMenu.kind === 'node') {
              const target = nodeById.get(ctxMenu.nodeId);
              if (!target) return null;
              const multiSel = selectedIds.length > 1 && selectedSet.has(target.id);
              const selList = multiSel ? selectedIds : [target.id];
              const nonLeadCount = selList.filter((id) => id !== 'lead').length;
              const suffix = nonLeadCount > 1 ? ' ×' + nonLeadCount : '';
              const latestRun = target.kind !== 'lead' ? runsById[target.id] : null;
              const targetRunning = enabled && target.kind !== 'lead' && !stoppedByUserIds.has(target.id) && statusById[target.id] === 'running';
              const existingLoop = loopGroups.byNode.get(target.id) || null;
              const loopCheck = !existingLoop ? analyzeLoopSelection(nodes, edges, selList) : { ok: false };
              return h('div', {
                style: { ...S.addMenu, minWidth: '176px', left: ctxMenu.sx + 'px', top: ctxMenu.sy + 'px' },
                onMouseDown: (e) => e.stopPropagation(),
                onContextMenu: (e) => e.preventDefault(),
              },
                h('div', { style: S.addMenuHead }, t('ctxNodeTitle')),
                menuRow('edit', t('ctxEditText'), () => { setCtxMenu(null); setRoleEditFor(target.id); }),
                menuRow('refs', t('ctxManageRefs'), () => { setCtxMenu(null); setRefsEditFor(target.id); }),
                menuRow('group-cm', t('ctxGroupComment'), () => addComment(null, selList), { hint: shortcuts.addComment || '' }),
                latestRun && menuRow('chat', t('ctxOpenChat'), () => { setCtxMenu(null); openNodeSession(target); }),
                targetRunning && menuRow('stop-node', t('ctxStopNode'), () => { setCtxMenu(null); stopSingleNode(target); }, { danger: true }),
                existingLoop && h('div', { style: S.ctxDivider }),
                existingLoop && menuRow('edit-loop', t('ctxEditLoop'), () => {
                  setCtxMenu(null);
                  openLoopEditor(existingLoop.edge);
                }),
                existingLoop && menuRow('rm-loop', t('ctxRemoveLoop'), () => deleteEdgeById(existingLoop.edge.id), { danger: true }),
                !existingLoop && loopCheck.ok && h('div', { style: S.ctxDivider }),
                !existingLoop && loopCheck.ok && menuRow(
                  'make-loop',
                  loopCheck.needsAutoCondition ? t('ctxMakeLoopAuto') : t('ctxMakeLoop'),
                  () => createLoopFromSelection(selList),
                ),
                nonLeadCount > 0 && h('div', { style: S.ctxDivider }),
                nonLeadCount > 0 && menuRow('dup', t('ctxDup') + suffix, () => { setCtxMenu(null); duplicateSelected(); }, { hint: shortcuts.duplicate || '' }),
                nonLeadCount > 0 && menuRow('del', t('ctxDelNode') + suffix, () => {
                  setCtxMenu(null);
                  if (multiSel) deleteSelected();
                  else deleteNode(target.id);
                }, { danger: true, hint: shortcuts.delete === 'Delete' ? 'Del' : (shortcuts.delete || '') }),
              );
            }
            if (ctxMenu.kind === 'edge') {
              const targetEdge = edges.find((ed) => ed.id === ctxMenu.edgeId);
              if (!targetEdge) return null;
              return h('div', {
                style: { ...S.addMenu, minWidth: '172px', left: ctxMenu.sx + 'px', top: ctxMenu.sy + 'px' },
                onMouseDown: (e) => e.stopPropagation(),
                onContextMenu: (e) => e.preventDefault(),
              },
                h('div', { style: S.addMenuHead }, t('ctxEdgeTitle')),
                targetEdge.loop
                  ? h(React.Fragment, null,
                      menuRow('edit-loop', t('ctxEditLoop'), () => {
                        setCtxMenu(null);
                        openLoopEditor(targetEdge);
                      }),
                      h('div', { style: S.ctxDivider }),
                      menuRow('rm-loop', t('ctxRemoveLoop'), () => deleteEdgeById(targetEdge.id), { danger: true }),
                    )
                  : h(React.Fragment, null,
                      menuRow('ins-agent', t('ctxInsertAgent'), () => insertNodeOnEdge(targetEdge.id, 'agent', { x: ctxMenu.wx, y: ctxMenu.wy })),
                      menuRow('ins-cond', t('ctxInsertCond'), () => insertNodeOnEdge(targetEdge.id, 'condition', { x: ctxMenu.wx, y: ctxMenu.wy })),
                      h('div', { style: S.ctxDivider }),
                      menuRow('del-edge', t('ctxDelEdge'), () => deleteEdgeById(targetEdge.id), { danger: true }),
                    ),
              );
            }
            if (ctxMenu.kind === 'comment') {
              const targetCm = comments.find((c) => c.id === ctxMenu.commentId);
              if (!targetCm) return null;
              return h('div', {
                style: { ...S.addMenu, minWidth: '176px', left: ctxMenu.sx + 'px', top: ctxMenu.sy + 'px' },
                onMouseDown: (e) => e.stopPropagation(),
                onContextMenu: (e) => e.preventDefault(),
              },
                h('div', { style: S.addMenuHead }, t('ctxCommentTitle')),
                menuRow('cm-rename', t('ctxRenameComment'), () => {
                  setCtxMenu(null);
                  setCommentTitleEditId(targetCm.id);
                }),
                menuRow('cm-edit', t('ctxEditComment'), () => {
                  setCtxMenu(null);
                  setCommentEditFor(targetCm.id);
                }),
                menuRow('cm-dup', t('ctxDupComment'), () => duplicateComment(targetCm.id)),
                h('div', { style: S.ctxDivider }),
                menuRow('cm-del', t('ctxDelComment'), () => deleteComment(targetCm.id), { danger: true }),
              );
            }
            return h('div', {
              style: { ...S.addMenu, minWidth: '176px', left: ctxMenu.sx + 'px', top: ctxMenu.sy + 'px' },
              onMouseDown: (e) => e.stopPropagation(),
              onContextMenu: (e) => e.preventDefault(),
            },
              h('div', { style: S.addMenuHead }, t('ctxCanvasTitle')),
              menuRow('add-agent', t('addAgent'), () => addNode('agent', { x: ctxMenu.wx, y: ctxMenu.wy })),
              menuRow('add-lead', t('addLead'), () => addNode('lead', { x: ctxMenu.wx, y: ctxMenu.wy })),
              menuRow('add-cond', t('addCond'), () => addNode('condition', { x: ctxMenu.wx, y: ctxMenu.wy })),
              menuRow('add-cm', t('ctxAddComment'), () => addComment({ x: ctxMenu.wx, y: ctxMenu.wy }, null), { hint: shortcuts.addComment || '' }),
              h('div', { style: S.ctxDivider }),
              menuRow('undo', t('undo'), () => { setCtxMenu(null); undo(); }, { hint: shortcuts.undo || '' }),
              menuRow('redo', t('redo'), () => { setCtxMenu(null); redo(); }, { hint: shortcuts.redo || '' }),
              menuRow('layout', t('autoLayoutBtn'), () => { setCtxMenu(null); autoLayout(); }, { hint: shortcuts.autoLayout || '' }),
              menuRow('dir', direction === 'tb' ? t('dirLR') : t('dirTB'), () => { setCtxMenu(null); toggleDirection(); }, { hint: shortcuts.toggleDir || '' }),
              menuRow('fit', t('locate'), () => { setCtxMenu(null); fitView(); }, { hint: shortcuts.fitView || '' }),
              h('div', { style: S.ctxDivider }),
              menuRow('imp', t('importBtn'), () => { setCtxMenu(null); importFromClipboard(); }),
              menuRow('clr', t('clearCanvasBtn'), () => { setCtxMenu(null); clearCanvas(); }, { danger: true }),
            );
          })(),
          (() => {
            const hasData = Boolean(runSummary.hasData);
            const pillIcon = !hasData ? '📊'
              : runSummary.status === 'done' ? '✓'
                : runSummary.status === 'running' ? '●'
                  : runSummary.status === 'need-lead' ? '⏸'
                    : '⏹';
            const pillColor = !hasData ? C.dim
              : runSummary.status === 'done'
                ? (runSummary.failedCount ? '#d29922' : '#3fb950')
                : runSummary.status === 'running' || runSummary.status === 'need-lead'
                  ? '#2f81f7'
                  : '#e5534b';
            const elapsedStyle = { flex: '0 0 auto', color: C.dim, fontVariantNumeric: 'tabular-nums' };
            const elapsedText = hasData && runSummary.elapsedMs !== null ? ' · ' + formatDurationMs(runSummary.elapsedMs) : '';
            const loopText = hasData && runSummary.totalLoops > 0 ? ' · ↺' + runSummary.totalLoops : '';
            const baseBorder = hasData && runSummary.isLive ? pillColor : C.border;
            return h('button', {
              type: 'button',
              'data-summary-pill': hasData ? 'active' : 'idle',
              style: {
                ...S.floatSummaryBtn,
                borderColor: baseBorder,
                color: hasData ? C.text : C.dim,
                opacity: hasData ? 1 : 0.6,
              },
              title: hasData ? t('runSummaryTip') : t('runSummaryEmpty'),
              onMouseDown: (e) => e.stopPropagation(),
              onMouseEnter: (e) => {
                e.currentTarget.style.borderColor = hasData ? pillColor : C.text;
                if (!hasData) e.currentTarget.style.opacity = '0.85';
              },
              onMouseLeave: (e) => {
                e.currentTarget.style.borderColor = baseBorder;
                if (!hasData) e.currentTarget.style.opacity = '0.6';
              },
              onClick: () => {
                setMenuOpen(false);
                setPresetOpen(null);
                setCtxMenu(null);
                setAddMenu(null);
                setLoopEditEdgeId(null);
                setOpenModelFor(null);
                setSummaryNow(Date.now());
                setSummaryOpen(true);
              },
            },
              h('span', { style: { color: pillColor, flex: '0 0 auto' } }, pillIcon),
              h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 } },
                hasData
                  ? (t('runSummaryBtn') + ' · ' + runSummary.doneCount + '/' + runSummary.totalCount + loopText)
                  : t('runSummaryBtn')),
              hasData && runSummary.isLive && typeof runSummary.startedAt === 'number'
                ? h(LiveElapsedText, { active: true, startedAt: runSummary.startedAt, endedAt: runSummary.endedAt, style: elapsedStyle })
                : (elapsedText && h('span', { style: elapsedStyle }, elapsedText)),
            );
          })(),
          h('div', {
            style: S.floatZoomBar,
            onMouseDown: (e) => e.stopPropagation(),
          },
            h('button', {
              style: S.floatZoomBtn,
              type: 'button',
              title: t('tipLocate'),
              onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
              onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
              onClick: () => fitView(),
            }, '⊡'),
            h('span', { style: { width: '1px', height: '12px', background: C.border, opacity: 0.7 } }),
            h('button', {
              style: { ...S.floatZoomBtn, cursor: 'ew-resize', minWidth: '42px', textAlign: 'center', fontVariantNumeric: 'tabular-nums' },
              type: 'button',
              title: t('tipResetZoom'),
              onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
              onMouseLeave: (e) => { e.currentTarget.style.background = 'transparent'; },
              onMouseDown: onZoomPillDown,
              onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); focusLead(1); } },
            }, Math.round(view.k * 100) + '%'),
          ),
          h('div', {
            ref: canvasElRef,
            style: {
              ...S.canvas,
              cursor: panning ? 'grabbing' : (spaceHeld ? 'grab' : undefined),
            },
            onMouseDown: onCanvasDown,
          },
          h('div', {
            ref: contentRef,
            style: {
              ...S.content, width: contentW, height: contentH, overflow: 'visible',
              transform: 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.k + ')',
              willChange: panning ? 'transform' : undefined,
              transformOrigin: '0 0',
            },
          },
            comments.map((cm) => {
              const pal = commentPalette(cm.color);
              const containedCount = nodesInsideComment(cm, nodes).length;
              const isGroup = containedCount > 0;
              const isPopOpen = commentEditFor === cm.id;
              const isEditingTitle = commentTitleEditId === cm.id;
              const isEditingBody = !isGroup && commentBodyEditId === cm.id;
              const titlePx = COMMENT_FONT_SIZES[cm.fontSize] || COMMENT_FONT_SIZES.md;
              const headScale = commentHeaderScale(view.k, cm.zoomScale);
              const headBw = (1.5 / headScale).toFixed(2) + 'px';
              const headDivBw = (1 / headScale).toFixed(2) + 'px';
              const headRad = (10 / headScale).toFixed(2) + 'px';
              const headLayoutW = cm.w / headScale;
              const showHeadActions = headLayoutW >= 126 || isPopOpen;
              const titleTextShown = (cm.title && cm.title.trim()) || t('commentTitlePh');
              let estTitleW = 16 + (showHeadActions ? 48 : 0);
              for (let ti = 0; ti < titleTextShown.length; ti += 1) {
                estTitleW += titleTextShown.charCodeAt(ti) > 255 ? (titlePx * 1.04) : (titlePx * 0.62);
              }
              const headCanExpand = headScale > 1.01 && !isEditingTitle;
              const headOverhang = headCanExpand && estTitleW > headLayoutW + 2;
              const hasBody = Boolean(cm.body && cm.body.trim());
              const firstBodyLine = hasBody ? cm.body.trim().split(/\r?\n/)[0].slice(0, 80) : '';
              return h('div', {
                key: cm.id,
                'data-comment-id': cm.id,
                'data-comment-mode': isGroup ? 'group' : 'note',
                style: {
                  ...S.commentBox,
                  left: (cm.x + WORLD_PAD) + 'px',
                  top: (cm.y + WORLD_PAD) + 'px',
                  width: cm.w + 'px',
                  height: cm.h + 'px',
                  zIndex: isPopOpen ? 68 : 0,
                  pointerEvents: 'none',
                },
              },
                h('div', {
                  'data-comment-body': cm.id,
                  style: {
                    ...S.commentBody,
                    background: pal.bg,
                    borderLeft: '1.5px solid ' + pal.border,
                    borderRight: '1.5px solid ' + pal.border,
                    borderBottom: '1.5px solid ' + pal.border,
                    borderTop: 'none',
                  },
                }),
                h('div', {
                  style: {
                    ...S.commentHeader,
                    bottom: 'calc(100% - ' + COMMENT_HEADER_H + 'px)',
                    width: headCanExpand
                      ? 'max-content'
                      : (isEditingTitle && headScale > 1.01
                        ? Math.max(headLayoutW, 180).toFixed(1) + 'px'
                        : (headScale > 1.01 ? (100 / headScale).toFixed(3) + '%' : '100%')),
                    minWidth: headCanExpand ? (100 / headScale).toFixed(3) + '%' : undefined,
                    maxWidth: headCanExpand ? Math.max(headLayoutW, 480).toFixed(1) + 'px' : undefined,
                    background: pal.headBg,
                    borderTop: headBw + ' solid ' + pal.border,
                    borderLeft: headBw + ' solid ' + pal.border,
                    borderRight: headBw + ' solid ' + pal.border,
                    borderBottom: headDivBw + ' solid ' + pal.border,
                    borderRadius: headRad + ' ' + headRad + ' ' + (headOverhang ? (6 / headScale).toFixed(2) + 'px' : '0') + ' 0',
                    transform: headScale > 1.01 ? ('scale(' + headScale.toFixed(4) + ')') : undefined,
                    transformOrigin: 'left bottom',
                  },
                  title: t('commentHeaderTip'),
                  onMouseDown: (e) => onCommentHeaderDown(e, cm, 'title'),
                  onContextMenu: (e) => onCommentContextMenu(e, cm),
                  onDoubleClick: (e) => {
                    e.stopPropagation();
                    setCommentTitleEditId(cm.id);
                  },
                },
                  isEditingTitle
                    ? h('input', {
                        style: { ...S.commentTitleInput, fontSize: Math.min(16, titlePx) + 'px' },
                        value: cm.title,
                        maxLength: 120,
                        placeholder: t('commentTitlePh'),
                        autoFocus: true,
                        onMouseDown: (e) => e.stopPropagation(),
                        onDoubleClick: (e) => e.stopPropagation(),
                        onChange: (e) => updateComment(cm.id, { title: e.target.value.slice(0, 120) }),
                        onBlur: () => setCommentTitleEditId((cur) => (cur === cm.id ? null : cur)),
                        onKeyDown: (e) => {
                          if ((e.nativeEvent && e.nativeEvent.isComposing) || e.keyCode === 229) return;
                          if (e.key === 'Enter' || e.key === 'Escape') {
                            e.preventDefault();
                            e.stopPropagation();
                            setCommentTitleEditId(null);
                          }
                        },
                      })
                    : h('span', {
                        style: {
                          ...S.commentTitleText,
                          fontSize: titlePx + 'px',
                          opacity: cm.title && cm.title.trim() ? 0.96 : 0.55,
                        },
                      }, titleTextShown),
                  showHeadActions && h('button', {
                    type: 'button',
                    style: {
                      ...S.commentHeadBtn,
                      color: (isPopOpen || hasBody) ? pal.accent : C.dim,
                      background: isPopOpen ? C.hover : 'transparent',
                    },
                    title: firstBodyLine ? (firstBodyLine + '\n' + t('commentStyleTip')) : t('commentStyleTip'),
                    onMouseDown: (e) => e.stopPropagation(),
                    onDoubleClick: (e) => e.stopPropagation(),
                    onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                    onMouseLeave: (e) => { e.currentTarget.style.background = isPopOpen ? C.hover : 'transparent'; },
                    onClick: (e) => {
                      e.stopPropagation();
                      setCommentBodyEditId(null);
                      setCommentTitleEditId(null);
                      setCommentEditFor(isPopOpen ? null : cm.id);
                    },
                  }, '📝'),
                  showHeadActions && h('button', {
                    type: 'button',
                    style: S.commentHeadBtn,
                    title: t('commentDelTip'),
                    onMouseDown: (e) => e.stopPropagation(),
                    onDoubleClick: (e) => e.stopPropagation(),
                    onMouseEnter: (e) => { e.currentTarget.style.color = '#e5534b'; e.currentTarget.style.background = C.hover; },
                    onMouseLeave: (e) => { e.currentTarget.style.color = C.dim; e.currentTarget.style.background = 'transparent'; },
                    onClick: (e) => {
                      e.stopPropagation();
                      deleteComment(cm.id);
                    },
                  }, '×'),
                ),
                !isGroup && (isEditingBody
                  ? h('textarea', {
                      style: S.commentNoteArea,
                      value: cm.body,
                      maxLength: 4000,
                      placeholder: t('commentBodyPh'),
                      autoFocus: true,
                      onMouseDown: (e) => e.stopPropagation(),
                      onChange: (e) => updateComment(cm.id, { body: e.target.value.slice(0, 4000) }),
                      onBlur: () => setCommentBodyEditId((cur) => (cur === cm.id ? null : cur)),
                      onKeyDown: (e) => {
                        if ((e.nativeEvent && e.nativeEvent.isComposing) || e.keyCode === 229) return;
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          setCommentBodyEditId(null);
                        }
                      },
                    })
                  : h('div', {
                      style: {
                        ...S.commentNoteBody,
                        color: hasBody ? C.text : C.dim,
                        opacity: hasBody ? 0.92 : 0.56,
                      },
                      onMouseDown: (e) => onCommentHeaderDown(e, cm, 'body'),
                      onContextMenu: (e) => onCommentContextMenu(e, cm),
                      onDoubleClick: (e) => {
                        e.stopPropagation();
                        setCommentBodyEditId(cm.id);
                      },
                    }, hasBody ? cm.body : t('commentBodyHint'))),
                isPopOpen && h('div', {
                  style: {
                    ...S.commentPopover,
                    ...(headScale > 1.01
                      ? { left: '0', right: 'auto', transform: 'scale(' + headScale.toFixed(4) + ')', transformOrigin: 'left top' }
                      : null),
                  },
                  onMouseDown: (e) => e.stopPropagation(),
                  onDoubleClick: (e) => e.stopPropagation(),
                },
                  h('div', {
                    style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '7px', fontSize: '10px', fontWeight: 600, color: C.dim },
                  },
                    h('span', null, t('ctxEditComment')),
                    h('button', {
                      type: 'button',
                      style: { background: 'transparent', border: 'none', color: C.dim, cursor: 'pointer', fontSize: '13px', padding: '0 2px', lineHeight: '14px' },
                      onClick: () => setCommentEditFor(null),
                    }, '×'),
                  ),
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' } },
                    h('input', {
                      style: { ...S.refsInput, flex: '1 1 auto', height: '24px', fontSize: '11px' },
                      value: cm.title,
                      maxLength: 120,
                      placeholder: t('commentTitlePh'),
                      onChange: (e) => updateComment(cm.id, { title: e.target.value.slice(0, 120) }),
                      onKeyDown: (e) => {
                        if ((e.nativeEvent && e.nativeEvent.isComposing) || e.keyCode === 229) return;
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          setCommentEditFor(null);
                        }
                      },
                    }),
                    h('span', { style: { fontSize: '9px', color: C.dim, fontVariantNumeric: 'tabular-nums', flex: '0 0 auto' } }, (cm.title || '').length + '/120'),
                  ),
                  h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '7px' } },
                    h('span', { style: { fontSize: '10px', color: C.dim, flex: '0 0 auto' } }, t('commentColorLabel')),
                    h('div', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
                      COMMENT_COLORS.map((cOpt) => {
                        const activeColor = cm.color === cOpt.id;
                        return h('button', {
                          key: cOpt.id,
                          type: 'button',
                          style: {
                            ...S.commentColorDot,
                            background: cOpt.accent,
                            border: activeColor ? '2px solid ' + C.text : '1px solid rgba(255,255,255,0.22)',
                            boxShadow: activeColor ? ('0 0 0 2px ' + cOpt.border) : 'none',
                          },
                          onClick: () => updateComment(cm.id, { color: cOpt.id }, true),
                        });
                      }),
                    ),
                  ),
                  h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '7px' } },
                    h('span', { style: { fontSize: '10px', color: C.dim, flex: '0 0 auto' } }, t('commentSizeLabel')),
                    h('div', { style: { display: 'inline-flex', alignItems: 'center', gap: '4px' } },
                      [
                        { id: 'sm', label: t('commentSizeSm') },
                        { id: 'md', label: t('commentSizeMd') },
                        { id: 'lg', label: t('commentSizeLg') },
                      ].map((szOpt) => {
                        const activeSz = (cm.fontSize || 'md') === szOpt.id;
                        return h('button', {
                          key: szOpt.id,
                          type: 'button',
                          style: activeSz ? S.condModeBtnOn : S.condAddBtn,
                          onClick: () => updateComment(cm.id, { fontSize: szOpt.id }, true),
                        }, szOpt.label);
                      }),
                    ),
                  ),
                  h('label', {
                    style: { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '10px', color: C.text, marginBottom: '8px', cursor: 'pointer', userSelect: 'none' },
                  },
                    h('input', {
                      type: 'checkbox',
                      checked: cm.zoomScale !== false,
                      onChange: (e) => updateComment(cm.id, { zoomScale: Boolean(e.target.checked) }, true),
                    }),
                    h('span', null, t('commentZoomLabel')),
                  ),
                  h('textarea', {
                    style: S.commentPopArea,
                    value: cm.body,
                    maxLength: 4000,
                    placeholder: t('commentBodyPh'),
                    onChange: (e) => updateComment(cm.id, { body: e.target.value.slice(0, 4000) }),
                    onKeyDown: (e) => {
                      if ((e.nativeEvent && e.nativeEvent.isComposing) || e.keyCode === 229) return;
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        setCommentEditFor(null);
                      }
                    },
                  }),
                  h('div', { style: { textAlign: 'right', fontSize: '9px', color: C.dim, marginTop: '3px', fontVariantNumeric: 'tabular-nums' } }, (cm.body || '').length + '/4000'),
                ),
                h('div', {
                  style: { position: 'absolute', left: '-4px', top: (COMMENT_HEADER_H + 4) + 'px', bottom: '8px', width: '8px', cursor: 'ew-resize', pointerEvents: 'auto', zIndex: 3 },
                  title: t('commentResizeTip'),
                  onMouseDown: (e) => onCommentResizeDown(e, cm, 'w'),
                }),
                h('div', {
                  style: { position: 'absolute', right: '-4px', top: (COMMENT_HEADER_H + 4) + 'px', bottom: '8px', width: '8px', cursor: 'ew-resize', pointerEvents: 'auto', zIndex: 3 },
                  title: t('commentResizeTip'),
                  onMouseDown: (e) => onCommentResizeDown(e, cm, 'e'),
                }),
                h('div', {
                  style: { position: 'absolute', left: '8px', right: '8px', bottom: '-4px', height: '8px', cursor: 'ns-resize', pointerEvents: 'auto', zIndex: 3 },
                  title: t('commentResizeTip'),
                  onMouseDown: (e) => onCommentResizeDown(e, cm, 's'),
                }),
                h('div', {
                  style: { position: 'absolute', left: '-5px', top: Math.round(COMMENT_HEADER_H - COMMENT_HEADER_H * headScale - 5) + 'px', width: '12px', height: '12px', cursor: 'nwse-resize', pointerEvents: 'auto', zIndex: 4 },
                  title: t('commentResizeTip'),
                  onMouseDown: (e) => onCommentResizeDown(e, cm, 'nw'),
                }),
                h('div', {
                  style: {
                    position: 'absolute',
                    right: '-5px',
                    top: (headOverhang ? (COMMENT_HEADER_H - 6) : Math.round(COMMENT_HEADER_H - COMMENT_HEADER_H * headScale - 5)) + 'px',
                    width: '12px',
                    height: '12px',
                    cursor: 'nesw-resize',
                    pointerEvents: 'auto',
                    zIndex: 4,
                  },
                  title: t('commentResizeTip'),
                  onMouseDown: (e) => onCommentResizeDown(e, cm, 'ne'),
                }),
                h('div', {
                  style: { position: 'absolute', left: '-5px', bottom: '-5px', width: '12px', height: '12px', cursor: 'nesw-resize', pointerEvents: 'auto', zIndex: 4 },
                  title: t('commentResizeTip'),
                  onMouseDown: (e) => onCommentResizeDown(e, cm, 'sw'),
                }),
                h('div', {
                  style: { ...S.commentResize, zIndex: 4 },
                  title: t('commentResizeTip'),
                  onMouseDown: (e) => onCommentResizeDown(e, cm, 'se'),
                },
                  h('svg', { width: 10, height: 10, viewBox: '0 0 10 10', style: { display: 'block', pointerEvents: 'none' } },
                    h('path', { d: 'M 9 3 L 3 9 M 9 6.5 L 6.5 9', stroke: pal.accent, strokeWidth: 1.4, strokeLinecap: 'round' }),
                  ),
                ),
              );
            }),
            h('svg', { width: contentW, height: contentH, style: { position: 'absolute', left: 0, top: 0, pointerEvents: 'none', overflow: 'visible' } },
              h('g', null, edgeEls),
              cutPath.length > 1 && h('polyline', {
                points: cutPath.map((pt) => (pt.x + WORLD_PAD) + ',' + (pt.y + WORLD_PAD)).join(' '),
                fill: 'none',
                stroke: '#e5534b',
                strokeWidth: 1.5,
                strokeDasharray: '5 4',
              }),
              marquee && h('rect', {
                x: Math.min(marquee.x1, marquee.x2) + WORLD_PAD,
                y: Math.min(marquee.y1, marquee.y2) + WORLD_PAD,
                width: Math.abs(marquee.x2 - marquee.x1),
                height: Math.abs(marquee.y2 - marquee.y1),
                fill: 'rgba(47,129,247,0.12)',
                stroke: C.accent,
                strokeWidth: 1,
                strokeDasharray: '4 3',
              }),
              (pending || (addMenu && addMenu.linkFrom)) && (() => {
                const wire = pending || addMenu.linkFrom;
                const color = wire.color || (SOCKET_TYPES.find((t) => t.id === wire.type) || SOCKET_TYPES[0]).color;
                const snapped = Boolean(pending && pending.snapNodeId && typeof pending.snapX === 'number' && typeof pending.snapY === 'number');
                const dMain = 'M ' + (wire.sx + WORLD_PAD) + ' ' + (wire.sy + WORLD_PAD) + ' L ' + (wire.x + WORLD_PAD) + ' ' + (wire.y + WORLD_PAD);
                const dTether = snapped
                  ? ('M ' + (wire.x + WORLD_PAD) + ' ' + (wire.y + WORLD_PAD) + ' L ' + (pending.snapX + WORLD_PAD) + ' ' + (pending.snapY + WORLD_PAD))
                  : '';
                return h('g', null,
                  h('path', {
                    d: dMain,
                    stroke: color,
                    strokeWidth: 2,
                    strokeDasharray: '4 4',
                    fill: 'none',
                  }),
                  snapped && h('path', {
                    d: dTether,
                    stroke: color,
                    strokeWidth: 1.75,
                    strokeOpacity: 0.9,
                    strokeLinecap: 'round',
                    fill: 'none',
                  }),
                );
              })(),
            ),
            loopPillItems.map((item) => {
              const isOpen = loopEditEdgeId === item.edge.id;
              const lpDisp = loopProgressDisplay({
                maxIterations: item.maxIterations,
                live: item.live,
                runStatus: enabled ? runStatusForSync : '',
                lang,
              });
              const pillColor = lpDisp.exhausted ? '#e5534b' : item.color;
              const commitLoopDraft = (closeAfter) => {
                const v = parseInt(String(loopDraft || '').trim(), 10);
                if (Number.isFinite(v)) updateLoopMaxIterations(item.edge.id, v);
                else setLoopDraft(String(item.maxIterations));
                if (closeAfter) setLoopEditEdgeId(null);
              };
              return h('div', {
                key: 'loop-pill-' + item.edge.id,
                'data-loop-pill': item.edge.id,
                style: {
                  ...S.loopPill,
                  left: item.midX + 'px',
                  top: item.midY + 'px',
                  border: '1.5px solid ' + pillColor,
                  color: pillColor,
                  opacity: item.dimmed && !isOpen ? 0.42 : 1,
                  zIndex: isOpen ? 55 : 18,
                  fontVariantNumeric: 'tabular-nums',
                },
                title: lpDisp.pillTip,
                onMouseDown: (e) => e.stopPropagation(),
                onContextMenu: (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (isOpen) setLoopEditEdgeId(null);
                  else openLoopEditor(item.edge);
                },
                onClick: (e) => {
                  e.stopPropagation();
                  setCtxMenu(null);
                  if (isOpen) setLoopEditEdgeId(null);
                  else openLoopEditor(item.edge);
                },
              },
                h('span', null, lpDisp.pillText),
                isOpen && h('div', {
                  style: S.loopPopover,
                  onMouseDown: (e) => e.stopPropagation(),
                  onClick: (e) => e.stopPropagation(),
                },
                  h('div', {
                    style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px', fontSize: '10px', color: C.dim },
                  },
                    h('span', null, t('loopModalTitle')),
                    h('button', {
                      type: 'button',
                      style: { background: 'transparent', border: 'none', color: C.dim, cursor: 'pointer', fontSize: '12px', padding: '0 2px' },
                      onClick: () => setLoopEditEdgeId(null),
                    }, '×'),
                  ),
                  h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', marginBottom: '7px' } },
                    h('button', {
                      type: 'button',
                      style: S.loopStepBtn,
                      disabled: item.maxIterations <= 1,
                      onClick: () => updateLoopMaxIterations(item.edge.id, item.maxIterations - 1),
                    }, '−'),
                    h('input', {
                      type: 'text',
                      inputMode: 'numeric',
                      style: S.loopNumInput,
                      value: loopDraft,
                      onChange: (e) => {
                        const raw = e.target.value.replace(/[^\d]/g, '').slice(0, 2);
                        setLoopDraft(raw);
                      },
                      onBlur: () => commitLoopDraft(false),
                      onKeyDown: (e) => {
                        if ((e.nativeEvent && e.nativeEvent.isComposing) || e.keyCode === 229) return;
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitLoopDraft(true);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          setLoopEditEdgeId(null);
                        }
                      },
                    }),
                    h('button', {
                      type: 'button',
                      style: S.loopStepBtn,
                      disabled: item.maxIterations >= MAX_LOOP_ITERATIONS,
                      onClick: () => updateLoopMaxIterations(item.edge.id, item.maxIterations + 1),
                    }, '+'),
                  ),
                  h('button', {
                    type: 'button',
                    style: { ...S.btn, width: '100%', padding: '3px 6px', fontSize: '10px', color: '#e5534b', textAlign: 'center' },
                    onClick: () => deleteEdgeById(item.edge.id),
                  }, t('ctxRemoveLoop')),
                ),
              );
            }),
            nodes.map((node) => {
              const isEntry = node.id === 'lead';
              const isLeadKind = node.kind === 'lead';
              const isCondKind = node.kind === 'condition';
              const isOrphan = node.id !== 'lead' && !reachableIds.has(node.id) && !soloLeadIds.has(node.id);
              const isSoloLead = soloLeadIds.has(node.id);
              const isDeadEnd = deadEndIds.has(node.id);
              const hasNoOutgoing = noOutgoingIds.has(node.id);
              const isInactive = isOrphan || isSoloLead || isDeadEnd;
              const isSelected = selectedSet.has(node.id);
              const nodeStatus = enabled
                ? (stoppedByUserIds.has(node.id) ? 'stopped' : statusById[node.id])
                : undefined;
              const isLeadReady = leadReadyIds.has(node.id);
              const isLeadDone = leadDoneIds.has(node.id);
              const isRunning = !isLeadKind && nodeStatus === 'running';
              const isDone = (!isLeadKind && nodeStatus === 'done') || isLeadDone;
              const isFailed = !isLeadKind && nodeStatus === 'failed';
              const isPulsing = (isRunning || isLeadReady) && fxLevel !== 'minimal';
              const nodeClass = 'dsh-wc-node'
                + (isPulsing ? (fxLevel === 'vivid' ? ' dsh-wc-running-vivid' : ' dsh-wc-running-std') : '');
              const stateStyle = isSelected
                ? S.nodeSel
                : isRunning || isLeadReady
                  ? { border: '1px solid #2f81f7', boxShadow: '0 0 0 1px rgba(47,129,247,0.45), 0 2px 8px rgba(0,0,0,0.22)' }
                  : isFailed
                    ? { border: '1px solid rgba(229,83,75,0.85)', boxShadow: '0 0 0 1px rgba(229,83,75,0.45), 0 0 12px rgba(229,83,75,0.18)' }
                    : isDone
                      ? { border: '1px solid rgba(63,185,80,0.55)' }
                      : isDeadEnd || hasNoOutgoing
                        ? { border: '1px solid rgba(210,153,34,0.55)' }
                        : null;
              const topBarBg = (isRunning || isLeadReady) && fxLevel === 'vivid'
                ? (isLeadKind
                  ? 'linear-gradient(90deg, #2f81f7 0%, #79c0ff 50%, #2f81f7 100%)'
                  : (isCondKind
                    ? 'linear-gradient(90deg, #d29922 0%, #f2cc60 50%, #d29922 100%)'
                    : 'linear-gradient(90deg, #2f81f7 0%, #58d580 50%, #2f81f7 100%)'))
                : (isFailed ? '#e5534b' : (isLeadKind ? '#2f81f7' : (isCondKind ? '#d29922' : '#3fb950')));
              const isPruned = enabled && prunedSet.has(node.id);
              const nodeLoop = loopGroups.byNode.get(node.id) || null;
              const nodeAttempt = nodeAttemptsMap[node.id] || null;
              const condDecision = isCondKind ? (decisionsById[node.id] || null) : null;
              const verdictInfo = condDecision ? conditionVerdictSummary(condDecision, lang) : null;
              const showVerdictChip = Boolean(verdictInfo && (verdictInfo.tone === 'failed' || verdictInfo.tone === 'warn'));
              // Lift the whole card to zIndex 40 while any popover or dropdown is open so
              // later-DOM cards below (especially in vertical layout) and loop pills never paint over it.
              const hasOpenPopover = (showVerdictChip && decisionViewFor === node.id)
                || refsEditFor === node.id
                || roleEditFor === node.id
                || openModelFor === node.id
                || openModelFor === ('r:' + node.id)
                || openModelFor === ('f:' + node.id)
                || openModelFor === ('m:' + node.id)
                || (typeof roleEditFor === 'string' && roleEditFor.includes(':' + node.id + ':'));
              return h('div', {
                key: node.id,
                'data-node': node.id,
                className: nodeClass,
                style: {
                  ...S.node,
                  height: nodeHeight(node),
                  left: node.x + WORLD_PAD,
                  top: node.y + WORLD_PAD,
                  ...(isLeadKind ? S.leadNode : null),
                  ...nodeActivityStyle(stateStyle, isInactive || isPruned || hasNoOutgoing, isInactive || isPruned),
                  ...(nodeLoop ? { outline: '1.5px dashed ' + nodeLoop.color, outlineOffset: '3px' } : null),
                  ...(hasOpenPopover ? { zIndex: 40 } : null),
                },
                title: isPruned ? t('tipPruned') : (isOrphan ? t('orphanTip') : (isSoloLead ? t('tipSoloLead') : (isDeadEnd ? t(hasNoOutgoing ? 'tipDeadEnd' : 'tipNoOutput') : (hasNoOutgoing ? t('tipTerminal') : undefined)))),
                onMouseDown: (e) => onNodeDown(e, node.id),
                onContextMenu: (e) => onNodeContextMenu(e, node),
              },
                nodeLoop && (() => {
                  const loopLive = nodeAttempt
                    || (nodeLoop.edge && (loopCountsMap[nodeLoop.edge.id] || loopCountsMap[edgeKeyForState(nodeLoop.edge)]))
                    || null;
                  const tagDisp = loopProgressDisplay({
                    maxIterations: nodeLoop.maxIterations,
                    live: loopLive,
                    runStatus: enabled ? runStatusForSync : '',
                    index: nodeLoop.index,
                    lang,
                  });
                  const tagColor = tagDisp.exhausted ? '#e5534b' : nodeLoop.color;
                  return h('div', {
                    'data-loop-tag': node.id,
                    style: {
                      ...S.loopNodeTag,
                      color: tagColor,
                      border: '1px solid ' + tagColor,
                      pointerEvents: tagDisp.nodeTip ? 'auto' : 'none',
                      fontVariantNumeric: 'tabular-nums',
                    },
                    title: tagDisp.nodeTip || undefined,
                  }, tagDisp.nodeTagText);
                })(),
                h('div', { style: S.nodeChromeClip },
                  h('div', {
                    className: (isRunning || isLeadReady) && fxLevel === 'vivid' ? 'dsh-wc-topbar-vivid' : undefined,
                    style: {
                      ...S.topBar,
                      background: topBarBg,
                    },
                  }),
                  h('div', { style: S.nodeHeader }),
                ),
                h('div', { style: S.bandDivider }),
                isEntry
                  ? (() => {
                      const btn = entryRunButtonState({
                        enabled,
                        task: node.task || '',
                        sessionRunning,
                        waitingLead: activeWaitingLead,
                        triggering: runTriggering,
                        lang,
                      });
                      const isReady = btn.state === 'ready';
                      const isRun = btn.state === 'running';
                      const isWait = btn.state === 'waiting';
                      const color = isReady ? '#3fb950' : (isRun ? '#2f81f7' : (isWait ? '#d29922' : C.dim));
                      const bg = isReady
                        ? 'rgba(63,185,80,0.14)'
                        : (isRun ? 'rgba(47,129,247,0.14)' : (isWait ? 'rgba(210,153,34,0.14)' : C.elevated));
                      const borderColor = isReady
                        ? 'rgba(63,185,80,0.6)'
                        : (isRun ? 'rgba(47,129,247,0.6)' : (isWait ? 'rgba(210,153,34,0.6)' : C.border));
                      const bottomOffset = direction === 'tb' ? '28px' : '4px';
                      return h('div', {
                        style: {
                          position: 'absolute',
                          left: '10px',
                          bottom: bottomOffset,
                          zIndex: 7,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                        },
                        onMouseDown: (e) => e.stopPropagation(),
                      },
                        h('button', {
                          type: 'button',
                          disabled: btn.disabled,
                          style: {
                            ...S.statusBtn,
                            position: 'static',
                            color,
                            background: bg,
                            borderColor,
                            opacity: btn.state === 'disabled' ? 0.55 : 1,
                            cursor: btn.disabled ? 'not-allowed' : 'pointer',
                            fontWeight: isReady ? 600 : 500,
                          },
                          title: btn.title,
                          onMouseEnter: (e) => { if (!btn.disabled) e.currentTarget.style.background = 'rgba(63,185,80,0.24)'; },
                          onMouseLeave: (e) => { e.currentTarget.style.background = bg; },
                          onClick: (e) => { e.stopPropagation(); if (!btn.disabled) runFromEntry(); },
                        },
                          isRun && h('span', {
                            className: fxLevel !== 'minimal' ? 'dsh-wc-dot-live' : undefined,
                            style: { width: '6px', height: '6px', borderRadius: '50%', background: color, flex: '0 0 auto' },
                          }),
                          btn.label,
                        ),
                        stopBtn.active && h('button', {
                          type: 'button',
                          disabled: stopBtn.disabled,
                          style: {
                            ...S.statusBtn,
                            position: 'static',
                            padding: '1px 5px',
                            color: '#e5534b',
                            background: 'rgba(229,83,75,0.14)',
                            borderColor: 'rgba(229,83,75,0.65)',
                            opacity: stopBtn.disabled ? 0.6 : 1,
                            cursor: stopBtn.disabled ? 'not-allowed' : 'pointer',
                            fontWeight: 600,
                          },
                          title: stopBtn.title,
                          onMouseEnter: (e) => { if (!stopBtn.disabled) e.currentTarget.style.background = 'rgba(229,83,75,0.24)'; },
                          onMouseLeave: (e) => { e.currentTarget.style.background = 'rgba(229,83,75,0.14)'; },
                          onClick: (e) => { e.stopPropagation(); if (!stopBtn.disabled) stopWorkflow(); },
                        }, stopBtn.disabled ? '…' : '⏹'),
                      );
                    })()
                  : isDeadEnd || hasNoOutgoing
                  ? (() => {
                      // One warning renderer for every missing-link case. Historical
                      // run statuses must not replace the original yellow badge.
                      const latestRun = runsById[node.id];
                      const tipKey = hasNoOutgoing ? (isDeadEnd ? 'tipDeadEnd' : 'tipTerminal') : 'tipNoOutput';
                      const runtimeLabel = isPruned ? t('stPruned')
                        : nodeStatus === 'running' ? t('stRunning')
                          : nodeStatus === 'stopped' ? t('stStopped')
                            : nodeStatus === 'failed' ? t('stFailed')
                              : nodeStatus === 'done' ? t('stDone') : '';
                      const warningLabel = t(hasNoOutgoing ? 'stDeadEnd' : 'stNoOutput');
                      const label = warningLabel + (runtimeLabel ? ' · ' + runtimeLabel : '');
                      const warnBottom = (direction === 'tb' && !isCondKind) ? '28px' : '5px';
                      const isNodeStopping = Boolean(stoppingNodeIds[node.id]);
                      const warnTitle = (runtimeLabel ? t('tipRunState') + runtimeLabel + '\n' : '')
                        + t(isPruned ? 'tipPruned' : tipKey) + (latestRun ? '\n' + t('tipOpenRun') : '');
                      if (!isRunning) {
                        return h(latestRun ? 'button' : 'div', {
                          ...(latestRun ? { type: 'button', onClick: (e) => { e.stopPropagation(); openNodeSession(node); } } : null),
                          style: {
                            ...S.warnChip,
                            bottom: warnBottom,
                            ...(latestRun ? { cursor: 'pointer', fontFamily: 'inherit', fontWeight: 'inherit', outline: 'none' } : null),
                            maxWidth: direction === 'tb' ? 'calc(100% - 20px)' : 'calc(100% - 72px)',
                          },
                          title: warnTitle,
                          onMouseDown: (e) => e.stopPropagation(),
                        }, '⚠ ', h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 } }, label), latestRun ? ' ↗' : null);
                      }
                      return h('div', {
                        style: {
                          position: 'absolute',
                          left: '10px',
                          right: (direction === 'tb' || isCondKind) ? '10px' : '64px',
                          bottom: warnBottom,
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px',
                          pointerEvents: 'none',
                          zIndex: 7,
                        },
                      },
                        h(latestRun ? 'button' : 'div', {
                          ...(latestRun ? { type: 'button', onClick: (e) => { e.stopPropagation(); openNodeSession(node); } } : null),
                          style: {
                            ...S.warnChip,
                            position: 'static',
                            left: 'auto',
                            bottom: warnBottom,
                            flex: '0 1 auto',
                            minWidth: 0,
                            maxWidth: '100%',
                            pointerEvents: 'auto',
                            ...(latestRun ? { cursor: 'pointer', fontFamily: 'inherit', fontWeight: 'inherit', outline: 'none' } : null),
                          },
                          title: warnTitle,
                          onMouseDown: (e) => e.stopPropagation(),
                        }, '⚠ ', h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 } }, label), latestRun ? ' ↗' : null),
                        h('button', {
                          type: 'button',
                          'data-stop-node': node.id,
                          disabled: isNodeStopping,
                          style: {
                            ...S.nodeStopBtn,
                            position: 'static',
                            flex: '0 0 auto',
                            pointerEvents: 'auto',
                            opacity: isNodeStopping ? 0.55 : 1,
                            cursor: isNodeStopping ? 'not-allowed' : 'pointer',
                          },
                          title: t('stopNodeTip'),
                          onMouseDown: (e) => e.stopPropagation(),
                          onMouseEnter: (e) => { if (!isNodeStopping) e.currentTarget.style.background = 'rgba(229,83,75,0.24)'; },
                          onMouseLeave: (e) => { e.currentTarget.style.background = 'rgba(229,83,75,0.12)'; },
                          onClick: (e) => { e.stopPropagation(); stopSingleNode(node); },
                        }, '⏹'),
                      );
                    })()
                  : (() => {
                      const latestRun = !isLeadKind ? runsById[node.id] : null;
                      const statusColor = isLeadReady ? '#2f81f7'
                        : isLeadDone ? '#3fb950'
                          : isLeadKind ? C.dim
                            : nodeStatus === 'running' ? '#2f81f7'
                              : nodeStatus === 'failed' ? '#e5534b'
                                : nodeStatus === 'done' ? '#3fb950' : C.dim;
                      const statusTint = isLeadReady || nodeStatus === 'running'
                        ? 'rgba(47,129,247,0.14)'
                        : nodeStatus === 'stopped'
                          ? 'rgba(140,140,140,0.14)'
                          : nodeStatus === 'failed'
                            ? 'rgba(229,83,75,0.14)'
                            : isDone
                              ? 'rgba(63,185,80,0.14)'
                              : 'transparent';
                      const statusLabel = isPruned ? t('stPruned')
                        : isOrphan ? t('stOrphan')
                          : isSoloLead ? t('stSoloLead')
                            : isLeadReady ? t('stLeadReady')
                              : isLeadDone ? t('stDone')
                                : isLeadKind ? t('stLead')
                                  : nodeStatus === 'running' ? t('stRunning')
                                    : nodeStatus === 'stopped' ? t('stStopped')
                                      : nodeStatus === 'failed' ? t('stFailed')
                                        : nodeStatus === 'done' ? t('stDone') : t('stPending');
                      const glyph = nodeStatus === 'running'
                        ? h('span', {
                            className: fxLevel !== 'minimal' ? 'dsh-wc-dot-live' : undefined,
                            style: { width: '6px', height: '6px', borderRadius: '50%', background: statusColor, flex: '0 0 auto' },
                          })
                        : isLeadReady ? h('span', { className: fxLevel !== 'minimal' ? 'dsh-wc-dot-live' : undefined }, '⏸')
                          : isDone ? '✓'
                            : nodeStatus === 'stopped' ? '⏹'
                              : nodeStatus === 'failed' ? '✕' : null;
                      const isNodeStopping = Boolean(stoppingNodeIds[node.id]);
                      const renderNodeStopBtn = () => h('button', {
                        type: 'button',
                        'data-stop-node': node.id,
                        disabled: isNodeStopping,
                        style: {
                          ...S.nodeStopBtn,
                          opacity: isNodeStopping ? 0.55 : 1,
                          cursor: isNodeStopping ? 'not-allowed' : 'pointer',
                        },
                        title: t('stopNodeTip'),
                        onMouseDown: (e) => e.stopPropagation(),
                        onMouseEnter: (e) => { if (!isNodeStopping) e.currentTarget.style.background = 'rgba(229,83,75,0.24)'; },
                        onMouseLeave: (e) => { e.currentTarget.style.background = 'rgba(229,83,75,0.12)'; },
                        onClick: (e) => { e.stopPropagation(); stopSingleNode(node); },
                      }, '⏹');
                      const rowBottom = (direction === 'tb' && !isCondKind) ? '28px' : '4px';
                      if (latestRun) {
                        const label = enabled ? statusLabel : t('openChat');
                        const color = enabled ? statusColor : C.accent;
                        const bg = enabled && statusTint !== 'transparent' ? statusTint : C.elevated;
                        const btnEl = h('button', {
                          type: 'button',
                          style: {
                            ...S.statusBtn,
                            ...(isRunning ? { position: 'static', left: 'auto', bottom: 'auto' } : { bottom: rowBottom }),
                            color, background: bg, borderColor: color === C.dim ? C.border : color,
                          },
                          title: t('tipOpenRun'),
                          onMouseDown: (e) => e.stopPropagation(),
                          onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
                          onMouseLeave: (e) => { e.currentTarget.style.background = bg; },
                          onClick: (e) => { e.stopPropagation(); openNodeSession(node); },
                        }, enabled ? glyph : null, label, ' ↗');
                        if (!isRunning) return btnEl;
                        return h('div', { style: { ...S.statusRow, bottom: rowBottom } }, btnEl, renderNodeStopBtn());
                      }
                      if (!enabled) return null;
                      const chipBottom = (direction === 'tb' && !isCondKind) ? '28px' : '5px';
                      const chipEl = h('div', {
                        style: {
                          ...S.statusChip,
                          ...(isRunning ? { position: 'static', left: 'auto', bottom: 'auto' } : { bottom: chipBottom }),
                          color: statusColor,
                          background: statusTint,
                          border: statusTint !== 'transparent' ? ('1px solid ' + statusColor) : 'none',
                        },
                        title: isLeadReady ? t('tipLeadReady') : (isLeadKind ? t('tipLead') : (isOrphan ? t('tipOrphan') : t('tipStatus'))),
                      }, glyph, statusLabel);
                      if (!isRunning) return chipEl;
                      return h('div', { style: { ...S.statusRow, bottom: chipBottom } }, chipEl, renderNodeStopBtn());
                    })(),
                isEntry
                  ? h('div', { style: S.titleReadonly }, t('leadThis'))
                  : (nodeTitleEditId === node.id
                    ? h('input', {
                        style: S.title,
                        value: node.label,
                        autoFocus: true,
                        onMouseDown: (e) => e.stopPropagation(),
                        onFocus: () => setSelectedIds([node.id]),
                        onBlur: () => setNodeTitleEditId((cur) => (cur === node.id ? null : cur)),
                        onKeyDown: (e) => {
                          if ((e.nativeEvent && e.nativeEvent.isComposing) || e.keyCode === 229) return;
                          if (e.key === 'Enter' || e.key === 'Escape') {
                            e.preventDefault();
                            e.stopPropagation();
                            setNodeTitleEditId(null);
                          }
                        },
                        onChange: (e) => updateNode(node.id, { label: e.target.value }),
                      })
                    : h('div', {
                        style: { ...S.titleReadonly, cursor: 'grab' },
                        onMouseDown: (e) => onNodeDown(e, node.id, { clickTitle: true }),
                      }, node.label || '')),
                isEntry
                  ? h(React.Fragment, null,
                    h('div', { style: S.leadLabel },
                      h('span', { style: S.fieldLabel }, t('task')),
                      h('button', {
                        type: 'button',
                        style: S.condAddBtn,
                        title: t('tipExpandEdit'),
                        onMouseDown: (e) => e.stopPropagation(),
                        onClick: () => { setRefsEditFor(null); setRoleEditFor(roleEditFor === node.id ? null : node.id); },
                      }, '⤢'),
                    ),
                    h('textarea', {
                      style: S.task,
                      value: node.task || '',
                      placeholder: t('taskPh'),
                      onMouseDown: (e) => e.stopPropagation(),
                      onFocus: () => setSelectedIds([node.id]),
                      onChange: (e) => updateNode(node.id, { task: e.target.value }),
                    }),
                    roleEditFor === node.id && h('div', {
                      style: S.rolePopover,
                      onMouseDown: (e) => e.stopPropagation(),
                    },
                      h('textarea', {
                        style: S.roleArea,
                        value: node.task || '',
                        placeholder: t('taskPh'),
                        autoFocus: true,
                        onChange: (e) => updateNode(node.id, { task: e.target.value }),
                      }),
                    ),
                  )
                  : isLeadKind
                    ? h(React.Fragment, null,
                      h('div', { style: S.leadLabel },
                        h('span', { style: S.fieldLabel }, t('role')),
                        h('button', {
                          type: 'button',
                          style: S.condAddBtn,
                          title: t('tipExpandEdit'),
                          onMouseDown: (e) => e.stopPropagation(),
                          onClick: () => { setRefsEditFor(null); setRoleEditFor(roleEditFor === node.id ? null : node.id); },
                        }, '⤢'),
                      ),
                      h('textarea', {
                        style: S.task,
                        value: node.role || '',
                        placeholder: t('rolePhLead'),
                        onMouseDown: (e) => e.stopPropagation(),
                        onFocus: () => setSelectedIds([node.id]),
                        onChange: (e) => updateNode(node.id, { role: e.target.value }),
                      }),
                      roleEditFor === node.id && h('div', {
                        style: S.rolePopover,
                        onMouseDown: (e) => e.stopPropagation(),
                      },
                        h('textarea', {
                          style: S.roleArea,
                          value: node.role || '',
                          placeholder: t('rolePhLead'),
                          autoFocus: true,
                          onChange: (e) => updateNode(node.id, { role: e.target.value }),
                        }),
                      ),
                    )
                    : isCondKind
                      ? h(React.Fragment, null,
                        h('div', { style: S.fieldModel },
                          h('span', { style: lang === 'en' ? S.fieldLabelEn : S.fieldLabel }, t('model')),
                          modelControl(node),
                        ),
                        h('div', { style: S.fieldReason },
                          h('span', { style: lang === 'en' ? S.fieldLabelEn : S.fieldLabel }, t('reason')),
                          reasoningControl(node),
                        ),
                        h('div', { style: S.fieldScope },
                          h('span', { style: lang === 'en' ? S.fieldLabelEn : S.fieldLabel }, t('fallbackModel')),
                          fallbackControl(node),
                        ),
                        h('div', { style: S.condLabelRow },
                          h('span', {
                            style: {
                              flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis',
                              fontSize: '9px', color: C.dim, whiteSpace: 'nowrap',
                            },
                            title: t('condLabel'),
                          }, t('condLabel')),
                          h('div', { style: S.condBtnGroup },
                            direction === 'tb' && h('button', {
                              type: 'button',
                              style: S.condAddBtn,
                              title: t('tipCondSide'),
                              onMouseDown: (e) => e.stopPropagation(),
                              onClick: () => updateNode(node.id, { tbSide: node.tbSide === 'left' ? 'right' : 'left' }),
                            }, node.tbSide === 'left' ? t('condSideL') : t('condSideR')),
                            h('button', {
                              type: 'button',
                              style: node.multiMatch ? S.condModeBtnOn : S.condAddBtn,
                              title: t('tipMatchMode'),
                              onMouseDown: (e) => e.stopPropagation(),
                              onClick: () => updateNode(node.id, { multiMatch: !node.multiMatch }),
                            }, node.multiMatch ? t('matchMulti') : t('matchSingle')),
                            h('button', {
                              type: 'button',
                              style: S.condAddBtn,
                              title: t('tipExpandEdit'),
                              onMouseDown: (e) => e.stopPropagation(),
                              onClick: () => { setRefsEditFor(null); setRoleEditFor(roleEditFor === node.id ? null : node.id); },
                            }, '⤢'),
                            conditionBranchesForUI(node, lang).length < 16 && h('button', {
                              type: 'button',
                              style: S.condAddBtn,
                              onMouseDown: (e) => e.stopPropagation(),
                              onMouseEnter: (e) => { e.currentTarget.style.color = C.text; e.currentTarget.style.borderColor = C.accent; },
                              onMouseLeave: (e) => { e.currentTarget.style.color = C.dim; e.currentTarget.style.borderColor = C.border; },
                              onClick: () => addConditionBranch(node),
                            }, t('addBranch')),
                          ),
                        ),
                        h('textarea', {
                          style: S.condArea,
                          value: node.role || '',
                          placeholder: t('condPh'),
                          onMouseDown: (e) => e.stopPropagation(),
                          onFocus: () => setSelectedIds([node.id]),
                          onChange: (e) => updateNode(node.id, { role: e.target.value }),
                        }),
                        roleEditFor === node.id && h('div', {
                          style: S.rolePopover,
                          onMouseDown: (e) => e.stopPropagation(),
                        },
                          h('textarea', {
                            style: S.roleArea,
                            value: node.role || '',
                            placeholder: t('condPh'),
                            autoFocus: true,
                            onChange: (e) => updateNode(node.id, { role: e.target.value }),
                          }),
                        ),
                      )
                      : h(React.Fragment, null,
                      h('div', { style: S.fieldModel },
                        h('span', { style: lang === 'en' ? S.fieldLabelEn : S.fieldLabel }, t('model')),
                        modelControl(node),
                      ),
                      h('div', { style: S.fieldReason },
                        h('span', { style: lang === 'en' ? S.fieldLabelEn : S.fieldLabel }, t('reason')),
                        reasoningControl(node),
                      ),
                      h('div', { style: S.fieldScope },
                        h('span', { style: lang === 'en' ? S.fieldLabelEn : S.fieldLabel }, t('scope')),
                        scopeToggle(node),
                      ),
                      h('div', { style: S.fieldFallback },
                        h('span', { style: lang === 'en' ? S.fieldLabelEn : S.fieldLabel }, t('fallbackModel')),
                        fallbackControl(node),
                      ),
                      h('div', { style: S.fieldMemory },
                        h('span', { style: lang === 'en' ? S.fieldLabelEn : S.fieldLabel }, t('memory')),
                        memoryToggle(node),
                      ),
                      h('div', { style: S.fieldRole },
                        h('span', { style: lang === 'en' ? S.fieldLabelEn : S.fieldLabel }, t('role')),
                        h('div', { style: { display: 'flex', alignItems: 'center', gap: '4px', flex: '1 1 auto', minWidth: 0 } },
                          h('input', {
                            style: {
                              flex: '1 1 auto', minWidth: 0, height: '18px', boxSizing: 'border-box',
                              padding: '0 5px', borderRadius: '4px',
                              border: '1px solid ' + C.border, background: C.base, color: C.text,
                              fontSize: '10px', lineHeight: '14px', outline: 'none', userSelect: 'text',
                            },
                            value: node.role || '',
                            placeholder: t('rolePhAgent'),
                            onMouseDown: (e) => e.stopPropagation(),
                            onFocus: () => setSelectedIds([node.id]),
                            onChange: (e) => updateNode(node.id, { role: e.target.value }),
                          }),
                          h('button', {
                            style: { ...S.condAddBtn, height: '18px', padding: '0 5px', flex: '0 0 auto' },
                            type: 'button',
                            title: t('tipExpandEdit'),
                            onMouseDown: (e) => e.stopPropagation(),
                            onMouseEnter: (e) => { e.currentTarget.style.color = C.text; e.currentTarget.style.borderColor = C.accent; },
                            onMouseLeave: (e) => { e.currentTarget.style.color = C.dim; e.currentTarget.style.borderColor = C.border; },
                            onClick: () => { setRefsEditFor(null); setRoleEditFor(roleEditFor === node.id ? null : node.id); },
                          }, '⤢'),
                        ),
                      ),
                      roleEditFor === node.id && h('div', {
                        style: S.rolePopover,
                        onMouseDown: (e) => e.stopPropagation(),
                      },
                        h('textarea', {
                          style: S.roleArea,
                          value: node.role || '',
                          placeholder: t('rolePhAgent'),
                          autoFocus: true,
                          onChange: (e) => updateNode(node.id, { role: e.target.value }),
                        }),
                      ),
                    ),
                selectedIds.includes(node.id) && node.id !== 'lead' && h('div', {
                  style: S.nodeDelete,
                  title: t('delNodeTip'),
                  onMouseDown: (e) => e.stopPropagation(),
                  onClick: () => deleteNode(node.id),
                }, '×'),
                showVerdictChip && h('button', {
                  type: 'button',
                  style: {
                    ...S.verdictChip,
                    color: verdictInfo.tone === 'failed' ? '#e5534b' : (verdictInfo.tone === 'warn' ? '#d29922' : '#3fb950'),
                    borderColor: verdictInfo.tone === 'failed' ? 'rgba(229,83,75,0.65)' : (verdictInfo.tone === 'warn' ? 'rgba(210,153,34,0.65)' : 'rgba(63,185,80,0.55)'),
                  },
                  title: (condDecision && condDecision.reason ? condDecision.reason + '\n' : '') + t('tipVerdictChip'),
                  onMouseDown: (e) => e.stopPropagation(),
                  onClick: (e) => {
                    e.stopPropagation();
                    setDecisionViewFor(decisionViewFor === node.id ? null : node.id);
                  },
                }, verdictInfo.text),
                showVerdictChip && decisionViewFor === node.id && condDecision && h('div', {
                  style: S.verdictPopover,
                  onMouseDown: (e) => e.stopPropagation(),
                },
                  h('div', {
                    style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '5px', fontWeight: 600, fontSize: '11px' },
                  },
                    h('span', null, t('verdictReasonTitle')),
                    h('button', {
                      type: 'button',
                      style: { background: 'transparent', border: 'none', color: C.dim, cursor: 'pointer', fontSize: '12px', padding: '0 2px' },
                      onClick: () => setDecisionViewFor(null),
                    }, '×'),
                  ),
                  Array.isArray(condDecision.branchLabels) && condDecision.branchLabels.length > 0 && h('div', {
                    style: { fontSize: '10px', color: '#3fb950', marginBottom: '4px' },
                  }, t('verdictMatched') + condDecision.branchLabels.join(' · ')),
                  condDecision.fallbackLead && h('div', {
                    style: { fontSize: '10px', color: '#d29922', marginBottom: '4px' },
                  }, t('verdictFallback') + condDecision.fallbackLead),
                  h('div', {
                    style: { maxHeight: '140px', overflowY: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: C.text, fontSize: '11px' },
                  }, (condDecision.reason && String(condDecision.reason).trim()) || t('verdictNoReason')),
                ),
                refsControlBtn(node),
                refsPopoverEl(node),
                renderBand(node),
              );
            }),
          ),
        ),
        ),
      );
    }

    // === SECTION: module-tail — inject/apply registration and __test exports ===
    return {
      inject: ['slots', 'sessions', 'remote', 'remote.session', 'sidebarRight'],
      apply(ctx) {
        try {
        hostCtx = ctx;
        workspaceFilesService = null;
        ctx.inject(['sidebarRightTabs'], (scope) => {
          scope.effect(() => scope.sidebarRightTabs.register({
            id: TAB_ID,
            kind: KIND,
            // Keep the tab (and its canvas state) alive while the pane is closed.
            keepMounted: true,
            title: () => 'Workflow',
            guide: [{
              id: 'workflow-canvas',
              order: 100,
              title: () => 'Workflow canvas',
              description: () => pick('画一张子代理流程图', 'Sketch a subagent workflow'),
            }],
          }), 'workflow-canvas: tab type');

          scope.effect(() => scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
            name: 'sidebar.right.pane.tab',
            key: TAB_ID,
            // Key by sessionId so keepMounted reuse across session switches can never overwrite another session's storage.
          }, (props) => h(CanvasBoundary, null, h(WorkflowCanvas, { ...props, key: (props && props.sessionId) || '__global__' })))), 'workflow-canvas: tab body');
        });
        } catch (error) {
          try { console.error('[workflow-canvas] apply failed', error); } catch (_e) { /* ignore */ }
        }
      },
      __test: { I18N, S, canvasActivityKey, WorkflowCanvas, loadLang, mapLocaleToCanvasLang, filterPresetEntries, isDockElementHidden, sanitizeSessionFileBaseUI, extractCanvasJsonFromText, findNearestInputSnap, topoOrder, wouldCycle, classifyCanvasNodes, nodeActivityStyle, soloLeadNodeIds, layoutGraph, builtinTemplates, deadEndNodeIds, nextEffectLevel, nextMaxParallel, dropdownAlign, zoomAroundPoint, scrubZoom, applyPanStep, normalizeDirection, loadDefaultDirection, saveDefaultDirection, loadPresets, savePresets, buildPlan, loadDoc, saveDoc, pruneSessionStorage, storageKey, socketCenterY, nodeHeight, conditionBranchesForUI, distanceToEdge, edgeCurve, compatibleTargetsForWire, conditionVerdictSummary, entryRunButtonState, stopButtonState, deriveLeadStatuses, loopProgressDisplay, formatDurationMs, buildRunSummaryView, formatRunSummaryMarkdown, outputSocketX, inputSocketPos, outputSocketPos, normalizeRefsUI, edgeKeyUI, COMMENT_COLORS, COMMENT_FONT_SIZES, normalizeCommentsUI, nodesInsideComment, boundsForNodes, refitCommentsAfterLayout, commentHeaderScale, resizeCommentBox, mergeCommentsForDoc, clampMenuPos, cloneSelection, nextSelectionOnNodeClick, DEFAULT_SHORTCUTS, normalizeShortcut, formatShortcutFromEvent, matchesShortcut, applyShortcutBinding, normalizeMaxIterationsUI, loopMemberIdsUI, loopGroupsForUI, pruneInvalidLoopEdges, canLinkAsLoop, analyzeLoopSelection, loopEdgeArc },
    };
  },
});

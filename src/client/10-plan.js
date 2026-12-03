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


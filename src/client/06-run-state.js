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
    function entryRunButtonState({ enabled, task, sessionRunning, waitingLead, triggering, deliveryPending, lang }) {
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
      if (deliveryPending) {
        return {
          state: 'delivering',
          disabled: true,
          label: en ? 'Awaiting reply…' : '等待本轮回复…',
          title: en
            ? 'The workflow finished; the main chat is still writing the Lead’s final reply. It becomes Done when that reply completes.'
            : '流程已执行完，主对话正在输出 Lead 的最终回复；回复结束后才会标记为已完成。',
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
      const leadDeliveryStates = new Map();
      if (!enabled) return { leadReadyIds, leadDoneIds, leadDeliveryStates };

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

      // Terminal-Lead delivery is authoritative over `done`: the engine finished, but the
      // Lead's answer is written by the root conversation afterwards.
      const delivery = runState && runState.delivery && typeof runState.delivery === 'object'
        ? runState.delivery
        : null;
      if (delivery && delivery.leadId !== undefined && delivery.leadId !== null) {
        const lid = String(delivery.leadId);
        const ds = typeof delivery.state === 'string' ? delivery.state : '';
        leadReadyIds.delete(lid);
        if (ds === 'delivered') {
          leadDoneIds.add(lid);
          leadDeliveryStates.set(lid, 'delivered');
        } else if (ds === 'pending') {
          leadDoneIds.delete(lid);
          leadDeliveryStates.set(lid, 'delivering');
        } else if (ds === 'aborted') {
          leadDoneIds.delete(lid);
          leadDeliveryStates.set(lid, 'aborted');
        } else if (ds === 'failed' || ds === 'incomplete') {
          leadDoneIds.delete(lid);
          leadDeliveryStates.set(lid, 'failed');
        } else if (ds === 'empty') {
          leadDoneIds.delete(lid);
          leadDeliveryStates.set(lid, 'empty');
        } else {
          leadDoneIds.delete(lid);
          leadDeliveryStates.set(lid, 'unknown');
        }
      }

      // If the backend reported a terminal or explicit paused runState, treat it as authoritative
      // instead of guessing ready Leads from historical child statuses.
      const authoritativeStatus = runState && typeof runState.status === 'string' ? runState.status : '';
      if (authoritativeStatus === 'halted' || authoritativeStatus === 'done' || authoritativeStatus === 'idle' || authoritativeStatus === 'need-lead') {
        return { leadReadyIds, leadDoneIds, leadDeliveryStates };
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
      return { leadReadyIds, leadDoneIds, leadDeliveryStates };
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

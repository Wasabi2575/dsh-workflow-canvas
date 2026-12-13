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
      const delivery = runState.delivery && typeof runState.delivery === 'object' ? runState.delivery : null;
      // Engine-done terminal Lead: the root conversation may still be writing its answer.
      const deliveryPending = Boolean(delivery && delivery.state === 'pending'
        && typeof delivery.startedAt === 'number' && status === 'done');
      const isLive = status === 'running' || status === 'need-lead' || deliveryPending;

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
      let endedAt = (sum && typeof sum.endedAt === 'number')
        ? sum.endedAt
        : (!isLive && maxNodeEnd !== null
          ? maxNodeEnd
          : (!isLive && fb && typeof fb.endedAt === 'number' ? fb.endedAt : null));
      if (deliveryPending) {
        endedAt = null;
      } else if (delivery && delivery.state !== 'unknown' && typeof delivery.endedAt === 'number') {
        endedAt = endedAt !== null ? Math.max(endedAt, delivery.endedAt) : delivery.endedAt;
      }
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

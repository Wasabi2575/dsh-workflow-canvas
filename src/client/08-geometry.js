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


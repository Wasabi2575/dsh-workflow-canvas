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
      __test: { I18N, S, canvasActivityKey, WorkflowCanvas, loadLang, mapLocaleToCanvasLang, filterPresetEntries, isDockElementHidden, sanitizeSessionFileBaseUI, extractCanvasJsonFromText, findNearestInputSnap, topoOrder, wouldCycle, classifyCanvasNodes, nodeActivityStyle, soloLeadNodeIds, layoutGraph, builtinTemplates, deadEndNodeIds, nextEffectLevel, nextMaxParallel, dropdownAlign, zoomAroundPoint, scrubZoom, applyPanStep, normalizeDirection, loadDefaultDirection, saveDefaultDirection, loadPresets, savePresets, buildPlan, loadDoc, saveDoc, pruneSessionStorage, storageKey, socketCenterY, nodeHeight, conditionBranchesForUI, distanceToEdge, edgeCurve, compatibleTargetsForWire, conditionVerdictSummary, entryRunButtonState, stopButtonState, deriveLeadStatuses, loopProgressDisplay, formatDurationMs, buildRunSummaryView, formatRunSummaryMarkdown, outputSocketX, inputSocketPos, outputSocketPos, normalizeRefsUI, edgeKeyUI, COMMENT_COLORS, COMMENT_FONT_SIZES, normalizeCommentsUI, nodesInsideComment, boundsForNodes, refitCommentsAfterLayout, commentHeaderScale, resizeCommentBox, mergeCommentsForDoc, clampMenuPos, cloneSelection, nextSelectionOnNodeClick, DEFAULT_SHORTCUTS, normalizeShortcut, formatShortcutFromEvent, matchesShortcut, applyShortcutBinding, normalizeMaxIterationsUI, loopMemberIdsUI, loopGroupsForUI, pruneInvalidLoopEdges, canLinkAsLoop, analyzeLoopSelection, loopEdgeArc, orderModelGroups, modelProviderName },
    };
  },
});

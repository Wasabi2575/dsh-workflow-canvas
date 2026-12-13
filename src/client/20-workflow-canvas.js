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

    // DSH's composer orders DeepSeek's own routes first and keeps third-party
    // providers in catalog order; the canvas menu mirrors that exactly.
    const MODEL_PROVIDER_ORDER = ['deepseek-account', 'deepseek-official'];
    const orderModelGroups = (groups) => {
      const list = Array.isArray(groups) ? groups.filter(Boolean) : [];
      const rank = (group) => {
        const i = MODEL_PROVIDER_ORDER.indexOf(group && group.id);
        return i === -1 ? MODEL_PROVIDER_ORDER.length : i;
      };
      return list
        .map((group, i) => ({ group, i }))
        .sort((a, b) => rank(a.group) - rank(b.group) || a.i - b.i)
        .map((entry) => entry.group);
    };
    const modelProviderName = (group, translate) => {
      if (group && group.id === 'deepseek-account') return translate('providerAccount');
      return (group && (group.name || group.id)) || '';
    };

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
      const [selectedCommentIds, setSelectedCommentIds] = useState([]);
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
      // Main-chat selection, used when a node inherits the model (and its reasoning levels).
      const [mainSelection, setMainSelection] = useState(null);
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
      const selectedCommentIdsRef = useRef(selectedCommentIds);
      selectedCommentIdsRef.current = selectedCommentIds;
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
        for (const group of orderModelGroups(groups)) {
          for (const model of (group && Array.isArray(group.models) ? group.models : [])) {
            flat.push({
              provider: group.id,
              // Keep the catalog's raw name here; the localized label is applied at render
              // time so an in-place DSH locale switch updates the menu without a refetch.
              providerName: (group && (group.name || group.id)) || '',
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
        // DSH 0.3: the catalog lives on the `models` Remote namespace;
        // `remote.session.modelCatalog()` was removed in 0.2.3-alpha.3.
        // Resolve lazily so a missing namespace never fails plugin load.
        let modelsRemote = null;
        try {
          if (hostCtx && typeof hostCtx.get === 'function') {
            modelsRemote = hostCtx.get('remote.models') || null;
          }
        } catch (_e) { /* service absent */ }
        if (!modelsRemote) {
          try {
            modelsRemote = (hostCtx && hostCtx.remote && hostCtx.remote.models) || null;
          } catch (_e) { /* proxy refuses unknown namespaces */ }
        }
        if (!modelsRemote || typeof modelsRemote.catalog !== 'function') {
          if (isAlive()) setModelsLoading(false);
          return;
        }
        modelsRemote.catalog().then((res) => {
          if (!isAlive() || !res || !res.ok) return;
          const flat = flattenModelGroups(res.value && res.value.groups);
          cachedModels = flat;
          setModels(flat);
          const mainSel = res.value && (res.value.default || res.value.current);
          if (mainSel) setMainSelection(mainSel);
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
                if (snap) setMainSelection(snap.pending || snap.current || null);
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
              if (snap) setMainSelection(snap.pending || snap.current || null);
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
          } catch (_e) { /* fall back to remote.models.catalog */ }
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
       * using DSH 0.3.0-rc.1 verified APIs:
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
        const targets = curSel.filter((id) => id !== 'lead');
        const dropComments = new Set(selectedCommentIdsRef.current);
        if (!targets.length && !dropComments.size) {
          if (curSel.length) flash(t('leadLocked'));
          return;
        }
        const drop = new Set(targets);
        pushSnapshot();
        const nextNodes = nodesRef.current.filter((n) => !drop.has(n.id));
        const remainingEdges = edgesRef.current.filter((e) => !drop.has(e.from) && !drop.has(e.to));
        const { edges: cleaned } = pruneInvalidLoopEdges(nextNodes, remainingEdges);
        setNodes(nextNodes);
        setEdges(cleaned);
        if (dropComments.size) {
          setComments((cs) => cs.filter((c) => !dropComments.has(c.id)));
          setCommentEditFor(null);
          setCommentTitleEditId(null);
          setCommentBodyEditId(null);
        }
        setSelectedIds([]);
        setSelectedCommentIds([]);
        setLoopEditEdgeId(null);
        setNodeTitleEditId(null);
        const parts = [];
        if (targets.length) parts.push(targets.length === 1 ? t('deletedNode') : t('deletedNodes') + ' ×' + targets.length);
        if (dropComments.size) parts.push(t('commentDeleted'));
        flash(parts.join(' · '));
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
          color: 'blue',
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
        const additive = Boolean(e.shiftKey || e.ctrlKey || e.metaKey);
        const already = selectedCommentIdsRef.current.includes(cm.id);
        if (additive && already) {
          setSelectedCommentIds(selectedCommentIdsRef.current.filter((id) => id !== cm.id));
          return;
        }
        setSelectedCommentIds(additive ? selectedCommentIdsRef.current.concat([cm.id]) : [cm.id]);
        if (!additive) setSelectedIds([]);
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
        if (!additive) setSelectedCommentIds([]);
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
            if (selectedIdsRef.current.length || selectedCommentIdsRef.current.length) {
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
        if (selectedCommentIds.length) setSelectedCommentIds([]);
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
          const hit = hitTest(next);
          setSelectedIds(hit.nodeIds);
          setSelectedCommentIds(hit.commentIds);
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
          const hit = hitTest(finalRect);
          setSelectedIds(hit.nodeIds);
          setSelectedCommentIds(hit.commentIds);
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
      const mainModelEntry = () => {
        if (!mainSelection) return undefined;
        return models.find((m) => m.provider === mainSelection.provider && m.model === mainSelection.model)
          || models.find((m) => m.model === mainSelection.model);
      };
      // A node without an explicit model inherits the main chat's route, so its reasoning
      // levels must come from that route rather than a generic fallback list.
      const reasoningEntry = (node) => modelEntry(node) || (!node.model ? mainModelEntry() : undefined);
      // Mirrors DSH's composer policy (dsh-client-ui-model-selection): DeepSeek's own routes
      // hide the `off` level unless it is the model's declared default, because thinking-off
      // conversations give poor results. The node card must follow the same policy.
      const OFF_HIDDEN_PROVIDERS = new Set(['deepseek-account', 'deepseek-official']);
      const reasoningPolicy = (node) => {
        const entry = reasoningEntry(node);
        const provider = node.model
          ? (node.provider || (entry && entry.provider) || '')
          : ((mainSelection && mainSelection.provider) || (entry && entry.provider) || '');
        const hidesOff = OFF_HIDDEN_PROVIDERS.has(provider);
        const defaultEffort = entry && entry.defaultEffort;
        return { entry, hidesOff, defaultEffort, offHidden: hidesOff && defaultEffort !== 'off' };
      };
      const modelLabel = (node) => {
        const hit = modelEntry(node);
        return hit ? (hit.modelName || hit.model) : (node.model || t('modelDefaultShort'));
      };
      // Reasoning ids are adapter-declared per model; '' means "use the model default".
      const reasoningOptions = (node) => {
        const { entry, offHidden } = reasoningPolicy(node);
        const ids = ((entry && entry.efforts) || []).map((e) => e.id);
        const visible = offHidden ? ids.filter((id) => id !== 'off') : ids;
        const offered = visible.length ? visible : REASONING_FALLBACK;
        // A default-model node offers "follow main chat"; an explicit model with a declared
        // default effort offers that effort as its default (no separate "default" row).
        if (!node.model || !(entry && entry.defaultEffort)) return ['', ...offered];
        return offered;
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
            rows.push(h('div', { key: 'h-' + m.provider, style: S.menuHead },
              modelProviderName({ id: m.provider, name: m.providerName }, t)));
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
        const policy = reasoningPolicy(node);
        const entry = policy.entry;
        const isModelDefault = !node.model;
        const defaultId = entry && entry.defaultEffort ? entry.defaultEffort : '';
        // Empty storage means "follow main chat" for a default-model node, or the model's own
        // declared default for an explicit model (DeepSeek: high). A model without a declared
        // default shows DSH's literal "Default" provider-default label.
        const currentId = node.reasoning || (isModelDefault ? '' : defaultId);
        const labelOf = (id) => {
          if (!id) return isModelDefault ? t('defaultEffort') : t('providerDefault');
          const found = entry && entry.efforts ? entry.efforts.find((e) => e.id === id) : undefined;
          return (found && (found.name || found.id)) || id;
        };
        const rows = reasoningOptions(node).map((id, i) => {
          const selected = currentId === id;
          return h('div', {
            key: 'r' + i,
            style: selected ? { ...S.menuRow, background: C.hover, color: C.accent } : S.menuRow,
            title: id === ''
              ? (isModelDefault
                ? t('tipReasoningDefaultInherit')
                : (defaultId ? t('tipReasoningDefaultModel') : t('tipReasoningProviderDefault')))
              : undefined,
            onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
            onMouseLeave: (e) => { e.currentTarget.style.background = selected ? C.hover : 'transparent'; },
            onClick: () => {
              // Selecting the declared default keeps storage canonical (`''`).
              const next = (!isModelDefault && defaultId && id === defaultId) ? '' : id;
              updateNode(node.id, { reasoning: next });
              setOpenModelFor(null);
            },
          }, labelOf(id));
        });
      return h('div', { ref: isOpen ? dropdownRef : undefined, style: { position: 'relative', flex: '1 1 auto', minWidth: 0 } },
          h('button', {
            style: S.selectBtn,
            type: 'button',
            title: node.reasoning
              ? (policy.offHidden && node.reasoning === 'off' ? t('tipReasoningOffHidden') : t('tipModel'))
              : (isModelDefault
                ? t('tipReasoningDefaultInherit')
                : (defaultId ? t('tipReasoningDefaultModel') : t('tipReasoningProviderDefault'))),
            onMouseDown: (e) => e.stopPropagation(),
            onClick: () => setOpenModelFor(isOpen ? null : key),
          },
            h('span', { style: S.selectText }, labelOf(currentId)),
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
            placeholder: t('modelDefaultShort'),
            title: node.model ? undefined : t('tipModelDefault'),
            onMouseDown: (e) => e.stopPropagation(),
            onChange: (e) => updateNode(node.id, { model: e.target.value }),
          });
        }
        const current = modelValue(node);
        const matched = modelEntry(node);
        const isOpen = openModelFor === node.id;
        const rows = [];
        const isDefault = !node.model;
        rows.push(h('div', {
          key: 'default-model',
          style: isDefault ? { ...S.menuRow, background: C.hover, color: C.accent } : S.menuRow,
          title: t('tipModelDefault'),
          onMouseEnter: (e) => { e.currentTarget.style.background = C.hover; },
          onMouseLeave: (e) => { e.currentTarget.style.background = isDefault ? C.hover : 'transparent'; },
          onClick: () => {
            updateNode(node.id, { provider: '', model: '', reasoning: '' });
            setOpenModelFor(null);
          },
        }, t('modelDefault')));
        let lastProvider = null;
        for (const m of models) {
          if (m.provider !== lastProvider) {
            rows.push(h('div', { key: 'h-' + m.provider, style: S.menuHead },
              modelProviderName({ id: m.provider, name: m.providerName }, t)));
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
            title: node.model ? undefined : t('tipModelDefault'),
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
      const selectedCommentSet = useMemo(() => new Set(selectedCommentIds), [selectedCommentIds]);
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
      const { leadReadyIds, leadDoneIds, leadDeliveryStates } = deriveLeadStatuses({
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
      // A terminal-Lead run is engine-done before the root conversation writes its answer.
      // `delivery.pending` owns that window; a terminal run never offers a stop action.
      const delivery = enabled && runState && runState.delivery && typeof runState.delivery === 'object'
        ? runState.delivery
        : null;
      const deliveryPending = Boolean(delivery && delivery.state === 'pending');
      const summaryById = (() => {
        const map = {};
        const rows = runState && runState.summary && Array.isArray(runState.summary.nodes)
          ? runState.summary.nodes
          : [];
        for (const row of rows) if (row && row.id) map[row.id] = row;
        return map;
      })();
      // A terminal `.run.json` can lag behind a freshly started run. A live node whose child
      // differs from the summary row proves the file is stale, so terminal authority is off.
      const summaryStale = Object.values(summaryById).some((row) => {
        if (!row || !row.childId) return false;
        const live = runsById[row.id];
        return Boolean(live && live.childId && live.childId !== row.childId);
      });
      const runTerminal = Boolean(enabled && !runTriggering && !summaryStale && runState
        && (runState.status === 'done' || runState.status === 'halted'));
      const runActive = Boolean(enabled && (runTriggering || runningNodesCount > 0
        || (runState && (runState.status === 'running' || runState.status === 'need-lead'))));
      const stopSuppressed = deliveryPending || runTerminal;
      const stopBtnView = stopSuppressed
        ? { ...stopBtn, visible: false, active: false, disabled: true }
        : stopBtn;
      const stopNodesAllowed = runActive && !stopSuppressed;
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
        const nodeIds = nodes
          .filter((n) => n.x + NODE_W >= left && n.x <= right && n.y + nodeHeight(n) >= top && n.y <= bottom)
          .map((n) => n.id);
        const commentIds = comments
          .filter((c) => c.x + c.w >= left && c.x <= right && c.y + c.h >= top && c.y <= bottom)
          .map((c) => c.id);
        return { nodeIds, commentIds };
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
            stopBtnView.visible && h('button', {
              type: 'button',
              disabled: stopBtnView.disabled,
              style: stopBtnView.active
                ? {
                    ...S.floatStop,
                    pointerEvents: 'auto',
                    opacity: stopBtnView.disabled ? 0.6 : 1,
                    cursor: stopBtnView.disabled ? 'not-allowed' : 'pointer',
                  }
                : {
                    ...S.floatStop,
                    pointerEvents: 'auto',
                    border: '1px solid ' + C.border,
                    color: C.dim,
                    opacity: 0.55,
                    cursor: 'not-allowed',
                  },
              title: stopBtnView.title,
              onMouseEnter: (e) => { if (stopBtnView.active && !stopBtnView.disabled) e.currentTarget.style.background = 'rgba(229,83,75,0.18)'; },
              onMouseLeave: (e) => { e.currentTarget.style.background = C.elevated; },
              onClick: () => { if (stopBtnView.active && !stopBtnView.disabled) stopWorkflow(); },
            }, stopBtnView.label),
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
              const isCommentSelected = selectedCommentSet.has(cm.id);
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
                  ...(isCommentSelected ? S.commentSel : null),
                  left: (cm.x + WORLD_PAD) + 'px',
                  top: (cm.y + WORLD_PAD) + 'px',
                  width: cm.w + 'px',
                  height: cm.h + 'px',
                  zIndex: isPopOpen ? 68 : (isCommentSelected ? 1 : 0),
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
              const rawNodeStatus = enabled
                ? (stoppedByUserIds.has(node.id) ? 'stopped' : statusById[node.id])
                : undefined;
              // A terminal run is authoritative: a node the client still remembers as
              // `running` settles to its published summary status instead of showing a
              // stop button on a finished run.
              const summaryRow = summaryById[node.id];
              const liveRunRow = runsById[node.id];
              const summaryConflicts = Boolean(summaryRow && summaryRow.childId
                && liveRunRow && liveRunRow.childId && summaryRow.childId !== liveRunRow.childId);
              const nodeStatus = (runTerminal && !runTriggering && rawNodeStatus === 'running' && !summaryConflicts)
                ? (summaryRow && summaryRow.status === 'done' ? 'done'
                  : summaryRow && summaryRow.status === 'failed' ? 'failed' : 'stopped')
                : rawNodeStatus;
              const isLeadReady = leadReadyIds.has(node.id);
              const isLeadDone = leadDoneIds.has(node.id);
              const leadDelivery = isLeadKind && leadDeliveryStates ? leadDeliveryStates.get(node.id) : null;
              const isRunning = !isLeadKind && nodeStatus === 'running';
              const isDone = (!isLeadKind && nodeStatus === 'done') || isLeadDone;
              const isFailed = !isLeadKind && nodeStatus === 'failed';
              const isPulsing = (isRunning || isLeadReady || leadDelivery === 'delivering') && fxLevel !== 'minimal';
              const nodeClass = 'dsh-wc-node'
                + (isPulsing ? (fxLevel === 'vivid' ? ' dsh-wc-running-vivid' : ' dsh-wc-running-std') : '');
              const stateStyle = isSelected
                ? S.nodeSel
                : isRunning || isLeadReady || leadDelivery === 'delivering'
                  ? { border: '1px solid #2f81f7', boxShadow: '0 0 0 1px rgba(47,129,247,0.45), 0 2px 8px rgba(0,0,0,0.22)' }
                  : isFailed
                    ? { border: '1px solid rgba(229,83,75,0.85)', boxShadow: '0 0 0 1px rgba(229,83,75,0.45), 0 0 12px rgba(229,83,75,0.18)' }
                    : isDone
                      ? { border: '1px solid rgba(63,185,80,0.55)' }
                      : isDeadEnd || hasNoOutgoing
                        ? { border: '1px solid rgba(210,153,34,0.55)' }
                        : null;
              const topBarBg = (isRunning || isLeadReady || leadDelivery === 'delivering') && fxLevel === 'vivid'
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
                        deliveryPending,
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
                        stopBtnView.active && h('button', {
                          type: 'button',
                          disabled: stopBtnView.disabled,
                          style: {
                            ...S.statusBtn,
                            position: 'static',
                            padding: '1px 5px',
                            color: '#e5534b',
                            background: 'rgba(229,83,75,0.14)',
                            borderColor: 'rgba(229,83,75,0.65)',
                            opacity: stopBtnView.disabled ? 0.6 : 1,
                            cursor: stopBtnView.disabled ? 'not-allowed' : 'pointer',
                            fontWeight: 600,
                          },
                          title: stopBtnView.title,
                          onMouseEnter: (e) => { if (!stopBtnView.disabled) e.currentTarget.style.background = 'rgba(229,83,75,0.24)'; },
                          onMouseLeave: (e) => { e.currentTarget.style.background = 'rgba(229,83,75,0.14)'; },
                          onClick: (e) => { e.stopPropagation(); if (!stopBtnView.disabled) stopWorkflow(); },
                        }, stopBtnView.disabled ? '…' : '⏹'),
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
                        stopNodesAllowed && h('button', {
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
                      const statusColor = leadDelivery === 'delivering' ? '#2f81f7'
                        : leadDelivery === 'aborted' || leadDelivery === 'unknown' ? '#d29922'
                          : leadDelivery === 'failed' || leadDelivery === 'empty' ? '#e5534b'
                            : isLeadReady ? '#2f81f7'
                              : isLeadDone ? '#3fb950'
                                : isLeadKind ? C.dim
                                  : nodeStatus === 'running' ? '#2f81f7'
                                    : nodeStatus === 'failed' ? '#e5534b'
                                      : nodeStatus === 'done' ? '#3fb950' : C.dim;
                      const statusTint = leadDelivery === 'delivering'
                        ? 'rgba(47,129,247,0.14)'
                        : leadDelivery === 'aborted' || leadDelivery === 'unknown'
                          ? 'rgba(210,153,34,0.14)'
                          : leadDelivery === 'failed' || leadDelivery === 'empty'
                            ? 'rgba(229,83,75,0.14)'
                            : isLeadReady || nodeStatus === 'running'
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
                            : leadDelivery === 'delivering' ? t('stDelivering')
                              : leadDelivery === 'aborted' ? t('stDeliveryAborted')
                                : leadDelivery === 'failed' ? t('stDeliveryFailed')
                                  : leadDelivery === 'empty' ? t('stDeliveryEmpty')
                                    : leadDelivery === 'unknown' ? t('stDeliveryUnknown')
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
                        : leadDelivery === 'delivering'
                          ? h('span', {
                              className: fxLevel !== 'minimal' ? 'dsh-wc-dot-live' : undefined,
                              style: { width: '6px', height: '6px', borderRadius: '50%', background: statusColor, flex: '0 0 auto' },
                            })
                          : leadDelivery === 'aborted' ? '⏹'
                            : leadDelivery === 'failed' || leadDelivery === 'empty' ? '✕'
                              : leadDelivery === 'unknown' ? '?'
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
                        if (!isRunning || !stopNodesAllowed) return btnEl;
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
                        title: leadDelivery ? statusLabel : (isLeadReady ? t('tipLeadReady') : (isLeadKind ? t('tipLead') : (isOrphan ? t('tipOrphan') : t('tipStatus')))),
                      }, glyph, statusLabel);
                      if (!isRunning || !stopNodesAllowed) return chipEl;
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

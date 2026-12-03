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


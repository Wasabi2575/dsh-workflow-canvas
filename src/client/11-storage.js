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


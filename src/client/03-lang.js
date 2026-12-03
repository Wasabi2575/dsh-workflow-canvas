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


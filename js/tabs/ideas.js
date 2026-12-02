// The Ideas tab (part 2c Ideas). Moving around changes the address (#/ideas/s/<section>,
// #/ideas/i/<idea>), so the phone's back button works. The Back button works like the other
// tabs': back to the screen you came from (history.state.ideasDepth > 0), otherwise one level up.

import { store } from '../core/store.js';
import { getWiki } from '../wiki/model.js';
import { getTasks } from '../tasks/model.js';
import { getIdeas } from '../ideas/model.js';
import { renderIdeasView, parseIdeasPath } from '../ideas/views.js';
import { mapState } from '../ideas/map.js';
import { getDrawings } from '../draw/model.js';

const APP_TITLE = "Batataman's Reimagined";
const PREFS = 'brr.ideas';
const scrollByPath = new Map();
let active = null;

function loadPrefs() {
  // folded: fold ids (ideas, "s:<section>"); view: "list" | "map" | "draw" (the last one used);
  // mapViews: zoom and position per map; nonePos: where "Not sorted" sits on the map.
  const p = { folded: [], view: 'list', mapViews: {}, nonePos: null, tidyPos: {} };
  try { Object.assign(p, JSON.parse(localStorage.getItem(PREFS) || '{}')); } catch { /* ignore */ }
  if (!Array.isArray(p.folded)) p.folded = [];
  if (!p.mapViews || typeof p.mapViews !== 'object') p.mapViews = {};
  if (!p.tidyPos || typeof p.tidyPos !== 'object') p.tidyPos = {};
  return p;
}

export const ideasTab = {
  id: 'ideas', label: 'Ideas', icon: 'idea',

  mount(el, path) {
    let current = path || '';
    let freshVisit = false;
    let depth = history.state?.ideasDepth || 0;
    let token = 0;
    let leaveView = null;
    const ui = {
      query: '',
      prefs: loadPrefs(),
      mm: mapState(),
      redraw: () => show({ keepScroll: true }),
      /** List <-> Map: replaces the address (no extra Back step). */
      switchTo(p) { location.replace(`#/ideas${p ? `/${p}` : ''}`); },
      savePrefs() { try { localStorage.setItem(PREFS, JSON.stringify(ui.prefs)); } catch { /* storage blocked */ } },
      isFolded: id => ui.prefs.folded.includes(id),
      toggleFold(id) {
        ui.prefs.folded = ui.isFolded(id) ? ui.prefs.folded.filter(x => x !== id) : [...ui.prefs.folded, id];
        ui.savePrefs();
        show({ keepScroll: true });
      },
      unfold(id) {
        if (!ui.isFolded(id)) return;
        ui.prefs.folded = ui.prefs.folded.filter(x => x !== id);
        ui.savePrefs();
      },
      back(parent) {
        if (depth > 0) history.back();
        else location.replace(`#/ideas${parent ? `/${parent}` : ''}`);
      },
      go(p) {
        freshVisit = true;
        location.hash = `#/ideas${p ? `/${p}` : ''}`;
      },
      leaveTo(p) {
        location.replace(`#/ideas${p ? `/${p}` : ''}`);
      },
      /** Done on an idea: back to where you came from (even in another tab), or to `fallback`. */
      finish(fallback) {
        if (depth > 0) history.back();
        else location.replace(`#/ideas${fallback ? `/${fallback}` : ''}`);
      },
    };

    async function show({ keepScroll = false } = {}) {
      const mine = ++token;
      if (leaveView) {
        const leave = leaveView;
        leaveView = null;
        await leave();
      }
      const [model, tasks, wiki, drawings] = await Promise.all([getIdeas(), getTasks(), getWiki(), getDrawings()]);
      if (mine !== token) return;

      const y = window.scrollY;
      const prevSide = el.querySelector('.tk-side');
      if (prevSide) ui.sideScroll = prevSide.scrollTop;
      const focused = document.activeElement;
      const focusKey = el.contains(focused) ? focused?.dataset?.focusKey : null;
      const selection = focusKey ? [focused.selectionStart, focused.selectionEnd] : null;

      leaveView = renderIdeasView(el, current, { model, tasks, wiki, drawings, ui }) || null;

      const nextSide = el.querySelector('.tk-side');
      if (nextSide && typeof ui.sideScroll === 'number') nextSide.scrollTop = ui.sideScroll;

      if (keepScroll) window.scrollTo(0, y);
      else if (freshVisit || !scrollByPath.has(current)) window.scrollTo(0, 0);
      else window.scrollTo(0, scrollByPath.get(current));
      freshVisit = false;

      if (focusKey) {
        const again = el.querySelector(`[data-focus-key="${focusKey}"]`);
        again?.focus();
        try { again?.setSelectionRange(...selection); } catch { /* not a text field */ }
      }
    }

    const onClick = e => {
      const a = e.target.closest('a[href^="#/ideas"]');
      if (a && a.getAttribute('href') !== location.hash) freshVisit = true;
    };
    el.addEventListener('click', onClick);

    // Redraw when something changes on this device; the idea page and the drawing editor keep
    // their own screen while you type or draw.
    let timer = null;
    const editing = () => ['idea', 'drawing'].includes(parseIdeasPath(current).view);
    const off = store.on(d => {
      // Check your changes put things back the way GitHub has them: the mind map's Undo steps
      // would bring the thrown-away versions back, so they go too.
      if (d?.type === 'discarded') ui.mm.undo = [];
      if (d?.type === 'connection' || d?.source === 'map-move' || editing()) return;
      clearTimeout(timer);
      // Not while a bubble is being touched on the mind map: that would drop the gesture.
      const later = () => { if (ui.mmBusy) { timer = setTimeout(later, 150); return; } if (!editing()) show({ keepScroll: true }); };
      timer = setTimeout(later, 120);
    });

    active = {
      navigate(p) {
        clearTimeout(timer);
        scrollByPath.set(current, window.scrollY);
        if (freshVisit) {
          depth += 1;
          history.replaceState({ ...(history.state || {}), ideasDepth: depth }, '', location.hash);
        } else {
          depth = history.state?.ideasDepth || 0;
        }
        // The drawing workspace switches between its tabs in place (no redraw of the screen).
        if (leaveView?.reroute?.(p || '')) { current = p || ''; return; }
        current = p || '';
        show();
      },
    };
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    show();

    return () => {
      token++;
      leaveView?.();
      leaveView = null;
      scrollByPath.set(current, window.scrollY);
      off();
      clearTimeout(timer);
      el.removeEventListener('click', onClick);
      document.title = APP_TITLE;
      active = null;
    };
  },

  navigate(path) {
    active?.navigate(path);
  },
};

// The Drawings gallery in Ideas (#/ideas/d/<section>), the dialogs for a drawing (new, name and
// section, export, duplicate, delete) and the Drawings box on an idea's page.

import { h, clear, plural } from '../core/util.js';
import { store } from '../core/store.js';
import { icon } from '../ui/icons.js';
import { openModal, confirmDialog, errorDialog, progressDialog, toast } from '../ui/dialogs.js';
import { openPopup } from '../wiki/popup.js';
import { getIdeas } from '../ideas/model.js';
import { sectionSelect } from '../ideas/actions.js';
import { createEngine } from './engine.js';
import { openDrawingsInTabs, dropDeletedTabs } from './workspace.js';
import {
  getDrawings, createDrawing, removeDrawing, storableDrawing, fileOf, scaleFor, importReference,
  PIXEL_SIZES, FREE_SHAPES, MAX_SIDE,
} from './model.js';

const drawingHref = id => `#/ideas/draw/${encodeURIComponent(id)}`;
const sizeText = d => `${d.data.width} × ${d.data.height}`;
const kindText = d => (d.data.kind === 'reference' ? `Reference picture ${sizeText(d)}` : d.data.kind === 'pixel' ? `Pixel art ${sizeText(d)}` : 'Free drawing');

/* ---------- Thumbnails ---------- */

// Small copies of the pictures, made once per saved version.
const thumbs = new Map();
store.on(e => { if (e?.type === 'sync') thumbs.clear(); });

export function thumbCanvas(d, size = 160) {
  const px = size * 2;
  // Pixel art, and small reference pictures (like a texture), stay sharp.
  const sharp = d.data.kind === 'pixel' || (d.data.kind === 'reference' && Math.max(d.data.width, d.data.height) <= 128);
  const c = h('canvas', { class: `dg-thumb${sharp ? ' pixelated' : ''}`, width: px, height: px, 'aria-hidden': 'true' });
  const blob = d.file?.blob;
  if (!blob) return c;
  (async () => {
    const key = `${d.id}|${d.file.updatedAt}`;
    let bmp = thumbs.get(key);
    if (!bmp) {
      const f = px / Math.max(d.data.width, d.data.height);
      try {
        bmp = await createImageBitmap(blob, {
          resizeWidth: Math.max(1, Math.round(d.data.width * f)), resizeHeight: Math.max(1, Math.round(d.data.height * f)),
          resizeQuality: sharp ? 'pixelated' : 'high',
        });
      } catch { bmp = await createImageBitmap(blob).catch(() => null); }
      if (!bmp) return;
      for (const k of thumbs.keys()) if (k.startsWith(`${d.id}|`)) thumbs.delete(k);
      thumbs.set(key, bmp);
    }
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = !sharp;
    const f = Math.min(px / bmp.width, px / bmp.height);
    const w = bmp.width * f, hh = bmp.height * f;
    g.drawImage(bmp, (px - w) / 2, (px - hh) / 2, w, hh);
  })();
  return c;
}

/* ---------- The gallery (with long-press Select mode) ---------- */

const LONG_PRESS_MS = 450;

/** Bulk dialogs for Select mode */
function bulkMoveSectionDialog(selected, model, done) {
  const sel = sectionSelect(model, null);
  return openModal({
    title: `Move ${plural(selected.length, 'drawing')} to a section`,
    body: h('label', { class: 'field' }, h('span', { class: 'field-label', text: 'Section' }), sel),
    actions: [
      { id: 'cancel', label: 'Cancel', kind: 'quiet' },
      {
        id: 'move', label: 'Move', kind: 'primary',
        onClick: async close => {
          const targetSec = sel.value || null;
          try {
            for (const d of selected) {
              const keepIdea = d.data.idea && model.get(d.data.idea) && model.sectionOf(model.get(d.data.idea)) === targetSec ? d.data.idea : null;
              await store.put('drawings', d.id, storableDrawing({ ...d.data, section: targetSec, idea: keepIdea }));
            }
            close('moved');
            done();
            toast(`Moved ${plural(selected.length, 'drawing')}.`, { kind: 'ok' });
          } catch (err) { errorDialog(err, "The drawings couldn't be moved"); }
        },
      },
    ],
  }).result;
}

function bulkBelongsToIdeaDialog(selected, model, done) {
  const secSel = sectionSelect(model, selected[0]?.data.section || null, { none: 'All ideas (any section)' });
  const ideaSel = h('select', { class: 'input', name: 'idea', 'aria-label': 'Belongs to idea' });
  function fill() {
    const list = (secSel.value ? model.ideasIn(secSel.value) : [...model.ideas.values()])
      .sort((a, b) => (a.data.title || '').localeCompare(b.data.title || ''));
    clear(ideaSel,
      h('option', { value: '', text: 'No idea (remove idea link)' }),
      list.map(i => h('option', { value: i.id, text: i.data.title || '(no title)' })));
  }
  secSel.addEventListener('change', fill);
  fill();
  return openModal({
    title: `Belongs to idea (${plural(selected.length, 'drawing')})`,
    body: h('div', { class: 'connect-form' },
      h('label', { class: 'field' }, h('span', { class: 'field-label', text: 'Filter by section' }), secSel),
      h('label', { class: 'field' }, h('span', { class: 'field-label', text: 'Idea' }), ideaSel,
        h('span', { class: 'field-hint', text: 'Each selected drawing will show on this idea’s page.' }))),
    actions: [
      { id: 'cancel', label: 'Cancel', kind: 'quiet' },
      {
        id: 'save', label: 'Save', kind: 'primary',
        onClick: async close => {
          const ideaId = ideaSel.value || null;
          const ideaObj = ideaId ? model.get(ideaId) : null;
          const ideaSec = ideaObj ? model.sectionOf(ideaObj) : null;
          try {
            for (const d of selected) {
              const nextSec = ideaId ? ideaSec : d.data.section;
              await store.put('drawings', d.id, storableDrawing({ ...d.data, section: nextSec, idea: ideaId }));
            }
            close('saved');
            done();
            toast(ideaObj ? `Linked ${plural(selected.length, 'drawing')} to “${ideaObj.data.title}”.` : `Removed idea link from ${plural(selected.length, 'drawing')}.`, { kind: 'ok' });
          } catch (err) { errorDialog(err, "The drawings couldn't be updated"); }
        },
      },
    ],
  }).result;
}

async function bulkExportDialog(selected, done) {
  if (selected.length === 1) {
    await exportDialog(selected[0]);
    done();
    return;
  }
  let sizeMode = 'pixel';
  const choices = h('div', { class: 'dg-sizes', role: 'radiogroup', 'aria-label': 'Export size' },
    h('label', { class: 'dg-size' },
      h('input', { type: 'radio', name: 'bsize', value: 'pixel', checked: true, onchange: () => { sizeMode = 'pixel'; } }),
      h('span', { text: '1× (Minecraft pixel size)' }),
      h('span', { class: 'muted small', text: 'one pixel per square for pixel art; full detail for free drawings' })),
    h('label', { class: 'dg-size' },
      h('input', { type: 'radio', name: 'bsize', value: 'full', onchange: () => { sizeMode = 'full'; } }),
      h('span', { text: 'Full detail' }),
      h('span', { class: 'muted small', text: 'every drawing at its fine resolution' })));

  openModal({
    title: `Export ${plural(selected.length, 'drawing')}`,
    body: h('div', { class: 'connect-form' },
      h('div', { class: 'field' }, h('span', { class: 'field-label', text: 'Size' }), choices,
        h('span', { class: 'field-hint', text: 'Downloads one PNG per drawing.' }))),
    actions: [
      { id: 'cancel', label: 'Cancel', kind: 'quiet' },
      {
        id: 'download', label: `Download ${selected.length} PNGs`, kind: 'primary',
        onClick: async close => {
          close('go');
          let ok = 0;
          try {
            for (const d of selected) {
              const data = d.data;
              const file = await store.getFile(fileOf(d));
              const eng = createEngine({ width: data.width, height: data.height, scale: data.scale || scaleFor(data.width, data.height) });
              await eng.load(file?.blob);
              const mult = sizeMode === 'full' ? eng.scale : (data.kind === 'pixel' ? 1 : eng.scale);
              const blob = await canvasBlob(eng.exportCanvas(mult));
              const fname = fileName(data.name);
              const url = URL.createObjectURL(blob);
              const a = h('a', { href: url, download: fname });
              document.body.append(a);
              a.click();
              a.remove();
              setTimeout(() => URL.revokeObjectURL(url), 10000);
              ok++;
              if (ok < selected.length) await new Promise(r => setTimeout(r, 180));
            }
            done();
            toast(`Downloaded ${plural(ok, 'PNG')}.`, { kind: 'ok' });
          } catch (err) { errorDialog(err, "Some drawings couldn't be exported"); }
        },
      },
    ],
  });
}

async function bulkDeleteDialog(selected, done) {
  const ok = await confirmDialog({
    title: `Delete ${plural(selected.length, 'drawing')}?`,
    body: h('p', { text: `${plural(selected.length, 'drawing')} and their pictures will be deleted from this device (and from GitHub when you push).` }),
    confirm: `Delete ${plural(selected.length, 'drawing')}`, danger: true,
  });
  if (!ok) return;
  try {
    dropDeletedTabs(selected.map(d => d.id));
    for (const d of selected) await removeDrawing(d.id, d.data);
    done();
    toast(`Deleted ${plural(selected.length, 'drawing')}. Push to remove from GitHub too.`);
  } catch (err) { errorDialog(err, "The drawings couldn't be deleted"); }
}

/** The gallery for a section key ("all", "none", a section, biome or dimension id). */
export function galleryContent(ctx, key) {
  const { model, drawings, ui } = ctx;
  const list = drawings.inSection(key, model);
  const byId = new Map(list.map(d => [d.id, d]));

  // Keep select mode state on ui while staying in the same gallery key.
  ui.dg ||= { key: null, active: false, ids: new Set() };
  if (ui.dg.key !== key) { ui.dg.key = key; ui.dg.active = false; ui.dg.ids = new Set(); }
  for (const id of [...ui.dg.ids]) if (!byId.has(id)) ui.dg.ids.delete(id);
  if (!list.length) { ui.dg.active = false; ui.dg.ids.clear(); }

  const where = d => {
    const s = d.data.section && model.section(d.data.section);
    return s ? model.path(s.id).map(x => x.name).join(' › ') : 'Not sorted';
  };
  const section = key === 'all' || key === 'none' || String(key).startsWith('b:') || String(key).startsWith('dim:') ? null : key;

  const barHost = h('div', { class: 'dg-selbar-host' });
  const grid = h('div', { class: 'dg-grid' });
  const wrap = h('div', { class: 'dg' }, barHost);
  const cards = new Map();

  const selectedList = () => [...ui.dg.ids].map(id => byId.get(id)).filter(Boolean);
  const exitSelect = () => {
    ui.dg.active = false;
    ui.dg.ids.clear();
    syncUI();
  };
  const enterSelect = (firstId = null) => {
    ui.dg.active = true;
    if (firstId && byId.has(firstId)) ui.dg.ids.add(firstId);
    syncUI();
  };
  const toggleSelect = id => {
    if (!byId.has(id)) return;
    if (ui.dg.ids.has(id)) ui.dg.ids.delete(id); else ui.dg.ids.add(id);
    syncUI();
  };

  function syncUI() {
    const active = ui.dg.active;
    wrap.classList.toggle('dg-selecting', active);
    for (const [id, card] of cards) {
      const on = active && ui.dg.ids.has(id);
      card.classList.toggle('is-sel', on);
      const chk = card.querySelector('.dg-check');
      if (chk) chk.setAttribute('aria-checked', String(on));
    }
    if (!active) { clear(barHost); return; }
    const sel = selectedList();
    const n = sel.length;
    const allPicked = n > 0 && n === list.length;
    const moreBtn = h('button', {
      type: 'button', class: 'btn btn-small', disabled: !n,
      onclick: () => openPopup({
        rect: moreBtn.getBoundingClientRect(),
        title: `${n} selected`,
        items: [
          { label: 'Belongs to idea…', icon: 'idea', onPick: () => bulkBelongsToIdeaDialog(sel, model, exitSelect) },
          { label: 'Export PNG…', icon: 'download', onPick: () => bulkExportDialog(sel, exitSelect) },
          {
            label: 'Open in tabs', icon: 'brush',
            onPick: () => {
              const first = openDrawingsInTabs(sel.map(d => d.id));
              exitSelect();
              if (first) ui.go(`draw/${first}`);
            },
          },
        ],
      }),
    }, 'More ⋯');

    clear(barHost, h('div', { class: 'dg-selbar', role: 'region', 'aria-label': 'Selection actions' },
      h('span', { class: 'dg-selbar-text', text: n ? `${n} selected` : 'Tap drawings to select them' }),
      h('div', { class: 'dg-selbar-actions' },
        h('button', { type: 'button', class: 'btn btn-small', disabled: !n, onclick: () => bulkMoveSectionDialog(sel, model, exitSelect) }, 'Move to section'),
        h('button', { type: 'button', class: 'btn btn-small btn-danger-outline', disabled: !n, onclick: () => bulkDeleteDialog(sel, exitSelect) }, icon('trash', { size: 14 }), 'Delete'),
        moreBtn,
        h('button', {
          type: 'button', class: 'btn btn-small btn-quiet',
          onclick: () => {
            if (allPicked) ui.dg.ids.clear();
            else for (const d of list) ui.dg.ids.add(d.id);
            syncUI();
          },
        }, allPicked ? 'Clear' : 'Select all'),
        h('button', { type: 'button', class: 'btn btn-small btn-primary', onclick: exitSelect }, 'Done'))));
  }

  if (list.length) {
    for (const d of list) {
      const card = drawingCard(d, ctx, {
        where: (key === 'all' || d.data.section !== section) ? where(d) : '',
        onSelectStart: () => enterSelect(d.id),
      });
      // Long-press on card (works with fingers & mouse) enters select mode; tap toggles while in select mode.
      let timer = 0, startX = 0, startY = 0, longFired = false;
      card.addEventListener('pointerdown', e => {
        if (e.target.closest('.dg-more') || (e.pointerType === 'mouse' && e.button !== 0)) return;
        if (ui.dg.active) return;
        startX = e.clientX; startY = e.clientY; longFired = false;
        timer = setTimeout(() => {
          timer = 0;
          longFired = true;
          navigator.vibrate?.(15);
          enterSelect(d.id);
        }, LONG_PRESS_MS);
      });
      const cancelPress = () => { if (timer) { clearTimeout(timer); timer = 0; } };
      card.addEventListener('pointermove', e => {
        if (timer && Math.hypot(e.clientX - startX, e.clientY - startY) > 8) cancelPress();
      });
      card.addEventListener('pointerup', cancelPress);
      card.addEventListener('pointercancel', cancelPress);
      card.addEventListener('contextmenu', e => {
        if (ui.dg.active || longFired) e.preventDefault();
      });
      card.addEventListener('click', e => {
        if (longFired) { e.preventDefault(); e.stopPropagation(); longFired = false; return; }
        if (ui.dg.active) {
          e.preventDefault();
          e.stopPropagation();
          toggleSelect(d.id);
        }
      }, true);
      cards.set(d.id, card);
      grid.append(card);
    }
    wrap.append(grid);
    syncUI();
  } else {
    wrap.append(h('div', { class: 'dg-empty' },
      icon('brush', { size: 40 }),
      h('p', { text: key === 'all' ? 'No drawings yet.' : 'No drawings in here yet.' }),
      h('p', { class: 'muted small', text: 'Pixel art for textures, or free drawings for sketches and ideas.' }),
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => newDrawingDialog(ctx, { section }) }, icon('plus', { size: 16 }), 'New drawing')));
  }

  // Expose helper for Escape key and the gallery header's "Select" button.
  wrap.enterSelect = () => enterSelect();
  const onKey = e => {
    if (e.key === 'Escape' && ui.dg?.active && !document.querySelector('dialog[open], .popup')) exitSelect();
  };
  document.addEventListener('keydown', onKey);
  wrap.cleanup = () => document.removeEventListener('keydown', onKey);
  return wrap;
}

export function drawingCard(d, ctx, { where = '', small = false, onSelectStart = null } = {}) {
  const { model } = ctx;
  const idea = d.data.idea ? model.get(d.data.idea) : null;
  const more = h('button', {
    type: 'button', class: 'row-menu dg-more', 'aria-label': `More for ${d.data.name}`, title: 'Name, export, duplicate, delete',
    onclick: e => { e.preventDefault(); drawingMenu(d, more, ctx, { onSelectStart }); },
  }, '⋯');
  const check = onSelectStart ? h('span', { class: 'dg-check', role: 'checkbox', 'aria-checked': 'false', 'aria-hidden': 'true' }, icon('check', { size: 14 })) : null;
  return h('article', { class: `dg-card${small ? ' small' : ''}`, dataset: { drawing: d.id } },
    check,
    h('div', { class: 'dg-pic' }, thumbCanvas(d, small ? 110 : 160)),
    h('div', { class: 'dg-body' },
      h('a', { class: 'dg-name tk-open', href: drawingHref(d.id), text: d.data.name }),
      h('span', { class: 'muted small dg-sub' },
        [kindText(d), where, small ? '' : idea ? `Idea: ${idea.data.title || '(no title)'}` : ''].filter(Boolean).join(' · ')),
      d.dirty ? h('span', { class: 'tag tag-dirty', text: 'Not pushed' }) : null),
    more);
}

function drawingMenu(d, anchor, ctx, { onSelectStart = null } = {}) {
  const ref = d.data.kind === 'reference';
  openPopup({
    rect: anchor.getBoundingClientRect(),
    title: d.data.name,
    items: [
      { label: 'Open', icon: ref ? 'image' : 'brush', onPick: () => ctx.ui.go(`draw/${d.id}`) },
      onSelectStart ? { label: 'Select', icon: 'check', onPick: onSelectStart } : null,
      { label: 'Name, section and idea…', icon: 'edit', onPick: () => detailsDialog(d, ctx.model) },
      ref ? null : { label: 'Export PNG…', icon: 'download', onPick: () => exportDialog(d) },
      ref ? null : { label: 'Duplicate', icon: 'copy', onPick: () => duplicateDrawing(d, ctx.ui) },
      {
        label: 'Delete', icon: 'trash',
        onPick: async () => {
          if (!(await confirmDeleteDrawing(d))) return;
          try { dropDeletedTabs([d.id]); await removeDrawing(d.id, d.data); } catch (err) { errorDialog(err, "It couldn't be deleted"); return; }
          toast(`${ref ? 'Picture' : 'Drawing'} deleted. Push to remove it from GitHub too.`);
        },
      },
    ].filter(Boolean),
  });
}

/** Import one or multiple pictures from the device as editable drawings.
 *  1 image: opens it right away. Multiple images: imports all of them into the gallery together. */
export function addReferenceFromDevice(ctx, { section = null, idea = null } = {}) {
  const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', multiple: true, hidden: true, class: 'dg-file' });
  document.body.append(input);
  input.addEventListener('change', async () => {
    const files = [...(input.files || [])];
    input.remove();
    if (!files.length) return;
    if (files.length === 1) {
      try {
        const imported = await importReference(files[0], { section, idea });
        ctx.ui.go(`draw/${imported.id}`);
      } catch (err) { errorDialog(err, "The picture couldn't be imported"); }
      return;
    }
    const prog = progressDialog('Importing images');
    const importedIds = [];
    const failed = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        prog.set(`${i + 1} of ${files.length}: ${file.name}`);
        try {
          const item = await importReference(file, { section, idea });
          importedIds.push(item.id);
        } catch (err) {
          failed.push(`${file.name}: ${err.message || err}`);
        }
      }
    } finally {
      prog.close();
    }
    if (importedIds.length) {
      toast(`Imported ${plural(importedIds.length, 'image')}.`, {
        kind: 'ok',
        action: {
          label: 'Open in tabs',
          onClick: () => {
            const first = openDrawingsInTabs(importedIds);
            if (first) ctx.ui.go(`draw/${first}`);
          },
        },
      });
    }
    if (failed.length) {
      errorDialog(new Error(failed.join('\n')), importedIds.length ? `${plural(failed.length, 'image')} couldn't be imported` : "The images couldn't be imported");
    }
  });
  input.click();
}

/* ---------- New drawing ---------- */

/** The ideas you can tie a drawing to: the ones in the chosen section (or with no section). */
function fillIdeaSelect(sel, model, sectionId, value) {
  const list = model.ideasIn(sectionId || 'none').sort((a, b) => (a.data.title || '').localeCompare(b.data.title || ''));
  clear(sel, h('option', { value: '', text: 'No idea (just a drawing)' }),
    list.map(i => h('option', { value: i.id, text: i.data.title || '(no title)' })));
  sel.value = value && list.some(i => i.id === value) ? value : '';
}

export function newDrawingDialog(ctx, { section = null, idea = null } = {}) {
  const { model, ui } = ctx;
  const name = h('input', { class: 'input', name: 'name', autocomplete: 'off', maxLength: 60, placeholder: 'For example: Baobab log' });
  let kind = 'pixel', pixelSize = '16', shape = 'square';
  const wIn = h('input', { class: 'input dg-num', type: 'number', name: 'width', min: 1, max: MAX_SIDE, value: 24, 'aria-label': 'Width in squares' });
  const hIn = h('input', { class: 'input dg-num', type: 'number', name: 'height', min: 1, max: MAX_SIDE, value: 24, 'aria-label': 'Height in squares' });
  const sizeHost = h('div', { class: 'field' });
  const seg = (label, options, value, onPick) => h('div', { class: 'seg', role: 'group', 'aria-label': label },
    options.map(([v, text]) => h('button', { type: 'button', class: 'seg-btn', 'aria-pressed': String(v === value), dataset: { value: v }, onclick: () => onPick(v) }, text)));
  function drawSize() {
    clear(sizeHost,
      h('span', { class: 'field-label', text: kind === 'pixel' ? 'Size (squares)' : 'Shape' }),
      kind === 'pixel'
        ? [seg('Size', [...PIXEL_SIZES.map(n => [String(n), `${n} × ${n}`]), ['own', 'Own size']], pixelSize, v => { pixelSize = v; drawSize(); }),
          pixelSize === 'own' ? h('div', { class: 'dg-own' }, wIn, h('span', { text: '×' }), hIn, h('span', { class: 'muted small', text: `up to ${MAX_SIDE}` })) : null,
          h('span', { class: 'field-hint', text: 'Minecraft textures are 16 × 16. The pixel pen fills one square at a time.' })]
        : [seg('Shape', Object.entries(FREE_SHAPES).map(([k, v]) => [k, v.name]), shape, v => { shape = v; drawSize(); }),
          h('span', { class: 'field-hint', text: 'Smooth lines for sketches. The pixel pen still works on it, in bigger squares.' })]);
  }
  const kindHost = h('div', { class: 'field' });
  function drawKind() {
    clear(kindHost, h('span', { class: 'field-label', text: 'Kind' }),
      seg('Kind', [['pixel', 'Pixel art'], ['free', 'Free drawing']], kind, v => { kind = v; drawKind(); drawSize(); }));
  }
  const secSel = sectionSelect(model, section);
  const ideaSel = h('select', { class: 'input', name: 'idea', 'aria-label': 'Belongs to idea' });
  fillIdeaSelect(ideaSel, model, secSel.value, idea);
  secSel.addEventListener('change', () => fillIdeaSelect(ideaSel, model, secSel.value, ideaSel.value));
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  drawKind();
  drawSize();

  const make = async close => {
    const n = name.value.trim();
    if (!n) { error.textContent = 'Give it a name.'; error.hidden = false; name.focus(); return; }
    let width, height;
    if (kind === 'pixel') {
      if (pixelSize === 'own') {
        width = Math.round(+wIn.value); height = Math.round(+hIn.value);
        if (!(width >= 1 && width <= MAX_SIDE && height >= 1 && height <= MAX_SIDE)) { error.textContent = `Width and height go from 1 to ${MAX_SIDE}.`; error.hidden = false; return; }
      } else width = height = +pixelSize;
    } else ({ width, height } = FREE_SHAPES[shape]);
    try {
      const d = await createDrawing({ name: n, section: secSel.value || null, idea: ideaSel.value || null, width, height, kind });
      close('made');
      ui.go(`draw/${d.id}`);
    } catch (err) { error.textContent = err.message || String(err); error.hidden = false; }
  };
  const m = openModal({
    title: 'New drawing',
    body: h('div', { class: 'connect-form' },
      h('label', { class: 'field' }, h('span', { class: 'field-label', text: 'Name' }), name),
      kindHost, sizeHost,
      h('div', { class: 'field-grid' },
        h('label', { class: 'field' }, h('span', { class: 'field-label', text: 'Section' }), secSel),
        h('label', { class: 'field' }, h('span', { class: 'field-label', text: 'Belongs to idea' }), ideaSel)),
      error),
    actions: [{ id: 'cancel', label: 'Cancel', kind: 'quiet' }, { id: 'make', label: 'Make drawing', kind: 'primary', onClick: make }],
    onOpen: () => name.focus(),
  });
  name.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); make(m.close); } });
  return m.result;
}

/* ---------- Name, section and idea ---------- */

/** Resolves with the saved data, or null. */
export function detailsDialog(d, model) {
  const name = h('input', { class: 'input', name: 'name', value: d.data.name, autocomplete: 'off', maxLength: 60 });
  const secSel = sectionSelect(model, d.data.section);
  const ideaSel = h('select', { class: 'input', name: 'idea', 'aria-label': 'Belongs to idea' });
  fillIdeaSelect(ideaSel, model, secSel.value, d.data.idea);
  secSel.addEventListener('change', () => fillIdeaSelect(ideaSel, model, secSel.value, ideaSel.value));
  const error = h('p', { class: 'form-error', role: 'alert', hidden: true });
  let saved = null;
  const save = async close => {
    const n = name.value.trim();
    if (!n) { error.textContent = 'Give it a name.'; error.hidden = false; return; }
    const data = storableDrawing({ ...d.data, name: n, section: secSel.value || null, idea: ideaSel.value || null });
    try { await store.put('drawings', d.id, data); } catch (err) { error.textContent = err.message || String(err); error.hidden = false; return; }
    saved = data;
    close('saved');
  };
  const m = openModal({
    title: 'Name, section and idea',
    body: h('div', { class: 'connect-form' },
      h('label', { class: 'field' }, h('span', { class: 'field-label', text: 'Name' }), name),
      h('label', { class: 'field' }, h('span', { class: 'field-label', text: 'Section' }), secSel),
      h('label', { class: 'field' }, h('span', { class: 'field-label', text: 'Belongs to idea' }), ideaSel,
        h('span', { class: 'field-hint', text: 'The idea shows this drawing on its page.' })),
      h('p', { class: 'muted small', text: d.data.kind === 'reference' ? `Reference picture, ${d.data.width} × ${d.data.height} pixels.` : `${d.data.kind === 'pixel' ? 'Pixel art' : 'Free drawing'}, ${d.data.width} × ${d.data.height} squares.` }),
      error),
    actions: [{ id: 'cancel', label: 'Cancel', kind: 'quiet' }, { id: 'save', label: 'Save', kind: 'primary', onClick: save }],
  });
  name.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); save(m.close); } });
  return m.result.then(() => saved);
}

/* ---------- Copies ---------- */

const canvasBlob = c => new Promise((resolve, reject) => c.toBlob(b => (b ? resolve(b) : reject(new Error("The picture couldn't be made"))), 'image/png'));

async function madeCopy(id, ui) {
  toast('Copy made.', { action: { label: 'Open it', onClick: () => ui.go(`draw/${id}`) } });
}

export async function duplicateDrawing(d, ui) {
  try {
    const file = await store.getFile(fileOf(d));
    const copy = await createDrawing({ ...d.data, name: `${d.data.name} (copy)`, file: file?.blob || null });
    madeCopy(copy.id, ui);
  } catch (err) { errorDialog(err, "The drawing couldn't be copied"); }
}

/** A copy whose picture is the source canvas changed by fn(pixel data). */
export async function copyWithPicture(d, ui, source, fn, label) {
  try {
    const c = Object.assign(document.createElement('canvas'), { width: source.width, height: source.height });
    const g = c.getContext('2d');
    const img = source.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, source.width, source.height);
    fn(img.data);
    g.putImageData(img, 0, 0);
    const copy = await createDrawing({ ...d.data, name: `${d.data.name} (${label})`, file: await canvasBlob(c) });
    madeCopy(copy.id, ui);
  } catch (err) { errorDialog(err, "The copy couldn't be made"); }
}

/** A copy whose picture is the given pixels (ImageData at the fine size, from an effect's preview). */
export async function copyWithImage(d, ui, image, label) {
  try {
    const c = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
    c.getContext('2d').putImageData(image, 0, 0);
    const copy = await createDrawing({ ...d.data, name: `${d.data.name} (${label})`, file: await canvasBlob(c) });
    madeCopy(copy.id, ui);
  } catch (err) { errorDialog(err, "The copy couldn't be made"); }
}

export function confirmDeleteDrawing(d) {
  const ref = d.data.kind === 'reference';
  return confirmDialog({
    title: `Delete “${d.data.name}”?`,
    body: h('p', { text: ref ? 'The reference picture is deleted. Your drawings keep their colours.' : 'The drawing and its picture are deleted.' }),
    confirm: ref ? 'Delete picture' : 'Delete drawing', danger: true,
  });
}

/* ---------- Export ---------- */

/** A file name like Minecraft's: "baobab_log.png". */
const fileName = name => `${String(name || 'drawing').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'drawing'}.png`;

/** Download the picture as a PNG (see-through kept) at a size you choose. */
export async function exportDialog(d, engine = null) {
  const data = d.data;
  if (!engine) {
    const file = await store.getFile(fileOf(d));
    engine = createEngine({ width: data.width, height: data.height, scale: data.scale || scaleFor(data.width, data.height) });
    await engine.load(file?.blob);
  }
  const k = engine.scale;
  const sizes = [];
  for (let m = 1; data.width * m <= 4096 && data.height * m <= 4096 && (m <= k || m <= 16); m *= 2) sizes.push(m);
  const pick = data.kind === 'pixel' ? 1 : k;
  const choices = h('div', { class: 'dg-sizes', role: 'radiogroup', 'aria-label': 'Size' }, sizes.map(m => h('label', { class: 'dg-size' },
    h('input', { type: 'radio', name: 'size', value: m, checked: m === pick }),
    h('span', { text: `${data.width * m} × ${data.height * m}` }),
    h('span', { class: 'muted small', text: m === 1 ? (data.kind === 'pixel' ? 'one pixel per square: the size for Minecraft' : 'one pixel per square') : m === k ? 'every detail' : `${m}×` }))));
  const nameIn = h('input', { class: 'input', name: 'file', value: fileName(data.name), autocomplete: 'off', spellcheck: false });
  const m = openModal({
    title: 'Export PNG',
    body: h('div', { class: 'connect-form' },
      h('div', { class: 'field' }, h('span', { class: 'field-label', text: 'Size' }), choices,
        h('span', { class: 'field-hint', text: 'See-through parts stay see-through. Pixel art stays sharp at every size.' })),
      h('label', { class: 'field' }, h('span', { class: 'field-label', text: 'File name' }), nameIn)),
    actions: [{ id: 'cancel', label: 'Cancel', kind: 'quiet' }, {
      id: 'download', label: 'Download', kind: 'primary',
      onClick: async close => {
        const mult = +choices.querySelector('input:checked').value;
        try {
          const blob = await canvasBlob(engine.exportCanvas(mult));
          let fname = nameIn.value.trim() || fileName(data.name);
          if (!/\.png$/i.test(fname)) fname += '.png';
          const url = URL.createObjectURL(blob);
          const a = h('a', { href: url, download: fname });
          document.body.append(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 10000);
          close('done');
          toast(`Downloaded ${fname}.`);
        } catch (err) { errorDialog(err, "The picture couldn't be exported"); }
      },
    }],
  });
  return m.result;
}

/* ---------- On an idea's page ---------- */

/** The Drawings box: drawings that belong to the idea, and New drawing for it. */
export function ideaDrawingsBox({ ideaId, section, ui }) {
  const host = h('div', { class: 'dg-idea' });
  async function draw() {
    const [drawings, model] = await Promise.all([getDrawings(), getIdeas()]);
    const ctx = { drawings, model, ui };
    const list = drawings.ofIdea(ideaId);
    clear(host,
      list.length
        ? h('div', { class: 'dg-grid small' }, list.map(d => drawingCard(d, ctx, { small: true })))
        : h('p', { class: 'muted small', text: 'No drawings yet. Sketch the idea, or make its texture.' }),
      h('div', { class: 'button-row' },
        h('button', {
          type: 'button', class: 'btn btn-small',
          onclick: () => newDrawingDialog(ctx, { section: section(), idea: ideaId }),
        }, icon('plus', { size: 14 }), 'New drawing for this idea'),
        h('button', {
          type: 'button', class: 'btn btn-small btn-quiet',
          onclick: () => addReferenceFromDevice(ctx, { section: section(), idea: ideaId }),
        }, icon('image', { size: 14 }), 'Import images')));
  }
  const off = store.on(e => {
    if (e?.type === 'sync' || e?.collection === 'drawings' || (e?.type === 'file' && String(e.path || '').startsWith('drawings/'))) draw();
  });
  draw();
  return { el: host, cleanup: off };
}


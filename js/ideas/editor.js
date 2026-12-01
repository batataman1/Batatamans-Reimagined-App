// An idea's page (#/ideas/i/<id>): title, section, the idea it comes under, links to wiki pages,
// a note written with the same editor as wiki pages, and the tasks made from it. Changes save
// by themselves; "Undo all changes" puts the idea back the way it was when the page opened.

import { h, clear, plural } from '../core/util.js';
import { store } from '../core/store.js';
import { icon } from '../ui/icons.js';
import { confirmDialog, errorDialog, toast } from '../ui/dialogs.js';
import { crossTabClick } from '../ui/nav.js';
import { topNav } from '../wiki/parts.js';
import { pageLink } from '../wiki/text.js';
import { pageItems } from '../wiki/richtext.js';
import { openPopup, currentPopup, closePopup } from '../wiki/popup.js';
import { blockEditor } from '../wiki/blocks.js';
import { saveImage, filesOfPage } from '../wiki/images.js';
import { getTasks } from '../tasks/model.js';
import { linkedTaskItem } from '../tasks/views.js';
import { storableIdea } from './model.js';
import { sectionSelect, biomesPicker, fillUnderSelect, confirmDeleteIdea, removeIdea, makeTaskDialog, linkTaskDialog } from './actions.js';
import { ideaDrawingsBox } from '../draw/gallery.js';

const APP_TITLE = "Batataman's Reimagined";

export function ideaEditorView(el, ctx, id) {
  const { model, wiki, ui } = ctx;
  const idea = model.get(id);
  if (!idea) {
    clear(el, topNav(ui, '', { href: '#/ideas', label: 'Ideas' }),
      h('div', { class: 'notice' }, h('p', { text: "This idea doesn't exist (anymore). It may have been deleted on another device." })));
    return null;
  }
  const original = structuredClone(idea.data);
  let draft = structuredClone(idea.data);
  // Where it really is (an idea under another idea is in that idea's section).
  draft.section = model.sectionOf(idea);
  draft.parent = model.parentOf(id);
  const startFiles = filesOfPage(original);
  const created = new Set();
  let timer = null, pending = false, saving = Promise.resolve(), deleted = false, filesTidied = false;

  document.title = `${draft.title || 'Idea'} · Ideas · ${APP_TITLE}`;
  const status = h('span', { class: 'ed-status', role: 'status', text: 'Changes save by themselves' });

  /* Saving */

  function changed() {
    pending = true;
    status.textContent = 'Saving…';
    clearTimeout(timer);
    timer = setTimeout(flush, 400);
  }
  function flush() {
    clearTimeout(timer);
    if (!pending || deleted) return saving;
    pending = false;
    const data = cleaned(draft);
    saving = saving
      .then(() => store.put('ideas', id, data, { source: 'editor' }))
      .then(() => { if (!pending) status.textContent = 'Saved on this device'; })
      .catch(err => { status.textContent = 'Not saved'; errorDialog(err, "Your change couldn't be saved"); });
    return saving;
  }
  async function tidyFiles() {
    if (filesTidied) return;
    filesTidied = true;
    const keep = deleted ? new Set() : filesOfPage(draft);
    for (const f of new Set([...created, ...startFiles])) if (!keep.has(f)) await store.removeFile(f);
  }
  const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', flush);

  /* Pictures in the note */

  const fileInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', hidden: true });
  async function addImageFile(file) {
    status.textContent = 'Saving picture…';
    try {
      const path = await saveImage(file, id);
      created.add(path);
      status.textContent = pending ? 'Saving…' : 'Saved on this device';
      return path;
    } catch (err) {
      status.textContent = 'Saved on this device';
      errorDialog(err, "That picture can't be used");
      return null;
    }
  }
  const chooseImage = () => new Promise(resolve => {
    fileInput.value = '';
    fileInput.onchange = async () => { const f = fileInput.files?.[0]; resolve(f ? await addImageFile(f) : null); };
    fileInput.click();
  });

  /* Leaving */

  const back = () => (draft.section && model.section(draft.section) ? `s/${draft.section}` : '');
  async function done() {
    await flush();
    await tidyFiles();
    ui.finish(back());
  }
  async function undoAll() {
    const ok = await confirmDialog({
      title: 'Undo all changes?',
      body: h('p', { text: 'The idea goes back to how it was when you opened it.' }),
      confirm: 'Undo all changes',
    });
    if (!ok) return;
    draft = structuredClone(original);
    draft.section = model.sectionOf(idea);
    draft.parent = model.parentOf(id);
    changed();
    render();
  }
  async function deleteIdea() {
    if (!(await confirmDeleteIdea(model, idea))) return;
    deleted = true;
    clearTimeout(timer);
    await saving;
    await tidyFiles();
    try { await removeIdea(model, id, draft); } catch (err) { errorDialog(err, "The idea couldn't be deleted"); return; }
    toast('Deleted. Push to remove it from GitHub too.');
    ui.leaveTo(back());
  }

  /* The form */

  const section = (title, ...content) => h('section', { class: 'ed-section' }, h('h2', { text: title }), content);
  const field = (label, control, hint) => h('label', { class: 'field' }, h('span', { class: 'field-label', text: label }), control,
    hint ? h('span', { class: 'field-hint', text: hint }) : null);

  function basics() {
    const sec = sectionSelect(model, draft.section);
    const under = h('select', { class: 'input', name: 'under', 'aria-label': 'Comes under' });
    fillUnderSelect(under, model, draft.section, id, draft.parent);
    sec.addEventListener('change', () => {
      draft.section = sec.value || null;
      draft.parent = null;   // to the top of the new section; the ideas under it come along
      fillUnderSelect(under, model, draft.section, id, null);
      changed(); drawNav();
    });
    under.addEventListener('change', () => {
      draft.parent = under.value || null;
      changed(); drawNav();
    });
    const kids = model.branch(id).size - 1;
    const inherited = draft.parent && !(draft.biomes?.length) ? model.biomesOf(idea) : [];
    const biomeHint = inherited.length
      ? `Inheriting ${inherited.map(bid => model.biome(bid)?.name).filter(Boolean).join(', ')} from its parent idea. Pick biomes here to override.`
      : 'Pick one or more biomes, or leave all off for General.';
    return h('div', { class: 'id-basics-wrap' },
      h('div', { class: 'id-basics' },
        field('Section', sec, kids ? `The ${plural(kids, 'idea')} under it move along.` : null),
        field('Comes under', under, 'The bigger idea this one belongs to.')),
      h('div', { class: 'field' },
        h('span', { class: 'field-label', text: 'Biomes' }),
        biomesPicker(model, draft.biomes || [], next => { draft.biomes = next; changed(); }),
        h('span', { class: 'field-hint', text: biomeHint })));
  }

  function linksEditor() {
    const host = h('div', { class: 'ed-related' });
    const draw = () => {
      const input = h('input', { class: 'input', placeholder: 'Link a wiki page: type its name', 'aria-label': 'Link a wiki page', autocomplete: 'off', spellcheck: 'false' });
      const pick = pid => {
        draft.links = [...draft.links, { collection: 'wiki', id: pid }];
        changed();
        draw();
        host.querySelector('input')?.focus();
      };
      const update = () => {
        const q = input.value;
        const pop = currentPopup();
        if (!q.trim()) { if (pop?.owner === input) pop.close(); return; }
        const items = pageItems(wiki, q, pick, { exclude: draft.links.filter(l => l.collection === 'wiki').map(l => l.id) });
        if (pop?.owner === input) { pop.setItems(items); return; }
        const p = openPopup({ rect: input.getBoundingClientRect(), items, title: 'Wiki page', emptyText: 'No page like that' });
        p.owner = input;
      };
      input.addEventListener('input', update);
      input.addEventListener('keydown', e => {
        const pop = currentPopup();
        if (pop?.owner !== input) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); pop.move(e.key === 'ArrowDown' ? 1 : -1); }
        else if (e.key === 'Enter') { e.preventDefault(); pop.pick(); }
        else if (e.key === 'Escape') { e.preventDefault(); pop.close(); }
      });
      input.addEventListener('blur', () => setTimeout(() => { if (currentPopup()?.owner === input && document.activeElement !== input) currentPopup().close(); }, 200));
      clear(host,
        draft.links.length
          ? h('div', { class: 'ed-chips' }, draft.links.map((l, i) => {
              const a = l.collection === 'wiki' ? pageLink(wiki, l.id) : h('span', { class: 'wlink', text: `${l.collection}/${l.id}` });
              if (a.tagName === 'A') a.addEventListener('click', crossTabClick);
              return h('span', { class: 'ed-chip' }, a,
                h('button', {
                  type: 'button', class: 'ed-chip-x', 'aria-label': `Remove the link to ${a.textContent}`, title: 'Remove',
                  onclick: () => { draft.links = draft.links.filter((_, j) => j !== i); changed(); draw(); },
                }, '✕'));
            }))
          : h('p', { class: 'muted small', text: 'No links yet. Link the wiki pages this idea is about.' }),
        input);
    };
    draw();
    return host;
  }

  /* Tasks made from this idea (they link it); kept up to date while the page is open. */
  const tasksHost = h('div', { class: 'id-tasks-body' });
  async function drawTasks() {
    const tasks = await getTasks();
    const made = tasks.linkedTo('ideas', id);
    const order = { doing: 0, todo: 1, done: 2 };
    made.sort((a, b) => order[a.data.status] - order[b.data.status] || a.data.title.localeCompare(b.data.title));
    clear(tasksHost,
      made.length
        ? h('ul', { class: 'tk-list compact' }, made.map(linkedTaskItem))
        : h('p', { class: 'muted small', text: 'No tasks yet. When the idea is ready to build, make a task from it.' }));
  }
  const offTasks = store.on(d => { if (d?.type === 'sync' || d?.collection === 'tasks') drawTasks(); });
  drawTasks();

  // Drawings that belong to this idea (made in the idea's section).
  const drawingsBox = ideaDrawingsBox({ ideaId: id, section: () => draft.section || null, ui });

  // The path above the title follows the section, the idea it comes under and the title.
  const navHost = h('div', { class: 'tk-navhost' });
  function drawNav() {
    const secs = draft.section && model.section(draft.section) ? model.path(draft.section) : [];
    const ups = draft.parent && model.get(draft.parent) ? [...model.ideaPath(draft.parent), model.get(draft.parent)] : [];
    clear(navHost, topNav(ui, back(), { href: '#/ideas', label: 'Ideas' },
      ...(draft.section ? secs.map(s => ({ href: `#/ideas/s/${s.id}`, label: s.name })) : [{ href: '#/ideas/s/none', label: 'Not sorted' }]),
      ...ups.map(i => ({ href: `#/ideas/i/${i.id}`, label: i.data.title || '(no title)' })),
      { label: draft.title.trim() || 'Idea' }));
  }

  function render() {
    drawNav();
    clear(el,
      fileInput,
      navHost,
      h('div', { class: 'ed-bar' },
        h('span', { class: 'ed-bar-title' }, icon('edit', { size: 18 }), h('span', { text: 'Editing idea' })),
        status,
        h('span', { class: 'ed-bar-actions' },
          h('button', { type: 'button', class: 'btn btn-quiet btn-small', onclick: undoAll }, 'Undo all changes'),
          h('button', { type: 'button', class: 'btn btn-primary', onclick: done }, 'Done'))),
      h('input', {
        class: 'input ed-name', name: 'title', value: draft.title || '', placeholder: "What's the idea?", 'aria-label': 'Title', maxLength: 200,
        oninput: e => { draft.title = e.target.value; changed(); drawNav(); },
      }),
      section('Where it goes', basics()),
      section('Links', linksEditor()),
      section('Note',
        h('p', { class: 'muted small ed-hint', text: 'Type / for blocks, [] for a checkbox, [[ to link a wiki page. Paste a screenshot to add it.' }),
        blockEditor({
          blocks: draft.body, wiki, chooseImage, saveImage: addImageFile,
          onChange: b => { draft.body = b; changed(); },
        })),
      h('section', { class: 'ed-section id-tasks' }, h('h2', { text: 'Tasks from this idea' }),
        tasksHost,
        h('div', { class: 'button-row' },
          h('button', {
            type: 'button', class: 'btn btn-small',
            onclick: async () => { await flush(); makeTaskDialog({ id, data: cleanedForTask(draft) }); },
          }, icon('plus', { size: 14 }), 'Make a task'),
          h('button', { type: 'button', class: 'btn btn-small btn-quiet', onclick: () => linkTaskDialog({ id, data: draft }) }, icon('tasks', { size: 14 }), 'Link a task you already have'))),
      h('section', { class: 'ed-section id-drawings' }, h('h2', { text: 'Drawings' }), drawingsBox.el),
      h('section', { class: 'ed-section ed-danger' },
        h('button', { type: 'button', class: 'btn btn-small btn-danger-outline', onclick: deleteIdea }, icon('trash', { size: 16 }), 'Delete this idea')));
  }

  render();

  return async () => {
    offTasks();
    drawingsBox.cleanup();
    document.removeEventListener('visibilitychange', onHide);
    window.removeEventListener('pagehide', flush);
    closePopup();
    if (!deleted) await flush();
    await tidyFiles();
  };
}

/** What "Make a task" needs from the idea as it is now. */
function cleanedForTask(d) {
  const out = structuredClone(d);
  out.title = String(out.title || '').trim();
  out.links = Array.isArray(out.links) ? out.links : [];
  out.body = Array.isArray(out.body) ? out.body : [];
  return out;
}

/** The saved form of an idea: empty things left out. */
function cleaned(d) {
  const out = structuredClone(d);
  out.title = String(out.title || '').trim();
  const seen = new Set();
  out.links = (out.links || []).filter(l => { const k = `${l.collection}/${l.id}`; if (seen.has(k)) return false; seen.add(k); return true; });
  if (!out.links.length) delete out.links;
  if (!Array.isArray(out.body) || !out.body.length) delete out.body;
  if (!out.section) out.section = null;
  if (!out.parent) out.parent = null;
  return storableIdea(out);
}

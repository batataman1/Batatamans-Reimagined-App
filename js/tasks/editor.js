// A task's page (#/tasks/t/<id>): title, Task/Bug, priority, status, folder, links to wiki
// pages, and a description written with the same editor as wiki pages (checkboxes, pictures,
// [[ links). Changes save by themselves; "Undo all changes" puts the task back the way it was
// when the page opened.

import { h, clear } from '../core/util.js';
import { store } from '../core/store.js';
import { icon } from '../ui/icons.js';
import { openModal, confirmDialog, errorDialog, toast } from '../ui/dialogs.js';
import { crossTabClick } from '../ui/nav.js';
import { topNav } from '../wiki/parts.js';
import { pageLink } from '../wiki/text.js';
import { pageItems } from '../wiki/richtext.js';
import { openPopup, currentPopup, closePopup } from '../wiki/popup.js';
import { blockEditor } from '../wiki/blocks.js';
import { saveImage, filesOfPage } from '../wiki/images.js';
import { TYPES, PRIORITIES, STATUSES, DIFFICULTIES, DIFFICULTY_HINTS, typeIcon, updateTask } from './model.js';
import { folderSelect, confirmDeleteTask, removeTaskAndFiles } from './actions.js';

const APP_TITLE = "Batataman's Reimagined";

export function taskEditorView(el, model, wiki, ui, id) {
  const task = model.get(id);
  if (!task) {
    clear(el, topNav(ui, '', { href: '#/tasks', label: 'Tasks & Bugs' }),
      h('div', { class: 'notice' }, h('p', { text: "This task doesn't exist (anymore). It may have been deleted on another device." })));
    return null;
  }
  const original = structuredClone(task.data);
  let draft = structuredClone(task.data);
  const startFiles = filesOfPage(original);
  const created = new Set();
  let timer = null, pending = false, saving = Promise.resolve(), deleted = false, filesTidied = false;

  document.title = `${task.data.title || 'Task'} · Tasks & Bugs · ${APP_TITLE}`;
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
      .then(() => store.put('tasks', id, data, { source: 'editor' }))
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

  /* Pictures in the description */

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

  const back = () => (draft.folder && model.folder(draft.folder) ? `f/${draft.folder}` : '');
  async function done() {
    await flush();
    await tidyFiles();
    ui.finish(back());
  }
  async function undoAll() {
    const ok = await confirmDialog({
      title: 'Undo all changes?',
      body: h('p', { text: 'The task goes back to how it was when you opened it.' }),
      confirm: 'Undo all changes',
    });
    if (!ok) return;
    draft = structuredClone(original);
    changed();
    render();
  }
  async function deleteTask() {
    if (!(await confirmDeleteTask(draft.title))) return;
    deleted = true;
    clearTimeout(timer);
    await saving;
    await tidyFiles();
    await removeTaskAndFiles(id, draft);
    toast('Deleted. Push to remove it from GitHub too.');
    ui.leaveTo(back());
  }

  /* The form */

  const section = (title, ...content) => h('section', { class: 'ed-section' }, h('h2', { text: title }), content);
  const field = (label, control) => h('label', { class: 'field' }, h('span', { class: 'field-label', text: label }), control);

  function setStatus(s) {
    if (s === draft.status) return;
    if (s === 'done') draft.doneAt = new Date().toISOString();
    else delete draft.doneAt;
    draft.status = s;
    changed();
  }

  const editLabel = () => (draft.type === 'bug' ? 'Editing bug' : draft.type === 'summary' ? 'Editing summarization' : 'Editing task');
  let barTitleEl = null;
  let titleInputEl = null;

  function basics() {
    const typeHost = h('div', { class: 'seg', role: 'group', 'aria-label': 'Kind' });
    const drawType = () => {
      clear(typeHost, Object.entries(TYPES).map(([v, label]) => h('button', {
        type: 'button', class: 'seg-btn', 'aria-pressed': String(draft.type === v),
        onclick: () => {
          draft.type = v; changed(); drawType();
          if (barTitleEl) barTitleEl.textContent = editLabel();
          if (titleInputEl) titleInputEl.placeholder = draft.type === 'summary' ? 'Summarization title' : 'What needs doing?';
        },
      }, icon(typeIcon(v), { size: 14 }), label)));
    };
    drawType();
    const select = (name, options, value, onChange) => {
      const sel = h('select', { class: 'input', name, 'aria-label': name },
        Object.entries(options).map(([v, label]) => h('option', { value: v, text: label })));
      sel.value = value;
      sel.addEventListener('change', () => onChange(sel.value));
      return sel;
    };
    const folder = folderSelect(model, draft.folder);
    folder.addEventListener('change', () => { draft.folder = folder.value || null; changed(); drawNav(); });
    return h('div', { class: 'tk-basics' },
      h('div', { class: 'field' }, h('span', { class: 'field-label', text: 'Kind' }), typeHost),
      field('Priority', select('Priority', PRIORITIES, draft.priority, v => { draft.priority = v; changed(); })),
      field('Difficulty', select('Difficulty',
        { '': 'Not set', ...Object.fromEntries(Object.entries(DIFFICULTIES).map(([k, v]) => [k, `${v} (${DIFFICULTY_HINTS[k]})`])) },
        draft.difficulty || '', v => { draft.difficulty = v || null; changed(); })),
      field('Status', select('Status', STATUSES, draft.status, setStatus)),
      field('Folder', folder));
  }

  /** Ideas whose title matches what's typed, for the Links picker. */
  const fold = s => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  function ideaItems(q, pick) {
    const words = fold(q).split(/\s+/).filter(Boolean);
    const linked = new Set(draft.links.filter(l => l.collection === 'ideas').map(l => l.id));
    return [...(ui.ideas?.ideas.values() || [])]
      .filter(i => !linked.has(i.id) && words.length && words.every(w => fold(i.data.title).includes(w)))
      .sort((a, b) => a.data.title.localeCompare(b.data.title))
      .slice(0, 5)
      .map(i => ({ label: i.data.title || '(no title)', hint: 'Idea', icon: 'idea', onPick: () => pick(i.id, 'ideas') }));
  }
  /** A chip link to an idea (dashed if it was deleted). */
  function ideaLink(iid) {
    const it = ui.ideas?.get(iid);
    return h('a', {
      class: it ? 'wlink wlink-idea' : 'wlink wlink-missing', href: `#/ideas/i/${encodeURIComponent(iid)}`,
      title: it ? 'An idea' : "This idea doesn't exist (anymore)",
    }, it ? (it.data.title || '(no title)') : 'Deleted idea');
  }
  function linksEditor() {
    const host = h('div', { class: 'ed-related' });
    const draw = () => {
      const wikiLinks = draft.links.filter(l => l.collection === 'wiki');
      const input = h('input', { class: 'input', placeholder: 'Link a wiki page or an idea: type its name', 'aria-label': 'Link a wiki page or an idea', autocomplete: 'off', spellcheck: 'false' });
      const pick = (pid, collection = 'wiki') => {
        draft.links = [...draft.links, { collection, id: pid }];
        changed();
        draw();
        host.querySelector('input')?.focus();
      };
      const update = () => {
        const q = input.value;
        const pop = currentPopup();
        if (!q.trim()) { if (pop?.owner === input) pop.close(); return; }
        const pages = pageItems(wiki, q, pick, { exclude: wikiLinks.map(l => l.id) });
        const isNew = it => it.hint === 'New page (create it later)';
        const items = [...pages.filter(it => !isNew(it)), ...ideaItems(q, pick), ...pages.filter(isNew)];
        if (pop?.owner === input) { pop.setItems(items); return; }
        const p = openPopup({ rect: input.getBoundingClientRect(), items, title: 'Wiki page or idea', emptyText: 'Nothing like that' });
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
              const a = l.collection === 'wiki' ? pageLink(wiki, l.id) : l.collection === 'ideas' ? ideaLink(l.id) : h('span', { class: 'wlink', text: `${l.collection}/${l.id}` });
              if (a.tagName === 'A') a.addEventListener('click', crossTabClick);
              return h('span', { class: 'ed-chip' }, a,
                h('button', {
                  type: 'button', class: 'ed-chip-x', 'aria-label': `Remove the link to ${a.textContent}`, title: 'Remove',
                  onclick: () => { draft.links = draft.links.filter((_, j) => j !== i); changed(); draw(); },
                }, '✕'));
            }))
          : h('p', { class: 'muted small', text: 'No links yet. The task shows on the pages and ideas it links.' }),
        input);
    };
    draw();
    return host;
  }

  // The path above the title follows the folder and the title as they change.
  const navHost = h('div', { class: 'tk-navhost' });
  function drawNav() {
    const path = draft.folder && model.folder(draft.folder) ? model.path(draft.folder) : [];
    clear(navHost, topNav(ui, back(), { href: '#/tasks', label: 'Tasks & Bugs' }, ...path.map(f => ({ href: `#/tasks/f/${f.id}`, label: f.name })), { label: draft.title.trim() || TYPES[draft.type] || 'Task' }));
  }

  function render() {
    drawNav();
    clear(el,
      fileInput,
      navHost,
      h('div', { class: 'ed-bar' },
        h('span', { class: 'ed-bar-title' }, icon('edit', { size: 18 }), (barTitleEl = h('span', { text: editLabel() }))),
        status,
        h('span', { class: 'ed-bar-actions' },
          h('button', { type: 'button', class: 'btn btn-quiet btn-small', onclick: undoAll }, 'Undo all changes'),
          h('button', { type: 'button', class: 'btn btn-primary', onclick: done }, 'Done'))),
      (titleInputEl = h('input', {
        class: 'input ed-name', name: 'title', value: draft.title || '',
        placeholder: draft.type === 'summary' ? 'Summarization title' : 'What needs doing?', 'aria-label': 'Title', maxLength: 200,
        oninput: e => { draft.title = e.target.value; changed(); drawNav(); },
      })),
      section('Basics', basics()),
      section('Links', linksEditor()),
      section('Description',
        h('p', {
          class: 'muted small ed-hint',
          text: draft.type === 'summary'
            ? 'Ticking a synced checkbox updates that task in Tasks & Bugs too (and vice versa). Type /task to add a synced task, or / for blocks.'
            : 'Type / for blocks, [] for a checkbox, /task for a synced task, [[ to link a wiki page. Paste a screenshot to add it.',
        }),
        blockEditor({
          blocks: draft.body, wiki, tasks: model, chooseImage, saveImage: addImageFile,
          onToggleLinkedTask: (linkedId, nextStatus) => {
            status.textContent = 'Saving…';
            saving = saving
              .then(() => updateTask(linkedId, { status: nextStatus }))
              .then(() => { if (!pending) status.textContent = 'Saved on this device'; })
              .catch(err => { status.textContent = 'Not saved'; errorDialog(err, "The linked task couldn't be updated"); });
            return saving;
          },
          pickTask: onPick => {
            const input = h('input', {
              class: 'input', type: 'search', name: 'task', autocomplete: 'off',
              placeholder: 'Type part of a task title or folder', 'aria-label': 'Find a task',
            });
            const results = h('ul', { class: 'id-pick-list' });
            let m = null;
            const draw = () => {
              const words = fold(input.value).split(/\s+/).filter(Boolean);
              const found = [...model.tasks.values()]
                .filter(t => t.id !== id && t.data.type !== 'summary')
                .filter(t => {
                  if (!words.length) return true;
                  const f = model.folderOf(t);
                  const hay = fold(`${t.data.title} ${f ? model.path(f).map(x => x.name).join(' ') : ''}`);
                  return words.every(w => hay.includes(w));
                })
                .sort((a, b) => (a.data.status === 'done') - (b.data.status === 'done') || a.data.title.localeCompare(b.data.title))
                .slice(0, 12);
              clear(results, found.length
                ? found.map(t => {
                    const f = model.folderOf(t);
                    const fName = f ? model.folder(f)?.name : '';
                    return h('li', h('button', {
                      type: 'button', class: 'id-pick',
                      onclick: () => { m.close('picked'); onPick(t); },
                    },
                    icon(typeIcon(t.data.type), { size: 14 }),
                    h('span', { class: 'id-pick-name', text: t.data.title || '(no title)' }),
                    fName ? h('span', { class: 'muted small', text: fName }) : null,
                    t.data.status === 'done' ? h('span', { class: 'muted small', text: 'Done' }) : null));
                  })
                : h('li', { class: 'muted small', text: 'No matching task.' }));
            };
            input.addEventListener('input', draw);
            draw();
            m = openModal({
              title: 'Link a synced task',
              body: [h('p', { class: 'muted small', text: 'Completing the task here or in Tasks & Bugs stays in sync both ways.' }), input, results],
              actions: [{ id: 'cancel', label: 'Cancel', kind: 'quiet' }],
              onOpen: () => input.focus(),
            });
          },
          onChange: b => { draft.body = b; changed(); },
        })),
      h('section', { class: 'ed-section ed-danger' },
        h('button', { type: 'button', class: 'btn btn-small btn-danger-outline', onclick: deleteTask }, icon('trash', { size: 16 }), 'Delete this task')));
  }

  render();

  return async () => {
    document.removeEventListener('visibilitychange', onHide);
    window.removeEventListener('pagehide', flush);
    closePopup();
    if (!deleted) await flush();
    await saving;
    await tidyFiles();
  };
}

/** The saved form of a task: empty things left out. */
function cleaned(d) {
  const out = structuredClone(d);
  out.title = String(out.title || '').trim();
  const seen = new Set();
  out.links = (out.links || []).filter(l => { const k = `${l.collection}/${l.id}`; if (seen.has(k)) return false; seen.add(k); return true; });
  if (!out.links.length) delete out.links;
  if (!Array.isArray(out.body) || !out.body.length) delete out.body;
  if (!out.folder) out.folder = null;
  if (!out.difficulty) delete out.difficulty;
  return out;
}

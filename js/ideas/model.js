// Ideas, worked out from what's saved on this device (part 2c Ideas + biomes & dimensions).
//
// Collection "ideas", id "i-<random>":
// {
//   title,
//   section: a section id, or null for "Not sorted",
//   parent: the idea it comes under (its "main bubble" on the mind map), or null = straight under the section,
//   biomes: [biome id, ...] (optional)             which biomes this idea belongs to (empty = General)
//   links: [{ collection: "wiki", id }],           wiki pages
//   body: [blocks],                                the note, same blocks as wiki pages
//   created: ISO time                              used for sorting, never shown
//   order: number (optional)                       place among its siblings after a drag
//   map: { x, y } (optional)                       its place on the mind map (missing = placed automatically)
//   size: "xs" | "s" | "m" | "l" | "xl" (optional) its bubble size (missing = auto by branch depth)
//   connections: [{ id, style }] (optional)        lines on the mind map to other ideas
// }
//
// Collection "sections", id "s-<random>": { name, parent: section id or null, order, map?, size? }
// Collection "biomes", id "b-<random>": { name, order, dimension?, picture?, map?, size?, secMap?, secSize? }
// Collection "dimensions", id "dim-<random>": { name, order }  (Overworld, Nether, End built-in)

import { store } from '../core/store.js';
import { isPlainObject, uid } from '../core/util.js';
import { plainText } from '../wiki/text.js';

export const newIdeaId = () => uid('i');
export const newSectionId = () => uid('s');
export const newBiomeId = () => uid('b');
export const newDimensionId = () => uid('dim');

export const BUILTIN_DIMENSIONS = [
  { id: 'dim-overworld', name: 'Overworld', order: 10 },
  { id: 'dim-nether', name: 'Nether', order: 20 },
  { id: 'dim-end', name: 'End', order: 30 },
];

let cache = null;
store.on(() => { cache = null; });

/** Everything the Ideas tab needs. Cached until something changes on this device. */
export function getIdeas() {
  if (!cache) cache = build();
  return cache;
}

/** Bubble sizes on the mind map, smallest first. */
export const BUBBLE_SIZES = ['xs', 's', 'm', 'l', 'xl'];
export const SIZE_NAMES = { xs: 'Tiny', s: 'Small', m: 'Normal', l: 'Big', xl: 'Huge' };
/** Automatic idea bubble size by depth below its section/biome (depth 0 = Huge, then steps down). */
export const DEPTH_SIZES = ['xl', 'l', 'm', 's', 'xs'];
export const autoSizeForDepth = depth => DEPTH_SIZES[Math.max(0, Math.min(DEPTH_SIZES.length - 1, depth))];

/** A saved place on the mind map, or null. */
export function mapPoint(p) {
  return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : null;
}

/** Normalize a biome id array: unique non-empty strings. */
export function normalizeBiomes(list) {
  const out = [];
  const seen = new Set();
  for (const b of Array.isArray(list) ? list : []) {
    const id = typeof b === 'string' ? b.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** An idea's saved data with every key in a usable shape. */
export function normalizeIdea(d) {
  d = isPlainObject(d) ? d : {};
  return {
    ...d,
    title: String(d.title || '').trim(),
    section: typeof d.section === 'string' && d.section ? d.section : null,
    parent: typeof d.parent === 'string' && d.parent ? d.parent : null,
    biomes: normalizeBiomes(d.biomes),
    links: (Array.isArray(d.links) ? d.links : []).filter(l => l && l.collection && l.id).map(l => ({ collection: String(l.collection), id: String(l.id) })),
    body: Array.isArray(d.body) ? d.body : [],
    map: mapPoint(d.map),
    size: BUBBLE_SIZES.includes(d.size) ? d.size : null,
    connections: normalizeConnections(d.connections),
  };
}

/** Line styles for connections on the mind map (dash = SVG stroke-dasharray). */
export const LINE_STYLES = {
  dashed: { name: 'Dashed', dash: '8 6' },
  dotted: { name: 'Dotted', dash: '0.1 8', dots: true },
  dashdot: { name: 'Dash-dot', dash: '14 6 0.1 6', dots: true },
  dashdotdot: { name: 'Dash-dot-dot', dash: '14 6 0.1 6 0.1 6', dots: true },
  long: { name: 'Long dash', dash: '24 9' },
  solid: { name: 'Solid', dash: '' },
  arrow: { name: 'Arrow', dash: '', arrow: true },
};

/** [{ id, style }] from what's saved (plain ids from v0.7.0 count as dashed); one per idea. */
export function normalizeConnections(list) {
  const out = [];
  const seen = new Set();
  for (const c of Array.isArray(list) ? list : []) {
    const id = typeof c === 'string' ? c : c && typeof c.id === 'string' ? c.id : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, style: LINE_STYLES[c?.style] ? c.style : 'dashed' });
  }
  return out;
}

/** An idea's data ready to save: empty/default keys left out. */
export function storableIdea(d) {
  const out = { ...d };
  if (!out.map) delete out.map;
  if (!out.size || !BUBBLE_SIZES.includes(out.size)) delete out.size;
  if (!Array.isArray(out.connections) || !out.connections.length) delete out.connections;
  if (!Array.isArray(out.biomes) || !out.biomes.length) delete out.biomes;
  return out;
}

/** Where an idea sits among its siblings (smaller first). */
export const orderKey = i => (typeof i.data.order === 'number' && Number.isFinite(i.data.order) ? i.data.order
  : Date.parse(i.data.created || i.updatedAt || '') || 0);
const byCreated = (a, b) => orderKey(a) - orderKey(b) || a.data.title.localeCompare(b.data.title);

async function build() {
  const [rows, sectionRows, biomeRows, dimRows] = await Promise.all([
    store.list('ideas'),
    store.list('sections'),
    store.list('biomes'),
    store.list('dimensions'),
  ]);

  const byOrder = (a, b) => a.order - b.order || a.name.localeCompare(b.name);

  /* Sections (same rules as task folders) */
  const sections = new Map();
  for (const r of sectionRows) {
    const d = isPlainObject(r.data) ? r.data : {};
    sections.set(r.id, {
      id: r.id, name: String(d.name || '').trim() || 'Section',
      parent: typeof d.parent === 'string' && d.parent ? d.parent : null,
      order: typeof d.order === 'number' && Number.isFinite(d.order) ? d.order : 1000,
      map: mapPoint(d.map),
      size: BUBBLE_SIZES.includes(d.size) ? d.size : 'xl',   // section bubbles default to Huge
      data: d,
      dirty: !!r.dirty,
    });
  }
  for (const s of sections.values()) {
    if (s.parent && !sections.has(s.parent)) { s.parent = null; continue; }
    const seen = new Set([s.id]);
    for (let p = s.parent; p; p = sections.get(p)?.parent) {
      if (seen.has(p)) { s.parent = null; break; }
      seen.add(p);
    }
  }
  const childrenOf = parent => [...sections.values()].filter(s => s.parent === parent).sort(byOrder);
  const sectionDescendants = id => {
    const out = new Set([id]);
    const walk = p => { for (const c of childrenOf(p)) { out.add(c.id); walk(c.id); } };
    walk(id);
    return out;
  };
  const tree = () => {
    const out = [];
    const walk = (p, depth) => { for (const s of childrenOf(p)) { out.push({ section: s, depth }); walk(s.id, depth + 1); } };
    walk(null, 0);
    return out;
  };
  const path = id => {
    const out = [];
    for (let s = sections.get(id); s; s = s.parent ? sections.get(s.parent) : null) out.unshift(s);
    return out;
  };

  /* Dimensions (Overworld, Nether, End built-in, plus user-added dimensions) */
  const dimensions = new Map();
  for (const b of BUILTIN_DIMENSIONS) {
    dimensions.set(b.id, { id: b.id, name: b.name, order: b.order, builtin: true, data: { name: b.name, order: b.order }, dirty: false });
  }
  for (const r of dimRows) {
    const d = isPlainObject(r.data) ? r.data : {};
    const prev = dimensions.get(r.id);
    dimensions.set(r.id, {
      id: r.id,
      name: String(d.name || prev?.name || '').trim() || 'Dimension',
      order: typeof d.order === 'number' && Number.isFinite(d.order) ? d.order : (prev?.order ?? 1000),
      builtin: !!prev?.builtin,
      data: d,
      dirty: !!r.dirty,
    });
  }
  const dimensionList = () => [...dimensions.values()].sort(byOrder);

  /* Biomes */
  const biomes = new Map();
  for (const r of biomeRows) {
    const d = isPlainObject(r.data) ? r.data : {};
    const secMap = {};
    if (isPlainObject(d.secMap)) {
      for (const [k, v] of Object.entries(d.secMap)) {
        const pt = mapPoint(v);
        if (pt) secMap[k] = pt;
      }
    }
    const secSize = {};
    if (isPlainObject(d.secSize)) {
      for (const [k, v] of Object.entries(d.secSize)) {
        if (BUBBLE_SIZES.includes(v)) secSize[k] = v;
      }
    }
    const dimId = typeof d.dimension === 'string' && d.dimension && dimensions.has(d.dimension) ? d.dimension : null;
    biomes.set(r.id, {
      id: r.id,
      name: String(d.name || '').trim() || 'Biome',
      order: typeof d.order === 'number' && Number.isFinite(d.order) ? d.order : 1000,
      dimension: dimId,
      picture: typeof d.picture === 'string' && d.picture ? d.picture : null,
      map: mapPoint(d.map),
      size: BUBBLE_SIZES.includes(d.size) ? d.size : 'xl',   // biome bubbles default to Huge
      secMap,
      secSize,
      data: d,
      dirty: !!r.dirty,
    });
  }
  const biomesInDimension = dimId => [...biomes.values()].filter(b => b.dimension === (dimId || null)).sort(byOrder);
  const biomeList = () => {
    const out = [];
    for (const dim of dimensionList()) out.push(...biomesInDimension(dim.id));
    out.push(...biomesInDimension(null));
    return out;
  };

  /* Ideas */
  const ideas = new Map();
  for (const r of rows) ideas.set(r.id, { id: r.id, data: normalizeIdea(r.data), updatedAt: r.updatedAt, dirty: !!r.dirty });

  const parentOf = new Map();
  for (const i of ideas.values()) {
    let p = i.data.parent && i.data.parent !== i.id && ideas.has(i.data.parent) ? i.data.parent : null;
    if (p) {
      const seen = new Set([i.id]);
      for (let q = p; q; q = ideas.get(q)?.data.parent) {
        if (seen.has(q)) { p = null; break; }
        seen.add(q);
        if (!ideas.has(q)) break;
      }
    }
    parentOf.set(i.id, p);
  }
  const rootOf = i => { let x = i; while (parentOf.get(x.id)) x = ideas.get(parentOf.get(x.id)); return x; };
  /** The section an idea is in (its top idea's section), or null for Not sorted. */
  const sectionOf = i => { const s = rootOf(i).data.section; return s && sections.has(s) ? s : null; };
  /** The valid biomes an idea belongs to (inherits from its parent chain if not set on the idea itself). */
  const biomesOf = i => {
    for (let cur = i; cur; cur = parentOf.get(cur.id) ? ideas.get(parentOf.get(cur.id)) : null) {
      const valid = cur.data.biomes.filter(id => biomes.has(id));
      if (valid.length) return valid;
    }
    return [];
  };
  const inBiome = (i, biomeKey) => {
    const bs = biomesOf(i);
    return biomeKey === 'none' ? bs.length === 0 : bs.includes(biomeKey);
  };
  const inDimension = (i, dimId) => {
    const bs = biomesOf(i);
    return bs.some(bid => biomes.get(bid)?.dimension === dimId);
  };

  const kids = new Map();
  for (const i of ideas.values()) {
    const p = parentOf.get(i.id);
    if (!p) continue;
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p).push(i);
  }
  for (const list of kids.values()) list.sort(byCreated);
  const kidsOf = id => kids.get(id) || [];

  /** The ideas straight under a section (null = Not sorted). */
  const topIdeas = key => [...ideas.values()].filter(i => !parentOf.get(i.id) && sectionOf(i) === (key || null)).sort(byCreated);

  /** Top ideas in a specific section AND biome ("none" = General / no biome). */
  const topIdeasInBiome = (biomeKey, sectionKey) =>
    topIdeas(sectionKey).filter(i => inBiome(i, biomeKey));

  /** An idea and everything under it. */
  const branch = id => {
    const out = new Set([id]);
    const walk = p => { for (const c of kidsOf(p)) { out.add(c.id); walk(c.id); } };
    walk(id);
    return out;
  };

  /** "all", "none", "b:<biomeId>", "b:none", "dim:<dimId>", or a section id -> the ideas shown there. */
  function ideasIn(key) {
    const all = [...ideas.values()];
    if (key === 'all' || !key) return all;
    if (key === 'none') return all.filter(i => !sectionOf(i));
    if (key.startsWith('b:')) {
      const bk = key.slice(2);
      if (bk !== 'none' && !biomes.has(bk)) return [];
      return all.filter(i => inBiome(i, bk));
    }
    if (key.startsWith('dim:')) {
      const dimId = key.slice(4);
      if (!dimensions.has(dimId)) return [];
      return all.filter(i => inDimension(i, dimId));
    }
    if (!sections.has(key)) return [];
    const ids = sectionDescendants(key);
    return all.filter(i => ids.has(sectionOf(i)));
  }

  /** Ideas from the top of the branch down to this idea's parent. */
  const ideaPath = id => {
    const out = [];
    for (let p = parentOf.get(id); p; p = parentOf.get(p)) out.unshift(ideas.get(p));
    return out;
  };

  /** The words a search looks through. */
  const textOf = (i, wiki) => [i.data.title, ...i.data.body.map(b => plainText(b?.text || b?.caption || '', wiki))].join(' \n ');

  return {
    ideas, sections, biomes, dimensions,
    get: id => ideas.get(id) || null,
    section: id => sections.get(id) || null,
    biome: id => biomes.get(id) || null,
    dimension: id => dimensions.get(id) || null,
    dimensionList, biomesInDimension, biomeList,
    childrenOf, sectionDescendants, tree, path,
    parentOf: id => parentOf.get(id) || null,
    sectionOf, biomesOf, inBiome, inDimension, kidsOf, topIdeas, topIdeasInBiome, branch, ideasIn, ideaPath, textOf,
    count: key => ideasIn(key).length,
    /** The ideas next to this one: under the same idea, or straight under the same section. */
    siblingsOf: i => (parentOf.get(i.id) ? kidsOf(parentOf.get(i.id)) : topIdeas(sectionOf(i))),
  };
}

const fold = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** The ideas whose title or note has every word of the search. */
export function searchIdeas(list, model, wiki, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter(i => { const t = fold(model.textOf(i, wiki)); return words.every(w => t.includes(w)); });
}

/** Make a new idea. Returns its id. */
export async function createIdea({ title, section = null, parent = null, biomes = [], links = [], map = null }) {
  const id = newIdeaId();
  const bs = normalizeBiomes(biomes);
  await store.put('ideas', id, {
    title: String(title).trim(),
    section: section || null,
    parent: parent || null,
    ...(bs.length ? { biomes: bs } : {}),
    ...(links.length ? { links } : {}),
    ...(map ? { map } : {}),
    created: new Date().toISOString(),
  });
  return id;
}

/** Save a change to an idea. */
export async function updateIdea(id, change, opts) {
  const row = await store.get('ideas', id);
  if (!row) return;
  await store.put('ideas', id, storableIdea({ ...row.data, ...change }), opts);
}

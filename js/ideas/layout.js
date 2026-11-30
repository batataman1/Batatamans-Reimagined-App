// Where the bubbles of the mind map go (part 2c Ideas + biome-first mind map).
//
// In "All ideas" (when biomes exist) and in any biome map, the hierarchy is:
//   All ideas -> Biomes (+ General) -> Sections (all sections, even empty) -> Ideas -> Sub-ideas
// In a single section's map (or when no biomes exist yet), it shows:
//   All ideas -> Sections (+ Not sorted) -> Ideas -> Sub-ideas
//
// Automatic bubble sizes:
// - All ideas, Biomes, and Sections (including biome sections) default to Huge ("xl").
// - Ideas without a manually set size start at Huge ("xl") at depth 0 under their section/biome,
//   then step down by one size per level: xl -> l -> m -> s -> xs.

import { BUBBLE_SIZES, autoSizeForDepth } from './model.js';

/** How big each bubble size draws: text size and widest line (in map units). */
export const SIZE_STYLE = {
  xs: { font: 11, width: 110 },
  s: { font: 13, width: 130 },
  m: { font: 15, width: 170 },
  l: { font: 19, width: 220 },
  xl: { font: 25, width: 280 },
};
const RADIUS = { xs: 42, s: 50, m: 62, l: 80, xl: 100 };

/** The fold id of a node (shared with the list where applicable). */
export const foldId = n => {
  if (n.kind === 'idea') return n.id;
  if (n.kind === 'section') return `s:${n.id}`;
  if (n.kind === 'none') return 's:none';
  if (n.kind === 'biome') return `b:${n.id}`;
  if (n.kind === 'bnone') return 'b:none';
  if (n.kind === 'bsection') return `bs:${n.biomeKey}:${n.id}`;
  if (n.kind === 'bnone-sec') return `bs:${n.biomeKey}:none`;
  return 'root';
};

/**
 * The whole world as a tree of nodes.
 * When `key` is "all" (and at least one biome exists) or starts with "b:", builds the
 * biome-first tree: All ideas -> Biomes -> Sections (empty ones included) -> Ideas.
 */
export function worldTree(model, key = 'all') {
  const nodes = new Map();
  const add = (n, parent) => {
    n.parent = parent || null;
    n.children = [];
    nodes.set(n.key, n);
    parent?.children.push(n);
    return n;
  };
  const root = add({ key: 'root', kind: 'root', id: null, label: 'All ideas', size: 'xl', saved: { x: 0, y: 0 } }, null);
  const useBiomes = (key === 'all' && model.biomes.size > 0) || String(key || '').startsWith('b:');

  if (useBiomes) {
    const seenIdeas = new Set();
    const addIdeas = (list, parent, depth, biomeKey) => {
      const autoSize = autoSizeForDepth(depth);
      for (const i of list) {
        const dup = seenIdeas.has(i.id);
        seenIdeas.add(i.id);
        const nodeKey = dup ? `i:${i.id}@${biomeKey}` : `i:${i.id}`;
        const n = add({
          key: nodeKey, kind: 'idea', id: i.id, biomeKey,
          label: i.data.title || '(no title)',
          size: i.data.size || autoSize,
          autoSize,
          saved: dup ? null : i.data.map,
          idea: i,
        }, parent);
        addIdeas(model.kidsOf(i.id), n, depth + 1, biomeKey);
      }
    };

    const addBiomeSection = (s, parent, biomeKey, biomeObj) => {
      const saved = biomeObj?.secMap?.[s.id] || null;
      const size = biomeObj?.secSize?.[s.id] || 'xl';
      const n = add({
        key: `bs:${biomeKey}:${s.id}`, kind: 'bsection', id: s.id, biomeKey,
        label: s.name, size, saved, section: s, biome: biomeObj || null,
      }, parent);
      for (const c of model.childrenOf(s.id)) addBiomeSection(c, n, biomeKey, biomeObj);
      addIdeas(model.topIdeasInBiome(biomeKey, s.id), n, 0, biomeKey);
    };

    const topSections = model.childrenOf(null);
    for (const b of model.biomeList()) {
      const bn = add({
        key: `b:${b.id}`, kind: 'biome', id: b.id, biomeKey: b.id,
        label: b.name, size: b.size || 'xl', saved: b.map, biome: b,
      }, root);
      for (const s of topSections) addBiomeSection(s, bn, b.id, b);
      const loose = model.topIdeasInBiome(b.id, null);
      if (loose.length) {
        const uns = add({
          key: `bs:${b.id}:none`, kind: 'bnone-sec', id: 'none', biomeKey: b.id,
          label: 'Not sorted', size: b.secSize?.none || 'xl', saved: b.secMap?.none || null, biome: b,
        }, bn);
        addIdeas(loose, uns, 0, b.id);
      }
    }

    const genIdeas = model.ideasIn('b:none');
    if (genIdeas.length || key === 'b:none') {
      const gn = add({
        key: 'b:none', kind: 'bnone', id: 'none', biomeKey: 'none',
        label: 'General', size: 'xl', saved: null, biome: null,
      }, root);
      for (const s of topSections) addBiomeSection(s, gn, 'none', null);
      const loose = model.topIdeasInBiome('none', null);
      if (loose.length) {
        const uns = add({
          key: 'bs:none:none', kind: 'bnone-sec', id: 'none', biomeKey: 'none',
          label: 'Not sorted', size: 'xl', saved: null, biome: null,
        }, gn);
        addIdeas(loose, uns, 0, 'none');
      }
    }

    return { root, nodes, get: k => nodes.get(k) || null, useBiomes: true };
  }

  // Section-based tree (for a single section's map, Not sorted, or when no biomes exist yet).
  const addIdeas = (list, parent, depth) => {
    const autoSize = autoSizeForDepth(depth);
    for (const i of list) {
      const n = add({
        key: `i:${i.id}`, kind: 'idea', id: i.id,
        label: i.data.title || '(no title)',
        size: i.data.size || autoSize,
        autoSize,
        saved: i.data.map,
        idea: i,
      }, parent);
      addIdeas(model.kidsOf(i.id), n, depth + 1);
    }
  };
  const addSection = (s, parent) => {
    const n = add({ key: `s:${s.id}`, kind: 'section', id: s.id, label: s.name, size: s.size || 'xl', saved: s.map, section: s }, parent);
    for (const c of model.childrenOf(s.id)) addSection(c, n);
    addIdeas(model.topIdeas(s.id), n, 0);
  };
  for (const s of model.childrenOf(null)) addSection(s, root);
  const loose = model.topIdeas(null);
  if (loose.length || key === 'none') {
    const none = add({ key: 's:none', kind: 'none', id: 'none', label: 'Not sorted', size: 'xl', saved: null }, root);
    addIdeas(loose, none, 0);
  }
  return { root, nodes, get: k => nodes.get(k) || null, useBiomes: false };
}

/** The node a map is about: "all", "none", "b:<biome>", "b:none" or a section id. */
export function centerOf(world, key) {
  if (key === 'all') return world.root;
  if (key === 'none') return world.get('s:none');
  if (String(key || '').startsWith('b:')) return world.get(key);
  return world.get(`s:${key}`);
}

export const radiusOf = n => RADIUS[n.size] || RADIUS.m;

/** Every node of a branch (the node itself first). */
export function branchNodes(n) {
  const out = [];
  const walk = x => { out.push(x); x.children.forEach(walk); };
  walk(n);
  return out;
}

/**
 * Places for every node: saved ones where they are, the others around their main bubble.
 * `localPos` holds per-device saved positions for virtual nodes (Not sorted, General, etc.).
 * Returns Map key -> { x, y }.
 */
export function placeAll(world, localPos = {}) {
  const pos = new Map();
  pos.set('root', { x: 0, y: 0 });
  const savedOf = k => {
    if (k.kind === 'none') return localPos.nonePos || null;
    if (k.kind === 'bnone') return localPos.bnonePos || null;
    if ((k.kind === 'bsection' || k.kind === 'bnone-sec') && k.biomeKey === 'none') {
      return localPos.genSecMap?.[k.id] || null;
    }
    return k.saved;
  };
  const walk = n => {
    const p = pos.get(n.key);
    const kids = n.children;
    const count = kids.length;
    if (!count) return;
    let angleOf, dist;
    if (n.kind === 'root') {
      angleOf = i => -Math.PI / 2 + (2 * Math.PI * i) / count;
      dist = Math.max(360 + count * 18, (count * 260) / (2 * Math.PI));
    } else {
      const g = n.parent ? pos.get(n.parent.key) : null;
      const base = g && (g.x !== p.x || g.y !== p.y) ? Math.atan2(p.y - g.y, p.x - g.x) : -Math.PI / 2;
      const GAP = n.kind === 'biome' || n.kind === 'bnone' ? 280 : 260;
      const maxFan = Math.PI * 1.3;
      dist = Math.max(220 + radiusOf(n), ((count - 1) * GAP) / maxFan);
      const spread = Math.min(maxFan, ((count - 1) * GAP) / dist);
      angleOf = i => base - spread / 2 + (count === 1 ? 0 : (spread * i) / (count - 1));
    }
    kids.forEach((k, i) => {
      const saved = savedOf(k);
      if (saved) pos.set(k.key, { x: saved.x, y: saved.y });
      else {
        const a = angleOf(i);
        const r = dist + radiusOf(k) - 62;
        pos.set(k.key, { x: Math.round(p.x + Math.cos(a) * r), y: Math.round(p.y + Math.sin(a) * r) });
      }
      walk(k);
    });
  };
  walk(world.root);
  return pos;
}

/**
 * Tidy up: neat rings around the map's centre bubble (which stays where it is). Every branch
 * gets a slice of the circle as wide as the number of bubbles at its ends, so nothing crowds.
 */
export function tidyLayout(center, at) {
  const leaves = new Map();
  const count = n => {
    const v = n.children.length ? n.children.reduce((s, k) => s + count(k), 0) : 1;
    leaves.set(n.key, v);
    return v;
  };
  const total = count(center);
  const ring1 = Math.max(280, (total * 165) / (2 * Math.PI));
  const ringAt = d => ring1 + (d - 1) * 260;
  const out = new Map();
  const assign = (n, a0, a1, depth) => {
    let a = a0;
    for (const k of n.children) {
      const share = ((a1 - a0) * leaves.get(k.key)) / leaves.get(n.key);
      const mid = a + share / 2;
      const r = ringAt(depth + 1);
      out.set(k.key, { x: Math.round(at.x + Math.cos(mid) * r), y: Math.round(at.y + Math.sin(mid) * r) });
      assign(k, a, a + share, depth + 1);
      a += share;
    }
  };
  assign(center, -Math.PI / 2, (3 * Math.PI) / 2, 0);
  return out;
}

/** A free spot for a new bubble next to `n`, away from its other bubbles. */
export function freeSpot(n, pos) {
  const p = pos.get(n.key);
  const g = n.parent ? pos.get(n.parent.key) : null;
  const base = g && (g.x !== p.x || g.y !== p.y) ? Math.atan2(p.y - g.y, p.x - g.x) : -Math.PI / 2;
  const others = [...pos.entries()].filter(([k]) => k !== n.key).map(([, v]) => v);
  const dist = 220 + radiusOf(n) - 62;
  let best = null, bestGap = -1;
  for (let step = 0; step < 24; step++) {
    const off = (step % 2 ? 1 : -1) * Math.ceil(step / 2) * (Math.PI / 12);
    const a = base + off;
    const c = { x: Math.round(p.x + Math.cos(a) * dist), y: Math.round(p.y + Math.sin(a) * dist) };
    const gap = Math.min(Infinity, ...others.map(o => Math.hypot(o.x - c.x, o.y - c.y)));
    if (gap > 160) return c;
    if (gap > bestGap) { bestGap = gap; best = c; }
  }
  return best;
}

export const nextSize = (size, step) => BUBBLE_SIZES[Math.max(0, Math.min(BUBBLE_SIZES.length - 1, BUBBLE_SIZES.indexOf(size || 'm') + step))];

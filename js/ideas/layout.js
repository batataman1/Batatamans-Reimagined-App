// Where the bubbles of the mind map go (part 2c Ideas + biomes & dimensions).
//
// Modes:
// - "All ideas" (By biomes, default when biomes exist):
//     All ideas -> Biomes (+ General) -> Sections (empty included) -> Ideas -> Sub-ideas
//   When 2+ biomes share an idea, there is ONE single idea bubble, and every biome-section
//   that contains it draws a solid line to that same bubble (via extraParents / extraChildren).
// - "All ideas" (By sections, or when no biomes exist):
//     All ideas -> Sections (+ Not sorted) -> Ideas -> Sub-ideas
// - A single Dimension ("dim:<id>"):
//     Dimension -> its Biomes -> Sections -> Ideas -> Sub-ideas
// - A single Biome ("b:<id>" or "b:none"):
//     Biome -> Sections -> Ideas -> Sub-ideas
// - A single Section ("<id>" or "none"):
//     Section -> Sub-sections & Ideas -> Sub-ideas

import { BUBBLE_SIZES, autoSizeForDepth } from './model.js';

export const SIZE_STYLE = {
  xs: { font: 11, width: 110 },
  s: { font: 13, width: 130 },
  m: { font: 15, width: 170 },
  l: { font: 19, width: 220 },
  xl: { font: 25, width: 280 },
};
const RADIUS = { xs: 42, s: 50, m: 62, l: 80, xl: 100 };

export const foldId = n => {
  if (n.kind === 'idea') return n.id;
  if (n.kind === 'section') return `s:${n.id}`;
  if (n.kind === 'none') return 's:none';
  if (n.kind === 'dimension') return `dim:${n.id}`;
  if (n.kind === 'biome') return `b:${n.id}`;
  if (n.kind === 'bnone') return 'b:none';
  if (n.kind === 'bsection') return `bs:${n.biomeKey}:${n.id}`;
  if (n.kind === 'bnone-sec') return `bs:${n.biomeKey}:none`;
  return 'root';
};

export function worldTree(model, key = 'all', { groupBy = 'biomes' } = {}) {
  const nodes = new Map();
  const add = (n, parent) => {
    n.parent = parent || null;
    n.children = [];
    n.extraParents = [];
    n.extraChildren = [];
    nodes.set(n.key, n);
    parent?.children.push(n);
    return n;
  };
  const keyStr = String(key || 'all');
  const isDimKey = keyStr.startsWith('dim:');
  const isBiomeKey = keyStr.startsWith('b:');
  const useBiomes = isBiomeKey || isDimKey || (keyStr === 'all' && groupBy !== 'sections' && model.biomes.size > 0);

  if (useBiomes) {
    let root;
    let biomesToShow;
    let includeGeneral = false;

    if (isDimKey) {
      const dimId = keyStr.slice(4);
      const dim = model.dimension(dimId);
      if (!dim) return { root: null, nodes, get: () => null, useBiomes: true };
      root = add({ key: `dim:${dim.id}`, kind: 'dimension', id: dim.id, label: dim.name, size: 'xl', saved: { x: 0, y: 0 }, dimension: dim }, null);
      biomesToShow = model.biomesInDimension(dim.id);
    } else {
      root = add({ key: 'root', kind: 'root', id: null, label: 'All ideas', size: 'xl', saved: { x: 0, y: 0 } }, null);
      biomesToShow = model.biomeList();
      if (isBiomeKey) {
        const bk = keyStr.slice(2);
        biomesToShow = [...biomesToShow].sort((a, b) => (a.id === bk ? -1 : b.id === bk ? 1 : 0));
      }
      includeGeneral = model.ideasIn('b:none').length > 0 || keyStr === 'b:none';
    }

    const ideaNodes = new Map();
    const addSubIdeas = (list, parent, depth) => {
      const autoSize = autoSizeForDepth(depth);
      for (const i of list) {
        if (ideaNodes.has(i.id)) continue;
        const n = add({
          key: `i:${i.id}`, kind: 'idea', id: i.id,
          label: i.data.title || '(no title)',
          size: i.data.size || autoSize,
          autoSize,
          saved: i.data.map,
          idea: i,
        }, parent);
        ideaNodes.set(i.id, n);
        addSubIdeas(model.kidsOf(i.id), n, depth + 1);
      }
    };

    const linkTopIdeas = (list, parentSectionNode) => {
      const autoSize = autoSizeForDepth(0);
      for (const i of list) {
        const existing = ideaNodes.get(i.id);
        if (existing) {
          if (existing.parent !== parentSectionNode && !existing.extraParents.includes(parentSectionNode)) {
            existing.extraParents.push(parentSectionNode);
            parentSectionNode.extraChildren.push(existing);
          }
          continue;
        }
        const n = add({
          key: `i:${i.id}`, kind: 'idea', id: i.id,
          label: i.data.title || '(no title)',
          size: i.data.size || autoSize,
          autoSize,
          saved: i.data.map,
          idea: i,
        }, parentSectionNode);
        ideaNodes.set(i.id, n);
        addSubIdeas(model.kidsOf(i.id), n, 1);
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
      linkTopIdeas(model.topIdeasInBiome(biomeKey, s.id), n);
    };

    const topSections = model.childrenOf(null);
    for (const b of biomesToShow) {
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
        linkTopIdeas(loose, uns);
      }
    }

    if (includeGeneral) {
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
        linkTopIdeas(loose, uns);
      }
    }

    return { root, nodes, get: k => nodes.get(k) || null, useBiomes: true };
  }

  // Section-based tree ("By sections", single section map, Not sorted, or when no biomes exist).
  const root = add({ key: 'root', kind: 'root', id: null, label: 'All ideas', size: 'xl', saved: { x: 0, y: 0 } }, null);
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
  if (loose.length || keyStr === 'none') {
    const none = add({ key: 's:none', kind: 'none', id: 'none', label: 'Not sorted', size: 'xl', saved: null }, root);
    addIdeas(loose, none, 0);
  }
  return { root, nodes, get: k => nodes.get(k) || null, useBiomes: false };
}

export function centerOf(world, key) {
  if (!world.root) return null;
  if (key === 'all') return world.root;
  if (key === 'none') return world.get('s:none');
  if (String(key || '').startsWith('b:')) return world.get(key);
  if (String(key || '').startsWith('dim:')) return world.get(key);
  return world.get(`s:${key}`);
}

export const radiusOf = n => RADIUS[n.size] || RADIUS.m;

export function branchNodes(n) {
  const out = [];
  const walk = x => { out.push(x); x.children.forEach(walk); };
  walk(n);
  return out;
}

export function placeAll(world, localPos = {}) {
  const pos = new Map();
  if (!world.root) return pos;
  pos.set(world.root.key, { x: 0, y: 0 });
  const savedOf = k => {
    if (localPos.tidyPos?.[k.key]) return localPos.tidyPos[k.key];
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
    if (n === world.root) {
      angleOf = i => -Math.PI / 2 + (2 * Math.PI * i) / count;
      dist = Math.max(320, (count * 225) / (2 * Math.PI));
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

  const shiftUnsaved = (n, dx, dy) => {
    for (const c of n.children) {
      if (!savedOf(c)) {
        const cp = pos.get(c.key);
        if (cp) pos.set(c.key, { x: Math.round(cp.x + dx), y: Math.round(cp.y + dy) });
        shiftUnsaved(c, dx, dy);
      }
    }
  };
  const sharedCount = new Map();
  for (const n of world.nodes.values()) {
    if (n.kind !== 'idea' || savedOf(n) || !n.extraParents?.length) continue;
    const parents = [n.parent, ...n.extraParents].filter(p => p && pos.has(p.key));
    if (parents.length < 2) continue;
    const avgX = parents.reduce((s, p) => s + pos.get(p.key).x, 0) / parents.length;
    const avgY = parents.reduce((s, p) => s + pos.get(p.key).y, 0) / parents.length;
    const len = Math.hypot(avgX, avgY) || 1;
    const pairKey = parents.map(p => p.key).sort().join('|');
    const idx = sharedCount.get(pairKey) || 0;
    sharedCount.set(pairKey, idx + 1);
    const outDist = 220 + idx * 140;
    const nx = Math.round(avgX + (avgX / len) * outDist);
    const ny = Math.round(avgY + (avgY / len) * outDist);
    const old = pos.get(n.key);
    pos.set(n.key, { x: nx, y: ny });
    if (old) shiftUnsaved(n, nx - old.x, ny - old.y);
  }
  return pos;
}

export function tidyLayout(center, at) {
  const leaves = new Map();
  const count = n => {
    const v = n.children.length ? n.children.reduce((s, k) => s + count(k), 0) : 1;
    leaves.set(n.key, v);
    return v;
  };
  count(center);

  // Assign angular slices depth-by-depth. On wide root rings (>= 6 direct children, e.g. biomes),
  // blend leaf share with equal share so biomes stay evenly spaced around the center without
  // bunching empty biomes together, while busier branches still get extra room.
  const byDepth = new Map();
  const assign = (n, a0, a1, depth) => {
    const kids = n.children;
    if (!kids.length) return;
    const weights = depth === 0 && kids.length >= 6
      ? kids.map(k => 0.55 * (leaves.get(k.key) / leaves.get(n.key)) + 0.45 / kids.length)
      : kids.map(k => leaves.get(k.key));
    const wsum = weights.reduce((s, w) => s + w, 0) || 1;
    let a = a0;
    kids.forEach((k, idx) => {
      const share = ((a1 - a0) * weights[idx]) / wsum;
      const mid = a + share / 2;
      if (!byDepth.has(depth + 1)) byDepth.set(depth + 1, []);
      byDepth.get(depth + 1).push({ node: k, mid, share });
      assign(k, a, a + share, depth + 1);
      a += share;
    });
  };
  assign(center, -Math.PI / 2, (3 * Math.PI) / 2, 0);

  // Compute each ring's radius from ONLY the nodes at that depth, so Ring 1 (e.g. biomes) stays
  // compact and close to the center while lines extend further out to Ring 2 (categories) and beyond.
  const out = new Map();
  let prevOuter = 0;
  const depths = [...byDepth.keys()].sort((a, b) => a - b);
  for (const d of depths) {
    const ring = byDepth.get(d);
    const n = ring.length;
    const minStep = d === 1 ? 320 : d === 2 ? 480 : d === 3 ? 420 : 340;
    const arcPerNode = d === 1 ? 225 : d === 2 ? 175 : 160;
    const rCount = (n * arcPerNode) / (2 * Math.PI);
    const minShare = Math.min(...ring.map(x => x.share));
    const rTight = n > 1 ? Math.min(rCount * 1.15, 130 / Math.max(minShare, 0.02)) : 0;
    // On dense rings (>= 30 bubbles, e.g. all biome categories), alternate +/- 65px radially
    // so neighboring wide labels don't collide at the top and bottom of the circle.
    const stagger = n >= 30 ? 65 : 0;
    const baseR = Math.max(prevOuter + minStep + stagger, rCount, rTight);
    ring.forEach((item, idx) => {
      const r = stagger ? baseR + (idx % 2 === 0 ? -stagger : stagger) : baseR;
      out.set(item.node.key, {
        x: Math.round(at.x + Math.cos(item.mid) * r),
        y: Math.round(at.y + Math.sin(item.mid) * r),
      });
    });
    prevOuter = baseR + stagger;
  }
  return out;
}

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

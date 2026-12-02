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

/** Shortest signed circular angle from `a` to `b`, in (-PI, PI]. */
function angleDiff(a, b) {
  let d = (b - a + Math.PI) % (2 * Math.PI);
  if (d < 0) d += 2 * Math.PI;
  return d - Math.PI;
}

/** Rough half-width / half-height of a bubble in map units, for spacing and overlap checks. */
function estBox(n) {
  const s = SIZE_STYLE[n.size] || SIZE_STYLE.m;
  const cw = s.font * 0.62;
  const rawW = Math.max(36, String(n.label || '').length * cw);
  const textW = Math.min(s.width, rawW);
  const lines = Math.max(1, Math.ceil(rawW / s.width));
  const padX = n.size === 'xl' || n.size === 'l' ? 66 : 50;
  const padY = n.size === 'xl' ? 34 : 26;
  return { hw: (textW + padX) / 2, hh: (lines * s.font * 1.25 + padY) / 2 };
}

/**
 * Arrange `n` items on a circle so strongly linked pairs (weighted adjacency matrix `aff`)
 * sit next to each other, minimizing total squared circular chord distance.
 */
function optimizeCircleOrder(n, aff) {
  if (n <= 3) return Array.from({ length: n }, (_, i) => i);
  const deg = aff.map(row => row.reduce((s, v) => s + v, 0));
  if (Math.max(...deg) <= 0) return Array.from({ length: n }, (_, i) => i);

  // Build connected chains greedily, keeping unconnected items in their original order.
  const used = new Array(n).fill(false);
  let order = [];
  while (order.length < n) {
    let seed = -1;
    for (let i = 0; i < n; i++) {
      if (used[i]) continue;
      if (seed < 0 || deg[i] > deg[seed]) seed = i;
    }
    if (deg[seed] <= 0) {
      for (let i = 0; i < n; i++) if (!used[i]) order.push(i);
      break;
    }
    const chain = [seed];
    used[seed] = true;
    while (true) {
      let best = -1, bestScore = 0, bestEnd = 'r';
      for (let i = 0; i < n; i++) {
        if (used[i]) continue;
        const sr = aff[i][chain[chain.length - 1]];
        const sl = aff[i][chain[0]];
        if (sr > bestScore) { bestScore = sr; best = i; bestEnd = 'r'; }
        if (sl > bestScore) { bestScore = sl; best = i; bestEnd = 'l'; }
      }
      if (best < 0) break;
      used[best] = true;
      if (bestEnd === 'r') chain.push(best);
      else chain.unshift(best);
    }
    order.push(...chain);
  }

  const posIdx = new Array(n);
  const evalCost = ord => {
    for (let p = 0; p < n; p++) posIdx[ord[p]] = p;
    let c = 0;
    for (let i = 0; i < n; i++) {
      const row = aff[i];
      for (let j = i + 1; j < n; j++) {
        const w = row[j];
        if (!w) continue;
        const d0 = Math.abs(posIdx[i] - posIdx[j]);
        const d = Math.min(d0, n - d0);
        c += w * d * d;
      }
    }
    return c;
  };

  let bestCost = evalCost(order);
  let improved = true, iter = 0;
  while (improved && iter < 40) {
    improved = false;
    iter++;
    // 2-opt segment reversals
    for (let i = 0; i < n; i++) {
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        const cand = [...order.slice(0, i), ...order.slice(i, j + 1).reverse(), ...order.slice(j + 1)];
        const c = evalCost(cand);
        if (c < bestCost - 1e-6) { order = cand; bestCost = c; improved = true; }
      }
    }
    // Single-node relocations
    for (let i = 0; i < n; i++) {
      const item = order[i];
      const base = [...order.slice(0, i), ...order.slice(i + 1)];
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const cand = [...base.slice(0, j), item, ...base.slice(j)];
        const c = evalCost(cand);
        if (c < bestCost - 1e-6) { order = cand; bestCost = c; improved = true; break; }
      }
    }
  }
  return order;
}

/**
 * Crossing-aware Tidy up:
 * 1. Orders Ring 1 (e.g. biomes) around the circle so biomes sharing ideas or connections sit
 *    right next to each other.
 * 2. Orders Ring 2 (sections inside each biome) and Ring 3 (ideas inside each section) so
 *    connected/shared sections face each other across biome boundaries.
 * 3. Places shared multi-biome ideas cleanly at the midpoint between their sharing sections.
 * 4. Clears 2D overlaps so neighboring bubbles never collide.
 */
export function tidyLayout(center, at) {
  // Collect every node inside this map's subtree.
  const sub = new Map();
  const ideasById = new Map();
  const gather = n => {
    if (sub.has(n.key)) return;
    sub.set(n.key, n);
    if (n.kind === 'idea') ideasById.set(n.id, n);
    for (const c of n.children) gather(c);
  };
  gather(center);

  // 1. Build weighted affinity between Ring 1 branches (biomes or top sections).
  const r1 = [...center.children];
  const n1 = r1.length;
  const r1Of = new Map();
  const markR1 = (n, idx) => {
    r1Of.set(n.key, idx);
    for (const c of n.children) markR1(c, idx);
  };
  r1.forEach((c, idx) => markR1(c, idx));

  const aff = Array.from({ length: n1 }, () => new Array(n1).fill(0));
  const addAff = (i, j, w) => {
    if (i === undefined || j === undefined || i === j) return;
    aff[i][j] += w;
    aff[j][i] += w;
  };
  for (const nd of sub.values()) {
    if (nd.kind !== 'idea') continue;
    const parents = [nd.parent, ...(nd.extraParents || [])].filter(p => p && r1Of.has(p.key));
    const pR1s = [...new Set(parents.map(p => r1Of.get(p.key)))];
    for (let a = 0; a < pR1s.length; a++) {
      for (let b = a + 1; b < pR1s.length; b++) addAff(pR1s[a], pR1s[b], 8);
    }
    const myR1 = r1Of.get(nd.key);
    for (const conn of nd.idea?.data?.connections || []) {
      const other = ideasById.get(conn.id);
      if (other && r1Of.has(other.key)) addAff(myR1, r1Of.get(other.key), 2.5);
    }
  }
  const r1Order = optimizeCircleOrder(n1, aff).map(i => r1[i]);

  // Leaf counts (primary tree only, so shared ideas aren't double-counted).
  const leaves = new Map();
  const count = n => {
    const v = n.children.length ? n.children.reduce((s, k) => s + count(k), 0) : 1;
    leaves.set(n.key, v);
    return v;
  };
  count(center);

  // Angular slices for Ring 1 (blended with equal share so biomes sit evenly around the center).
  const totalLeaves = leaves.get(center.key) || 1;
  const ws1 = n1 >= 6
    ? r1Order.map(k => 0.55 * (leaves.get(k.key) / totalLeaves) + 0.45 / n1)
    : r1Order.map(k => leaves.get(k.key));
  const wsum1 = ws1.reduce((s, w) => s + w, 0) || 1;
  const r1Slice = new Map();
  let curA = -Math.PI / 2;
  r1Order.forEach((k, idx) => {
    const share = (2 * Math.PI * ws1[idx]) / wsum1;
    r1Slice.set(k.key, { a0: curA, a1: curA + share, mid: curA + share / 2, share });
    curA += share;
  });

  const r1Angle = new Map();
  for (const c of r1Order) {
    const mid = r1Slice.get(c.key).mid;
    const tagA = n => { r1Angle.set(n.key, mid); for (const ch of n.children) tagA(ch); };
    tagA(c);
  }

  // 2. Sort Ring 2 (sections) & Ring 3 (ideas) by directional angular pull toward linked targets.
  const orderedKids = new Map([[center.key, r1Order]]);
  const secAngle = new Map();

  const sortKidsByPull = (parentNode, parentMid, targetAngleOf) => {
    const kids = [...parentNode.children];
    if (kids.length <= 1) { orderedKids.set(parentNode.key, kids); return kids; }
    const scored = kids.map((k, idx) => {
      let pullSum = 0, pullW = 0;
      const seen = new Set();
      const stack = [k];
      while (stack.length) {
        const cur = stack.pop();
        if (seen.has(cur.key)) continue;
        seen.add(cur.key);
        if (cur.kind === 'idea') {
          for (const p of [cur.parent, ...(cur.extraParents || [])]) {
            if (!p || p.key === k.key || p.key === cur.key) continue;
            const ta = targetAngleOf(p);
            if (ta === null || ta === undefined) continue;
            const d = angleDiff(parentMid, ta);
            if (Math.abs(d) > 1e-4) {
              const w = 6 / (0.35 + Math.abs(d));
              pullSum += Math.sign(d) * w;
              pullW += w;
            }
          }
          for (const conn of cur.idea?.data?.connections || []) {
            const other = ideasById.get(conn.id);
            if (!other || other.key === cur.key) continue;
            const ta = targetAngleOf(other);
            if (ta === null || ta === undefined) continue;
            const d = angleDiff(parentMid, ta);
            if (Math.abs(d) > 1e-4) {
              const w = 2 / (0.35 + Math.abs(d));
              pullSum += Math.sign(d) * w;
              pullW += w;
            }
          }
        }
        for (const ch of cur.children) stack.push(ch);
        for (const ec of cur.extraChildren || []) stack.push(ec);
      }
      const score = pullW > 0 ? Math.round((pullSum / pullW) * 1000) / 1000 : 0;
      return { score, idx, k };
    });
    scored.sort((a, b) => a.score - b.score || a.idx - b.idx);
    const res = scored.map(x => x.k);
    orderedKids.set(parentNode.key, res);
    return res;
  };

  const assignSecAngles = (b, secs) => {
    const { a0, a1 } = r1Slice.get(b.key);
    const ws = secs.map(s => leaves.get(s.key) || 1);
    const wsum = ws.reduce((sum, w) => sum + w, 0) || 1;
    let sa = a0;
    secs.forEach((s, idx) => {
      const sh = ((a1 - a0) * ws[idx]) / wsum;
      secAngle.set(s.key, sa + sh / 2);
      sa += sh;
    });
  };
  const targetSecAngle = n => {
    if (secAngle.has(n.key)) return secAngle.get(n.key);
    if (n.parent && secAngle.has(n.parent.key)) return secAngle.get(n.parent.key);
    return r1Angle.get(n.key) ?? null;
  };

  // Pass 1: sort sections inside each biome using Ring 1 angles.
  for (const b of r1Order) {
    const secs = sortKidsByPull(b, r1Slice.get(b.key).mid, n => r1Angle.get(n.key) ?? null);
    assignSecAngles(b, secs);
  }
  // Pass 2: refine sections using actual section angles (pulls connected Mobs <-> Items together).
  for (const b of r1Order) {
    const secs = sortKidsByPull(b, r1Slice.get(b.key).mid, targetSecAngle);
    assignSecAngles(b, secs);
  }
  // Pass 3: sort ideas inside each section so boundary-shared / connected ideas sit on the matching edge.
  for (const b of r1Order) {
    for (const s of orderedKids.get(b.key) || []) {
      sortKidsByPull(s, secAngle.get(s.key) ?? r1Slice.get(b.key).mid, targetSecAngle);
    }
  }

  // 3. Assign final angles recursively using the optimized child orders.
  const byDepth = new Map();
  const nodeMeta = new Map();
  const assign = (n, a0, a1, depth) => {
    const kids = orderedKids.get(n.key) || n.children;
    if (!kids.length) return;
    const weights = depth === 0
      ? ws1
      : kids.map(k => leaves.get(k.key) || 1);
    const wsum = weights.reduce((s, w) => s + w, 0) || 1;
    let a = a0;
    kids.forEach((k, idx) => {
      const share = ((a1 - a0) * weights[idx]) / wsum;
      const mid = a + share / 2;
      const item = { node: k, mid, share, depth: depth + 1, r: 0 };
      if (!byDepth.has(depth + 1)) byDepth.set(depth + 1, []);
      byDepth.get(depth + 1).push(item);
      nodeMeta.set(k.key, item);
      assign(k, a, a + share, depth + 1);
      a += share;
    });
  };
  assign(center, -Math.PI / 2, (3 * Math.PI) / 2, 0);

  // 4. Compute ring radii per depth (Ring 1 compact & non-overlapping, Ring 2+ spaced cleanly).
  const out = new Map();
  let prevOuter = 0;
  const depths = [...byDepth.keys()].sort((a, b) => a - b);
  for (const d of depths) {
    const ring = byDepth.get(d);
    const n = ring.length;
    const minStep = d === 1 ? 320 : d === 2 ? 480 : d === 3 ? 420 : 340;
    const arcPerNode = d === 1 ? 235 : d === 2 ? 175 : 165;
    const rCount = (n * arcPerNode) / (2 * Math.PI);
    const minShare = Math.min(...ring.map(x => x.share));
    const rTight = n > 1 ? Math.min(rCount * 1.15, 130 / Math.max(minShare, 0.02)) : 0;
    const stagger = n >= 30 ? 65 : 0;
    let baseR = Math.max(prevOuter + minStep + stagger, rCount, rTight);

    // Ensure Ring 1 bubbles (biomes / top sections) never touch each other.
    if (d === 1 && n > 1) {
      const gap = 22;
      for (let i = 0; i < n; i++) {
        const a1 = ring[i], a2 = ring[(i + 1) % n];
        const b1 = estBox(a1.node), b2 = estBox(a2.node);
        const dx = Math.abs(Math.cos(a1.mid) - Math.cos(a2.mid));
        const dy = Math.abs(Math.sin(a1.mid) - Math.sin(a2.mid));
        const rx = dx > 1e-4 ? (b1.hw + b2.hw + gap) / dx : Infinity;
        const ry = dy > 1e-4 ? (b1.hh + b2.hh + gap) / dy : Infinity;
        const need = Math.min(rx, ry);
        if (need < 2200) baseR = Math.max(baseR, need);
      }
    }

    ring.forEach((item, idx) => {
      item.r = stagger ? baseR + (idx % 2 === 0 ? -stagger : stagger) : baseR;
      out.set(item.node.key, {
        x: Math.round(at.x + Math.cos(item.mid) * item.r),
        y: Math.round(at.y + Math.sin(item.mid) * item.r),
      });
    });
    prevOuter = baseR + stagger;
  }

  // 5. Place shared ideas (2+ parent sections in this map) cleanly between their parents
  //    whenever their parents sit on the same side of the circle (span < 135 deg).
  const sharedPairSlot = new Map();
  const shiftBranchAngle = (n, dAngle, dRadius) => {
    const m = nodeMeta.get(n.key);
    if (!m) return;
    m.mid += dAngle;
    m.r += dRadius;
    out.set(n.key, {
      x: Math.round(at.x + Math.cos(m.mid) * m.r),
      y: Math.round(at.y + Math.sin(m.mid) * m.r),
    });
    for (const c of n.children) shiftBranchAngle(c, dAngle, dRadius);
  };
  for (const nd of sub.values()) {
    if (nd.kind !== 'idea' || !nd.extraParents?.length) continue;
    const m = nodeMeta.get(nd.key);
    if (!m) continue;
    const parents = [nd.parent, ...nd.extraParents].filter(p => p && nodeMeta.has(p.key));
    if (parents.length < 2) continue;
    // Circular mean of parent angles
    let sx = 0, sy = 0;
    for (const p of parents) {
      const pm = nodeMeta.get(p.key);
      sx += Math.cos(pm.mid);
      sy += Math.sin(pm.mid);
    }
    if (Math.hypot(sx, sy) < 0.35) continue; // opposite sides of the map: keep at primary parent
    const meanA = Math.atan2(sy, sx);
    const maxSpread = Math.max(...parents.map(p => Math.abs(angleDiff(meanA, nodeMeta.get(p.key).mid))));
    if (maxSpread > 1.2) continue; // > ~137 deg total span: keep near primary parent (outer arc will route it)
    const pairKey = parents.map(p => p.key).sort().join('|');
    const slot = sharedPairSlot.get(pairKey) || 0;
    sharedPairSlot.set(pairKey, slot + 1);
    const dAngle = angleDiff(m.mid, meanA);
    const dRadius = slot * 115;
    shiftBranchAngle(nd, dAngle, dRadius);
  }

  // 6. Clear 2D overlaps on outer rings (d >= 2) so wide labels like "The Overgrown Citadel"
  //    never collide with neighbors like "Fur".
  const pushOut = (n, dr) => {
    const m = nodeMeta.get(n.key);
    if (!m) return;
    m.r += dr;
    out.set(n.key, {
      x: Math.round(at.x + Math.cos(m.mid) * m.r),
      y: Math.round(at.y + Math.sin(m.mid) * m.r),
    });
    for (const c of n.children) pushOut(c, dr);
  };
  const normAngle = a => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  for (const d of depths) {
    if (d < 2) continue;
    const ring = [...byDepth.get(d)].sort((a, b) => normAngle(a.mid) - normAngle(b.mid));
    const boxes = ring.map(it => estBox(it.node));
    const n = ring.length;
    if (n < 2) continue;
    const win = Math.min(n - 1, 6);
    for (let pass = 0; pass < 3; pass++) {
      let movedAny = false;
      for (let i = 0; i < n; i++) {
        const a = ring[i], ba = boxes[i];
        const pa = out.get(a.node.key);
        for (let off = 1; off <= win; off++) {
          const j = (i + off) % n;
          if (j <= i && i + off < n) continue;
          const b = ring[j], bb = boxes[j];
          const pb = out.get(b.node.key);
          const dx = Math.abs(pa.x - pb.x);
          const dy = Math.abs(pa.y - pb.y);
          const needX = ba.hw + bb.hw + 18;
          const needY = ba.hh + bb.hh + 14;
          if (dx < needX && dy < needY) {
            // Push whichever bubble is already slightly further out (or the second one) outward.
            const target = b.r >= a.r ? b : a;
            const step = Math.max(needY - dy, 75);
            pushOut(target.node, step);
            movedAny = true;
            if (target === a) break;
          }
        }
      }
      if (!movedAny) break;
    }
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

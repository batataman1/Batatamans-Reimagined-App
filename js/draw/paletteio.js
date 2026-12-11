// Import and export colour palettes for Blockbench, Aseprite, GIMP and Lospec.
//
// Import formats supported (matches Blockbench's palette dialog):
//   .gpl  (GIMP Palette — Blockbench's default export format)
//   .hex  (one 6-digit hex per line)
//   .txt  (hex or rgb() colours)
//   .css  (CSS hex, rgb/rgba, hsl/hsla colours)
//   .png  (and other images: unique opaque pixels in reading order)
//   .aco  (Adobe Color Swatch v1 & v2)
//   .act  (Adobe Color Table)
//   .ase  (Adobe Swatch Exchange)
//   .bbpalette / .json (Blockbench / JSON palettes)
//
// Export formats:
//   .gpl  (recommended for Blockbench)
//   .hex
//   .png  (1px per colour strip)
//   .css

import { normHex, hexToRgb, rgbToHex, hsvToRgb } from './model.js';

export const MAX_PALETTE_COLORS = 256;

export const PALETTE_ACCEPT = '.gpl,.css,.txt,.hex,.png,.aco,.act,.ase,.bbpalette,.json,image/png';

export const PALETTE_EXPORT_FORMATS = [
  { id: 'gpl', ext: '.gpl', label: 'Blockbench / GIMP (.gpl)', hint: 'Recommended — Blockbench’s native palette format (also Aseprite & GIMP)' },
  { id: 'hex', ext: '.hex', label: 'Hex list (.hex)', hint: 'One colour per line — works in Blockbench & Lospec' },
  { id: 'png', ext: '.png', label: 'PNG strip (.png)', hint: '1 pixel per colour — lossless image palette for Blockbench & pixel editors' },
  { id: 'css', ext: '.css', label: 'CSS variables (.css)', hint: 'CSS colour variables — works in Blockbench & web tools' },
];

export function paletteFileName(name, ext = '.gpl') {
  const stem = String(name || 'palette')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'palette';
  return `${stem}${ext}`;
}

export function cleanPaletteName(filename) {
  return String(filename || '')
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim()
    .slice(0, 60) || 'Imported palette';
}

function dedupe(list) {
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const c = normHex(raw);
    if (c && !seen.has(c)) {
      seen.add(c);
      out.push(c);
      if (out.length >= MAX_PALETTE_COLORS) break;
    }
  }
  return out;
}

/* ---------- Export ---------- */

function toGpl(name, colors) {
  const cleanName = String(name || 'Palette').replace(/[\r\n]+/g, ' ').trim() || 'Palette';
  const lines = ['GIMP Palette', `Name: ${cleanName}`, 'Columns: 8', '#'];
  for (const hex of colors) {
    const { r, g, b } = hexToRgb(hex);
    lines.push(`${String(r).padStart(3)} ${String(g).padStart(3)} ${String(b).padStart(3)}\t${hex}`);
  }
  return `${lines.join('\n')}\n`;
}

function toHexList(colors) {
  return `${colors.map(c => c.slice(1)).join('\n')}\n`;
}

function toCss(name, colors) {
  const cleanName = String(name || 'Palette').replace(/\*\//g, '').replace(/[\r\n]+/g, ' ').trim();
  const lines = [`/* ${cleanName} */`, ':root {'];
  colors.forEach((c, i) => lines.push(`  --color-${i + 1}: ${c};`));
  lines.push('}');
  return `${lines.join('\n')}\n`;
}

function toPngBlob(colors) {
  const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, colors.length), height: 1 });
  const g = c.getContext('2d');
  colors.forEach((hex, i) => {
    g.fillStyle = hex;
    g.fillRect(i, 0, 1, 1);
  });
  return new Promise((resolve, reject) => c.toBlob(b => (b ? resolve(b) : reject(new Error("The PNG palette couldn't be made."))), 'image/png'));
}

export async function exportPaletteBlob(palette, formatId = 'gpl') {
  const colors = dedupe(palette?.colors || []);
  if (!colors.length) throw new Error('This palette has no colours to export yet.');
  switch (formatId) {
    case 'hex': return new Blob([toHexList(colors)], { type: 'text/plain;charset=utf-8' });
    case 'css': return new Blob([toCss(palette.name, colors)], { type: 'text/css;charset=utf-8' });
    case 'png': return await toPngBlob(colors);
    case 'gpl':
    default: return new Blob([toGpl(palette.name, colors)], { type: 'text/plain;charset=utf-8' });
  }
}

/* ---------- Import parsers ---------- */

function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360;
  s = Math.max(0, Math.min(1, s));
  l = Math.max(0, Math.min(1, l));
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
}

function cmykToRgb(c, m, y, k) {
  return {
    r: Math.round(255 * (1 - c) * (1 - k)),
    g: Math.round(255 * (1 - m) * (1 - k)),
    b: Math.round(255 * (1 - y) * (1 - k)),
  };
}

function parseGpl(text) {
  let name = '';
  const colors = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^gimp palette$/i.test(line) || /^columns\s*:/i.test(line)) continue;
    const nm = line.match(/^name\s*:\s*(.+)$/i);
    if (nm) { name = nm[1].trim().slice(0, 60); continue; }
    const m = line.match(/^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})(?:\s|$)/);
    if (m) {
      const r = +m[1], g = +m[2], b = +m[3];
      if (r <= 255 && g <= 255 && b <= 255) colors.push(rgbToHex({ r, g, b }));
    }
  }
  return { name, colors: dedupe(colors) };
}

function extractTextColors(text, { allowBareHex = false } = {}) {
  const found = [];
  const pushAt = (index, hex) => { if (hex) found.push({ index, hex }); };

  // #rrggbb, #rrggbbaa (ignoring alpha), #rgb
  for (const m of text.matchAll(/#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    const raw = m[1];
    const hex = raw.length === 8 ? normHex(raw.slice(0, 6)) : normHex(raw);
    pushAt(m.index, hex);
  }
  // rgb(...) / rgba(...)
  for (const m of text.matchAll(/rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})/gi)) {
    const r = +m[1], g = +m[2], b = +m[3];
    if (r <= 255 && g <= 255 && b <= 255) pushAt(m.index, rgbToHex({ r, g, b }));
  }
  // hsl(...) / hsla(...)
  for (const m of text.matchAll(/hsla?\(\s*(-?\d+(?:\.\d+)?)\s*(?:deg)?\s*[,\s]\s*(\d+(?:\.\d+)?)%\s*[,\s]\s*(\d+(?:\.\d+)?)%/gi)) {
    pushAt(m.index, rgbToHex(hslToRgb(+m[1], +m[2] / 100, +m[3] / 100)));
  }

  if (found.length) {
    found.sort((a, b) => a.index - b.index);
    return dedupe(found.map(x => x.hex));
  }

  // Paint.NET / Lospec .hex / plain text lists: bare 6-digit hex or "FFrrggbb" per line
  if (allowBareHex) {
    const bare = [];
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.replace(/;.*$/, '').trim();
      if (!line) continue;
      // Paint.NET 8-digit ARGB (e.g. FF1A2B3C)
      const argb = line.match(/^([0-9a-f]{2})([0-9a-f]{6})$/i);
      if (argb) { bare.push(normHex(argb[2])); continue; }
      for (const m of line.matchAll(/\b([0-9a-f]{6})\b/gi)) bare.push(normHex(m[1]));
    }
    if (bare.length) return dedupe(bare);
  }

  // Fallback: "R G B" triplets per line (like JASC-PAL or plain RGB lists)
  const rgbLines = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.trim().match(/^(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:[\s,]|$)/);
    if (m && +m[1] <= 255 && +m[2] <= 255 && +m[3] <= 255) rgbLines.push(rgbToHex({ r: +m[1], g: +m[2], b: +m[3] }));
  }
  return dedupe(rgbLines);
}

function parseJsonPalette(text) {
  let obj;
  try { obj = JSON.parse(text); } catch { return null; }
  let name = '';
  const colors = [];
  const take = v => {
    if (typeof v === 'string') {
      const s = v.trim();
      if (/^#?[0-9a-f]{8}$/i.test(s)) { const c = normHex(s.replace(/^#/, '').slice(0, 6)); if (c) colors.push(c); return; }
      const c = normHex(s);
      if (c) colors.push(c);
    } else if (v && typeof v === 'object') {
      if (typeof v.color === 'string') take(v.color);
      else if (typeof v.hex === 'string') take(v.hex);
      else if (Number.isFinite(v.r) && Number.isFinite(v.g) && Number.isFinite(v.b)) colors.push(rgbToHex(v));
    }
  };
  if (Array.isArray(obj)) {
    obj.forEach(take);
  } else if (obj && typeof obj === 'object') {
    if (typeof obj.name === 'string') name = obj.name.trim().slice(0, 60);
    const arr = Array.isArray(obj.colors) ? obj.colors
      : Array.isArray(obj.palette) ? obj.palette
      : Array.isArray(obj.swatches) ? obj.swatches : null;
    if (arr) arr.forEach(take);
  }
  return { name, colors: dedupe(colors) };
}

function parseAco(buf) {
  const dv = new DataView(buf);
  if (dv.byteLength < 4) return [];
  const version = dv.getUint16(0, false);
  const count = dv.getUint16(2, false);
  if (version !== 1 && version !== 2) return [];
  const colors = [];
  let off = 4;
  for (let i = 0; i < count && off + 10 <= dv.byteLength; i++) {
    const space = dv.getUint16(off, false);
    const w = dv.getUint16(off + 2, false);
    const x = dv.getUint16(off + 4, false);
    const y = dv.getUint16(off + 6, false);
    const z = dv.getUint16(off + 8, false);
    off += 10;
    if (version === 2) {
      if (off + 4 > dv.byteLength) break;
      const len = dv.getUint32(off, false);
      off += 4 + len * 2;
    }
    if (space === 0) colors.push(rgbToHex({ r: Math.round(w / 257), g: Math.round(x / 257), b: Math.round(y / 257) }));
    else if (space === 1) colors.push(rgbToHex(hsvToRgb({ h: (w / 65535) * 360, s: x / 65535, v: y / 65535 })));
    else if (space === 2) colors.push(rgbToHex(cmykToRgb(1 - w / 65535, 1 - x / 65535, 1 - y / 65535, 1 - z / 65535)));
    else if (space === 8) {
      const v = Math.round((1 - Math.min(10000, w) / 10000) * 255);
      colors.push(rgbToHex({ r: v, g: v, b: v }));
    }
  }
  return dedupe(colors);
}

function parseAct(buf) {
  const bytes = new Uint8Array(buf);
  if (bytes.length < 3) return [];
  let count = Math.min(256, Math.floor(bytes.length / 3));
  if (bytes.length >= 772) {
    const n = (bytes[768] << 8) | bytes[769];
    if (n > 0 && n <= 256) count = n;
  }
  const colors = [];
  for (let i = 0; i < count; i++) {
    colors.push(rgbToHex({ r: bytes[i * 3], g: bytes[i * 3 + 1], b: bytes[i * 3 + 2] }));
  }
  return dedupe(colors);
}

function parseAse(buf) {
  const dv = new DataView(buf);
  if (dv.byteLength < 12) return [];
  const sig = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (sig !== 'ASEF') return [];
  const blocks = dv.getUint32(8, false);
  const colors = [];
  let off = 12;
  for (let i = 0; i < blocks && off + 6 <= dv.byteLength; i++) {
    const type = dv.getUint16(off, false);
    const len = dv.getUint32(off + 2, false);
    const start = off + 6;
    const next = start + len;
    if (next > dv.byteLength) break;
    if (type === 0x0001 && start + 2 <= next) {
      const nameLen = dv.getUint16(start, false);
      const pos = start + 2 + nameLen * 2;
      if (pos + 4 <= next) {
        const model = String.fromCharCode(dv.getUint8(pos), dv.getUint8(pos + 1), dv.getUint8(pos + 2), dv.getUint8(pos + 3));
        if (model === 'RGB ' && pos + 16 <= next) {
          colors.push(rgbToHex({
            r: Math.round(dv.getFloat32(pos + 4, false) * 255),
            g: Math.round(dv.getFloat32(pos + 8, false) * 255),
            b: Math.round(dv.getFloat32(pos + 12, false) * 255),
          }));
        } else if (model === 'GRAY' && pos + 8 <= next) {
          const v = Math.round(dv.getFloat32(pos + 4, false) * 255);
          colors.push(rgbToHex({ r: v, g: v, b: v }));
        } else if (model === 'CMYK' && pos + 20 <= next) {
          colors.push(rgbToHex(cmykToRgb(
            dv.getFloat32(pos + 4, false),
            dv.getFloat32(pos + 8, false),
            dv.getFloat32(pos + 12, false),
            dv.getFloat32(pos + 16, false),
          )));
        }
      }
    }
    off = next;
  }
  return dedupe(colors);
}

async function parseImagePalette(file) {
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error("That image couldn't be opened."); }
  let w = bmp.width, h = bmp.height;
  const maxSide = 512;
  if (Math.max(w, h) > maxSide) {
    const f = maxSide / Math.max(w, h);
    w = Math.max(1, Math.round(w * f));
    h = Math.max(1, Math.round(h * f));
  }
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = false;
  g.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const data = g.getImageData(0, 0, w, h).data;
  const seen = new Set();
  const colors = [];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const hex = rgbToHex({ r: data[i], g: data[i + 1], b: data[i + 2] });
    if (!seen.has(hex)) {
      seen.add(hex);
      colors.push(hex);
      if (colors.length >= MAX_PALETTE_COLORS) break;
    }
  }
  return colors;
}

/** Read a palette file into { name, colors }. Throws a clear error if unreadable or empty. */
export async function parsePaletteFile(file) {
  if (!file) throw new Error('Choose a palette file first.');
  const ext = (String(file.name || '').match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
  const fallbackName = cleanPaletteName(file.name);
  let name = '';
  let colors = [];

  if (ext === 'png' || file.type?.startsWith('image/')) {
    colors = await parseImagePalette(file);
  } else if (ext === 'aco') {
    colors = parseAco(await file.arrayBuffer());
  } else if (ext === 'act') {
    colors = parseAct(await file.arrayBuffer());
  } else if (ext === 'ase') {
    colors = parseAse(await file.arrayBuffer());
  } else if (ext === 'gpl') {
    const res = parseGpl(await file.text());
    name = res.name;
    colors = res.colors;
    if (!colors.length) colors = extractTextColors(await file.text(), { allowBareHex: true });
  } else if (ext === 'bbpalette' || ext === 'json') {
    const text = await file.text();
    const res = parseJsonPalette(text);
    if (res && res.colors.length) {
      name = res.name;
      colors = res.colors;
    } else {
      const gpl = parseGpl(text);
      name = gpl.name;
      colors = gpl.colors.length ? gpl.colors : extractTextColors(text, { allowBareHex: true });
    }
  } else {
    const text = await file.text();
    if (/^gimp palette/i.test(text.trim())) {
      const gpl = parseGpl(text);
      name = gpl.name;
      colors = gpl.colors;
    } else {
      colors = extractTextColors(text, { allowBareHex: ext === 'hex' || ext === 'txt' || !ext });
    }
  }

  if (!colors.length) {
    throw new Error(`No colours were found in “${file.name}”. Supported formats: .gpl, .hex, .txt, .css, .png, .aco, .act, .ase, .bbpalette.`);
  }
  return { name: name || fallbackName, colors };
}

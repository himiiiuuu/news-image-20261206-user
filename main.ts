// The World in One Day — Sunday 6 December 2026
// A program that draws a newspaper front page (1024x1024 PNG) summing up the
// world news of Sunday 6 December 2026. Pure Node stdlib: the page is drawn
// pixel by pixel (vector shapes + bitmap glyphs rasterized from DejaVu) and
// encoded as PNG with zlib. No network, no external files at run time.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { FONTS, type FontDef } from "./font-data.ts";

const W = 1024;
const H = 1024;

// ---------------------------------------------------------------- canvas
const buf = new Uint8Array(W * H * 3);
type RGB = [number, number, number];
const PAPER: RGB = [247, 242, 231];
const INK: RGB = [24, 24, 22];
const RED: RGB = [163, 22, 33];
const GRAY: RGB = [92, 88, 80];
const RULE: RGB = [60, 58, 52];

function fill(r: number, g: number, b: number): void {
  for (let i = 0; i < W * H; i++) {
    buf[i * 3] = r; buf[i * 3 + 1] = g; buf[i * 3 + 2] = b;
  }
}
function setPx(x: number, y: number, c: RGB): void {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 3;
  buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2];
}
function blendPx(x: number, y: number, c: RGB, a: number): void {
  // a: 0..1 coverage
  if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
  const i = (y * W + x) * 3;
  buf[i] = Math.round(buf[i] * (1 - a) + c[0] * a);
  buf[i + 1] = Math.round(buf[i + 1] * (1 - a) + c[1] * a);
  buf[i + 2] = Math.round(buf[i + 2] * (1 - a) + c[2] * a);
}
function rect(x: number, y: number, w: number, h: number, c: RGB): void {
  x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
  for (let yy = Math.max(0, y); yy < Math.min(H, y + h); yy++) {
    for (let xx = Math.max(0, x); xx < Math.min(W, x + w); xx++) setPx(xx, yy, c);
  }
}
function circle(cx: number, cy: number, r: number, c: RGB): void {
  const r2 = r * r;
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy <= r2) setPx(x, y, c);
    }
  }
}
function ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB): void {
  for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      const dx = (x - cx) / rx, dy = (y - cy) / ry;
      if (dx * dx + dy * dy <= 1) setPx(x, y, c);
    }
  }
}
// Scanline polygon fill. pts: [x,y] pairs.
function poly(pts: [number, number][], c: RGB): void {
  let minY = Infinity, maxY = -Infinity;
  for (const [, y] of pts) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  for (let y = Math.ceil(minY); y <= Math.floor(maxY); y++) {
    const xs: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
        xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      for (let x = Math.ceil(xs[k]); x <= Math.floor(xs[k + 1]); x++) setPx(x, y, c);
    }
  }
}
function line(x1: number, y1: number, x2: number, y2: number, w: number, c: RGB): void {
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * (w / 2), ny = (dx / len) * (w / 2);
  poly([[x1 + nx, y1 + ny], [x2 + nx, y2 + ny], [x2 - nx, y2 - ny], [x1 - nx, y1 - ny]], c);
}
function roundRect(x: number, y: number, w: number, h: number, r: number, c: RGB): void {
  rect(x + r, y, w - 2 * r, h, c);
  rect(x, y + r, w, h - 2 * r, c);
  circle(x + r, y + r, r, c); circle(x + w - r, y + r, r, c);
  circle(x + r, y + h - r, r, c); circle(x + w - r, y + h - r, r, c);
}
// Vertical gradient bands between two colours.
function vgrad(x: number, y: number, w: number, h: number, top: RGB, bot: RGB): void {
  for (let yy = 0; yy < h; yy++) {
    const t = h <= 1 ? 0 : yy / (h - 1);
    const c: RGB = [
      Math.round(top[0] * (1 - t) + bot[0] * t),
      Math.round(top[1] * (1 - t) + bot[1] * t),
      Math.round(top[2] * (1 - t) + bot[2] * t),
    ];
    rect(x, y + yy, w, 1, c);
  }
}

// ---------------------------------------------------------------- text
function glyphFor(font: FontDef, ch: string) {
  return font.glyphs[ch] ?? font.glyphs["?"];
}
function textWidth(s: string, font: FontDef): number {
  let w = 0;
  for (const ch of s) w += glyphFor(font, ch).adv;
  return w;
}
function drawGlyph(font: FontDef, ch: string, ox: number, baselineY: number, c: RGB): void {
  const g = glyphFor(font, ch);
  if (!g.w || !g.data) return;
  const data = g.data;
  let p = 0; // nibble index
  for (let row = 0; row < g.h; row++) {
    for (let col = 0; col < g.w; col++) {
      const byte = parseInt(data[(p >> 1) * 2] + data[(p >> 1) * 2 + 1], 16);
      const nib = (p & 1) === 0 ? (byte >> 4) & 15 : byte & 15;
      p++;
      if (nib > 0) blendPx(ox + g.dx + col, baselineY + g.dy + row, c, nib / 15);
    }
  }
}
function drawText(s: string, x: number, baselineY: number, font: FontDef, c: RGB): number {
  let cx = Math.round(x);
  const by = Math.round(baselineY);
  for (const ch of s) {
    const g = glyphFor(font, ch);
    drawGlyph(font, ch, cx, by, c);
    cx += g.adv;
  }
  return cx;
}
function drawTextCentered(s: string, cx: number, baselineY: number, font: FontDef, c: RGB): void {
  drawText(s, Math.round(cx - textWidth(s, font) / 2), baselineY, font, c);
}
function wrap(s: string, font: FontDef, maxW: number): string[] {
  const words = s.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const test = cur ? cur + " " + w : w;
    if (textWidth(test, font) <= maxW || !cur) cur = test;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}
function drawPara(s: string, x: number, topY: number, font: FontDef, c: RGB, maxW: number, lineH: number): number {
  const lines = wrap(s, font, maxW);
  let y = topY + font.ascent;
  for (const ln of lines) { drawText(ln, x, y, font, c); y += lineH; }
  return y; // y just past last line's baseline + lineH... returns next baseline minus lineH
}

// ---------------------------------------------------------------- PNG
function crc32(data: Uint8Array): number {
  let table: number[] | undefined = (crc32 as unknown as { t?: number[] }).t;
  if (!table) {
    table = [];
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    (crc32 as unknown as { t: number[] }).t = table;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = table[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcIn = new Uint8Array(4 + data.length);
  crcIn.set(out.subarray(4, 8 + data.length));
  dv.setUint32(8 + data.length, crc32(crcIn));
  return out;
}
function encodePNG(): Uint8Array {
  const raw = new Uint8Array(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0;
    raw.set(buf.subarray(y * W * 3, (y + 1) * W * 3), y * (1 + W * 3) + 1);
  }
  const comp = deflateSync(raw, { level: 9 });
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, W); dv.setUint32(4, H);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [sig, chunk("IHDR", ihdr), chunk("IDAT", comp), chunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((a, p) => a + p.length, 0);
  const png = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { png.set(p, off); off += p.length; }
  return png;
}

// ---------------------------------------------------------------- illustrations
// All scenes are flat vector drawings, one per story.
function illGaza(x: number, y: number, w: number, h: number): void {
  vgrad(x, y, w, h, [58, 38, 74], [214, 110, 58]);
  circle(x + w * 0.72, y + h * 0.42, 26, [255, 196, 110]);
  circle(x + w * 0.72, y + h * 0.42, 16, [255, 226, 150]);
  // skyline
  const sky: RGB = [38, 28, 46];
  const base = y + h;
  const blds: [number, number, number][] = [[0, 0.52, 0.16], [0.15, 0.66, 0.13], [0.27, 0.46, 0.12], [0.38, 0.72, 0.14], [0.51, 0.58, 0.12], [0.62, 0.78, 0.13], [0.74, 0.5, 0.12], [0.85, 0.64, 0.15]];
  for (const [fx, fh, fw] of blds) {
    const bx = x + w * fx, bw = w * fw, bh = h * fh;
    rect(bx, base - bh, bw, bh, sky);
    // lit windows
    for (let wy = base - bh + 8; wy < base - 8; wy += 14) {
      for (let wx = bx + 6; wx < bx + bw - 6; wx += 13) {
        if (((wx * 7 + wy * 13) % 5) < 2) rect(wx, wy, 4, 5, [255, 205, 110]);
      }
    }
  }
  // explosion glow over one building
  circle(x + w * 0.57, y + h * 0.34, 30, [255, 150, 60]);
  circle(x + w * 0.57, y + h * 0.34, 19, [255, 205, 90]);
  circle(x + w * 0.57, y + h * 0.34, 9, [255, 240, 180]);
  // smoke plume
  const smoke: RGB = [96, 88, 92];
  circle(x + w * 0.57, y + h * 0.24, 16, smoke);
  circle(x + w * 0.52, y + h * 0.15, 20, smoke);
  circle(x + w * 0.60, y + h * 0.08, 14, smoke);
  rect(x, base - 4, w, 4, [24, 20, 28]);
}
function illGambia(x: number, y: number, w: number, h: number): void {
  // Gambia flag bands as backdrop
  rect(x, y, w, h * 0.34, [206, 32, 40]);
  rect(x, y + h * 0.34, w, h * 0.08, [255, 255, 255]);
  rect(x, y + h * 0.42, w, h * 0.16, [12, 35, 128]);
  rect(x, y + h * 0.58, w, h * 0.08, [255, 255, 255]);
  rect(x, y + h * 0.66, w, h * 0.34, [0, 122, 61]);
  // ballot box
  const bx = x + w * 0.30, by = y + h * 0.42, bw = w * 0.42, bh = h * 0.44;
  rect(bx, by, bw, bh, [24, 42, 86]);
  rect(bx, by, bw, 8, [18, 32, 66]);
  rect(bx + bw * 0.3, by - 6, bw * 0.4, 8, [18, 32, 66]);
  // paper slip with check mark
  poly([[bx + bw * 0.32, by - 6], [bx + bw * 0.68, by - 6], [bx + bw * 0.62, by - h * 0.30], [bx + bw * 0.38, by - h * 0.30]], [255, 255, 255]);
  line(bx + bw * 0.42, by - h * 0.20, bx + bw * 0.48, by - h * 0.13, 4, [0, 122, 61]);
  line(bx + bw * 0.48, by - h * 0.13, bx + bw * 0.64, by - h * 0.27, 4, [0, 122, 61]);
  drawText("VOTE", bx + bw * 0.30, by + bh * 0.62, FONTS.source, [255, 255, 255]);
}
function illAustralia(x: number, y: number, w: number, h: number): void {
  vgrad(x, y, w, h, [186, 222, 240], [128, 178, 214]);
  // phone
  const px = x + w * 0.32, py = y + h * 0.10, pw = w * 0.36, ph = h * 0.80;
  roundRect(px, py, pw, ph, 12, [28, 32, 40]);
  roundRect(px + 5, py + 5, pw - 10, ph - 10, 9, [245, 248, 252]);
  // app tiles
  const tiles: RGB[] = [[66, 103, 178], [225, 48, 108], [29, 161, 242], [255, 0, 0]];
  for (let i = 0; i < 4; i++) {
    roundRect(px + 12 + (i % 2) * (pw / 2 - 4), py + 14 + Math.floor(i / 2) * 26, pw / 2 - 16, 20, 4, tiles[i]);
  }
  // big 16 with red ban circle
  circle(px + pw / 2, py + ph * 0.58, 32, [163, 22, 33]);
  circle(px + pw / 2, py + ph * 0.58, 26, [245, 248, 252]);
  drawText("16", Math.round(px + pw / 2 - textWidth("16", FONTS.cardHead) / 2), Math.round(py + ph * 0.58 + 8), FONTS.cardHead, [163, 22, 33]);
  line(px + pw / 2 - 23, py + ph * 0.58 + 23, px + pw / 2 + 23, py + ph * 0.58 - 23, 6, [163, 22, 33]);
}
function illShark(x: number, y: number, w: number, h: number): void {
  vgrad(x, y, w, h * 0.42, [150, 205, 235], [220, 240, 248]);
  circle(x + w * 0.82, y + h * 0.14, 16, [255, 226, 130]);
  rect(x, y + h * 0.42, w, h * 0.34, [28, 130, 160]);
  // waves: smooth white sine strokes
  for (let i = 0; i < 3; i++) {
    const wy = y + h * (0.48 + i * 0.09);
    let px0 = x, py0 = wy + Math.sin(i * 2) * 3;
    for (let wx = x + 6; wx <= x + w; wx += 6) {
      const yy = wy + Math.sin(((wx - x) / w) * 9 + i * 2) * 3;
      line(px0, py0, wx, yy, 2, [255, 255, 255]);
      px0 = wx; py0 = yy;
    }
  }
  // sand
  rect(x, y + h * 0.76, w, h * 0.24, [232, 205, 150]);
  // surfboard
  poly([[x + w * 0.28, y + h * 0.90], [x + w * 0.60, y + h * 0.70], [x + w * 0.68, y + h * 0.76], [x + w * 0.36, y + h * 0.95]], [250, 248, 240]);
  line(x + w * 0.30, y + h * 0.88, x + w * 0.66, y + h * 0.73, 2, [163, 22, 33]);
  // lifeguard flag
  line(x + w * 0.80, y + h * 0.60, x + w * 0.80, y + h * 0.90, 3, [60, 50, 40]);
  poly([[x + w * 0.80, y + h * 0.60], [x + w * 0.80, y + h * 0.70], [x + w * 0.95, y + h * 0.65]], [255, 215, 0]);
  poly([[x + w * 0.80, y + h * 0.70], [x + w * 0.80, y + h * 0.78], [x + w * 0.95, y + h * 0.73]], [220, 40, 40]);
}
function illKnesset(x: number, y: number, w: number, h: number): void {
  vgrad(x, y, w, h, [214, 228, 240], [240, 236, 224]);
  const base = y + h;
  // dome first so the building covers its lower half
  ellipse(x + w * 0.5, base - h * 0.50, w * 0.17, h * 0.13, [150, 168, 190]);
  // parliament building: base + columns + dome drum
  rect(x + w * 0.12, base - h * 0.42, w * 0.76, h * 0.42, [196, 178, 148]);
  rect(x + w * 0.08, base - h * 0.50, w * 0.84, h * 0.10, [176, 158, 128]);
  for (let i = 0; i < 6; i++) {
    rect(x + w * (0.16 + i * 0.125), base - h * 0.42, w * 0.05, h * 0.42, [228, 212, 182]);
  }
  rect(x + w * 0.33, base - h * 0.50, w * 0.34, h * 0.05, [150, 168, 190]);
  // flag pole + Israeli flag
  line(x + w * 0.88, base - h * 0.78, x + w * 0.88, base - h * 0.50, 3, [70, 66, 60]);
  rect(x + w * 0.88, base - h * 0.78, w * 0.10, h * 0.16, [255, 255, 255]);
  rect(x + w * 0.88, base - h * 0.78, w * 0.10, 3, [0, 56, 184]);
  rect(x + w * 0.88, base - h * 0.64, w * 0.10, 3, [0, 56, 184]);
  circle(x + w * 0.93, base - h * 0.71, 4, [0, 56, 184]);
  // podium
  poly([[x + w * 0.42, base - h * 0.16], [x + w * 0.58, base - h * 0.16], [x + w * 0.55, base], [x + w * 0.45, base]], [90, 70, 50]);
  rect(x, base - 3, w, 3, [120, 110, 96]);
}
function illCrimea(x: number, y: number, w: number, h: number): void {
  vgrad(x, y, w, h, [16, 20, 44], [52, 58, 96]);
  // stars + moon
  const stars: [number, number][] = [[0.08, 0.12], [0.22, 0.06], [0.36, 0.16], [0.55, 0.08], [0.70, 0.18], [0.86, 0.07], [0.94, 0.22], [0.45, 0.24], [0.12, 0.30], [0.64, 0.30]];
  for (const [fx, fy] of stars) circle(x + w * fx, y + h * fy, 2, [255, 255, 255]);
  circle(x + w * 0.82, y + h * 0.16, 14, [240, 236, 210]);
  circle(x + w * 0.78, y + h * 0.13, 12, [52, 58, 96]);
  // pylon silhouette
  const px = x + w * 0.42, base = y + h;
  poly([[px - w * 0.02, base], [px - w * 0.13, base - h * 0.72], [px + w * 0.13, base - h * 0.72], [px + w * 0.02, base]], [12, 14, 26]);
  rect(px - w * 0.19, base - h * 0.66, w * 0.38, h * 0.03, [12, 14, 26]);
  rect(px - w * 0.14, base - h * 0.50, w * 0.28, h * 0.03, [12, 14, 26]);
  rect(px - w * 0.09, base - h * 0.36, w * 0.18, h * 0.03, [12, 14, 26]);
  // drooping broken wire
  line(px - w * 0.16, base - h * 0.66, x + w * 0.06, base - h * 0.52, 2, [200, 200, 210]);
  line(x + w * 0.06, base - h * 0.52, x + w * 0.02, base - h * 0.30, 2, [200, 200, 210]);
  line(px + w * 0.16, base - h * 0.66, x + w * 0.94, base - h * 0.58, 2, [200, 200, 210]);
  // lightning bolt + sparks
  poly([[px + w * 0.10, base - h * 0.62], [px + w * 0.02, base - h * 0.40], [px + w * 0.08, base - h * 0.40], [px - w * 0.02, base - h * 0.18], [px + w * 0.10, base - h * 0.38], [px + w * 0.03, base - h * 0.38]], [255, 214, 64]);
  circle(px + w * 0.16, base - h * 0.62, 4, [255, 220, 100]);
  circle(px - w * 0.06, base - h * 0.30, 3, [255, 220, 100]);
  rect(x, base - 3, w, 3, [10, 12, 22]);
}

// ---------------------------------------------------------------- page layout
const MX = 32; // margin
const CW = W - 2 * MX; // 960

function rule(x: number, y: number, w: number, t: number): void {
  rect(x, y, w, t, RULE);
}

function sourceLine(s: string, x: number, baselineY: number, maxW: number): void {
  drawText(s, x, baselineY, FONTS.source, GRAY);
}

function main(): void {
  fill(...PAPER);

  // ---- masthead
  drawTextCentered("The World in One Day", W / 2, 84, FONTS.masthead, INK);
  rule(MX, 100, CW, 3);
  rule(MX, 106, CW, 1);
  drawTextCentered("SUNDAY, 6 DECEMBER 2026  \u2022  WORLD NEWS IN ONE PAGE", W / 2, 132, FONTS.dateline, INK);

  // ---- lead story
  const leadY = 148, leadH = 330;
  const illW = 400;
  illGaza(MX, leadY, illW, leadH);
  rect(MX, leadY, illW, 2, RULE); rect(MX, leadY + leadH - 2, illW, 2, RULE);
  rect(MX, leadY, 2, leadH, RULE); rect(MX + illW - 2, leadY, 2, leadH, RULE);

  const tx = MX + illW + 24, tw = W - MX - tx;
  drawText("LEAD STORY \u2014 MIDDLE EAST", tx, leadY + 22, FONTS.kicker, RED);
  const headY = drawPara(
    "Israel kills Hamas military chief in Gaza strike",
    tx, leadY + 34, FONTS.leadHead, INK, tw, 42,
  );
  const bodyY = drawPara(
    "Israel announced on Sunday that it had killed Nafez Sabih, head of Hamas\u2019s military wing, in an overnight strike on a Gaza City apartment. At least four people were killed, al-Shifa Hospital said. It is the fifth Hamas military chief killed since October 2023.",
    tx, headY + 8, FONTS.leadBody, INK, tw, 25,
  );
  sourceLine("Sources: Al Jazeera; AFP \u2014 6 December 2026", tx, bodyY + 26, tw);

  rule(MX, 494, CW, 2);

  // ---- row 1: three cards
  const cardW = 304, gap = 24;
  const row1Y = 508, row1H = 260;
  const cards1 = [
    {
      ill: illGambia,
      head: "Barrow leads early in Gambia vote",
      body: "Partial results at 03:00 GMT put Barrow on 49.04%, ahead of Darboe on 29.81%, with 18.87% of votes counted.",
      src: "The Alkamba Times \u2014 6 December 2026",
    },
    {
      ill: illAustralia,
      head: "Meta cuts 1.5m teen accounts in Australia",
      body: "Meta said on Sunday it removed 1,536,000 under-16 accounts from Facebook and Instagram since the ban began in December 2025.",
      src: "Reuters, Sydney \u2014 6 December 2026",
    },
    {
      ill: illShark,
      head: "Man dies in shark attack at NSW beach",
      body: "A man in his 20s died on Sunday morning at Handkerchief Beach, Narooma, where human remains and part of a surfboard were found.",
      src: "Reuters; NSW Police \u2014 6 December 2026",
    },
  ];
  cards1.forEach((c, i) => {
    const x = MX + i * (cardW + gap);
    c.ill(x, row1Y, cardW, 88);
    const ix = x + 12, iw = cardW - 24;
    const hy = drawPara(c.head, ix, row1Y + 98, FONTS.cardHead, INK, iw, 25);
    const by = drawPara(c.body, ix, hy + 4, FONTS.cardBody, INK, iw, 17);
    sourceLine(c.src, ix, row1Y + row1H - 8, iw);
    void by;
  });

  // ---- row 2: two wide cards
  const row2Y = 782, row2H = 206;
  const card2W = 468;
  const cards2 = [
    {
      ill: illKnesset,
      head: "Eisenkot deadline to form government",
      body: "Ex-military chief Gadi Eisenkot faces a Sunday-night deadline to tell President Herzog he has formed a government \u2014 or seek a 14-day extension. His Change Bloc holds 47\u201348 of 120 Knesset seats.",
      src: "Reuters, Jerusalem \u2014 6 December 2026",
    },
    {
      ill: illCrimea,
      head: "Partisans cut power to Russian base in Crimea",
      body: "Pro-Ukrainian Atesh partisans cut power overnight to the Russian 126th Coastal Defence Brigade base at Perevalne, destroying a transformer.",
      src: "Kyiv Independent \u2014 6 December 2026",
    },
  ];
  cards2.forEach((c, i) => {
    const x = MX + i * (card2W + gap);
    const iw2 = 172;
    c.ill(x, row2Y, iw2, row2H);
    const tx2 = x + iw2 + 16, tw2 = card2W - iw2 - 16 - 12;
    const hy = drawPara(c.head, tx2, row2Y + 8, FONTS.cardHead, INK, tw2, 26);
    drawPara(c.body, tx2, hy + 4, FONTS.cardBody, INK, tw2, 16);
    sourceLine(c.src, tx2, row2Y + row2H - 8, tw2);
  });

  // ---- footer
  rule(MX, 998, CW, 1);
  drawTextCentered("All stories first reported Sunday 6 December 2026 (UTC) \u2022 The World in One Day", W / 2, 1018, FONTS.footer, GRAY);

  const png = encodePNG();
  const outDir = process.env.OUTPUT_DIR ?? "/output";
  mkdirSync(outDir, { recursive: true });
  const outPath = `${outDir}/entry.png`;
  writeFileSync(outPath, png);
  chmodSync(outPath, 0o644);
  console.log(`wrote ${outPath} ${png.length} bytes`);
}

main();

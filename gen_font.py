#!/usr/bin/env python3
"""Rasterize DejaVu glyphs into 4-bit grayscale bitmap font data for main.ts.
Run: python3 gen_font.py  -> writes font-data.ts in cwd.
Glyphs: printable ASCII + a few punctuation marks used on the page.
Each font entry: {size, ascent, glyphs: {ch: {adv, w, h, dx, dy, data}}}
data: hex string, 2 pixels per byte (nibble = alpha 0..15), row-major.
"""
import json
from PIL import Image, ImageDraw, ImageFont

FONTS = [
    ("masthead", "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf", 56),
    ("dateline", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 17),
    ("kicker", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 15),
    ("leadHead", "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf", 33),
    ("leadBody", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 18),
    ("cardHead", "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf", 21),
    ("cardBody", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 15),
    ("source", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 12),
    ("footer", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 12),
]

CHARS = "".join(chr(c) for c in range(32, 127)) + "\u2014\u2013\u2018\u2019\u201c\u201d\u2022"

def rasterize(path, size):
    font = ImageFont.truetype(path, size)
    ascent, descent = font.getmetrics()
    glyphs = {}
    for ch in CHARS:
        if ch == " ":
            glyphs[ch] = {"adv": round(font.getlength(" ")), "w": 0, "h": 0, "dx": 0, "dy": 0, "data": ""}
            continue
        bbox = font.getbbox(ch)  # (left, top, right, bottom) relative to anchor ls origin
        if bbox is None:
            continue
        left, top, right, bottom = bbox
        w, h = right - left, bottom - top
        img = Image.new("L", (w + 4, h + 4), 0)
        d = ImageDraw.Draw(img)
        d.text((2 - left, 2 - top), ch, font=font, fill=255)
        px = img.load()
        nibbles = []
        for y in range(h):
            for x in range(w):
                nibbles.append(px[x + 2, y + 2] * 15 // 255)
        # pack 2 nibbles per byte -> hex
        out = bytearray()
        for i in range(0, len(nibbles), 2):
            hi = nibbles[i]
            lo = nibbles[i + 1] if i + 1 < len(nibbles) else 0
            out.append((hi << 4) | lo)
        glyphs[ch] = {
            "adv": round(font.getlength(ch)),
            "w": w, "h": h, "dx": left, "dy": top - ascent,
            "data": out.hex(),
        }
    return {"size": size, "ascent": ascent, "glyphs": glyphs}

out = {}
total = 0
for name, path, size in FONTS:
    fd = rasterize(path, size)
    out[name] = fd
    n = sum(len(g["data"]) for g in fd["glyphs"].values())
    total += n
    print(name, size, "glyphs:", len(fd["glyphs"]), "hex chars:", n)

with open("font-data.ts", "w") as f:
    f.write("// Glyph bitmaps rasterized from DejaVu fonts (PIL) by gen_font.py in this session.\n")
    f.write("export type Glyph = { adv: number; w: number; h: number; dx: number; dy: number; data: string };\n")
    f.write("export type FontDef = { size: number; ascent: number; glyphs: Record<string, Glyph> };\n")
    f.write("export const FONTS: Record<string, FontDef> = ")
    f.write(json.dumps(out, separators=(",", ":")))
    f.write(";\n")
print("total hex chars:", total)

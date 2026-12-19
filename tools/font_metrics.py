"""Writes src/layout/fonts.json: advance widths of the fonts Brushfire types with in Paint.

Paint draws a point as 4/3 px (96 dpi), so a character's width on the canvas is
advance / unitsPerEm * size * 4/3. Run on Windows: python tools/font_metrics.py
"""

import json
from pathlib import Path

from fontTools.ttLib import TTFont

FONTS = {"Segoe UI": "segoeui.ttf", "Segoe UI Semibold": "seguisb.ttf", "Consolas": "consola.ttf"}
RANGES = [(0x20, 0x7E), (0xA0, 0x17F), (0x2010, 0x2044), (0x20A0, 0x20C0), (0x2190, 0x2199), (0x2022, 0x2022)]

out = {}
for family, file in FONTS.items():
    font = TTFont(Path("C:/Windows/Fonts") / file)
    cmap, hmtx = font.getBestCmap(), font["hmtx"]
    upm = font["head"].unitsPerEm
    widths = {}
    for start, end in RANGES:
        for code in range(start, end + 1):
            glyph = cmap.get(code)
            if glyph is not None:
                widths[chr(code)] = round(hmtx[glyph][0] / upm, 4)
    out[family] = {"average": round(sum(widths.values()) / len(widths), 4), "widths": widths}
Path(__file__).resolve().parents[1].joinpath("src/layout/fonts.json").write_text(
    json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
)
print({family: len(v["widths"]) for family, v in out.items()})

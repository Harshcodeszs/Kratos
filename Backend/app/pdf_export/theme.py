"""Independent print tokens, typography and local font registration."""
from functools import lru_cache
from pathlib import Path
from threading import Lock

from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

INK = colors.HexColor("#1F1F23")
MUTED = colors.HexColor("#6B6B73")
LINE = colors.HexColor("#D9D9DE")
FILL = colors.HexColor("#F4F4F6")
RED = colors.HexColor("#C93036")
SOFT = colors.HexColor("#FBEAEB")
MACRO_COLORS = (RED, INK, colors.HexColor("#A9A9B1"))
WIDTH = 178 * mm
_font_lock = Lock()


@lru_cache
def styles():
    with _font_lock:
        for name in ("Regular", "Bold", "ExtraBold"):
            key = f"Inter-{name}"
            if key not in pdfmetrics.getRegisteredFontNames():
                pdfmetrics.registerFont(TTFont(key, str(Path(__file__).parent / "assets" / "fonts" / f"{key}.ttf")))
        pdfmetrics.registerFontFamily("Inter-Regular", normal="Inter-Regular", bold="Inter-Bold",
                                      italic="Inter-Regular", boldItalic="Inter-Bold")
    base = dict(fontName="Inter-Regular", fontSize=9.5, leading=13.5, textColor=INK, spaceAfter=0)
    result = {"body": ParagraphStyle("body", **base)}
    for name, options in {
        "title": dict(fontName="Inter-ExtraBold", fontSize=26, leading=29, spaceAfter=5),
        "lead": dict(fontSize=10.5, leading=15, textColor=MUTED, spaceAfter=12),
        "section": dict(fontName="Inter-Bold", fontSize=8, leading=12, textColor=RED,
                        spaceBefore=12, spaceAfter=8, keepWithNext=True),
        "label": dict(fontName="Inter-Bold", fontSize=7.5, leading=10, textColor=MUTED),
        "small": dict(fontSize=8.2, leading=11.5, textColor=MUTED),
        "table": dict(fontSize=9, leading=12),
        "tablehead": dict(fontName="Inter-Bold", fontSize=7.5, leading=11),
        "day": dict(fontName="Inter-ExtraBold", fontSize=12.5, leading=16, textColor=colors.white),
        "number": dict(fontName="Inter-ExtraBold", fontSize=32, leading=37),
        "stat": dict(fontName="Inter-ExtraBold", fontSize=16, leading=21),
    }.items():
        result[name] = ParagraphStyle(name, **{**base, **options})
    return result

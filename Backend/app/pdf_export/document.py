"""Shared A4 primitives, escaped text, resource bounds and three-variant composition."""
from io import BytesIO
from math import isfinite
from time import monotonic
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import Flowable, Paragraph, SimpleDocTemplate, Table, TableStyle, PageBreak, Spacer
from reportlab.platypus.doctemplate import LayoutError

from . import theme

MAX_PAGES = 40
MAX_BYTES = 5 * 1024 * 1024
MAX_TEXT = 3000
MAX_TOTAL_TEXT = 80000
MAX_SECONDS = 10


class PdfLimitError(ValueError):
    """Reject oversized/unsupported documents, never silently truncate saved data."""


def text(value):
    return escape(str(value if value is not None else "").replace("\r\n", "\n").replace("\r", "\n").replace("\t", "    ")).replace("\n", "<br/>")


def p(value, style="body", *, markup=False):
    return Paragraph(value if markup else text(value), theme.styles()[style])


def number(value):
    return f"{float(value):,.0f}" if float(value).is_integer() else f"{float(value):,.2f}".rstrip("0").rstrip(".")


def section(title):
    return p(title.upper(), "section")


def table(rows, widths, *, headers=True):
    result = Table(rows, colWidths=widths, repeatRows=1 if headers else 0, hAlign="LEFT",
                   splitByRow=1, splitInRow=0)
    commands = [
        ("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7), ("TOPPADDING", (0, 0), (-1, -1), 7),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
        ("LINEBELOW", (0, 0), (-1, -1), .5, theme.LINE),
    ]
    if headers:
        commands += [("BACKGROUND", (0, 0), (-1, 0), theme.FILL),
                     ("LINEABOVE", (0, 0), (-1, 0), 1, theme.INK)]
    result.setStyle(TableStyle(commands))
    return result


def info(cells):
    return table([[p(f"{text(label.upper())}<br/><b>{text(value)}</b>", "small", markup=True)
                   for label, value in cells]], [theme.WIDTH / len(cells)] * len(cells), headers=False)


def bullets(items):
    return [p(f'<font color="#C93036">▪</font> <b>{text(title)}</b> {text(body)}', markup=True)
            for title, body in items]


def disclaimer(title, body):
    box = table([[p(f"<b>{text(title.upper())}</b><br/>{text(body)}", "small", markup=True)]],
                [theme.WIDTH], headers=False)
    box.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), theme.FILL),
                             ("BOX", (0, 0), (-1, -1), .5, theme.LINE),
                             ("TOPPADDING", (0, 0), (-1, -1), 10),
                             ("BOTTOMPADDING", (0, 0), (-1, -1), 10)]))
    return BottomBox(box)


class BottomBox(Flowable):
    """Use spare page space above the final disclaimer without fixed-height clipping."""
    def __init__(self, child):
        super().__init__()
        self.child = child

    def wrap(self, width, height):
        self.width, self.child_height = self.child.wrap(width, height)
        self.height = max(self.child_height, height)
        return self.width, self.height

    def draw(self):
        self.child.drawOn(self.canv, 0, 0)


class MacroBar(Flowable):
    def __init__(self, shares):
        super().__init__()
        self.shares = shares
        self.width, self.height = theme.WIDTH, 4 * mm

    def draw(self):
        x = 0
        for share, color in zip(self.shares, theme.MACRO_COLORS):
            self.canv.setFillColor(color)
            width = self.width * share / 100
            self.canv.rect(x, 0, width, self.height, fill=1, stroke=0)
            x += width


def validate(data, nutrition, workout):
    total = 0
    font = pdfmetrics.getFont("Inter-Regular").face.charWidths

    def scan(value):
        nonlocal total
        if isinstance(value, str):
            total += len(value)
            if len(value) > MAX_TEXT or total > MAX_TOTAL_TEXT:
                raise PdfLimitError("Saved text exceeds the PDF export limit.")
            if any(char not in "\n\r\t" and (ord(char) < 32 or ord(char) not in font)
                   for char in value):
                raise PdfLimitError("Saved text contains characters not supported by the bundled PDF font.")
        elif isinstance(value, dict):
            for item in value.values():
                scan(item)
        elif isinstance(value, list):
            for item in value:
                scan(item)

    selected = {key: data.get(key) for key in ("name", "goal", "experience", "exported")}
    if nutrition:
        selected["nutrition"] = data["nutrition"]
        for key in ("bmr", "tdee", "daily_calories", "protein", "carbohydrates", "fat"):
            value = float(data["nutrition"][key])
            if not isfinite(value) or not 0 <= value <= 100000:
                raise PdfLimitError("Saved nutrition values are unavailable.")
        if sum(float(data["nutrition"][key]) for key in ("protein", "carbohydrates", "fat")) <= 0:
            raise PdfLimitError("Saved macro values are unavailable.")
    if workout:
        selected["workout"] = data["workout"]
        days = data["workout"]["days"]
        if not 1 <= len(days) <= 7 or sum(len(day["exercises"]) for day in days) > 100:
            raise PdfLimitError("The saved routine exceeds the PDF export limit.")
        for day in days:
            if not 1 <= len(day["exercises"]) <= 20:
                raise PdfLimitError("The saved workout day exceeds the PDF export limit.")
            for exercise in day["exercises"]:
                if not isinstance(exercise["sets"], int) or not 1 <= exercise["sets"] <= 100:
                    raise PdfLimitError("Saved workout sets are unavailable.")
    scan(selected)


class NumberedCanvas(Canvas):
    def __init__(self, *args, data, label, **kwargs):
        super().__init__(*args, **kwargs)
        self.states = []
        self.data, self.label, self.deadline = data, label, monotonic() + MAX_SECONDS
        self.setTitle(f"KRATOS {label}")
        self.setAuthor("KRATOS Athleta")

    def showPage(self):
        if len(self.states) >= MAX_PAGES or monotonic() > self.deadline:
            raise PdfLimitError("PDF rendering limit reached.")
        self.states.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        count = len(self.states)
        for state in self.states:
            self.__dict__.update(state)
            if monotonic() > self.deadline:
                raise PdfLimitError("PDF rendering time limit reached.")
            self.chrome(count)
            super().showPage()
        super().save()

    def chrome(self, total):
        width, height = A4
        self.saveState()
        x, y = 16 * mm, height - 20 * mm
        self.setFillColor(theme.RED)
        self.rect(x, y, 4, 20, fill=1, stroke=0)
        self.setFillColor(theme.INK)
        mark = self.beginPath()
        for px, py in [(8, 10), (17, 20), (22, 20), (13, 10), (22, 0), (17, 0)]:
            (mark.moveTo if (px, py) == (8, 10) else mark.lineTo)(x + px, y + py)
        mark.close()
        self.drawPath(mark, fill=1, stroke=0)
        self.setFont("Inter-ExtraBold", 12)
        self.drawString(x + 31, y + 11, "KRATOS")
        self.setFont("Inter-Bold", 6)
        self.setFillColor(theme.MUTED)
        self.drawString(x + 32, y + 1, "A T H L E T A")
        self.setFont("Inter-Bold", 8)
        self.drawRightString(width - x, y + 8, self.label.upper())
        self.setStrokeColor(theme.INK)
        self.setLineWidth(1)
        self.line(x, height - 26 * mm, width - x, height - 26 * mm)
        self.setStrokeColor(theme.LINE)
        self.setLineWidth(.5)
        footer, footer_height = footer_block(self.data)
        line_y = max(17 * mm, footer_height + 8 * mm)
        self.line(x, line_y, width - x, line_y)
        self.setFont("Inter-Regular", 7.5)
        # Paragraph wrapping keeps long names inside the footer's allocated area.
        footer.drawOn(self, x, 5 * mm)
        self.drawRightString(width - x, 11 * mm, f"KRATOS Athleta · Page {self._pageNumber} of {total}")
        self.restoreState()


def footer_block(data):
    footer = p(f'{text(data["name"])}<br/>Exported {text(data["exported"])}', "small", markup=True)
    _, height = footer.wrap(108 * mm, 100 * mm)
    return footer, height


def render_pdf(data, *, nutrition=True, workout=True):
    from .nutrition import build as nutrition_pages
    from .workout import build as workout_pages
    theme.styles()
    if not nutrition and not workout:
        raise PdfLimitError("Choose at least one plan.")
    validate(data, nutrition, workout)
    label = "Fitness Plan" if nutrition and workout else "Nutrition Plan" if nutrition else "Workout Plan"
    output = BytesIO()
    footer_height = footer_block(data)[1]
    doc = SimpleDocTemplate(output, pagesize=A4, leftMargin=16 * mm, rightMargin=16 * mm,
                            topMargin=33 * mm, bottomMargin=max(23 * mm, footer_height + 14 * mm))
    story = []
    if nutrition:
        story.extend(nutrition_pages(data, combined=workout))
    if workout:
        if nutrition:
            story.append(PageBreak())
        story.extend(workout_pages(data, combined=nutrition))
    try:
        doc.build(story, canvasmaker=lambda *args, **kwargs: NumberedCanvas(*args, data=data, label=label, **kwargs))
    except LayoutError as exc:
        raise PdfLimitError("Saved content cannot fit safely in the PDF layout.") from exc
    result = output.getvalue()
    if len(result) > MAX_BYTES:
        raise PdfLimitError("The PDF exceeds the download size limit.")
    return result

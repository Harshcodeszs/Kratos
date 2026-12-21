"""Undated saved-routine template; no inferred weekdays or scheduled occurrences."""
from reportlab.platypus import PageBreak, TableStyle, Spacer, KeepTogether

from . import copy, theme
from .document import bullets, disclaimer, info, number, p, section, table, text


def duration(value):
    return f"{number(value)} min" if isinstance(value, (int, float)) and 0 < value <= 300 else "Not provided"


def day_table(day):
    exercises = day["exercises"]
    sets = sum(exercise["sets"] for exercise in exercises)
    header = f'{text(day.get("tab", ""))} · {text(day.get("title", ""))}<br/><font size="8">{text(duration(day.get("minutes")))} · {len(exercises)} exercises · {sets} sets</font>'
    rows = [[p(header, "day", markup=True), "", "", "", ""],
            [p(label, "tablehead") for label in ("#", "EXERCISE AND HOW TO DO IT", "SETS", "REPS", "REST")]]
    for index, exercise in enumerate(exercises, 1):
        description = f'<b>{text(exercise["name"])}</b>'
        if exercise.get("cue"):
            description += f'<br/><font size="8.2" color="#6B6B73">{text(exercise["cue"])}</font>'
        rows.append([p(index, "table"), p(description, "table", markup=True),
                     p(exercise["sets"], "table"), p(exercise["reps"], "table"),
                     p(f'{number(exercise["restSec"])} sec' if exercise.get("restSec") is not None else "Not provided", "small")])
    result = table(rows, [theme.WIDTH * fraction for fraction in (.07, .53, .10, .15, .15)], headers=False)
    result.repeatRows = 2
    result.setStyle(TableStyle([
        ("SPAN", (0, 0), (-1, 0)), ("BACKGROUND", (0, 0), (-1, 0), theme.INK),
        ("BACKGROUND", (0, 1), (-1, 1), theme.FILL),
        ("ALIGN", (2, 2), (-1, -1), "CENTER"),
    ]))
    notes = list(dict.fromkeys(exercise["safetyTips"] for exercise in exercises if exercise.get("safetyTips")))
    safety = table([[p("SAFETY", "section"), p(note, "small")] for note in notes],
                   [theme.WIDTH * .15, theme.WIDTH * .85], headers=False) if notes else None
    if safety:
        safety.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), theme.SOFT)]))
    return [result, *([Spacer(1, 6), safety] if safety else []), Spacer(1, 16)]


def build(data, *, combined=False):
    days = data["workout"]["days"]
    exercises = sum(len(day["exercises"]) for day in days)
    sets = sum(exercise["sets"] for day in days for exercise in day["exercises"])
    minutes = [day.get("minutes") for day in days]
    known = all(isinstance(value, (int, float)) and 0 < value <= 300 for value in minutes)
    session = (duration(minutes[0]) if min(minutes) == max(minutes)
               else f"{number(min(minutes))}–{number(max(minutes))} min") if known else "Not provided"
    story = [p("PART 2 · WORKOUT" if combined else "PERSONALIZED PLAN", "section"),
             p("Workout plan", "title"), p("Built for you from your assessment.", "lead")]
    if not combined:
        story.append(info([("Prepared for", data["name"]), ("Fitness goal", data["goal"]),
                           ("Experience", data["experience"]), ("Exported", data["exported"])]))
    story += [Spacer(1, 10), table([[
        [p(label, "label"), p(value, "stat"), p(note, "small")]
        for label, value, note in (
            ("TRAINING FREQUENCY", f"{len(days)} days", "in your saved routine"),
            ("PLANNED SESSION", session, "not actual elapsed time"),
            ("EXERCISES", str(exercises), "across the routine"),
            ("WORKING SETS", str(sets), "across the routine"),
        )
    ]], [theme.WIDTH / 4] * 4, headers=False), section("Training overview")]
    rows = [[p(value, "tablehead") for value in ("DAY", "FOCUS", "PLANNED LENGTH", "EXERCISES", "SETS")]]
    for day in days:
        rows.append([p(day.get("tab", ""), "table"),
                     p(f'<b>{text(day.get("title", ""))}</b><br/>{text(day.get("focus", ""))}', "table", markup=True),
                     p(duration(day.get("minutes")), "table"),
                     p(len(day["exercises"]), "table"), p(sum(e["sets"] for e in day["exercises"]), "table")])
    rows.append([p("TOTAL", "tablehead"), "", p(duration(sum(minutes)) if known else "Not provided", "table"),
                 p(exercises, "table"), p(sets, "table")])
    story += [table(rows, [theme.WIDTH * fraction for fraction in (.12, .40, .20, .16, .12)]),
              p("Undated original routine. Schedule changes and shortened occurrences are not included.", "small"),
              section("How to read your tables"), *bullets(copy.READ_TABLES),
              section("Before every session"), *bullets(copy.BEFORE_SESSION), PageBreak()]
    for day in days:
        story.extend(day_table(day))
    story += [KeepTogether([section("General safety"), *bullets(copy.GENERAL_SAFETY)]), Spacer(1, 12),
              disclaimer("Exercise disclaimer", copy.DISC_W)]
    return story

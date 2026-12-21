"""Synthetic export fixtures and optional local sample generation; no API or database access."""
from copy import deepcopy


def sample_document(overflow=False):
    row = {"name": "Dumbbell row", "sets": 3, "reps": "10–12 / side", "restSec": 90,
           "cue": "Support your torso and pull towards your hip. Lower slowly.",
           "safetyTips": "Keep your spine neutral. Stop if the movement causes pain."}
    days = [{"tab": f"Day {i + 1}", "title": title, "focus": focus, "minutes": minutes,
             "exercises": [deepcopy(row) for _ in range(count)]}
            for i, (title, focus, minutes, count) in enumerate([
                ("Upper Push", "Chest, shoulders, triceps", 45, 5),
                ("Legs and glutes", "Quads, hamstrings, glutes", 60, 4),
                ("Upper Pull", "Back, rear shoulders, biceps", 45, 4),
            ])]
    if overflow:
        for day in days:
            day["exercises"] *= 3
            for exercise in day["exercises"]:
                exercise["cue"] = ("Keep the movement controlled and maintain a comfortable range. " * 8).strip()
        days[-1]["exercises"][-1]["name"] = "Final overflow exercise"
    return {"name": "Local Sample Athlete", "goal": "Maintenance", "experience": "Some experience",
            "exported": "December 21, 2026",
            "nutrition": {"bmr": 1451, "tdee": 2047, "daily_calories": 2047,
                          "protein": 103, "carbohydrates": 260, "fat": 66,
                          "explanation": "These saved targets are a starting estimate. Review your progress over time."},
            "workout": {"days": days}}


if __name__ == "__main__":
    import argparse
    from pathlib import Path
    from app.pdf_export.document import render_pdf
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    for name, nutrition, workout, overflow in [
        ("nutrition", True, False, False), ("workout", False, True, False),
        ("combined", True, True, False), ("workout-overflow", False, True, True),
    ]:
        target = args.output / f"kratos-{name}.pdf"
        target.write_bytes(render_pdf(sample_document(overflow), nutrition=nutrition, workout=workout))
        print(target)

"""Nutrition section template; changes here do not alter workout layout."""
from decimal import Decimal
from math import floor

from reportlab.platypus import PageBreak, Spacer, TableStyle

from . import copy, theme
from .document import MacroBar, bullets, disclaimer, info, number, p, section, table, text


def build(data, *, combined=False):
    plan = data["nutrition"]
    grams = [float(plan[key]) for key in ("protein", "carbohydrates", "fat")]
    energy = [amount * factor for amount, factor in zip(grams, (4, 4, 9))]
    raw = [value / sum(energy) * 100 for value in energy]
    shares = [floor(value) for value in raw]
    for index in sorted(range(3), key=lambda i: (-(raw[i] - shares[i]), i))[:100 - sum(shares)]:
        shares[index] += 1
    difference = Decimal(str(plan["daily_calories"])) - Decimal(str(plan["tdee"]))
    balance = "Deficit" if difference < 0 else "Surplus" if difference > 0 else "Maintenance"
    signed = f"{'−' if difference < 0 else '+' if difference > 0 else ''}{number(abs(difference))}"
    intro = "Part 1 · Nutrition" if combined else "Personalized plan"
    cells = [("Prepared for", data["name"]), ("Fitness goal", data["goal"]), ("Exported", data["exported"])]
    if combined:
        cells.insert(2, ("Experience", data["experience"]))
    story = [p(intro.upper(), "section"), p("Nutrition plan", "title"),
             p("Simple daily targets to fuel your training.", "lead"), info(cells),
             section("Daily calorie target")]
    target = table([[
        [p("EAT ABOUT THIS MUCH EACH DAY", "label"), p(f"{number(plan['daily_calories'])}", "number"), p("kcal/day", "small")],
        [p("CALORIE BALANCE", "label"), p(f"{signed} kcal/day", "stat"), p(balance, "small"),
         p("Compared with your saved daily energy-use estimate.", "small")],
    ]], [theme.WIDTH * .53, theme.WIDTH * .47], headers=False)
    target.setStyle(TableStyle([("BOX", (0, 0), (-1, -1), .5, theme.LINE),
                               ("LINEBEFORE", (0, 0), (0, 0), 3, theme.RED),
                               ("BACKGROUND", (1, 0), (1, 0), theme.FILL),
                               ("TOPPADDING", (0, 0), (-1, -1), 12),
                               ("BOTTOMPADDING", (0, 0), (-1, -1), 12)]))
    story += [target, section("Macronutrient targets"), MacroBar(shares), Spacer(1, 5),
              p("   ·   ".join(f"{name} {percent}%" for (name, _, _), percent in zip(copy.MACROS, shares)), "small"),
              Spacer(1, 8)]
    rows = [[p(label, "tablehead") for label in ("NUTRIENT", "DAILY GRAMS", "SHARE OF CALORIES", "ROLE")]]
    for (name, role, _), amount, percent in zip(copy.MACROS, grams, shares):
        rows.append([p(f"<b>{name}</b>", "table", markup=True), p(f"{number(amount)} g", "table"),
                     p(f"{percent}%", "table"), p(role, "small")])
    story += [table(rows, [theme.WIDTH * fraction for fraction in (.26, .17, .21, .36)]),
              section("Your energy numbers")]
    story += [table([[
        [p(label, "label"), p(value, "stat"), p(note, "small")] for label, value, note in (
            ("RESTING ENERGY", number(plan["bmr"]), "kcal/day · Also called BMR."),
            ("DAILY ENERGY USE", number(plan["tdee"]), "kcal/day · Also called TDEE."),
            ("CALORIE TARGET", number(plan["daily_calories"]), "kcal/day · Your saved target."),
            ("CALORIE BALANCE", signed, f"kcal/day · {balance}"),
        )
    ]], [theme.WIDTH / 4] * 4, headers=False), PageBreak(), section("Macronutrient food examples")]
    foods = [[p(label, "tablehead") for label in ("NUTRIENT", "WHY IT MATTERS", "FOOD EXAMPLES")]]
    for (name, role, examples), amount in zip(copy.MACROS, grams):
        foods.append([p(f"<b>{name}</b><br/>{number(amount)} g per day", "table", markup=True),
                      p(role, "table"), p(examples, "table")])
    story += [table(foods, [theme.WIDTH * .24, theme.WIDTH * .38, theme.WIDTH * .38]),
              section("Practical guidance"), *bullets(copy.NUTRITION_TIPS)]
    if plan.get("explanation"):
        story += [section("Saved plan guidance"), p(plan["explanation"])]
    story += [Spacer(1, 10), disclaimer("Nutrition disclaimer", copy.DISC_N)]
    return story

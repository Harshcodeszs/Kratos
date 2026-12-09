# Kratos — Approved Exercise Catalog

150 approved exercise names, reflecting 15 owner-approved substitution decisions. B = Beginner, S = Some Experience, E = Experienced. Preserve existing IDs and history; do not silently substitute further entries. The exercise-specific metadata and safe setups are in migration 013.

| Primary group | B | S | E | Total |
|---|---:|---:|---:|---:|
| Chest | 8 | 8 | 4 | 20 |
| Back | 8 | 8 | 4 | 20 |
| Shoulders | 6 | 6 | 3 | 15 |
| Arms | 8 | 8 | 4 | 20 |
| Legs | 8 | 8 | 4 | 20 |
| Glutes | 6 | 6 | 3 | 15 |
| Calves | 4 | 4 | 2 | 10 |
| Core | 8 | 8 | 4 | 20 |
| Cardio | 4 | 4 | 2 | 10 |
| Total | 60 | 60 | 30 | 150 |

## Chest
- B: Wall push-up; Incline push-up; Knee push-up; Dumbbell floor press; Seated cable chest press; Dumbbell bench press; Standing band chest press; Supine band chest press
- S: Push-up; Single-arm dumbbell bench press; Dumbbell chest fly; Cable chest fly; Low-to-high cable fly; Resistance band chest fly; Kettlebell floor press; Dumbbell squeeze press
- E: Barbell bench press; Decline push-up; Chest dips; Archer push-up

## Back
- B: Bent-over dumbbell row; One-arm dumbbell row; Lat pulldown; Seated cable row; Standing scapular squeeze; Seated band row; Standing band row; Seated dumbbell wide-elbow row
- S: Kettlebell row; Straight-arm cable pulldown; Reverse dumbbell fly; Prone W raise; Scapular pull-up; Single-arm standing cable row; Dumbbell pullover; Close-grip lat pulldown
- E: Pull-up; Chin-up; Barbell bent-over row; Pendlay row

## Shoulders
- B: Seated dumbbell shoulder press; Standing band lateral raise; Dumbbell front raise; Band pull-apart; Self-resisted lateral raise; Seated dumbbell rear delt raise
- S: Dumbbell lateral raise; Dumbbell overhead press; Arnold press; Cable face pull; Kettlebell shoulder press; Bear plank shoulder tap
- E: Barbell overhead press; Pike push-up; Single-arm kettlebell bottoms-up press

## Arms
- B: Dumbbell biceps curl; Dumbbell triceps kickback; Hammer curl; Seated dumbbell curl; Resistance band curl; Self-resisted biceps curl; Cable triceps pushdown; Concentration curl
- S: Dumbbell Zottman curl; Cross-body hammer curl; Reverse dumbbell curl; Overhead dumbbell triceps extension; Dumbbell lying triceps extension; Overhead cable triceps extension; Resistance band triceps extension; Close-grip push-up
- E: Close-grip barbell bench press; Diamond push-up; Triceps dips; Barbell skull crusher

## Legs
- B: Bodyweight squat; Bench sit-to-stand; Leg press; Standing hip hinge; Supported split squat; Shallow isometric squat hold; Standing knee raise; Supported lateral lunge
- S: Goblet squat; Reverse lunge; Dumbbell squat; Dumbbell forward lunge; Kettlebell sumo squat; Smith machine squat; Dumbbell lateral lunge; Dumbbell split squat
- E: Rack squat; Barbell front squat; Bulgarian split squat; Barbell reverse lunge

## Glutes
- B: Glute bridge; Standing hip extension; Standing side step; Side-lying hip abduction; Clamshell; Banded glute bridge
- S: Dumbbell Romanian deadlift; Dumbbell hip thrust; Kettlebell Romanian deadlift; Single-leg glute bridge; Kettlebell sumo deadlift; Banded lateral walk
- E: Barbell sumo deadlift; Barbell Romanian deadlift; Single-leg dumbbell Romanian deadlift

## Calves
- B: Standing calf raise; Seated bodyweight calf raise; Supported single-leg calf raise; Seated dumbbell calf raise
- S: Standing dumbbell calf raise; Single-leg dumbbell calf raise; Leg press calf raise; Bent-knee standing calf raise
- E: Barbell standing calf raise; Smith machine calf raise

## Core
- B: Bird dog; Dead bug; Standing abdominal brace; Supine heel taps; Bent-knee leg raise; Knee side plank; Standing side bend; Pelvic tilt
- S: Plank; Side plank; Reverse crunch; Cable crunch; Pallof press; Dumbbell suitcase carry; Stability ball crunch; Slow mountain climber
- E: Hanging knee raise; Hanging leg raise; Stability ball rollout; Long-lever plank

## Cardio
- B: Marching in place; Stationary bike; Treadmill walk; Low-impact step jack
- S: Rowing machine; Jump rope; Jumping jack; Treadmill jog
- E: Burpee; Kettlebell swing

## Metadata contract

Use existing schema and migration 012 equipment codes: mat, dumbbells, bench, barbell, cable, rack, pullup, bike, treadmill, kettlebell, leg_press, smith_machine, dip_bars, resistance_bands, stability_ball, rowing_machine, jump_rope. Empty array for no required equipment; mats are optional comfort for floor exercises unless essential. Use stable flat benches, secure rack supports and safeties, and body/foot-anchored bands only; do not assume an incline setting, safe step platform, cable ankle cuff, or wall anchor. Migration 013 contains exercise-specific descriptions, instructions, safety tips, primary and secondary groups, difficulty and conservative movement flags. Screening is not a medical guarantee.

## Approved substitutions

- Chair squat → Bench sit-to-stand (B Legs; stable `bench`).
- Low bench step-up → Shallow isometric squat hold (B Legs; no step).
- Dumbbell step-up → Dumbbell split squat (S Legs; `dumbbells`, no step).
- Band pulldown → Foot-anchored band bent-over row (S Back; `resistance_bands`, no high anchor).
- Chest-supported dumbbell row → Seated dumbbell wide-elbow row (B Back; `dumbbells`, flat `bench`).
- Incline dumbbell press → Single-arm dumbbell bench press (S Chest; `dumbbells`, flat `bench`).
- Incline dumbbell curl → Dumbbell Zottman curl (S Arms; `dumbbells`).
- Inverted row → Single-arm standing cable row (S Back; `cable`, no adjustable bar).
- Cable glute kickback → Kettlebell sumo deadlift (S Glutes; `kettlebell`, no ankle cuff).
- Cable biceps curl → Self-resisted biceps curl (B Arms; no equipment).
- Cable lateral raise → Self-resisted lateral raise (B Shoulders; no equipment).
- Barbell biceps curl → Close-grip push-up (S Arms; no equipment, shoulder-width hands, `avoid_floor`).
- Cable rear delt fly → Bear plank shoulder tap (S Shoulders; no equipment, `avoid_floor`).
- Foot-anchored band bent-over row → Prone W raise (S Back; no equipment, `avoid_floor`).
- Barbell hip thrust → Barbell sumo deadlift (E Glutes; `barbell`, no unlisted hip padding).

The two Back changes are successive: Band pulldown was initially replaced by Foot-anchored band bent-over row, which was then replaced by **Prone W raise**. Only Prone W raise is seeded.

## Pending review

All 15 substitutions, the 31-ID preservation, Leg press `leg_press`, Dumbbell floor press without mandatory `mat`, and Barbell bench press with `rack` are owner-approved for migration 013. Bodyweight beginner/some now includes primary Arms and Shoulders; review wrist-loading exercises manually because the four existing movement flags cannot represent wrist restrictions. Shallow isometric squat hold uses timed repetitions, and kettlebell sumo deadlift stays a modest-knee-bend hip hinge to distinguish nearby movements. Existing plans may display updated live equipment metadata but their saved IDs and historical records are unchanged. Beginner sees B, some experience B/S, experienced all; Python and trusted SQL save must agree. Do not edit applied migration 012. Local only; no permanent migration application, Cloud, optimizer, commits or pushes.

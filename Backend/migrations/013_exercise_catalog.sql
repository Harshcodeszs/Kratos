-- Owner-approved local catalog expansion. Do not apply to Cloud without separate approval.
-- Run after 012. All checks and writes are atomic; never replace exercise IDs or history.
begin;

lock table public.exercise in share row exclusive mode;

create temporary table catalog_013 (
  exercise_name text primary key,
  muscle_group text not null,
  difficulty_level text not null,
  required_equipment text[] not null,
  muscle_groups text[] not null,
  movement_flags text[] not null,
  description text not null,
  instructions text not null,
  safety_tips text not null
) on commit drop;

-- The 119 new entries are self-contained, reviewed metadata. The separator is " | ".
-- "-" denotes no required equipment, secondary muscles or movement flags.
with blocks(primary_group, level, items) as (
  values
  ('chest','B',$chest_b$
Knee push-up | - | arms | F | Kneeling chest press / Kneel on floor, lower chest and press / Keep hips aligned; stop for wrist pain.
Dumbbell bench press | dumbbells,bench | arms | - | Flat-bench chest press / Feet planted, press weights above chest / Use a stable bench and manageable weights.
Standing band chest press | resistance_bands | arms | - | Self-anchored standing chest press / Wrap band behind upper back and press forward / Check band for damage; keep it off neck.
Supine band chest press | resistance_bands | arms | F | Floor-based band chest press / Lie on floor, band behind upper back, press upward / Keep band secure; avoid snapping toward face.
$chest_b$),
  ('chest','S',$chest_s$
Single-arm dumbbell bench press | dumbbells,bench | arms,core | - | Unilateral flat-bench chest press / Press one light dumbbell without rotating torso / Keep both feet planted; do not roll off bench.
Dumbbell chest fly | dumbbells,bench | - | - | Flat-bench dumbbell fly / Arc light weights toward chest midline / Keep elbows soft; avoid deep shoulder stretch.
Cable chest fly | cable | - | - | Single-arm cable chest fly / Sweep handle inward at chest height / Keep shoulder comfortable; use low resistance.
Low-to-high cable fly | cable | - | - | Rising single-arm cable fly / Sweep handle from hip toward upper chest / Do not shrug or force shoulder range.
Resistance band chest fly | resistance_bands | - | - | Self-anchored band chest fly / Band behind upper back, arc hands inward / Inspect band; keep it away from neck.
Kettlebell floor press | kettlebell | arms | F | Supine kettlebell chest press / On floor, press bell with wrist stacked / Keep a secure grip; control each lowering.
Dumbbell squeeze press | dumbbells,bench | arms | - | Flat-bench close dumbbell press / Press weights together over chest / Avoid dropping weights toward face.
$chest_s$),
  ('chest','E',$chest_e$
Decline push-up | bench | arms,core | F | Feet-elevated push-up / Feet on stable bench, hands on floor, press / Use non-slip support; avoid shoulder pain.
Chest dips | dip_bars | arms | - | Forward-leaning bar dip / Grip stable bars, lean slightly and press up / Limit depth; stop for shoulder pain.
Archer push-up | - | arms,core | F | Side-shifted push-up / Shift weight toward one bent arm while pressing / Start shallow; avoid wrist strain.
$chest_e$),
  ('back','B',$back_b$
Seated band row | resistance_bands | arms | F | Foot-anchored seated row / Sit on floor, loop band under feet, pull to ribs / Keep band secure; do not round back.
Standing band row | resistance_bands | arms | - | Foot-anchored standing row / Stand on band, hinge slightly, pull elbows back / Inspect band; keep both feet firmly planted.
Seated dumbbell wide-elbow row | dumbbells,bench | shoulders | - | Seated upper-back dumbbell row / Sit on stable bench, hinge, row elbows wide / Use light weights; keep neck neutral.
$back_b$),
  ('back','S',$back_s$
Kettlebell row | kettlebell | arms | - | Hinged kettlebell back row / Hinge at hips and pull bell toward hip / Keep spine neutral; avoid twisting.
Straight-arm cable pulldown | cable | shoulders | O | Standing cable lat pulldown / Draw straight-ish arms down toward thighs / Keep shoulders comfortable; avoid jerking.
Reverse dumbbell fly | dumbbells | shoulders | - | Hinged rear-shoulder fly / Hinge and open light weights to sides / Avoid swinging and excessive shoulder height.
Prone W raise | - | shoulders | F | Prone upper-back W raise / Lie face-down, bend elbows into a W and lift arms slightly / Keep neck neutral; stop if shoulders hurt.
Scapular pull-up | pullup | shoulders | O | Hanging scapular retraction / Hang from secure bar; draw shoulder blades down / Avoid if grip or overhead position hurts.
Single-arm standing cable row | cable | arms,core | - | Unilateral standing cable row / Stagger stance, pull one handle toward hip / Use light load; do not twist trunk.
Dumbbell pullover | dumbbells,bench | chest | O | Flat-bench dumbbell pullover / Lower one secure dumbbell only within comfortable arc / Avoid deep overhead stretch or loose grip.
Close-grip lat pulldown | cable | arms | O | Narrow-grip cable pulldown / Pull handles toward upper chest, elbows down / Do not pull behind neck.
$back_s$),
  ('back','E',$back_e$
Pull-up | pullup | arms | O | Overhand bodyweight pull / Pull chest toward secure bar without swinging / Check bar rating; stop for shoulder pain.
Chin-up | pullup | arms | O | Underhand bodyweight pull / Pull toward bar with controlled lowering / Avoid swinging or painful grip.
Barbell bent-over row | barbell | arms | - | Hinged barbell back row / Hinge and pull bar toward lower ribs / Keep spine neutral; start light.
Pendlay row | barbell | arms | - | Floor-reset barbell row / Hinge, pull from floor, reset between reps / Do not round back or bounce the bar.
$back_e$),
  ('shoulders','B',$shoulders_b$
Seated dumbbell shoulder press | dumbbells,bench | arms | O | Seated overhead dumbbell press / Sit on flat stable bench and press upward / Use light loads; avoid painful overhead range.
Standing band lateral raise | resistance_bands | - | - | Foot-anchored band side raise / Stand on band and raise hands to shoulder height / Keep tension modest; avoid shrugging.
Dumbbell front raise | dumbbells | - | - | Front shoulder raise / Lift light weights forward to shoulder height / Do not swing or raise through pain.
Band pull-apart | resistance_bands | back | - | Chest-height band pull-apart / Pull band apart with soft elbows / Inspect band; keep shoulders down.
Self-resisted lateral raise | - | - | - | Self-resisted shoulder raise / Gently resist one arm with the other as it rises sideways to shoulder height / Avoid shrugging or painful shoulder range.
Seated dumbbell rear delt raise | dumbbells,bench | back | - | Seated hinged rear-shoulder raise / Sit, hinge and open light weights outward / Keep back neutral; avoid swinging.
$shoulders_b$),
  ('shoulders','S',$shoulders_s$
Arnold press | dumbbells | arms | O | Rotating dumbbell overhead press / Rotate palms outward while pressing upward / Use light loads; stop for shoulder pain.
Cable face pull | cable | back | - | Cable upper-back face pull / Set pulley high, pull handles toward forehead / Avoid snapping cable toward face.
Kettlebell shoulder press | kettlebell | arms | O | Unilateral kettlebell overhead press / Rack bell, press with wrist stacked / Start light; do not lean back.
Bear plank shoulder tap | - | core,arms | F | Knees-hovering shoulder stability / Hands under shoulders, knees hovering; tap one shoulder slowly without rocking / Lower knees if needed; stop for wrist or shoulder pain.
$shoulders_s$),
  ('shoulders','E',$shoulders_e$
Barbell overhead press | barbell,rack | arms,core | O | Standing barbell overhead press / Set bar in rack, press vertically overhead / Use safeties; avoid lower-back arch.
Pike push-up | - | arms,core | F,O | Elevated-hip shoulder push-up / Hands on floor, hips high, bend elbows and press / Keep head clear of floor; avoid neck strain.
Single-arm kettlebell bottoms-up press | kettlebell | arms,core | O | Inverted-bell overhead press / Hold bell bottoms-up, press slowly upward / Start very light; stop if grip slips.
$shoulders_e$),
  ('arms','B',$arms_b$
Hammer curl | dumbbells | - | - | Neutral-grip dumbbell curl / Curl with palms facing inward / Keep elbows still; avoid swinging.
Seated dumbbell curl | dumbbells,bench | - | - | Seated dumbbell biceps curl / Sit on stable bench and curl slowly / Keep shoulders relaxed; use light weights.
Resistance band curl | resistance_bands | - | - | Foot-anchored band biceps curl / Stand on band and curl handles upward / Inspect band; keep feet planted.
Self-resisted biceps curl | - | - | - | Self-resisted arm curl / Keep elbow beside torso; curl one arm while the other hand gently resists / Keep wrist neutral; stop for elbow or wrist pain.
Cable triceps pushdown | cable | - | - | Cable elbow extension / Press handle toward thighs, elbows tucked / Keep shoulders still; avoid elbow pain.
Concentration curl | dumbbells,bench | - | - | Seated single-arm curl / Brace elbow against inner thigh and curl / Avoid forcing wrist or swinging.
$arms_b$),
  ('arms','S',$arms_s$
Dumbbell Zottman curl | dumbbells | - | - | Rotating-grip dumbbell curl / Curl palms up, rotate and lower palms down / Use light weights; rotate only pain-free.
Cross-body hammer curl | dumbbells | - | - | Diagonal neutral-grip curl / Curl weight toward opposite shoulder / Keep torso quiet; avoid swinging.
Reverse dumbbell curl | dumbbells | - | - | Overhand-grip dumbbell curl / Curl with palms down and wrists straight / Start light; stop for wrist pain.
Overhead dumbbell triceps extension | dumbbells | - | O | Overhead elbow extension / Hold one weight securely, extend elbows upward / Avoid painful overhead position.
Dumbbell lying triceps extension | dumbbells,bench | - | - | Flat-bench lying elbow extension / Bend elbows, lower weights beside forehead, extend / Use light weights; control near face.
Overhead cable triceps extension | cable | - | O | Cable overhead elbow extension / Face away, extend handles with elbows high / Avoid shoulder or elbow pain.
Resistance band triceps extension | resistance_bands | - | - | Foot-anchored band triceps kickback / Stand on band, hinge and straighten elbows / Inspect band; avoid snapping.
Close-grip push-up | - | chest,core | F | Shoulder-width floor press / Place hands roughly shoulder-width on floor; lower and press with elbows near ribs / Stop for wrist or shoulder pain; widen hands if needed.
$arms_s$),
  ('arms','E',$arms_e$
Close-grip barbell bench press | barbell,bench,rack | chest | - | Narrow-grip flat-bench press / Set bar in rack, press above chest / Use safeties or spotter; avoid wrist pain.
Diamond push-up | - | chest,core | F | Close-hand floor push-up / Hands close on floor, lower under control / Widen hands if wrists hurt.
Triceps dips | dip_bars | chest | - | Upright bar dip / Press from stable bars with elbows close / Avoid deep shoulder extension.
Barbell skull crusher | barbell,bench,rack | - | - | Flat-bench lying barbell extension / Set safeties; lower bar behind forehead and extend elbows / Use light load, secure grip and a spotter when needed.
$arms_e$),
  ('legs','B',$legs_b$
Bodyweight squat | - | glutes | K | Unloaded knee-and-hip squat / Sit back into controlled comfortable range / Do not force depth or painful knees.
Bench sit-to-stand | bench | glutes | K | Flat-bench supported rise / Sit on stable bench, stand, sit slowly / Bench must not slide; avoid collapsing down.
Supported split squat | rack | glutes | K | Rack-supported split stance squat / Hold stable rack, lower shallow and stand / Do not force knee depth; keep balance.
Shallow isometric squat hold | - | glutes | K | Timed partial squat hold / Bend knees slightly, hold still for 15–30 seconds, then stand / Breathe normally; stop for knee pain or dizziness.
Supported lateral lunge | rack | glutes | K | Rack-supported side lunge / Hold rack, step sideways and bend one knee / Keep range comfortable; avoid twisting knee.
$legs_b$),
  ('legs','S',$legs_s$
Dumbbell squat | dumbbells | glutes | K | Loaded bilateral squat / Hold weights at sides, squat under control / Keep load manageable; do not force depth.
Dumbbell forward lunge | dumbbells | glutes | K | Loaded forward lunge / Step forward, bend knees and return / Use modest step; stop for balance issues.
Kettlebell sumo squat | kettlebell | glutes | K | Wide-stance kettlebell squat / Hold bell between legs and squat / Keep knees aligned; avoid deep painful range.
Smith machine squat | smith_machine | glutes | K | Guided-bar squat / Set machine stops, squat under control / Set safeties first; avoid forced knee path.
Dumbbell lateral lunge | dumbbells | glutes | K | Loaded side lunge / Step laterally, hinge and return to center / Keep knee tracking; use light weights.
Dumbbell split squat | dumbbells | glutes | K | Loaded static split squat / Keep split stance and lower vertically / Start light; maintain steady balance.
$legs_s$),
  ('legs','E',$legs_e$
Barbell front squat | barbell,rack | glutes,core | K | Front-loaded barbell squat / Rack bar, brace torso, squat under control / Set safeties; stop for wrist or knee pain.
Bulgarian split squat | bench | glutes | K | Rear-foot-elevated split squat / Rear foot on stable bench, lower front leg / Avoid excessive depth; keep balance.
Barbell reverse lunge | barbell,rack | glutes | K | Barbell-loaded backward lunge / Unrack with safeties, step back and return / Use manageable load; avoid unstable steps.
$legs_e$),
  ('glutes','B',$glutes_b$
Standing hip extension | - | legs | - | Unloaded standing hip extension / Stand balanced, move leg back without arching / Use a wall only if available; do not lean.
Side-lying hip abduction | - | legs | F | Side-lying outer-hip raise / Lie on floor, lift top leg without rolling / Avoid hip pain; keep pelvis stacked.
Clamshell | - | - | F | Side-lying hip rotation / Knees bent, open top knee while feet meet / Do not roll pelvis backward.
Banded glute bridge | resistance_bands | core | F | Floor bridge with thigh band / Band above knees, raise hips from floor / Keep band secure; avoid lumbar arch.
$glutes_b$),
  ('glutes','S',$glutes_s$
Dumbbell hip thrust | dumbbells,bench | legs | - | Bench-supported loaded hip thrust / Place a manageable dumbbell across hips; brace shoulders on stable bench and lift / Stop if hip pressure hurts or bench moves; avoid heavy loads.
Kettlebell Romanian deadlift | kettlebell | legs | - | Kettlebell-loaded hip hinge / Lower bell with hips back, rise tall / Keep spine neutral; avoid reaching too low.
Single-leg glute bridge | - | core | F | One-leg floor bridge / One foot planted, raise hips from floor / Keep pelvis level; stop for back pain.
Kettlebell sumo deadlift | kettlebell | legs | K | Wide-stance hip hinge / Stand wide, hinge and bend knees modestly to reach bell between feet, then stand / Keep spine neutral; track knees over toes without squatting deeply.
Banded lateral walk | resistance_bands | legs | - | Thigh-band side steps / Band above knees, step sideways with control / Keep knees aligned; avoid band rolling.
$glutes_s$),
  ('glutes','E',$glutes_e$
Barbell sumo deadlift | barbell | legs | K | Wide-stance barbell hip hinge / Stand wide, brace and lift bar by driving through feet with hips and knees together / Start light; keep spine neutral and knees tracking over toes.
Barbell Romanian deadlift | barbell | legs | - | Barbell hip hinge / Keep bar near legs, hinge and rise / Start light; keep spine neutral.
Single-leg dumbbell Romanian deadlift | dumbbells | legs,core | - | Unilateral loaded hip hinge / Hinge on one leg with light dumbbell / Stop if balance fails; avoid twisting.
$glutes_e$),
  ('calves','B',$calves_b$
Seated bodyweight calf raise | bench | - | - | Seated heel lift / Sit on flat bench, lift heels, lower slowly / Keep feet stable; do not bounce.
Supported single-leg calf raise | rack | - | - | Rack-supported unilateral heel lift / Hold rack, rise on one foot slowly / Avoid ankle rolling; use comfortable range.
Seated dumbbell calf raise | dumbbells,bench | - | - | Seated loaded heel lift / Sit on bench, secure weights on thighs, lift heels / Keep weights from slipping onto feet.
$calves_b$),
  ('calves','S',$calves_s$
Standing dumbbell calf raise | dumbbells | - | - | Loaded standing heel lift / Hold weights at sides, rise and lower / Keep balance; do not bounce.
Single-leg dumbbell calf raise | dumbbells,rack | - | - | Supported loaded unilateral heel lift / Hold rack with free hand, lift one heel / Start light; avoid ankle rolling.
Leg press calf raise | leg_press | - | - | Footplate ankle extension / Use leg press with knees soft, press through forefoot / Keep feet secure; never lock knees.
Bent-knee standing calf raise | - | - | K | Bent-knee heel lift / Slightly bend knees, lift and lower heels / Hold shallow bend; avoid knee pain.
$calves_s$),
  ('calves','E',$calves_e$
Barbell standing calf raise | barbell,rack | - | - | Rack-loaded standing heel lift / Unrack with safeties, rise and lower heels / Keep bar balanced; avoid bouncing.
Smith machine calf raise | smith_machine | - | - | Guided-bar standing heel lift / Set stops, rise and lower on level floor / Keep heels stable; avoid locking knees.
$calves_e$),
  ('core','B',$core_b$
Standing abdominal brace | - | - | - | Standing trunk bracing / Stand tall, gently tighten abdomen and breathe / Do not hold breath or strain.
Supine heel taps | - | - | F | Supine alternating heel taps / Lie on floor, tap heel while bracing trunk / Reduce range if back arches.
Bent-knee leg raise | - | legs | F | Supine bent-knee raise / Lie on floor, lift bent knees slowly / Stop if lower back lifts painfully.
Knee side plank | - | shoulders | F | Knee-supported side plank / Rest on forearm and knees, lift hips / Keep shoulder stacked; stop for shoulder pain.
Standing side bend | - | - | - | Unloaded standing lateral bend / Bend gently at waist and return upright / Avoid forcing spinal range.
Pelvic tilt | - | glutes | F | Supine pelvic rotation / Lie on floor, gently tilt pelvis and release / Use small pain-free motion.
$core_b$),
  ('core','S',$core_s$
Side plank | - | shoulders | F | Full side plank / Rest on forearm and feet, hold aligned / Keep shoulder stable; stop for pain.
Reverse crunch | - | - | F | Supine pelvic curl / Curl pelvis toward ribs with knees bent / Avoid swinging or pulling neck.
Cable crunch | cable | - | - | Standing cable trunk flexion / Hold cable handles at chest, curl ribs downward / Use low load; keep hips still.
Pallof press | cable | shoulders | - | Cable anti-rotation press / Stand sideways to cable, press handle forward / Avoid trunk twisting; use low load.
Dumbbell suitcase carry | dumbbells | shoulders | - | Unilateral weighted walk / Walk slowly with weight at one side / Keep torso level; use clear path.
Stability ball crunch | stability_ball | - | - | Ball-supported trunk curl / Sit on ball, walk out, curl gently / Keep feet planted; avoid rolling off.
Slow mountain climber | - | shoulders,legs | F | Controlled plank knee drive / In plank, step one knee toward chest / Keep wrists comfortable; avoid bouncing.
$core_s$),
  ('core','E',$core_e$
Hanging knee raise | pullup | legs | O | Hanging bent-knee lift / Hang from secure bar, lift knees slowly / Do not swing; stop if grip fails.
Hanging leg raise | pullup | legs | O | Hanging straight-leg lift / Hang from bar, lift legs without swinging / Avoid lumbar strain or loose grip.
Stability ball rollout | stability_ball | shoulders | F,O | Kneeling ball rollout / Kneel on floor, roll ball forward and back / Keep small range; avoid lower-back sag.
Long-lever plank | - | shoulders | F | Extended-arm-distance plank / Set elbows ahead of shoulders, hold aligned / Stop if back sags or shoulders hurt.
$core_e$),
  ('cardio','B',$cardio_b$
Low-impact step jack | - | legs | - | Non-jumping side-step conditioning / Step one foot out as arms move comfortably / Keep steps small; avoid dizziness.
$cardio_b$),
  ('cardio','S',$cardio_s$
Rowing machine | rowing_machine | legs,back | K | Ergometer rowing stroke / Set foot straps, push legs, then pull handle / Avoid deep knee compression or back rounding.
Jump rope | jump_rope | calves | I | Rope-assisted repeated hops / Turn rope with wrists, use small soft hops / Stop for impact pain or dizziness.
Jumping jack | - | legs,shoulders | I,O | Repeated jumping side steps / Jump feet apart and together with comfortable arm reach / Land softly; avoid joint pain.
Treadmill jog | treadmill | legs | I | Treadmill running / Start slowly, jog within stable pace / Use safety stop; stop for dizziness.
$cardio_s$),
  ('cardio','E',$cardio_e$
Burpee | - | legs,core,shoulders | F,O,K,I | Floor-to-stand jump cycle / Squat, step to plank, stand and jump / Stop for dizziness; avoid uncontrolled landings.
Kettlebell swing | kettlebell | glutes,legs | - | Ballistic hip-hinge conditioning / Hinge, drive hips, float bell to chest height / Do not lift overhead; stop for back pain.
$cardio_e$)
), lines as (
  select primary_group, level, string_to_array(btrim(line), ' | ') as fields
  from blocks
  cross join lateral regexp_split_to_table(btrim(items, E'\r\n'), E'\r?\n') as line
), parsed as (
  select primary_group, level, fields,
    string_to_array(fields[5], ' / ') as prose
  from lines
)
insert into catalog_013 (
  exercise_name, muscle_group, difficulty_level, required_equipment,
  muscle_groups, movement_flags, description, instructions, safety_tips
)
select fields[1], primary_group,
  case level when 'B' then 'beginner' when 'S' then 'some' else 'experienced' end,
  case fields[2] when '-' then array[]::text[] else string_to_array(fields[2], ',') end,
  array[primary_group] || case fields[3] when '-' then array[]::text[]
    else string_to_array(fields[3], ',') end,
  array(select case flag
    when 'F' then 'avoid_floor'
    when 'O' then 'avoid_overhead'
    when 'K' then 'avoid_deep_knee_bend'
    when 'I' then 'avoid_impact'
    else 'invalid_flag' end
    from unnest(string_to_array(fields[4], ',')) as flag where flag <> '-'),
  prose[1], prose[2], prose[3]
from parsed;

-- Existing rows remain the source of their already reviewed narrative metadata;
-- only approved classifications and dependencies are corrected in place below.
create temporary table catalog_013_existing (
  exercise_name text primary key,
  primary_group text not null,
  level text not null
) on commit drop;
insert into catalog_013_existing values
('Wall push-up','chest','beginner'),
('Incline push-up','chest','beginner'),
('Dumbbell floor press','chest','beginner'),
('Seated cable chest press','chest','beginner'),
('Push-up','chest','some'),
('Barbell bench press','chest','experienced'),
('Bent-over dumbbell row','back','beginner'),
('One-arm dumbbell row','back','beginner'),
('Lat pulldown','back','beginner'),
('Seated cable row','back','beginner'),
('Standing scapular squeeze','back','beginner'),
('Dumbbell lateral raise','shoulders','some'),
('Dumbbell overhead press','shoulders','some'),
('Dumbbell biceps curl','arms','beginner'),
('Dumbbell triceps kickback','arms','beginner'),
('Leg press','legs','beginner'),
('Standing hip hinge','legs','beginner'),
('Standing knee raise','legs','beginner'),
('Goblet squat','legs','some'),
('Reverse lunge','legs','some'),
('Rack squat','legs','experienced'),
('Glute bridge','glutes','beginner'),
('Standing side step','glutes','beginner'),
('Dumbbell Romanian deadlift','glutes','some'),
('Standing calf raise','calves','beginner'),
('Bird dog','core','beginner'),
('Dead bug','core','beginner'),
('Plank','core','some'),
('Marching in place','cardio','beginner'),
('Stationary bike','cardio','beginner'),
('Treadmill walk','cardio','beginner');

do $checks$
declare n integer;
begin
  if not exists (select 1 from pg_catalog.pg_constraint
      where conrelid = 'public.exercise'::regclass and conname = 'exercise_equipment_valid')
      or to_regprocedure('public.save_workout_routine(uuid,uuid,timestamptz,text,jsonb)') is null then
    raise exception 'Apply equipment migration 012 before catalog 013';
  end if;
  if (select count(*) from public.exercise) <> 31
     or (select count(*) from public.exercise e
         join catalog_013_existing x on x.exercise_name = e.exercise_name) <> 31
     or (select count(*) from catalog_013) <> 119 then
    raise exception 'Unexpected baseline catalog: review identities before applying 013';
  end if;
  if exists (select 1 from public.exercise e where
      e.description is null or btrim(e.description) = ''
      or e.instructions is null or btrim(e.instructions) = ''
      or e.safety_tips is null or btrim(e.safety_tips) = ''
      or e.muscle_groups is null or cardinality(e.muscle_groups) = 0
      or e.required_equipment is null or e.movement_flags is null) then
    raise exception 'Existing catalog metadata needs review';
  end if;
  if exists (select 1 from catalog_013 n
      join public.exercise e on
      lower(regexp_replace(btrim(e.exercise_name),'[[:space:]]+',' ','g')) =
      lower(regexp_replace(btrim(n.exercise_name),'[[:space:]]+',' ','g'))) then
    raise exception 'New catalog name collides with an existing exercise';
  end if;
end
$checks$;

insert into catalog_013
select e.exercise_name, x.primary_group, x.level,
  case e.exercise_name
    when 'Leg press' then array['leg_press']
    when 'Dumbbell floor press' then array['dumbbells']
    when 'Barbell bench press' then array['barbell','bench','rack']
    else e.required_equipment end,
  array[x.primary_group] || array_remove(e.muscle_groups, x.primary_group),
  e.movement_flags, e.description,
  case e.exercise_name
    when 'Barbell bench press' then
      'Set safeties around a flat bench inside the rack; press bar over chest.'
    when 'Leg press' then
      'Adjust the leg-press machine; press through feet in a comfortable range.'
    else e.instructions end,
  case e.exercise_name
    when 'Barbell bench press' then
      'Use safeties and a spotter for heavy sets; stop for shoulder pain.'
    when 'Leg press' then
      'Set machine stops, keep feet planted and do not lock knees.'
    else e.safety_tips end
from public.exercise e
join catalog_013_existing x using (exercise_name);

do $validate$
declare
  expected record;
  actual integer;
begin
  if (select count(*) from catalog_013) <> 150
     or (select count(*) from (select lower(regexp_replace(btrim(exercise_name),
         '[[:space:]]+',' ','g')) from catalog_013 group by 1) names) <> 150 then
    raise exception 'Catalog must contain 150 distinct normalized names';
  end if;
  for expected in select * from (values
      ('beginner',60),('some',60),('experienced',30)
    ) as levels(level, total) loop
    select count(*) into actual from catalog_013 where difficulty_level = expected.level;
    if actual <> expected.total then raise exception 'Invalid difficulty distribution'; end if;
  end loop;
  for expected in select * from (values
      ('chest',20),('back',20),('shoulders',15),('arms',20),('legs',20),
      ('glutes',15),('calves',10),('core',20),('cardio',10)
    ) as groups(name,total) loop
    select count(*) into actual from catalog_013 where muscle_group = expected.name;
    if actual <> expected.total then raise exception 'Invalid primary muscle distribution'; end if;
  end loop;
  if exists (select 1 from catalog_013 c where
      length(btrim(c.exercise_name)) not between 1 and 100
      or c.description is null or btrim(c.description) = ''
      or c.instructions is null or btrim(c.instructions) = ''
      or c.safety_tips is null or btrim(c.safety_tips) = ''
      or c.muscle_group is distinct from c.muscle_groups[1]
      or array_position(c.required_equipment,null) is not null
      or not c.required_equipment <@ array[
        'mat','dumbbells','bench','barbell','cable','rack','pullup','bike','treadmill',
        'kettlebell','leg_press','smith_machine','dip_bars','resistance_bands',
        'stability_ball','rowing_machine','jump_rope']::text[]
      or not c.muscle_groups <@ array[
        'chest','back','shoulders','arms','legs','glutes','calves','core','cardio']::text[]
      or not public.valid_workout_limitations(c.movement_flags)
      or (select count(*) from unnest(c.required_equipment) code) <>
         (select count(distinct code) from unnest(c.required_equipment) code)
      or (select count(*) from unnest(c.muscle_groups) code) <>
         (select count(distinct code) from unnest(c.muscle_groups) code)
      or (select count(*) from unnest(c.movement_flags) code) <>
         (select count(distinct code) from unnest(c.movement_flags) code)
    ) then raise exception 'Catalog contains invalid or incomplete metadata'; end if;
end
$validate$;

update public.exercise e set
  muscle_group = c.muscle_group,
  difficulty_level = c.difficulty_level,
  required_equipment = c.required_equipment,
  muscle_groups = c.muscle_groups,
  instructions = c.instructions,
  safety_tips = c.safety_tips,
  equipment = case e.exercise_name
    when 'Leg press' then 'Leg press machine'
    when 'Dumbbell floor press' then 'Dumbbells'
    when 'Barbell bench press' then 'Barbell + bench + rack'
    else e.equipment end
from catalog_013 c join catalog_013_existing x using (exercise_name)
where e.exercise_name = x.exercise_name;

insert into public.exercise (
  exercise_name, description, muscle_group, equipment, difficulty_level,
  instructions, safety_tips, required_equipment, muscle_groups, movement_flags
)
select c.exercise_name, c.description, c.muscle_group,
  case when cardinality(c.required_equipment) = 0 then 'Bodyweight'
       else array_to_string(c.required_equipment, ', ') end,
  c.difficulty_level, c.instructions, c.safety_tips,
  c.required_equipment, c.muscle_groups, c.movement_flags
from catalog_013 c left join catalog_013_existing x using (exercise_name)
where x.exercise_name is null;

create unique index exercise_name_normalized_013 on public.exercise
  (lower(regexp_replace(btrim(exercise_name), '[[:space:]]+', ' ', 'g')));

do $final$
begin
  if (select count(*) from public.exercise) <> 150
     or (select count(*) from public.exercise e join catalog_013 c using (exercise_name)
       where e.muscle_group = c.muscle_group and e.difficulty_level = c.difficulty_level
         and e.required_equipment = c.required_equipment
         and e.muscle_groups = c.muscle_groups and e.movement_flags = c.movement_flags
         and e.description = c.description and e.instructions = c.instructions
         and e.safety_tips = c.safety_tips) <> 150 then
    raise exception 'Catalog persistence does not match reviewed metadata';
  end if;
end
$final$;

-- Re-define only the trusted save function from 012; keep its locking, security,
-- equipment and history behavior, while blocking experienced rows for "some".
create or replace function public.save_workout_routine(
  p_user_id uuid, p_assessment_id uuid, p_assessment_updated_at timestamptz,
  p_plan_name text, p_days jsonb
) returns public.workout_plan
language plpgsql security definer set search_path = ''
as $$
declare
  v_assessment public.fitness_assessment%rowtype;
  v_plan public.workout_plan%rowtype;
  v_day jsonb;
  v_entry jsonb;
  v_day_id uuid;
  v_exercise public.exercise%rowtype;
  v_equipment text[];
  v_targets text[];
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message = 'Trusted backend required';
  end if;
  select a.* into v_assessment
    from public.fitness_assessment a
    join public.app_user u on u.user_id = a.user_id
    where a.assessment_id = p_assessment_id and a.user_id = p_user_id
      and u.account_status = 'active'
    for update of a;
  if not found then
    raise sqlstate 'PT403' using message = 'Assessment unavailable';
  end if;
  if v_assessment.updated_at is distinct from p_assessment_updated_at then
    raise sqlstate 'PT409' using message = 'Assessment changed; retry generation';
  end if;
  select * into v_plan from public.workout_plan where assessment_id = p_assessment_id;
  if found then return v_plan; end if;
  if v_assessment.age < 18 or v_assessment.physical_limitations is null
     or p_plan_name is null or length(btrim(p_plan_name)) not between 3 and 100
     or jsonb_typeof(p_days) is distinct from 'array'
     or jsonb_array_length(p_days) < 1
     or jsonb_array_length(p_days) > least(5, jsonb_array_length(v_assessment.available_days)) then
    raise sqlstate 'PT422' using message = 'Invalid workout assessment or routine';
  end if;
  if v_assessment.available_equipment->>'equipment' = 'full-gym' then
    v_equipment := array['mat','dumbbells','bench','barbell','cable','rack','pullup','bike','treadmill']
      || array(select value from jsonb_array_elements_text(
        coalesce(v_assessment.available_equipment->'equipmentMajor','[]'::jsonb)
      ) as value where value = any(array[
        'kettlebell','leg_press','smith_machine','dip_bars',
        'resistance_bands','stability_ball','rowing_machine','jump_rope'
      ]));
  elsif v_assessment.available_equipment->>'equipment' = 'dumbbells-mat' then
    v_equipment := array['mat','dumbbells'];
  elsif v_assessment.available_equipment->>'equipment' = 'bodyweight' then
    v_equipment := array[]::text[];
  else
    v_equipment := array(
      select value from jsonb_array_elements_text(
        coalesce(v_assessment.available_equipment->'equipmentMajor','[]'::jsonb)
      ) as value where value = any(array[
        'dumbbells','barbell','kettlebell','bench','rack','cable',
        'leg_press','smith_machine','pullup','dip_bars','mat',
        'resistance_bands','stability_ball','treadmill','bike',
        'rowing_machine','jump_rope'
      ])
    );
  end if;
  insert into public.workout_plan (assessment_id, plan_name, fitness_goal, experience_level)
    values (p_assessment_id, btrim(p_plan_name), v_assessment.fitness_goal, v_assessment.experience_level)
    returning * into v_plan;
  for v_day in select value from jsonb_array_elements(p_days) loop
    if (v_day->>'target_minutes')::integer is distinct from v_assessment.preferred_duration
       or jsonb_typeof(v_day->'exercises') is distinct from 'array'
       or jsonb_array_length(v_day->'exercises') not between 1 and 10 then
      raise sqlstate 'PT422' using message = 'Invalid workout day';
    end if;
    insert into public.routine_day (workout_plan_id, day_order, title, target_muscle_groups, target_minutes)
      values (v_plan.workout_plan_id, (v_day->>'day_order')::smallint, v_day->>'title',
        array(select jsonb_array_elements_text(v_day->'target_muscle_groups')),
        (v_day->>'target_minutes')::smallint)
      returning routine_day_id into v_day_id;
    v_targets := array(select jsonb_array_elements_text(v_day->'target_muscle_groups'));
    for v_entry in select value from jsonb_array_elements(v_day->'exercises') loop
      select * into v_exercise from public.exercise
        where exercise_id = (v_entry->>'exercise_id')::uuid for share;
      if not found or cardinality(v_exercise.muscle_groups) = 0
         or v_exercise.movement_flags && v_assessment.physical_limitations
         or not v_exercise.required_equipment <@ v_equipment
         or (v_assessment.experience_level = 'beginner' and v_exercise.difficulty_level <> 'beginner')
         or (v_assessment.experience_level = 'some' and v_exercise.difficulty_level = 'experienced') then
        raise sqlstate 'PT422' using message = 'Invalid catalog exercise';
      end if;
      insert into public.routine_exercise (
        routine_day_id, exercise_id, exercise_order, sets, repetitions, rest_seconds
      ) values (
        v_day_id, v_exercise.exercise_id, (v_entry->>'exercise_order')::smallint,
        (v_entry->>'sets')::smallint, v_entry->>'repetitions',
        (v_entry->>'rest_seconds')::smallint
      );
    end loop;
    if not v_targets <@ array(
      select distinct unnest(e.muscle_groups) from public.routine_exercise r
      join public.exercise e on e.exercise_id = r.exercise_id
      where r.routine_day_id = v_day_id
    ) then
      raise sqlstate 'PT422' using message = 'Workout focus is not covered';
    end if;
  end loop;
  return v_plan;
end;
$$;
revoke all on function public.save_workout_routine(uuid,uuid,timestamptz,text,jsonb)
  from public, anon, authenticated;
grant execute on function public.save_workout_routine(uuid,uuid,timestamptz,text,jsonb)
  to service_role;

commit;

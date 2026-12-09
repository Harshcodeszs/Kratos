-- Reviewed training metadata for the exact 150-exercise catalog from 013.
-- Owner review only; do not apply without separate authorization.
begin;

lock table public.exercise in share row exclusive mode;

alter table public.exercise
  add column exercise_type text,
  add column recommended_rest_seconds integer;

create temporary table training_015 (
  exercise_name text primary key,
  exercise_type text not null,
  recommended_rest_seconds integer not null
) on commit drop;

insert into training_015
  (exercise_name, exercise_type, recommended_rest_seconds)
values
  -- Chest: 20
  ('Wall push-up', 'compound', 90),
  ('Incline push-up', 'compound', 90),
  ('Knee push-up', 'compound', 90),
  ('Dumbbell floor press', 'compound', 90),
  ('Seated cable chest press', 'compound', 90),
  ('Dumbbell bench press', 'compound', 90),
  ('Standing band chest press', 'compound', 90),
  ('Supine band chest press', 'compound', 90),
  ('Push-up', 'compound', 90),
  ('Single-arm dumbbell bench press', 'compound', 90),
  ('Dumbbell chest fly', 'isolation', 60),
  ('Cable chest fly', 'isolation', 60),
  ('Low-to-high cable fly', 'isolation', 60),
  ('Resistance band chest fly', 'isolation', 60),
  ('Kettlebell floor press', 'compound', 90),
  ('Dumbbell squeeze press', 'compound', 90),
  ('Barbell bench press', 'compound', 120),
  ('Decline push-up', 'compound', 90),
  ('Chest dips', 'compound', 90),
  ('Archer push-up', 'compound', 90),

  -- Back: 20
  ('Bent-over dumbbell row', 'compound', 90),
  ('One-arm dumbbell row', 'compound', 90),
  ('Lat pulldown', 'compound', 90),
  ('Seated cable row', 'compound', 90),
  ('Standing scapular squeeze', 'mobility', 30),
  ('Seated band row', 'compound', 90),
  ('Standing band row', 'compound', 90),
  ('Seated dumbbell wide-elbow row', 'compound', 90),
  ('Kettlebell row', 'compound', 90),
  ('Straight-arm cable pulldown', 'isolation', 60),
  ('Reverse dumbbell fly', 'isolation', 60),
  ('Prone W raise', 'stability', 45),
  ('Scapular pull-up', 'stability', 45),
  ('Single-arm standing cable row', 'compound', 90),
  ('Dumbbell pullover', 'isolation', 60),
  ('Close-grip lat pulldown', 'compound', 90),
  ('Pull-up', 'compound', 90),
  ('Chin-up', 'compound', 90),
  ('Barbell bent-over row', 'compound', 120),
  ('Pendlay row', 'compound', 120),

  -- Shoulders: 15
  ('Seated dumbbell shoulder press', 'compound', 90),
  ('Standing band lateral raise', 'isolation', 60),
  ('Dumbbell front raise', 'isolation', 60),
  ('Band pull-apart', 'isolation', 60),
  ('Self-resisted lateral raise', 'isolation', 60),
  ('Seated dumbbell rear delt raise', 'isolation', 60),
  ('Dumbbell lateral raise', 'isolation', 60),
  ('Dumbbell overhead press', 'compound', 90),
  ('Arnold press', 'compound', 90),
  ('Cable face pull', 'isolation', 60),
  ('Kettlebell shoulder press', 'compound', 90),
  ('Bear plank shoulder tap', 'stability', 45),
  ('Barbell overhead press', 'compound', 120),
  ('Pike push-up', 'compound', 90),
  ('Single-arm kettlebell bottoms-up press', 'compound', 90),

  -- Arms: 20
  ('Dumbbell biceps curl', 'isolation', 60),
  ('Dumbbell triceps kickback', 'isolation', 60),
  ('Hammer curl', 'isolation', 60),
  ('Seated dumbbell curl', 'isolation', 60),
  ('Resistance band curl', 'isolation', 60),
  ('Self-resisted biceps curl', 'isolation', 60),
  ('Cable triceps pushdown', 'isolation', 60),
  ('Concentration curl', 'isolation', 60),
  ('Dumbbell Zottman curl', 'isolation', 60),
  ('Cross-body hammer curl', 'isolation', 60),
  ('Reverse dumbbell curl', 'isolation', 60),
  ('Overhead dumbbell triceps extension', 'isolation', 60),
  ('Dumbbell lying triceps extension', 'isolation', 60),
  ('Overhead cable triceps extension', 'isolation', 60),
  ('Resistance band triceps extension', 'isolation', 60),
  ('Close-grip push-up', 'compound', 90),
  ('Close-grip barbell bench press', 'compound', 120),
  ('Diamond push-up', 'compound', 90),
  ('Triceps dips', 'compound', 90),
  ('Barbell skull crusher', 'isolation', 60),

  -- Legs: 20
  ('Bodyweight squat', 'compound', 90),
  ('Bench sit-to-stand', 'compound', 90),
  ('Leg press', 'compound', 120),
  ('Standing hip hinge', 'mobility', 30),
  ('Supported split squat', 'compound', 90),
  ('Shallow isometric squat hold', 'stability', 45),
  ('Standing knee raise', 'stability', 45),
  ('Supported lateral lunge', 'compound', 90),
  ('Goblet squat', 'compound', 90),
  ('Reverse lunge', 'compound', 90),
  ('Dumbbell squat', 'compound', 90),
  ('Dumbbell forward lunge', 'compound', 90),
  ('Kettlebell sumo squat', 'compound', 90),
  ('Smith machine squat', 'compound', 120),
  ('Dumbbell lateral lunge', 'compound', 90),
  ('Dumbbell split squat', 'compound', 90),
  ('Rack squat', 'compound', 120),
  ('Barbell front squat', 'compound', 120),
  ('Bulgarian split squat', 'compound', 90),
  ('Barbell reverse lunge', 'compound', 120),

  -- Glutes: 15
  ('Glute bridge', 'compound', 90),
  ('Standing hip extension', 'isolation', 60),
  ('Standing side step', 'isolation', 60),
  ('Side-lying hip abduction', 'isolation', 60),
  ('Clamshell', 'isolation', 60),
  ('Banded glute bridge', 'compound', 90),
  ('Dumbbell Romanian deadlift', 'compound', 120),
  ('Dumbbell hip thrust', 'compound', 90),
  ('Kettlebell Romanian deadlift', 'compound', 90),
  ('Single-leg glute bridge', 'stability', 45),
  ('Kettlebell sumo deadlift', 'compound', 90),
  ('Banded lateral walk', 'isolation', 60),
  ('Barbell sumo deadlift', 'compound', 120),
  ('Barbell Romanian deadlift', 'compound', 120),
  ('Single-leg dumbbell Romanian deadlift', 'compound', 90),

  -- Calves: 10
  ('Standing calf raise', 'isolation', 60),
  ('Seated bodyweight calf raise', 'isolation', 60),
  ('Supported single-leg calf raise', 'isolation', 60),
  ('Seated dumbbell calf raise', 'isolation', 60),
  ('Standing dumbbell calf raise', 'isolation', 60),
  ('Single-leg dumbbell calf raise', 'isolation', 60),
  ('Leg press calf raise', 'isolation', 60),
  ('Bent-knee standing calf raise', 'isolation', 60),
  ('Barbell standing calf raise', 'isolation', 60),
  ('Smith machine calf raise', 'isolation', 60),

  -- Core: 20
  ('Bird dog', 'stability', 45),
  ('Dead bug', 'stability', 45),
  ('Standing abdominal brace', 'stability', 30),
  ('Supine heel taps', 'stability', 45),
  ('Bent-knee leg raise', 'isolation', 60),
  ('Knee side plank', 'stability', 45),
  ('Standing side bend', 'mobility', 30),
  ('Pelvic tilt', 'mobility', 30),
  ('Plank', 'stability', 45),
  ('Side plank', 'stability', 45),
  ('Reverse crunch', 'isolation', 60),
  ('Cable crunch', 'isolation', 60),
  ('Pallof press', 'stability', 45),
  ('Dumbbell suitcase carry', 'stability', 60),
  ('Stability ball crunch', 'isolation', 60),
  ('Slow mountain climber', 'stability', 45),
  ('Hanging knee raise', 'isolation', 60),
  ('Hanging leg raise', 'isolation', 60),
  ('Stability ball rollout', 'stability', 60),
  ('Long-lever plank', 'stability', 60),

  -- Cardio: 10
  ('Marching in place', 'cardio', 30),
  ('Stationary bike', 'cardio', 60),
  ('Treadmill walk', 'cardio', 60),
  ('Low-impact step jack', 'cardio', 30),
  ('Rowing machine', 'cardio', 60),
  ('Jump rope', 'cardio', 60),
  ('Jumping jack', 'cardio', 60),
  ('Treadmill jog', 'cardio', 60),
  ('Burpee', 'cardio', 60),
  ('Kettlebell swing', 'cardio', 60);

-- Reject missing, extra, or renamed exercises before updating any rows.
do $$
begin
  if (select count(*) from public.exercise) <> 150
     or (select count(*) from training_015) <> 150
     or exists (
       select 1 from public.exercise e
       left join training_015 t using (exercise_name)
       where t.exercise_name is null
     )
     or exists (
       select 1 from training_015 t
       left join public.exercise e using (exercise_name)
       where e.exercise_name is null
     )
  then
    raise exception 'Migration 015 requires the exact reviewed 150-exercise catalog';
  end if;
end $$;

update public.exercise e
set exercise_type = t.exercise_type,
    recommended_rest_seconds = t.recommended_rest_seconds
from training_015 t
where e.exercise_name = t.exercise_name;

-- Confirm all 150 persisted values before making the columns mandatory.
do $$
begin
  if (select count(*) from public.exercise) <> 150
     or (select count(*) from public.exercise e
         join training_015 t using (exercise_name)
         where e.exercise_type = t.exercise_type
           and e.recommended_rest_seconds = t.recommended_rest_seconds) <> 150
  then
    raise exception 'Exercise training metadata backfill is incomplete';
  end if;
end $$;

alter table public.exercise
  alter column exercise_type set not null,
  alter column recommended_rest_seconds set not null,
  add constraint exercise_type_valid_015
    check (exercise_type in
      ('compound', 'isolation', 'cardio', 'stability', 'mobility')),
  add constraint exercise_recommended_rest_valid_015
    check (recommended_rest_seconds between 30 and 120);

commit;

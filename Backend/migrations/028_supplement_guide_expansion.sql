-- Requires the catalog from 016 and revision-aware invalidation from 027.
begin;

do $$
begin
  if to_regprocedure('public.refresh_supplement_recommendations(uuid,uuid,boolean,boolean)') is null
     or position('new.revision is distinct from old.revision' in
                 lower(pg_get_functiondef('public.invalidate_supplement_recommendations()'::regprocedure))) = 0 then
    raise exception 'Apply 016 and 027 before expanding supplement guidance';
  end if;
  if (select count(*) from public.supplement where supplement_name in
      ('Whey or plant protein', 'Creatine monohydrate', 'Vitamin D')) <> 3 then
    raise exception 'Resolve missing or renamed original supplement rows before migration';
  end if;
end;
$$;

alter table public.supplement
  add column guide_key text unique,
  add column guide_type text check (guide_type in ('conditional', 'educational')),
  add column source_title text,
  add column source_url text;
alter table public.supplement_recommendation
  add column assessment_revision bigint check (assessment_revision > 0),
  add constraint supplement_guidance_reason_028 check (
    assessment_revision is null or (
      recommendation_reason is not null and recommendation_reason in
        ('screening_incomplete', 'need_unconfirmed', 'no_confirmed_need',
         'consult_professional', 'confirmed_need')
    )
  );

insert into public.supplement
  (supplement_name, description, benefits, safety_precautions, goal_tags, common_use)
values
  ('Electrolytes', 'Electrolytes are minerals such as sodium and potassium. You lose some, mostly sodium, when you sweat.',
   'Electrolyte products may help replace losses during prolonged, hot, or unusually sweaty exercise. Water and meals usually cover everyday needs.',
   'Check with a clinician about kidney or heart conditions, blood pressure, sodium or fluid restrictions, or medicines that affect fluid and electrolyte balance. More fluid or electrolytes is not always better.',
   '["conditioning"]', 'Needs vary with the session, heat, and sweat loss. Ordinary sessions do not automatically call for a sports drink.'),
  ('Caffeine', 'Caffeine is a stimulant found in coffee, tea, energy drinks, and some supplements.',
   'It may improve alertness and some forms of exercise performance; effects vary.',
   'It can disrupt sleep or cause jitteriness and a racing heartbeat. Avoid pure or highly concentrated caffeine. Consult a clinician or pharmacist about health conditions, pregnancy, or medication.',
   '["conditioning","cutting"]', 'Caffeine can come from several sources in the same day. Check labels; this guide does not suggest a dose or timing.'),
  ('Omega-3', 'Omega-3 fatty acids are found in foods such as oily fish, walnuts, and flaxseed.',
   'They are part of a balanced diet. A fitness assessment cannot establish a need for an omega-3 supplement.',
   'Discuss supplements with a clinician or pharmacist if you take medication, especially anticoagulants. Check the source and ingredients if you have allergies.',
   '["maintenance","conditioning"]', 'Food sources vary in the types of omega-3 they contain. Supplements do not replace a varied diet.'),
  ('Magnesium', 'Magnesium is a mineral found in beans, nuts, seeds, whole grains, and leafy greens.',
   'It supports normal muscle and nerve function. Training goals do not establish a magnesium deficiency.',
   'Supplements can cause diarrhea and interact with some medicines. Ask a clinician about kidney concerns or whether a supplement is appropriate.',
   '["maintenance","conditioning"]', 'Magnesium can appear in supplements and some medicines, so labels and combined intake matter.'),
  ('Multivitamins', 'Multivitamins contain several vitamins and minerals, and the combinations vary by product.',
   'They can provide nutrients, but a fitness assessment cannot determine a need. They do not replace a varied diet.',
   'Combining fortified foods and multiple supplements can increase intake above safe levels. Ask about interactions, especially with anticoagulants, and about pregnancy-specific guidance.',
   '["maintenance","cutting"]', 'Compare product labels and check for overlap. There is no universal formula.')
on conflict (supplement_name) do nothing;

-- Set metadata only on reviewed entries; keep existing IDs and catalog text.
update public.supplement s set guide_key = c.key, guide_type = c.kind,
  source_title = c.title, source_url = c.url
from (values
  ('Whey or plant protein', 'protein', 'conditional', 'NIH ODS: Exercise and Athletic Performance', 'https://ods.od.nih.gov/factsheets/ExerciseAndAthleticPerformance-HealthProfessional/'),
  ('Creatine monohydrate', 'creatine', 'conditional', 'NIH ODS: Exercise and Athletic Performance', 'https://ods.od.nih.gov/factsheets/ExerciseAndAthleticPerformance-HealthProfessional/'),
  ('Electrolytes', 'electrolytes', 'conditional', 'NATA Position Statement: Fluid Replacement for the Physically Active', 'https://pubmed.ncbi.nlm.nih.gov/28985128/'),
  ('Caffeine', 'caffeine', 'educational', 'FDA: Spilling the Beans — How Much Caffeine is Too Much?', 'https://www.fda.gov/consumers/consumer-updates/spilling-beans-how-much-caffeine-too-much'),
  ('Omega-3', 'omega-3', 'educational', 'NIH ODS: Omega-3 Fatty Acids', 'https://ods.od.nih.gov/factsheets/Omega3FattyAcids-HealthProfessional/'),
  ('Vitamin D', 'vitamin-d', 'educational', 'NIH ODS: Vitamin D', 'https://ods.od.nih.gov/factsheets/VitaminD-HealthProfessional/'),
  ('Magnesium', 'magnesium', 'educational', 'NIH ODS: Magnesium', 'https://ods.od.nih.gov/factsheets/Magnesium-HealthProfessional/'),
  ('Multivitamins', 'multivitamins', 'educational', 'NIH ODS: Multivitamin/mineral Supplements', 'https://ods.od.nih.gov/factsheets/MVMS-HealthProfessional/')
) as c(name, key, kind, title, url)
where s.supplement_name = c.name;

alter policy supplement_recommendation_read_self_016 on public.supplement_recommendation
  using (exists (
    select 1 from public.fitness_assessment a
    join public.app_user u on u.user_id = a.user_id
    join public.supplement s on s.supplement_id = supplement_recommendation.supplement_id
    where a.assessment_id = supplement_recommendation.assessment_id
      and a.user_id = (select auth.uid()) and u.account_status = 'active' and a.age >= 18
      and s.guide_type = 'conditional' and s.guide_key in ('protein', 'creatine', 'electrolytes')
      and supplement_recommendation.assessment_revision = a.revision
  ));

create function public.refresh_supplement_guidance(
  p_user_id uuid, p_assessment_id uuid, p_expected_revision bigint, p_decisions jsonb
) returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_age integer;
  v_revision bigint;
  v_written integer;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message = 'Trusted backend access required';
  end if;
  if p_expected_revision is null or p_expected_revision < 1 or jsonb_typeof(p_decisions) is distinct from 'object'
     or not (p_decisions ?& array['protein','creatine','electrolytes'])
     or (p_decisions - array['protein','creatine','electrolytes']) <> '{}'::jsonb then
    raise sqlstate 'PT400' using message = 'Invalid guidance outcomes';
  end if;
  if exists (
    select 1 from jsonb_each_text(p_decisions) as item(key, reason)
    where reason is null or reason not in
      ('screening_incomplete', 'need_unconfirmed', 'no_confirmed_need', 'consult_professional', 'confirmed_need')
  ) then
    raise sqlstate 'PT400' using message = 'Invalid guidance outcome';
  end if;

  select a.age, a.revision into v_age, v_revision
  from public.fitness_assessment a join public.app_user u on u.user_id = a.user_id
  where a.assessment_id = p_assessment_id and a.user_id = p_user_id and u.account_status = 'active'
  for update of a;
  if not found then
    raise sqlstate 'PT404' using message = 'Active assessment not found';
  end if;
  if v_revision is distinct from p_expected_revision then
    raise sqlstate 'PT409' using message = 'Assessment revision changed';
  end if;
  if v_age < 18 then
    raise sqlstate 'PT403' using message = 'Personalized guidance is adult only';
  end if;

  insert into public.supplement_recommendation
    (assessment_id, supplement_id, assessment_revision, recommendation_reason)
  select p_assessment_id, s.supplement_id, v_revision, item.reason
  from jsonb_each_text(p_decisions) as item(key, reason)
  join public.supplement s on s.guide_key = item.key and s.guide_type = 'conditional'
  on conflict (assessment_id, supplement_id) do update set
    assessment_revision = excluded.assessment_revision,
    recommendation_reason = excluded.recommendation_reason;
  get diagnostics v_written = row_count;
  if v_written <> 3 then
    raise sqlstate 'PT503' using message = 'Reviewed supplement catalog is incomplete';
  end if;
  return v_written;
end;
$$;

revoke all on function public.refresh_supplement_guidance(uuid,uuid,bigint,jsonb)
  from public, anon, authenticated;
grant execute on function public.refresh_supplement_guidance(uuid,uuid,bigint,jsonb) to service_role;
revoke execute on function public.refresh_supplement_recommendations(uuid,uuid,boolean,boolean)
  from service_role;

commit;

-- Owner-applied correction after 004_nutrition_transaction.sql.
-- Replace only the RPC's role lookup; preserve its signature, row lock,
-- assessment checks, insert behavior, and existing table policies.
begin;

create or replace function public.save_nutrition_plan(
  p_user_id uuid,
  p_assessment_id uuid,
  p_assessment_updated_at timestamptz,
  p_bmr numeric,
  p_tdee numeric,
  p_daily_calories numeric,
  p_protein numeric,
  p_carbohydrates numeric,
  p_fat numeric,
  p_explanation text
) returns public.nutrition_plan
language plpgsql security definer set search_path = ''
as $$
declare
  v_assessment public.fitness_assessment%rowtype;
  v_plan public.nutrition_plan%rowtype;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message = 'Trusted backend required';
  end if;

  -- Row lock serializes both assessment edits and simultaneous plan generations.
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
  if v_assessment.age < 18 then
    raise sqlstate 'PT422' using message = 'Adult assessment required';
  end if;
  if p_bmr <= 0 or p_tdee <= 0 or p_daily_calories < 1200
     or p_daily_calories > 5000 or p_protein <= 0 or p_carbohydrates < 130
     or p_fat <= 0 or p_explanation is null or length(p_explanation) > 2000 then
    raise sqlstate 'PT422' using message = 'Invalid nutrition targets';
  end if;

  -- An existing plan wins; numeric fields never change on a repeat request.
  select * into v_plan from public.nutrition_plan
    where assessment_id = p_assessment_id;
  if found then
    return v_plan;
  end if;

  insert into public.nutrition_plan (
    assessment_id, bmr, tdee, daily_calories, protein,
    carbohydrates, fat, explanation
  ) values (
    p_assessment_id, p_bmr, p_tdee, p_daily_calories, p_protein,
    p_carbohydrates, p_fat, p_explanation
  )
  on conflict (assessment_id) do nothing
  returning * into v_plan;
  if v_plan.nutrition_id is null then
    select * into v_plan from public.nutrition_plan
      where assessment_id = p_assessment_id;
  end if;
  return v_plan;
end;
$$;
revoke all on function public.save_nutrition_plan(
  uuid, uuid, timestamptz, numeric, numeric, numeric, numeric, numeric, numeric, text
) from public, anon, authenticated;
grant execute on function public.save_nutrition_plan(
  uuid, uuid, timestamptz, numeric, numeric, numeric, numeric, numeric, numeric, text
) to service_role;

commit;

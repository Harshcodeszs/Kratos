-- Supplement guidance only. Apply after 015, with separate owner approval.
-- No assessment, nutrition, or supplement table structure is changed.
begin;

-- Seed the three entries in the existing user-facing guide. Keep existing
-- admin-edited rows and IDs on repeat application; never infer a deficiency.
insert into public.supplement (
  supplement_name, description, benefits, safety_precautions, goal_tags, common_use
) values
  (
    'Whey or plant protein',
    'Protein powder from milk or plants is an optional way to complement food.',
    'May help fill a dietary protein gap when meals do not meet protein needs.',
    'Check ingredients for allergies or sensitivities and choose a reputable product. Minors should seek clinician guidance, not a personalized supplement suggestion. Ask a clinician about kidney concerns, pregnancy, breastfeeding or medication. General information, not medical advice.',
    '["lean-bulk","cutting","conditioning","maintenance"]'::jsonb,
    'Use only when dietary protein is insufficient; follow the product label and count it toward total dietary intake.'
  ),
  (
    'Creatine monohydrate',
    'Creatine is a compound found in the body and in foods such as meat and fish.',
    'May support repeated high-intensity exercise when relevant to training.',
    'Choose a reputable product. Minors should seek clinician guidance, not a personalized supplement suggestion. Ask a clinician about kidney concerns, pregnancy, breastfeeding or medication. General information, not medical advice.',
    '["lean-bulk","cutting","conditioning","maintenance"]'::jsonb,
    'Optional alongside relevant training; follow the product label.'
  ),
  (
    'Vitamin D',
    'Vitamin D is found in some foods and can be made by the body with sunlight exposure.',
    'Supports bone and muscle health; individual needs cannot be inferred from a fitness assessment.',
    'Too much can be harmful. Consult a clinician or pharmacist about whether supplementation is appropriate, particularly for minors or people with medical conditions or medication. General information, not medical advice.',
    '["lean-bulk","cutting","conditioning","maintenance"]'::jsonb,
    'Educational information only: no personalized supplementation recommendation or dose.'
  )
on conflict (supplement_name) do nothing;

-- Catalog content is general education. Personal recommendations are readable
-- only by their active owner; neither table grants direct client writes.
alter table public.supplement enable row level security;
alter table public.supplement_recommendation enable row level security;
revoke all on public.supplement, public.supplement_recommendation from public, anon, authenticated;
grant select on public.supplement, public.supplement_recommendation to authenticated;

create policy supplement_read_active_016 on public.supplement
  for select to authenticated using (
    exists (
      select 1 from public.app_user u
      where u.user_id = (select auth.uid()) and u.account_status = 'active'
    )
  );

create policy supplement_recommendation_read_self_016 on public.supplement_recommendation
  for select to authenticated using (
    exists (
      select 1 from public.fitness_assessment a
      join public.app_user u on u.user_id = a.user_id
      join public.supplement s on s.supplement_id = supplement_recommendation.supplement_id
      where a.assessment_id = supplement_recommendation.assessment_id
        and a.user_id = (select auth.uid()) and u.account_status = 'active'
        and a.age >= 18 and s.supplement_name <> 'Vitamin D'
        and s.goal_tags ? a.fitness_goal
    )
  );

-- Backend-only: the service must verify the two eligibility facts with the
-- person before passing them. Goal or an assessment alone cannot establish
-- dietary insufficiency or training relevance. No client may choose IDs.
-- A single call locks the assessment, removes stale rows and inserts only
-- goal-matched adult guidance; a failed call rolls everything back. After
-- an assessment edit, the backend must verify the flags again before refresh.
create function public.refresh_supplement_recommendations(
  p_user_id uuid,
  p_assessment_id uuid,
  p_protein_gap_verified boolean,
  p_creatine_relevant_verified boolean
) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_age integer;
  v_goal text;
  v_expected_count integer;
  v_count integer;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise sqlstate 'PT403' using message = 'Trusted backend access required';
  end if;
  if p_user_id is null or p_assessment_id is null
     or p_protein_gap_verified is null or p_creatine_relevant_verified is null then
    raise sqlstate 'PT400' using message = 'Complete recommendation input required';
  end if;

  select a.age, a.fitness_goal into v_age, v_goal
  from public.fitness_assessment a
  join public.app_user u on u.user_id = a.user_id
  where a.assessment_id = p_assessment_id and a.user_id = p_user_id
    and u.account_status = 'active'
  for update of a;
  if not found then
    raise sqlstate 'PT404' using message = 'Active assessment not found';
  end if;

  select count(*) into v_count from public.supplement s
  where s.supplement_name in ('Whey or plant protein', 'Creatine monohydrate');
  if v_count <> 2 then
    raise sqlstate 'PT409' using message = 'Approved supplement catalog is incomplete';
  end if;

  select count(*) into v_expected_count from public.supplement s
  where s.goal_tags ? v_goal
    and ((s.supplement_name = 'Whey or plant protein' and p_protein_gap_verified)
      or (s.supplement_name = 'Creatine monohydrate' and p_creatine_relevant_verified));

  delete from public.supplement_recommendation r
  where r.assessment_id = p_assessment_id;

  if v_age >= 18 then
    insert into public.supplement_recommendation (
      assessment_id, supplement_id, recommendation_reason
    )
    select p_assessment_id, s.supplement_id,
      case s.supplement_name
        when 'Whey or plant protein'
          then 'Optional if dietary protein is insufficient; food first. Follow the label and ask a clinician about health concerns.'
        when 'Creatine monohydrate'
          then 'Optional for relevant training; results depend on training, food and rest. Follow the label and ask a clinician about health concerns.'
      end
    from public.supplement s
    where s.goal_tags ? v_goal
      and ((s.supplement_name = 'Whey or plant protein' and p_protein_gap_verified)
        or (s.supplement_name = 'Creatine monohydrate' and p_creatine_relevant_verified));
    get diagnostics v_count = row_count;
    if v_count <> v_expected_count then
      raise sqlstate 'PT409' using message = 'Supplement recommendations changed during refresh';
    end if;
    return v_count;
  end if;

  -- People aged 16–17 may read the general catalog, but get no personal
  -- supplement rows even when flags are supplied.
  return 0;
end;
$$;

revoke all on function public.refresh_supplement_recommendations(
  uuid, uuid, boolean, boolean
) from public, anon, authenticated;
grant execute on function public.refresh_supplement_recommendations(
  uuid, uuid, boolean, boolean
) to service_role;

-- A successful edit makes earlier eligibility flags stale. The existing
-- assessment edit guard runs first; a rejected edit cannot clear guidance.
-- This trigger runs with its definer's privileges because clients cannot
-- write the recommendation table directly.
create function public.invalidate_supplement_recommendations()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.supplement_recommendation r
  where r.assessment_id = new.assessment_id;
  return null;
end;
$$;
revoke all on function public.invalidate_supplement_recommendations()
  from public, anon, authenticated;
create trigger invalidate_supplement_recommendations_016
  after update on public.fitness_assessment for each row
  execute function public.invalidate_supplement_recommendations();

commit;

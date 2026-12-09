from pathlib import Path
import re

MIGRATIONS = Path(__file__).parents[1] / "migrations"
TABLES = {
    "app_user", "fitness_assessment", "nutrition_plan", "workout_plan",
    "exercise", "workout_schedule", "plan_exercise", "workout_log",
    "supplement", "supplement_recommendation", "post", "post_like",
    "comment", "post_report",
}


def test_schema_defines_all_approved_entities():
    sql = (MIGRATIONS / "001_schema.sql").read_text().lower()
    found = set(re.findall(r"create table public\.([a-z_]+)\s*\(", sql))
    assert found == TABLES
    assert "preferred_workout_time time not null" in sql
    assert "age between 16 and 90" in sql
    assert "schedule_id uuid not null unique references public.workout_schedule" in sql
    assert "where status <> 'cancelled'" in sql
    assert "where status = 'pending'" in sql
    assert "reject_rest_day_exercise" in sql
    assert "reject_invalid_workout_log" in sql


def test_all_tables_enable_rls_and_have_no_anonymous_table_access():
    sql = (MIGRATIONS / "001_schema.sql").read_text().lower()
    enabled = set(re.findall(
        r"alter table public\.([a-z_]+) enable row level security", sql,
    ))
    assert enabled == TABLES
    assert sql.count("\nbegin;") == 1
    assert sql.count("\ncommit;") == 1
    assert sql.index("revoke all on public.app_user") < sql.index("\ncommit;")
    assert "revoke all on all tables in schema public" not in sql
    assert "alter default privileges" not in sql
    assert "revoke all on public.app_user" in sql
    assert "public.post_report from anon, authenticated" in sql
    assert "service_role" not in sql
    assert "account_status = 'active'" in sql


def test_followup_migration_is_read_only_and_checks_rls():
    sql = (MIGRATIONS / "002_access_policies.sql").read_text().lower()
    assert "create table " not in sql
    assert "grant " not in sql
    assert "enable row level security" not in sql
    assert "pg_class" in sql
    assert "relrowsecurity" in sql
    assert "has_table_privilege('authenticated'" in sql
    assert "'supplement_recommendation', 'post', 'post_like', 'comment', 'post_report'" in sql


def test_weekdays_accept_seven_unique_approved_values_only():
    sql = (MIGRATIONS / "001_schema.sql").read_text().lower()
    assert "public.valid_weekdays(available_days)" in sql
    assert "between 1 and 7" in sql
    assert "'mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'" in sql
    assert "count(distinct day)" in sql


def test_profile_timezone_and_equipment_are_checked_at_write_boundary():
    sql = (MIGRATIONS / "001_schema.sql").read_text().lower()
    assert "check (public.valid_iana_timezone(timezone))" in sql
    assert "pg_catalog.pg_timezone_names" in sql
    assert "check (public.valid_equipment(available_equipment))" in sql
    assert "'full-gym', 'limited', 'dumbbells-mat', 'bodyweight', 'custom'" in sql
    assert "'dumbbells', 'barbell', 'bench', 'cable', 'rack', 'pullup', 'custom', 'none'" in sql


def test_new_equipment_migration_matches_python_and_preserves_scheduled_history():
    from app.workout_generation import EQUIPMENT_CODES, FULL_GYM_BASE
    sql = (MIGRATIONS / "012_equipment_standardization.sql").read_text().lower()
    assert sql.count("\nbegin;") == sql.count("\ncommit;") == 1
    assert "create or replace function public.valid_equipment" in sql
    assert "create or replace function public.save_workout_routine" in sql
    assert "auth.role()" in sql and "service_role" in sql
    assert "for update of a" in sql and "for share" in sql
    assert "v_assessment.updated_at" in sql
    assert "routine_day (workout_plan_id, day_order, title, target_muscle_groups, target_minutes)" in sql
    assert "revoke all on function public.save_workout_routine" in sql
    assert "grant execute on function public.save_workout_routine" in sql
    for code in EQUIPMENT_CODES:
        assert f"'{code}'" in sql
    for code in FULL_GYM_BASE:
        assert f"'{code}'" in sql
    allowed = re.search(r"required_equipment <@ array\[(.*?)\]::text\[\]", sql, re.S)
    assert allowed is not None
    assert set(re.findall(r"'([a-z_]+)'", allowed[1])) == EQUIPMENT_CODES
    default = re.search(r"v_equipment := array\[(.*?)\]\s*\|\|", sql, re.S)
    assert default is not None
    assert set(re.findall(r"'([a-z_]+)'", default[1])) == FULL_GYM_BASE
    assert "delete from public." not in sql
    assert "update public.workout_schedule" not in sql
    assert "update public.workout_plan" not in sql
    assert "update public.fitness_assessment" not in sql


def test_catalog_013_contains_reviewed_metadata_and_experience_guard():
    from app.workout_generation import EQUIPMENT_CODES
    sql = (MIGRATIONS / "013_exercise_catalog.sql").read_text()
    catalog = Path(__file__).parents[2] / "docs" / "EXERCISE_CATALOG.md"
    approved = catalog.read_text(encoding="utf-8")
    assert sql.count("\nbegin;") == sql.count("\ncommit;") == 1
    assert sql.count("\n") > 150
    assert "Kettlebell sumo deadlift" in sql
    assert "Cable glute kickback" not in sql
    assert "revoke all on function public.save_workout_routine" in sql
    assert "grant execute on function public.save_workout_routine" in sql
    assert "v_assessment.experience_level = 'some'" in sql
    assert "v_exercise.difficulty_level = 'experienced'" in sql
    assert "delete from public." not in sql.lower()
    for code in EQUIPMENT_CODES:
        assert f"'{code}'" in sql
    for old, replacement in (
        ("Chair squat", "Bench sit-to-stand"),
        ("Low bench step-up", "Shallow isometric squat hold"),
        ("Dumbbell step-up", "Dumbbell split squat"),
        ("Band pulldown", "Foot-anchored band bent-over row"),
        ("Chest-supported dumbbell row", "Seated dumbbell wide-elbow row"),
        ("Incline dumbbell press", "Single-arm dumbbell bench press"),
        ("Incline dumbbell curl", "Dumbbell Zottman curl"),
        ("Inverted row", "Single-arm standing cable row"),
        ("Cable glute kickback", "Kettlebell sumo deadlift"),
    ):
        assert f"{old} → {replacement}" in approved


def test_catalog_013_names_groups_and_levels_match_approved_document():
    sql = (MIGRATIONS / "013_exercise_catalog.sql").read_text(encoding="utf-8")
    document = (Path(__file__).parents[2] / "docs" / "EXERCISE_CATALOG.md").read_text(
        encoding="utf-8"
    )
    groups = {"chest", "back", "shoulders", "arms", "legs", "glutes",
              "calves", "core", "cardio"}
    expected, section = set(), None
    for line in document.splitlines():
        if line.startswith("## "):
            section = line[3:].lower()
        elif section in groups and line.startswith("- "):
            level, names = line[2:].split(": ", 1)
            expected.update((name.strip(), section, level) for name in names.split(";"))
    new = set()
    for group, level, body in re.findall(
        r"\('([a-z]+)','([BSE])',\$[a-z_]+\$(.*?)\$[a-z_]+\$\)", sql, re.S
    ):
        for line in body.splitlines():
            if line.strip():
                assert len(line.split(" | ")) == 5
                new.add((line.split(" | ")[0], group, level))
    old = {(name, group, {"beginner": "B", "some": "S", "experienced": "E"}[level])
           for name, group, level in re.findall(
               r"^\('([^']+)','([a-z]+)','(beginner|some|experienced)'\)[,;]?$",
               sql, re.M,
           )}
    assert len(new) == 119 and len(old) == 31
    assert new.isdisjoint(old)
    assert new | old == expected


def test_phase_6_follows_phase_5_undated_routine_schema_without_mutating_it():
    phase5 = (MIGRATIONS / "006_workout_routines.sql").read_text().lower()
    assert "create table public.routine_day" in phase5
    assert "create table public.routine_exercise" in phase5
    assert "create function public.save_workout_routine" in phase5
    phase6 = (MIGRATIONS / "007_adaptive_scheduling.sql").read_text().lower()
    assert phase6.count("\nbegin;") == phase6.count("\ncommit;") == 1
    assert "create table public.schedule_preference" in phase6
    assert "public.valid_weekdays(available_days)" in phase6
    assert "routine_day_id uuid references public.routine_day" in phase6
    assert "rescheduled_from_id uuid references public.workout_schedule" in phase6
    assert "create function public.schedule_local_today" in phase6
    assert "create function public.initialize_workout_schedule" in phase6
    assert "grant execute on function public.initialize_workout_schedule" in phase6
    assert "to service_role" in phase6
    assert "for update" in phase6
    assert "select a.* into v_assessment" in phase6
    assert "select u.timezone into v_zone" in phase6
    assert "partial scheduling week" in phase6
    assert "create trigger protect_occurrence_source" in phase6
    assert "create trigger protect_completed_snapshot" in phase6
    assert "on conflict" not in phase6  # A partial or conflicting week must fail closed.
    assert "delete from public.routine_day" not in phase6
    assert "update public.routine_day" not in phase6
    assert "delete from public.workout_log" not in phase6


def test_parent_schedule_updates_cannot_invalidate_existing_children():
    sql = (MIGRATIONS / "001_schema.sql").read_text().lower()
    assert re.search(
        r"before update of schedule_type, status, scheduled_date, original_date, workout_plan_id\s+on public\.workout_schedule",
        sql,
    )
    assert "from public.plan_exercise" in sql
    assert "from public.workout_log" in sql


def test_assessment_write_migration_is_atomic_and_preserves_account_boundaries():
    sql = (MIGRATIONS / "003_assessment_write_policies.sql").read_text().lower()
    assert sql.count("\nbegin;") == 1
    assert sql.count("\ncommit;") == 1
    assert "grant insert (" in sql and "grant update (" in sql
    assert "on public.fitness_assessment to authenticated" in sql
    assert "for insert to authenticated" in sql
    assert "for update to authenticated" in sql
    assert "with check" in sql and "using (" in sql
    assert "user_id = (select auth.uid())" in sql
    assert "account_status = 'active'" in sql
    assert "grant delete" not in sql
    assert "to anon" not in sql
    assert "service_role" not in sql
    assert "on public.app_user to authenticated" not in sql
    assert "updated_at = now()" in sql


def test_nutrition_migration_locks_assessment_and_restricts_rpc_to_trusted_role():
    sql = (MIGRATIONS / "004_nutrition_transaction.sql").read_text().lower()
    assert sql.count("\nbegin;") == 1 and sql.count("\ncommit;") == 1
    assert "create table" not in sql and "alter table" not in sql
    assert "security definer" in sql and "set search_path = ''" in sql
    assert "for update of a" in sql
    assert "assessment_updated_at" in sql
    assert "on conflict (assessment_id) do nothing" in sql
    assert "before update on public.fitness_assessment" in sql
    assert "from public.nutrition_plan" in sql and "from public.workout_plan" in sql
    assert "revoke all on function public.save_nutrition_plan" in sql
    assert "from public, anon, authenticated" in sql
    assert "to service_role" in sql
    assert "grant insert" not in sql and "grant update" not in sql


def test_disabled_accounts_cannot_read_nutrition_directly_even_with_an_old_token():
    sql = (MIGRATIONS / "004_nutrition_transaction.sql").read_text().lower()
    assert "create policy nutrition_read_active" in sql
    assert "as restrictive for select to authenticated" in sql
    assert "u.account_status = 'active'" in sql
    assert "grant select" not in sql and "drop policy" not in sql


def test_nutrition_role_check_correction_preserves_the_transaction_and_privileges():
    original = (MIGRATIONS / "004_nutrition_transaction.sql").read_text()
    correction = (MIGRATIONS / "005_nutrition_role_check.sql").read_text()
    extract = r"create(?: or replace)? function public\.save_nutrition_plan\(.*?\$\$;"
    before = re.search(extract, original, re.DOTALL | re.IGNORECASE)
    after = re.search(extract, correction, re.DOTALL | re.IGNORECASE)
    assert before and after
    expected = before.group().replace(
        "create function public.save_nutrition_plan(",
        "create or replace function public.save_nutrition_plan(",
        1,
    ).replace(
        "current_setting('request.jwt.claim.role', true)",
        "(select auth.role())",
        1,
    )
    assert after.group() == expected
    assert "if (select auth.role()) is distinct from 'service_role' then" in correction
    assert correction.count("\nbegin;") == 1
    assert correction.count("\ncommit;") == 1
    assert "revoke all on function public.save_nutrition_plan(" in correction
    assert "from public, anon, authenticated;" in correction
    assert "grant execute on function public.save_nutrition_plan(" in correction
    assert ") to service_role;" in correction
    assert not re.search(r"\b(?:create|alter|drop)\s+(?:table|policy|trigger)\b", correction, re.IGNORECASE)
    assert not re.search(r"\bgrant\s+(?:select|insert|update|delete)\b", correction, re.IGNORECASE)


def test_workout_migration_keeps_originals_undated_and_read_only_to_users():
    sql = (MIGRATIONS / "006_workout_routines.sql").read_text().lower()
    assert "physical_limitations text[]" in sql
    assert "create table public.routine_day" in sql
    assert "create table public.routine_exercise" in sql
    assert "routine_day_id uuid not null references public.routine_day" in sql
    assert "alter table public.routine_day enable row level security" in sql
    assert "alter table public.routine_exercise enable row level security" in sql
    assert "for select to authenticated" in sql
    assert "account_status = 'active'" in sql
    assert "for update of a" in sql
    assert "(select auth.role()) is distinct from 'service_role'" in sql
    assert "grant execute on function public.save_workout_routine" in sql
    assert "to service_role" in sql
    assert "grant insert on public.routine" not in sql
    assert "alter table public.nutrition_plan" not in sql
    assert "alter table public.workout_schedule" not in sql
    assert sql.count("\nbegin;") == 1 and sql.count("\ncommit;") == 1
def test_availability_migration_is_atomic_restricted_and_preserves_sources():
    from pathlib import Path
    sql = (Path(__file__).parents[1] / "migrations" / "008_schedule_availability.sql").read_text().lower()
    assert "create function public.adjust_workout_schedule" in sql
    assert "for update of p" in sql
    assert "p_expected_revision" in sql and "p_existing" in sql
    assert "timezone(v_zone, now())::date" in sql
    assert "status = 'cancelled'" in sql
    assert "rescheduled_from_id" in sql
    assert "insert into public.plan_exercise" in sql
    assert "coalesce(v_source.workout_duration" in sql
    assert "grant execute on function public.adjust_workout_schedule" in sql
    assert "to service_role" in sql
    assert "grant execute on function public.adjust_workout_schedule" in sql
    assert "to authenticated" not in sql


def test_shortening_migration_replaces_availability_logic_and_restricts_rpc():
    from pathlib import Path
    sql = (Path(__file__).parents[1] / "migrations" / "009_workout_shortening.sql").read_text().lower()
    assert "create or replace function public.adjust_workout_schedule" in sql
    assert "create function public.shorten_workout_occurrence" in sql
    assert "create function public.restore_workout_occurrence" in sql
    assert "shortened_from_id" in sql and "shortened_at" in sql
    assert "from public.plan_exercise" in sql
    assert "for update of p" in sql
    assert "p_expected_revision" in sql
    assert "grant execute on function public.shorten_workout_occurrence" in sql
    assert "grant execute on function public.restore_workout_occurrence" in sql
    assert "to service_role" in sql
    assert sql.count("\nbegin;") == 1 and sql.count("\ncommit;") == 1


def test_rescheduling_migration_is_service_only_and_preserves_prior_schema():
    sql = (MIGRATIONS / "010_workout_rescheduling.sql").read_text().lower()
    assert sql.count("\nbegin;") == sql.count("\ncommit;") == 1
    assert "create function public.reschedule_workout_occurrence" in sql
    assert "create or replace function public.adjust_workout_schedule" in sql
    assert "to_regprocedure('public.shorten_workout_occurrence" in sql
    assert "for update of p" in sql
    assert "timezone(v_zone, now())::date" in sql
    assert "p_expected_revision" in sql and "p_source_snapshot" in sql
    assert "insert into public.plan_exercise" in sql
    assert "shortened_from_id" in sql and "rescheduled_from_id" in sql
    assert "grant execute on function public.reschedule_workout_occurrence" in sql
    assert "to service_role" in sql
    assert "grant execute on function public.adjust_workout_schedule" in sql
    assert "to authenticated" not in sql
    assert "create table" not in sql and "alter table" not in sql
    assert "delete from public.workout_log" not in sql


def test_completion_migration_uses_existing_log_and_service_only_transaction():
    sql = (MIGRATIONS / "011_workout_completion.sql").read_text().lower()
    assert sql.count("\nbegin;") == sql.count("\ncommit;") == 1
    assert "create function public.complete_workout_occurrence" in sql
    assert "to_regprocedure('public.reschedule_workout_occurrence" in sql
    assert "for update of p" in sql
    assert "timezone(v_zone,now())::date" in sql
    assert "insert into public.workout_log" in sql
    assert "status='completed'" in sql and "revision=revision+1" in sql
    assert "to service_role" in sql and "to authenticated" not in sql
    assert "create table" not in sql and "alter table" not in sql


def test_regeneration_migration_lifecycle_contract_matches_backend():
    sql = (MIGRATIONS / "017_assessment_regeneration.sql").read_text().lower()
    flat = re.sub(r"\s+", " ", sql)
    assert sql.count("\nbegin;") == 1 and sql.count("\ncommit;") == 1
    for signature in (
        "create function public.begin_plan_generation( "
        "p_user_id uuid, p_assessment_id uuid, p_request_id uuid, p_revision bigint )",
        "create function public.save_generation_nutrition( p_user_id uuid, "
        "p_generation_id uuid, p_bmr numeric, p_tdee numeric, p_daily_calories numeric, "
        "p_protein numeric, p_carbohydrates numeric, p_fat numeric, p_explanation text )",
        "create function public.save_generation_workout( p_user_id uuid, "
        "p_generation_id uuid, p_plan_name text, p_days jsonb )",
        "create function public.activate_plan_generation( p_user_id uuid, "
        "p_generation_id uuid )",
        "create function public.abandon_plan_generation( p_user_id uuid, "
        "p_generation_id uuid )",
    ):
        assert signature in flat
    for name in (
        "begin_plan_generation", "save_generation_nutrition", "save_generation_workout",
        "activate_plan_generation", "abandon_plan_generation",
    ):
        assert f"grant execute on function public.{name}(" in sql
    assert "revoke execute on function public.save_nutrition_plan(" in sql
    assert "revoke execute on function public.save_workout_routine(" in sql
    assert "from service_role;" in sql
    assert "'legacy_incomplete'" in sql
    assert "create function public.guard_versioned_schedule()" in sql
    assert "delete from public.nutrition_plan" not in sql
    assert "delete from public.workout_plan" not in sql

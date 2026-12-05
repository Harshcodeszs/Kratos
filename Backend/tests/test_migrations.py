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

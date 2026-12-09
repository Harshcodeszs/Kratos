from pathlib import Path


def test_profile_migration_is_narrow_and_private():
    sql = (Path(__file__).parents[1] / "migrations" / "014_personal_profile.sql").read_text().lower()
    assert sql.count("\nbegin;") == sql.count("\ncommit;") == 1
    for field in ("bio", "cover_preset", "training_since"):
        assert f"add column {field}" in sql
    assert "avatar_path" in sql
    assert "app_user_avatar_owned" in sql
    assert "user_id::text" in sql
    assert "extract(day from training_since) = 1" in sql
    assert "grant update (bio, cover_preset, training_since)" in sql
    assert "profile-avatars" in sql
    assert "public, file_size_limit" in sql
    assert "false" in sql
    assert "auth.uid()" in sql
    assert "account_status = 'active'" in sql
    assert "for insert" in sql and "for select" in sql and "for delete" in sql
    assert "public.workout_plan" not in sql
    assert "public.workout_schedule" not in sql

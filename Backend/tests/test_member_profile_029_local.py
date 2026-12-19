"""Verify fresh and upgrade paths using disposable databases in local Supabase."""
import json
from pathlib import Path
from uuid import uuid4

import pytest

from test_catalog_013_local import local_sql


BACKEND = Path(__file__).parents[1]
VIEWER = "00000000-0000-4000-8000-000000000001"
MEMBER = "00000000-0000-4000-8000-000000000002"
INACTIVE = "00000000-0000-4000-8000-000000000003"
MISSING = "00000000-0000-4000-8000-000000000004"
RPC = "public.read_community_member_profile"

BOOTSTRAP = """
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, raw_user_meta_data jsonb);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS
$$ SELECT current_setting('request.jwt.claim.role', true) $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE SCHEMA storage;
CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean,
  file_size_limit bigint, allowed_mime_types text[]);
CREATE TABLE storage.objects (bucket_id text, name text);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA storage TO anon, authenticated;
GRANT SELECT ON storage.objects TO anon, authenticated;
"""

SEED = f"""
INSERT INTO auth.users VALUES ('{VIEWER}', 'viewer@example.test', '{{}}'),
  ('{MEMBER}', 'member@example.test', '{{}}'), ('{INACTIVE}', 'inactive@example.test', '{{}}');
UPDATE public.app_user SET full_name = 'Member', bio = 'Training',
  avatar_path = '{MEMBER}/{MISSING}.webp', training_since = '2025-04-01'
  WHERE user_id = '{MEMBER}';
UPDATE public.app_user SET account_status = 'disabled' WHERE user_id = '{INACTIVE}';
INSERT INTO public.post (post_id, user_id, caption, created_at)
  SELECT ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
    '{MEMBER}', 'Visible post ' || n, '2026-01-01T00:00:00Z' FROM generate_series(10, 21) n;
INSERT INTO public.post (user_id, caption, moderation_status) VALUES ('{MEMBER}', 'Hidden post', 'removed');
INSERT INTO public.post (user_id, caption) VALUES ('{VIEWER}', 'Viewer post'), ('{INACTIVE}', 'Inactive post');
INSERT INTO storage.objects VALUES ('profile-avatars', '{MEMBER}/{MISSING}.webp'),
  ('community-photos', '{MEMBER}/{MISSING}.webp');
"""

INVARIANTS = """
SELECT jsonb_build_object(
  '027', pg_get_functiondef('public.invalidate_supplement_recommendations()'::regprocedure),
  '028', pg_get_functiondef('public.refresh_supplement_guidance(uuid,uuid,bigint,jsonb)'::regprocedure),
  'catalog', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.guide_key) FROM public.supplement s),
  'policies', (SELECT jsonb_agg(to_jsonb(p) ORDER BY schemaname, tablename, policyname)
    FROM pg_policies p WHERE schemaname IN ('public', 'storage'))
);
"""


@pytest.mark.parametrize("upgrade", [False, True], ids=["fresh", "after-027-028"])
def test_member_profile_migration_permissions_pagination_and_visibility(upgrade):
    database = f"kratos_member_029_{uuid4().hex[:8]}"
    local_sql(f'CREATE DATABASE "{database}";', database="postgres")

    def sql(statement, **options):
        return local_sql(statement, database=database, **options).strip()

    try:
        sql(BOOTSTRAP)
        migrations = BACKEND / "migrations"
        for migration in sorted(migrations.glob("*.sql")):
            number = int(migration.name.split("_")[0])
            if number >= 29:
                break
            assert number != 26, "The draft must not run on a fresh installation."
            sql(migration.read_text(encoding="utf-8"))
        before = json.loads(sql(INVARIANTS))
        if upgrade:
            sql(SEED)
        sql((migrations / "029_community_member_profile.sql").read_text(encoding="utf-8"))
        assert json.loads(sql(INVARIANTS)) == before
        if not upgrade:
            sql(SEED)
        assert sql(f"""
            SELECT has_function_privilege('anon', '{RPC}(uuid,uuid,timestamptz,uuid)', 'execute'),
                   has_function_privilege('authenticated', '{RPC}(uuid,uuid,timestamptz,uuid)', 'execute'),
                   has_function_privilege('service_role', '{RPC}(uuid,uuid,timestamptz,uuid)', 'execute');
        """) == "f|f|t"
        sql(f"SET ROLE authenticated; SELECT {RPC}('{VIEWER}', '{MEMBER}');", success=False)
        sql(f"SET ROLE service_role; SELECT {RPC}('{INACTIVE}', '{MEMBER}');", success=False)
        for target in (INACTIVE, MISSING):
            sql(f"SET ROLE service_role; SELECT {RPC}('{VIEWER}', '{target}');", success=False)
        sql(f"SET ROLE service_role; SELECT {RPC}('{VIEWER}', '{MEMBER}', now(), NULL);", success=False)
        first = json.loads(sql(f"SET ROLE service_role; SELECT {RPC}('{VIEWER}', '{MEMBER}');").splitlines()[-1])
        assert first["profile"]["postCount"] == 12
        assert first["profile"]["name"] == "Member"
        assert first["profile"]["trainingSince"] == "2025-04"
        assert set(first["profile"]) == {"id", "name", "bio", "trainingSince", "coverBg", "avatarPath", "postCount"}
        assert [post["caption"] for post in first["posts"]] == [f"Visible post {n}" for n in range(21, 11, -1)]
        cursor = first["nextCursor"]
        second = json.loads(sql(f"""SET ROLE service_role;
            SELECT {RPC}('{VIEWER}', '{MEMBER}', '{cursor["createdAt"]}', '{cursor["id"]}');
        """).splitlines()[-1])
        assert [post["caption"] for post in second["posts"]] == ["Visible post 11", "Visible post 10"]
        assert second["nextCursor"] is None
        assert sql(f"""SET ROLE authenticated;
            SET request.jwt.claim.sub = '{VIEWER}';
            SELECT count(*) FROM storage.objects;
            SELECT count(*) FROM public.app_user WHERE user_id = '{MEMBER}';
        """).splitlines()[-2:] == ["0", "0"]
    finally:
        local_sql(f'DROP DATABASE "{database}" WITH (FORCE);', database="postgres")

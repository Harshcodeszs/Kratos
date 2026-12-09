import pytest
from pydantic import ValidationError

from app.config import Settings


def test_missing_supabase_settings_fail_closed():
    with pytest.raises(ValidationError):
        Settings(_env_file=None, supabase_url="", supabase_anon_key="")


def test_settings_normalize_project_url():
    settings = Settings(
        _env_file=None,
        supabase_url="https://demo.supabase.co/",
        supabase_anon_key="public-test-key",
    )
    assert settings.project_url == "https://demo.supabase.co"
    assert settings.jwt_issuer == "https://demo.supabase.co/auth/v1"

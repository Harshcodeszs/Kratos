from pydantic import Field, HttpUrl, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    supabase_url: HttpUrl
    supabase_anon_key: str = Field(min_length=1)
    supabase_service_role_key: str | None = None
    groq_api_key: str | None = None

    @field_validator("supabase_anon_key")
    @classmethod
    def reject_blank_key(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("SUPABASE_ANON_KEY must not be blank")
        return value

    @property
    def project_url(self) -> str:
        return str(self.supabase_url).rstrip("/")

    @property
    def jwt_issuer(self) -> str:
        return f"{self.project_url}/auth/v1"

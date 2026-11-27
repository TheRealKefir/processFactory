"""Application configuration via pydantic-settings."""

from functools import lru_cache
from typing import Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_INSECURE_JWT_VALUES = {
    "",
    "secret",
    "changeme",
    "change-me",
    "dev-insecure-secret-key-change-me-at-least-32-bytes",
    "your-secret-key",
    "demo-insecure-jwt-secret-key-change-in-production-min-32-chars",
}


class Settings(BaseSettings):
    """Runtime settings loaded from environment variables and .env file."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=True,
    )

    APP_NAME: str = "Конструктор производства — API"
    APP_VERSION: str = "2.0.0"
    ENVIRONMENT: Literal["development", "test", "production"] = "development"

    DATABASE_URL: str = "postgresql+psycopg://postgres:postgres@localhost:5432/process_factory"
    DB_POOL_SIZE: int = Field(default=5, ge=1, le=100)
    DB_MAX_OVERFLOW: int = Field(default=10, ge=0, le=100)
    DB_ECHO: bool = False

    AUTH_MODE: Literal["demo", "production"] = "demo"
    ALLOW_PUBLIC_TEAM_CREATION: bool | None = None
    BOOTSTRAP_TOKEN: str = ""

    JWT_SECRET_KEY: str = "dev-insecure-secret-key-change-me-at-least-32-bytes"
    JWT_ALGORITHM: Literal["HS256"] = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = Field(default=15, ge=1, le=1440)
    REFRESH_TOKEN_EXPIRE_DAYS: int = Field(default=7, ge=1, le=90)
    REFRESH_COOKIE_NAME: str = "pf_refresh_token"
    COOKIE_SECURE: bool = False

    RATE_LIMIT_ENABLED: bool = True
    RATE_LIMIT_SECRET_KEY: str = ""

    CORS_ORIGINS: list[str] = Field(
        default_factory=lambda: [
            "http://localhost:80",
            "http://localhost:3000",
            "http://localhost:5173",
        ]
    )

    DEMO_SEED_PASSWORD: str = ""

    RUN_MIGRATIONS_ON_STARTUP: bool = True
    ADVISORY_LOCK_KEY: int = 7130001
    LOG_LEVEL: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"

    @field_validator("DATABASE_URL")
    @classmethod
    def ensure_psycopg_dialect(cls, value: str) -> str:
        """Ensure PostgreSQL URL explicitly uses the psycopg v3 async-capable dialect."""
        stripped = value.strip()
        if stripped.startswith("postgresql://"):
            return "postgresql+psycopg://" + stripped.removeprefix("postgresql://")
        if not stripped.startswith("postgresql+psycopg://"):
            raise ValueError("DATABASE_URL должен использовать диалект postgresql+psycopg://")
        return stripped

    @model_validator(mode="after")
    def validate_production_security(self) -> "Settings":
        """Reject insecure or weak JWT configuration in production mode."""
        if self.AUTH_MODE == "production":
            key = self.JWT_SECRET_KEY.strip()
            if (
                key.lower() in _INSECURE_JWT_VALUES
                or len(key.encode("utf-8")) < 32
                or len(set(key)) < 8
            ):
                raise ValueError(
                    "В режиме AUTH_MODE=production требуется надёжный JWT_SECRET_KEY "
                    "длиной не менее 32 байт и достаточной энтропией."
                )
        return self

    @property
    def is_public_team_creation_allowed(self) -> bool:
        """Return whether public POST /api/teams without bootstrap token is enabled."""
        if self.AUTH_MODE == "production":
            return False
        if self.ALLOW_PUBLIC_TEAM_CREATION is not None:
            return self.ALLOW_PUBLIC_TEAM_CREATION
        return self.AUTH_MODE == "demo"

    @property
    def effective_rate_limit_key(self) -> bytes:
        """Return HMAC key bytes for hashing client identifiers in rate limiting."""
        raw = self.RATE_LIMIT_SECRET_KEY or self.JWT_SECRET_KEY
        return raw.encode("utf-8")


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached runtime settings instance."""
    return Settings()

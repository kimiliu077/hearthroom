from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import model_validator

class Settings(BaseSettings):
    environment: str = "development"
    postgres_password: str | None = None
    database_url: str = "sqlite:///./commonroom.db"
    jwt_secret: str = "dev-only-change-me"
    credential_key: str | None = None
    demo_mode: bool = True
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    ollama_base_url: str = "http://127.0.0.1:11434"
    openai_compatible_base_url: str = ""
    hosted_model_base_url: str = ""
    hosted_model_api_key: str | None = None
    uploads_dir: str = "./uploads"
    max_upload_bytes: int = 10_000_000
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    @model_validator(mode="after")
    def validate_production(self):
        if self.environment.lower() != "production":
            return self
        if (
            len(self.jwt_secret) < 32
            or self.jwt_secret == "dev-only-change-me"
            or self.jwt_secret.startswith("replace-with-")
        ):
            raise ValueError("JWT_SECRET must be a unique random value of at least 32 characters in production")
        if not self.postgres_password or self.postgres_password.startswith("replace-with-"):
            raise ValueError("POSTGRES_PASSWORD must be replaced with a random value in production")
        if (
            not self.credential_key
            or self.credential_key.startswith("replace-with-")
            or self.credential_key == self.jwt_secret
        ):
            raise ValueError("CREDENTIAL_KEY must be set separately from JWT_SECRET in production")
        if self.demo_mode:
            raise ValueError("DEMO_MODE must be false in production")
        return self

settings = Settings()

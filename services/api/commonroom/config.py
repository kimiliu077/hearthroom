from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    database_url: str = "sqlite:///./commonroom.db"
    jwt_secret: str = "dev-only-change-me"
    credential_key: str | None = None
    demo_mode: bool = True
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    ollama_base_url: str = "http://127.0.0.1:11434"
    openai_compatible_base_url: str = ""
    hosted_model_base_url: str = ""
    hosted_model_api_key: str | None = None
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

settings = Settings()

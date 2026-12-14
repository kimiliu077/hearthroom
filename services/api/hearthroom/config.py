from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import model_validator

class Settings(BaseSettings):
    environment: str = "development"
    postgres_password: str | None = None
    database_url: str = "sqlite:///./hearthroom.db"
    jwt_secret: str = "dev-only-change-me"
    credential_key: str | None = None
    demo_mode: bool = True
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    ollama_base_url: str = "http://127.0.0.1:11434"
    openai_compatible_base_url: str = ""
    uploads_dir: str = "./uploads"
    max_upload_bytes: int = 10_000_000
    registration_mode: str = "open"
    bootstrap_admin_email: str = ""
    bootstrap_admin_token: str = ""
    admin_emails: str = ""
    public_app_url: str = "http://localhost:3000"
    email_verification_required: bool = False
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_starttls: bool = True
    smtp_use_ssl: bool = False
    require_attachment_scan: bool = False
    attachment_scanner_address: str = ""
    max_daily_ai_requests_per_room: int = 100
    max_daily_ai_tokens_per_room: int = 100_000
    max_concurrent_ai_runs: int = 1
    chatgpt_subscription_oauth_enabled: bool = False
    chatgpt_subscription_deployment_mode: str = "disabled"
    chatgpt_subscription_host_id: str = ""
    chatgpt_subscription_daily_requests_per_user: int = 40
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
        if (
            len(self.bootstrap_admin_token) < 32
            or self.bootstrap_admin_token.startswith("replace-with-")
            or not self.bootstrap_admin_email
            or "@example.com" in self.bootstrap_admin_email
        ):
            raise ValueError("BOOTSTRAP_ADMIN_TOKEN must be a unique random value of at least 32 characters in production")
        if self.demo_mode:
            raise ValueError("DEMO_MODE must be false in production")
        if self.registration_mode not in {"invite_only", "closed"}:
            raise ValueError("REGISTRATION_MODE must be invite_only or closed in production")
        if not self.require_attachment_scan or not self.attachment_scanner_address:
            raise ValueError("Production uploads require an attachment scanner")
        if self.email_verification_required and (not self.smtp_host or not self.smtp_from):
            raise ValueError("SMTP_HOST and SMTP_FROM are required when email verification is enforced")
        if not self.public_app_url.startswith("https://"):
            raise ValueError("PUBLIC_APP_URL must use HTTPS in production")
        if self.max_concurrent_ai_runs < 1 or self.max_concurrent_ai_runs > 4:
            raise ValueError("MAX_CONCURRENT_AI_RUNS must be between 1 and 4")
        if self.chatgpt_subscription_oauth_enabled:
            if self.chatgpt_subscription_deployment_mode != "self_hosted_vm":
                raise ValueError("ChatGPT Subscription OAuth on production requires the official self_hosted_vm flow")
            if not self.chatgpt_subscription_host_id.startswith("urn:uuid:"):
                raise ValueError("CHATGPT_SUBSCRIPTION_HOST_ID must be a persistent urn:uuid value")
        return self

settings = Settings()

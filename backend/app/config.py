from urllib.parse import urlsplit

from cryptography.fernet import Fernet
from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", hide_input_in_errors=True)

    mongodb_uri: SecretStr
    mongodb_database: str = "customer_simulator"
    mongodb_max_pool_size: int = Field(40, ge=4, le=200)
    mongodb_min_pool_size: int = Field(0, ge=0, le=30)
    encryption_key: SecretStr
    dashboard_origin: str
    extension_id: str = ""
    admin_email: str
    admin_password: SecretStr
    allowed_qa_origins: str
    allowed_provider_hosts: str = ""
    local_dev: bool = False
    max_active_sessions: int = Field(4, ge=1, le=32)

    @model_validator(mode="after")
    def check_security(self):
        Fernet(self.encryption_key.get_secret_value().encode())
        if len(self.admin_password.get_secret_value()) < 14:
            raise ValueError("Set ADMIN_PASSWORD to at least 14 characters")
        if self.mongodb_min_pool_size > self.mongodb_max_pool_size:
            raise ValueError("Minimum MongoDB pool size exceeds maximum")
        for origin in [self.dashboard_origin, *self.qa_origins]:
            parsed = urlsplit(origin)
            loopback = parsed.hostname in {"localhost", "127.0.0.1"}
            valid_scheme = parsed.scheme == "https" or (self.local_dev and loopback and parsed.scheme == "http")
            if not valid_scheme or not parsed.hostname or parsed.netloc != parsed.netloc.lower() or origin != f"{parsed.scheme}://{parsed.netloc}" or parsed.username:
                raise ValueError("Use lowercase HTTPS origins (HTTP loopback is available in local development)")
        if not self.qa_origins:
            raise ValueError("Set at least one authorized QA origin")
        if not self.local_dev and (len(self.extension_id) != 32 or set(self.extension_id) - set("abcdefghijklmnop")):
            raise ValueError("Set EXTENSION_ID to the installed Chrome extension ID")
        return self

    @property
    def qa_origins(self):
        return {value.strip() for value in self.allowed_qa_origins.split(",") if value.strip()}

    @property
    def provider_hosts(self):
        return {value.strip().lower() for value in self.allowed_provider_hosts.split(",") if value.strip()}

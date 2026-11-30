from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class SlaRoute:
    department_id: str
    department_name: str
    sla_hours: int


SLA_ROUTING_TABLE: dict[str, SlaRoute] = {
    "pothole": SlaRoute("dept-roads", "Public Works & Roads", 12),
    "garbage": SlaRoute("dept-sanitation", "Sanitation & Solid Waste", 8),
    "streetlight": SlaRoute("dept-electrical", "Street Lighting & Electrical", 6),
    "water_leak": SlaRoute("dept-water", "Water & Drainage Authority", 4),
    "drain": SlaRoute("dept-water", "Water & Drainage Authority", 6),
    "other": SlaRoute("dept-roads", "Public Works & Roads", 24),
}

VALID_TRANSITIONS: dict[str, tuple[str, ...]] = {
    "submitted": ("assigned", "in_progress"),
    "assigned": ("in_progress", "fixed"),
    "in_progress": ("fixed",),
    "fixed": ("citizen_verified", "reopened"),
    "citizen_verified": ("reopened",),
    "reopened": ("assigned", "in_progress", "fixed"),
}


class Settings:
    database_url: str = os.getenv("DATABASE_URL", "sqlite:///./civic_lens_py.db")
    model: str = os.getenv("MODEL", "claude-3-5-sonnet-latest")
    anthropic_api_key: str = os.getenv("ANTHROPIC_API_KEY", "")
    merge_radius_m: float = float(os.getenv("MERGE_RADIUS_M", "50"))
    storage_provider: str = os.getenv("STORAGE_PROVIDER", "local")
    otp_provider: str = os.getenv("OTP_PROVIDER", "console")
    notify_provider: str = os.getenv("NOTIFY_PROVIDER", "console")
    jwt_secret: str = os.getenv("JWT_SECRET", "civic-lens-dev-secret-change-in-prod")
    redis_url: str = os.getenv("REDIS_URL", "redis://localhost:6379/0")
    upload_dir: str = os.getenv("UPLOAD_DIR", "./uploads")
    s3_bucket: str = os.getenv("S3_BUCKET", "")
    cors_origins: list[str] = [
        o.strip()
        for o in os.getenv("CORS_ORIGINS", "http://localhost:3000").split(",")
        if o.strip()
    ]
    whatsapp_verify_token: str = os.getenv("WHATSAPP_VERIFY_TOKEN", "civic-lens-wa-verify")


settings = Settings()

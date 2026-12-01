from __future__ import annotations

import os
import re
from dataclasses import dataclass
from typing import Optional


def validate_indian_phone(raw: str) -> Optional[str]:
    cleaned = re.sub(r"[^\d+]", "", str(raw or "").strip())
    if re.fullmatch(r"\+91[6-9]\d{9}", cleaned):
        return cleaned
    if re.fullmatch(r"91[6-9]\d{9}", cleaned):
        return f"+{cleaned}"
    if re.fullmatch(r"[6-9]\d{9}", cleaned):
        return f"+91{cleaned}"
    return None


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
    "submitted": ("assigned", "in_progress", "fixed"),
    "assigned": ("in_progress", "fixed"),
    "in_progress": ("fixed",),
    "fixed": ("citizen_verified", "reopened"),
    "citizen_verified": ("reopened",),
    "reopened": ("assigned", "in_progress", "fixed"),
}


def _resolve_otp_provider() -> str:
    explicit = os.getenv("OTP_PROVIDER", "").strip().lower()
    if explicit in ("msg91", "2factor", "twilio"):
        return explicit
    if os.getenv("MSG91_AUTH_KEY") and os.getenv("MSG91_TEMPLATE_ID"):
        return "msg91"
    if os.getenv("TWOFACTOR_API_KEY"):
        return "2factor"
    if os.getenv("TWILIO_ACCOUNT_SID") and os.getenv("TWILIO_AUTH_TOKEN") and os.getenv("TWILIO_FROM_NUMBER"):
        return "twilio"
    return "unconfigured"


class Settings:
    is_production: bool = os.getenv("NODE_ENV") == "production" or bool(os.getenv("VERCEL"))
    database_url: str = os.getenv("DATABASE_URL", "sqlite:///./civic_lens_py.db")
    model: str = os.getenv("MODEL", "claude-sonnet-4-20250514")
    anthropic_api_key: str = os.getenv("ANTHROPIC_API_KEY", "")
    merge_radius_m: float = float(os.getenv("MERGE_RADIUS_M", "50"))
    storage_provider: str = os.getenv("STORAGE_PROVIDER", "local")
    otp_provider: str = _resolve_otp_provider()
    otp_expiry_seconds: int = 300
    otp_resend_cooldown_seconds: int = 30
    otp_max_attempts: int = 5
    msg91_auth_key: str = os.getenv("MSG91_AUTH_KEY", "")
    msg91_template_id: str = os.getenv("MSG91_TEMPLATE_ID", "")
    msg91_sender_id: str = os.getenv("MSG91_SENDER_ID", "CIVCLN")
    twofactor_api_key: str = os.getenv("TWOFACTOR_API_KEY", "")
    twofactor_template_name: str = os.getenv("TWOFACTOR_TEMPLATE_NAME", "")
    twilio_account_sid: str = os.getenv("TWILIO_ACCOUNT_SID", "")
    twilio_auth_token: str = os.getenv("TWILIO_AUTH_TOKEN", "")
    twilio_from_number: str = os.getenv("TWILIO_FROM_NUMBER", "")
    admin_phone: str = validate_indian_phone(os.getenv("ADMIN_PHONE", "9473342939")) or "+919473342939"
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
    whatsapp_verify_token: str = os.getenv("WHATSAPP_VERIFY_TOKEN", "civic_lens_wa_verify")


settings = Settings()

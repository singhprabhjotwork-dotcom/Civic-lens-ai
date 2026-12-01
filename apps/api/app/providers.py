from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import secrets
from abc import ABC, abstractmethod
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from PIL import Image

from app.config import settings
from app.schemas import BeforeAfterVerdictOut, VisionAnalysisOut


def strip_exif_and_validate(raw_bytes: bytes, mime_type: str) -> bytes:
    """Validate max 8MB image bytes and re-encode via Pillow to strip EXIF metadata."""
    if len(raw_bytes) > 8 * 1024 * 1024:
        raise ValueError("Uploaded image exceeds 8MB limit.")
    if mime_type not in ("image/jpeg", "image/png", "image/webp"):
        raise ValueError("Unsupported image format. Use JPEG, PNG, or WebP.")
    img = Image.open(io.BytesIO(raw_bytes))
    out = io.BytesIO()
    fmt = "PNG" if mime_type == "image/png" else "JPEG"
    if fmt == "JPEG" and img.mode in ("RGBA", "P"):
        img = img.convert("RGB")
    img.save(out, format=fmt)
    return out.getvalue()


class StorageProvider(ABC):
    @abstractmethod
    def save_photo(self, base64_data: str, mime_type: str, prefix: str) -> str:
        """Persist sanitized photo and return access URL."""


class LocalDiskStorageProvider(StorageProvider):
    def __init__(self, upload_dir: str) -> None:
        self.upload_dir = Path(upload_dir)
        self.upload_dir.mkdir(parents=True, exist_ok=True)

    def save_photo(self, base64_data: str, mime_type: str, prefix: str) -> str:
        clean_b64 = base64_data.split(",")[-1]
        raw = base64.b64decode(clean_b64)
        sanitized = strip_exif_and_validate(raw, mime_type)
        ext = "png" if mime_type == "image/png" else "jpg"
        filename = f"{prefix}_{int(datetime.now(timezone.utc).timestamp())}_{secrets.token_hex(4)}.{ext}"
        target = self.upload_dir / filename
        target.write_bytes(sanitized)
        return f"/uploads/{filename}"


class S3StorageProvider(StorageProvider):
    def __init__(self, bucket: str) -> None:
        import boto3  # optional pilot dependency

        self.bucket = bucket
        self.client = boto3.client("s3")

    def save_photo(self, base64_data: str, mime_type: str, prefix: str) -> str:
        clean_b64 = base64_data.split(",")[-1]
        raw = base64.b64decode(clean_b64)
        sanitized = strip_exif_and_validate(raw, mime_type)
        ext = "png" if mime_type == "image/png" else "jpg"
        key = f"tickets/{prefix}_{secrets.token_hex(6)}.{ext}"
        self.client.put_object(Bucket=self.bucket, Key=key, Body=sanitized, ContentType=mime_type)
        return str(
            self.client.generate_presigned_url(
                "get_object", Params={"Bucket": self.bucket, "Key": key}, ExpiresIn=86400
            )
        )


def get_storage_provider() -> StorageProvider:
    if settings.storage_provider == "s3" and settings.s3_bucket:
        return S3StorageProvider(settings.s3_bucket)
    return LocalDiskStorageProvider(settings.upload_dir)


class OtpDeliveryError(RuntimeError):
    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


class OtpProvider(ABC):
    @abstractmethod
    def send_otp(self, phone: str, code: str) -> None:
        """Deliver OTP via real SMS gateway."""


class UnconfiguredOtpProvider(OtpProvider):
    def send_otp(self, phone: str, code: str) -> None:
        raise OtpDeliveryError(
            "SMS OTP gateway is not configured on the server yet. Set OTP_PROVIDER and SMS credentials (MSG91, 2Factor, or Twilio).",
            status_code=503,
        )


class Msg91OtpProvider(OtpProvider):
    def send_otp(self, phone: str, code: str) -> Optional[str]:
        if not (settings.msg91_auth_key and settings.msg91_template_id):
            raise OtpDeliveryError(
                "MSG91 selected, but MSG91_AUTH_KEY or MSG91_TEMPLATE_ID is missing.",
                status_code=503,
            )
        import httpx

        mobile = phone.lstrip("+")
        try:
            resp = httpx.post(
                "https://control.msg91.com/api/v5/otp",
                headers={"authkey": settings.msg91_auth_key, "Content-Type": "application/json"},
                json={
                    "template_id": settings.msg91_template_id,
                    "mobile": mobile,
                    "otp": code,
                    "otp_expiry": 5,
                    **({"sender": settings.msg91_sender_id} if settings.msg91_sender_id else {}),
                },
                timeout=10.0,
            )
            data = resp.json() if resp.content else {}
            if resp.status_code >= 400 or data.get("type") == "error":
                raise OtpDeliveryError(
                    f"MSG91 SMS dispatch failed: {data.get('message') or f'HTTP {resp.status_code}'}",
                    status_code=502,
                )
        except OtpDeliveryError:
            raise
        except Exception as exc:
            raise OtpDeliveryError(f"MSG91 gateway unreachable: {exc}", status_code=502) from exc
        return None


class TwoFactorOtpProvider(OtpProvider):
    def send_otp(self, phone: str, code: str) -> Optional[str]:
        if not settings.twofactor_api_key:
            raise OtpDeliveryError(
                "2Factor selected, but TWOFACTOR_API_KEY is missing.",
                status_code=503,
            )
        import httpx

        tpl = f"/{settings.twofactor_template_name}" if settings.twofactor_template_name else ""
        url = f"https://2factor.in/API/V1/{settings.twofactor_api_key}/SMS/{phone}/{code}{tpl}"
        try:
            resp = httpx.get(url, timeout=10.0)
            try:
                data = resp.json() if resp.content else {}
            except Exception:
                data = {}
            if resp.status_code >= 400 or data.get("Status") != "Success":
                raise OtpDeliveryError(
                    f"2Factor SMS dispatch failed: {data.get('Details') or f'HTTP {resp.status_code}'}",
                    status_code=502,
                )
        except OtpDeliveryError:
            raise
        except httpx.TimeoutException as exc:
            raise OtpDeliveryError("2Factor SMS gateway request timed out.", status_code=502) from exc
        except Exception as exc:
            raise OtpDeliveryError(f"2Factor gateway unreachable: {exc}", status_code=502) from exc
        return None


class TwilioOtpProvider(OtpProvider):
    def send_otp(self, phone: str, code: str) -> Optional[str]:
        sid = settings.twilio_account_sid
        token = settings.twilio_auth_token
        sender = settings.twilio_from_number
        if not (sid and token and sender):
            raise OtpDeliveryError(
                "Twilio selected, but TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, or TWILIO_FROM_NUMBER is missing.",
                status_code=503,
            )
        import httpx

        try:
            resp = httpx.post(
                f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json",
                auth=(sid, token),
                data={
                    "To": phone,
                    "From": sender,
                    "Body": f"Your Civic Lens AI verification code is {code}. Valid for 5 minutes.",
                },
                timeout=10.0,
            )
            if resp.status_code >= 400:
                raise OtpDeliveryError(f"Twilio SMS dispatch failed: HTTP {resp.status_code}", status_code=502)
        except OtpDeliveryError:
            raise
        except Exception as exc:
            raise OtpDeliveryError(f"Twilio gateway unreachable: {exc}", status_code=502) from exc
        return None


def get_otp_provider() -> OtpProvider:
    if settings.otp_provider == "msg91":
        return Msg91OtpProvider()
    if settings.otp_provider == "2factor":
        return TwoFactorOtpProvider()
    if settings.otp_provider == "twilio":
        return TwilioOtpProvider()
    return UnconfiguredOtpProvider()


class NotifyProvider(ABC):
    @abstractmethod
    def send(self, phone: str, title: str, message: str) -> None:
        """Dispatch status notification."""


class ConsoleNotifyProvider(NotifyProvider):
    def send(self, phone: str, title: str, message: str) -> None:
        print(f"[NOTIFY-CONSOLE] To {phone} | {title}: {message}")


def get_notify_provider() -> NotifyProvider:
    return ConsoleNotifyProvider()


def hash_otp(phone: str, code: str) -> str:
    return hashlib.sha256(f"{phone}:{code}:{settings.jwt_secret}".encode()).hexdigest()


def analyze_civic_photo_with_claude(
    image_b64: str, mime_type: str, address: str, notes: str
) -> VisionAnalysisOut:
    """Analyze street photo via Anthropic Claude SDK with Pydantic validation & 1 retry on bad JSON."""
    if not settings.anthropic_api_key:
        return VisionAnalysisOut(
            issue_type="other",
            severity=3,
            confidence=0,
            short_description=notes or "Manual category selection required.",
            reason="Vision API key not configured; degraded gracefully to manual selection.",
            complaint_draft=(
                f"To: Ward 7 Municipal Dispatch\n"
                f"Location: {address}\n"
                f"Issue: {notes or 'Street infrastructure defect'}\n"
                f"Action Requested: Inspect and repair within SLA."
            ),
            sensitive_site_visible=False,
            retake_required=False,
            degraded=True,
        )

    import anthropic

    client = anthropic.Anthropic(api_key=settings.anthropic_api_key)
    prompt = (
        "Analyze this civic infrastructure image and respond with strictly valid JSON matching:\n"
        '{"issue_type":"pothole|garbage|streetlight|water_leak|drain|other",'
        '"severity":1,"confidence":85,"short_description":"...","reason":"...",'
        '"complaint_draft":"4-line formal complaint","sensitive_site_visible":false}\n'
        f"Address: {address}\nNotes: {notes}"
    )
    clean_b64 = image_b64.split(",")[-1]

    for attempt in range(2):
        extra_hint = " Return ONLY raw JSON with no markdown fences." if attempt == 1 else ""
        msg = client.messages.create(
            model=settings.model,
            max_tokens=700,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "image",
                            "source": {
                                "type": "base64",
                                "media_type": mime_type,
                                "data": clean_b64,
                            },
                        },
                        {"type": "text", "text": prompt + extra_hint},
                    ],
                }
            ],
        )
        raw_text = "".join(
            getattr(block, "text", "") for block in msg.content if getattr(block, "type", "") == "text"
        ).strip()
        try:
            parsed: dict[str, Any] = json.loads(raw_text)
            validated = VisionAnalysisOut(**parsed)
            validated.retake_required = validated.confidence < 50
            return validated
        except Exception:
            continue

    return VisionAnalysisOut(
        issue_type="other",
        severity=3,
        confidence=40,
        short_description=notes or "Unable to parse automated inspection.",
        reason="Vision response could not be validated; please verify manually.",
        complaint_draft=f"Location: {address}\nDetails: {notes}",
        sensitive_site_visible=False,
        retake_required=True,
        degraded=True,
    )


def compare_before_after_with_claude(
    before_b64: str, after_b64: str, title: str, address: str
) -> BeforeAfterVerdictOut:
    """Compare before and after repair photos via Claude vision with 1 JSON retry."""
    if not settings.anthropic_api_key:
        return BeforeAfterVerdictOut(
            same_place=True,
            is_repaired=True,
            confidence=0,
            reason="Manual citizen inspection required (no AI key configured).",
            degraded=True,
        )

    import anthropic

    client = anthropic.Anthropic(api_key=settings.anthropic_api_key)
    prompt = (
        f"Compare BEFORE (image 1) and AFTER (image 2) for '{title}' at {address}. "
        'Return strictly JSON: {"same_place":true,"is_repaired":true,"confidence":90,"reason":"..."}'
    )
    for _ in range(2):
        msg = client.messages.create(
            model=settings.model,
            max_tokens=500,
            messages=[
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "image",
                            "source": {
                                "type": "base64",
                                "media_type": "image/jpeg",
                                "data": before_b64.split(",")[-1],
                            },
                        },
                        {
                            "type": "image",
                            "source": {
                                "type": "base64",
                                "media_type": "image/jpeg",
                                "data": after_b64.split(",")[-1],
                            },
                        },
                        {"type": "text", "text": prompt},
                    ],
                }
            ],
        )
        raw_text = "".join(
            getattr(block, "text", "") for block in msg.content if getattr(block, "type", "") == "text"
        ).strip()
        try:
            parsed = json.loads(raw_text)
            return BeforeAfterVerdictOut(**parsed)
        except Exception:
            continue

    return BeforeAfterVerdictOut(
        same_place=True,
        is_repaired=False,
        confidence=0,
        reason="Automated comparison inconclusive; citizen confirmation required.",
        degraded=True,
    )

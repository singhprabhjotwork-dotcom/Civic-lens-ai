from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field

IssueTypeLiteral = Literal[
    "pothole", "garbage", "streetlight", "water_leak", "drain", "other"
]
LifecycleLiteral = Literal[
    "submitted", "assigned", "in_progress", "fixed", "citizen_verified", "reopened"
]


class VisionAnalysisOut(BaseModel):
    issue_type: IssueTypeLiteral
    severity: int = Field(ge=1, le=5)
    confidence: int = Field(ge=0, le=100)
    short_description: str
    reason: str
    complaint_draft: str
    sensitive_site_visible: bool = False
    retake_required: bool = False
    degraded: bool = False


class BeforeAfterVerdictOut(BaseModel):
    same_place: bool
    is_repaired: bool
    confidence: int = Field(ge=0, le=100)
    reason: str
    degraded: bool = False


class CreateTicketIn(BaseModel):
    issue_type: IssueTypeLiteral
    title: str = Field(min_length=3, max_length=160)
    short_description: str = Field(min_length=3, max_length=500)
    complaint_draft: str = ""
    ai_reason: str = ""
    severity: int = Field(ge=1, le=5)
    confidence: int = Field(ge=0, le=100, default=85)
    sensitive_site_visible: bool = False
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    address: str = Field(min_length=2, max_length=200)
    photo_base64: Optional[str] = None
    mime_type: Optional[str] = "image/jpeg"
    existing_photo_url: Optional[str] = None


class VerifyDecisionIn(BaseModel):
    decision: Literal["confirm", "reopen"]
    note: Optional[str] = None


class RequestOtpIn(BaseModel):
    phone: str = Field(min_length=7, max_length=20)
    loginPortal: Optional[Literal["citizen", "officer", "senior_officer", "admin"]] = None


class VerifyOtpIn(BaseModel):
    phone: str = Field(min_length=7, max_length=20)
    code: str = Field(pattern=r"^\d{6}$")
    name: Optional[str] = Field(default=None, max_length=80)
    loginPortal: Optional[Literal["citizen", "officer", "senior_officer", "admin"]] = None

from __future__ import annotations

import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import jwt
from fastapi import Cookie, Depends, FastAPI, HTTPException, Query, Response, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import SLA_ROUTING_TABLE, VALID_TRANSITIONS, settings, validate_indian_phone
from app.database import get_db, init_db
from app.models import Department, Notification, OtpCode, Photo, StatusEvent, Ticket, TicketReport, User
from app.providers import (
    OtpDeliveryError,
    analyze_civic_photo_with_claude,
    compare_before_after_with_claude,
    get_notify_provider,
    get_otp_provider,
    get_storage_provider,
    hash_otp,
)
from app.schemas import CreateTicketIn, RequestOtpIn, VerifyDecisionIn, VerifyOtpIn
from app.scoring import compute_priority_score, haversine_meters
from app.seed import seed_database
from app.tasks import run_escalation_sweep_sync

app = FastAPI(title="Civic Lens AI API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup() -> None:
    init_db()
    seed_database()


def get_current_user(
    cl_session: Optional[str] = Cookie(default=None),
    db: Session = Depends(get_db),
) -> Optional[User]:
    if not cl_session:
        return None
    try:
        payload = jwt.decode(cl_session, settings.jwt_secret, algorithms=["HS256"])
        user_id = str(payload.get("sub", ""))
        return db.get(User, user_id)
    except Exception:
        return None


def require_user(user: Optional[User] = Depends(get_current_user)) -> User:
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required.")
    return user


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "merge_radius_m": settings.merge_radius_m,
        "storage_provider": settings.storage_provider,
        "otp_provider": settings.otp_provider,
    }


@app.post("/api/auth/request-otp")
def request_otp(body: RequestOtpIn, db: Session = Depends(get_db)) -> dict[str, Any]:
    phone = validate_indian_phone(body.phone)
    if not phone:
        raise HTTPException(
            status_code=400,
            detail="Enter a valid 10-digit Indian mobile number with +91 country code.",
        )

    existing_user = db.scalars(select(User).where(User.phone == phone)).first()
    is_super_admin = phone == settings.admin_phone
    portal = body.loginPortal
    if portal == "admin" and not (is_super_admin or (existing_user and existing_user.role == "admin")):
        raise HTTPException(status_code=403, detail="This mobile number is not authorized for Administrator access.")
    if portal == "officer" and (existing_user is None or existing_user.role != "officer"):
        raise HTTPException(status_code=403, detail="This mobile number is not authorized as a Municipal Officer.")
    if portal == "senior_officer" and (existing_user is None or existing_user.role != "senior_officer"):
        raise HTTPException(status_code=403, detail="This mobile number is not authorized as a Senior Officer.")
    if portal == "citizen" and (is_super_admin or (existing_user is not None and existing_user.role != "citizen")):
        raise HTTPException(status_code=403, detail="Staff and Administrator accounts must sign in on their designated tab.")

    now = datetime.now(timezone.utc)
    latest = db.scalars(
        select(OtpCode)
        .where(OtpCode.phone == phone, OtpCode.consumed.is_(False))
        .order_by(OtpCode.created_at.desc())
    ).first()
    if latest is not None:
        created = latest.created_at if latest.created_at.tzinfo else latest.created_at.replace(tzinfo=timezone.utc)
        elapsed = (now - created).total_seconds()
        if elapsed < settings.otp_resend_cooldown_seconds:
            wait_s = max(1, int(settings.otp_resend_cooldown_seconds - elapsed))
            raise HTTPException(
                status_code=429,
                detail=f"Please wait {wait_s}s before requesting a new OTP.",
            )

    # Invalidate prior unconsumed OTPs
    for prev in db.scalars(select(OtpCode).where(OtpCode.phone == phone, OtpCode.consumed.is_(False))).all():
        prev.consumed = True

    code = f"{secrets.randbelow(900000) + 100000}"
    otp_row = OtpCode(
        id=f"otp-{secrets.token_hex(4)}",
        phone=phone,
        code_hash=hash_otp(phone, code),
        expires_at=now + timedelta(seconds=settings.otp_expiry_seconds),
        attempts=0,
        consumed=False,
        created_at=now,
    )
    db.add(otp_row)
    db.commit()

    try:
        get_otp_provider().send_otp(phone, code)
    except OtpDeliveryError as exc:
        otp_row.consumed = True
        db.commit()
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    return {
        "delivered": True,
        "expiresInSeconds": settings.otp_expiry_seconds,
        "cooldownSeconds": settings.otp_resend_cooldown_seconds,
    }


@app.post("/api/auth/verify-otp")
def verify_otp(body: VerifyOtpIn, response: Response, db: Session = Depends(get_db)) -> dict[str, Any]:
    phone = validate_indian_phone(body.phone)
    if not phone:
        raise HTTPException(status_code=400, detail="Valid +91 Indian mobile number is required.")

    otp_row = db.scalars(
        select(OtpCode)
        .where(OtpCode.phone == phone, OtpCode.consumed.is_(False))
        .order_by(OtpCode.created_at.desc())
    ).first()
    now = datetime.now(timezone.utc)
    if otp_row is None:
        raise HTTPException(status_code=400, detail="No active OTP found. Request a new code.")
    exp = otp_row.expires_at if otp_row.expires_at.tzinfo else otp_row.expires_at.replace(tzinfo=timezone.utc)
    if exp < now:
        otp_row.consumed = True
        db.commit()
        raise HTTPException(status_code=400, detail="OTP expired after 5 minutes.")
    if otp_row.attempts >= settings.otp_max_attempts:
        otp_row.consumed = True
        db.commit()
        raise HTTPException(status_code=429, detail="Maximum attempts exceeded. Request a new OTP.")
    if otp_row.code_hash != hash_otp(phone, body.code):
        otp_row.attempts += 1
        if otp_row.attempts >= settings.otp_max_attempts:
            otp_row.consumed = True
        db.commit()
        raise HTTPException(status_code=401, detail="Invalid OTP code.")

    otp_row.consumed = True
    is_super_admin = phone == settings.admin_phone
    raw_name = (body.name or "").strip()[:80]
    user = db.scalars(select(User).where(User.phone == phone)).first()
    portal = body.loginPortal
    if portal == "admin" and not (is_super_admin or (user is not None and user.role == "admin")):
        db.commit()
        raise HTTPException(status_code=403, detail="This mobile number is not authorized for Administrator access.")
    if portal == "officer" and (user is None or user.role != "officer"):
        db.commit()
        raise HTTPException(status_code=403, detail="This mobile number is not authorized as a Municipal Officer.")
    if portal == "senior_officer" and (user is None or user.role != "senior_officer"):
        db.commit()
        raise HTTPException(status_code=403, detail="This mobile number is not authorized as a Senior Officer.")
    if portal == "citizen" and (is_super_admin or (user is not None and user.role != "citizen")):
        db.commit()
        raise HTTPException(status_code=403, detail="Staff and Administrator accounts must sign in on their designated tab.")

    if user is None:
        assigned_role = "admin" if is_super_admin else "citizen"
        user = User(
            id=f"usr-{secrets.token_hex(4)}",
            phone=phone,
            name=raw_name if len(raw_name) >= 2 else ("Super Administrator" if is_super_admin else f"Citizen ({phone[-4:]})"),
            role=assigned_role,
        )
        db.add(user)
    else:
        if is_super_admin and user.role != "admin":
            user.role = "admin"
        if len(raw_name) >= 2 and (user.role == "citizen" or user.name in ("Super Administrator",)):
            user.name = raw_name
    db.commit()

    token = jwt.encode(
        {"sub": user.id, "exp": now + timedelta(days=7)},
        settings.jwt_secret,
        algorithm="HS256",
    )
    response.set_cookie(key="cl_session", value=token, httponly=True, samesite="lax", max_age=86400 * 7)
    return {
        "user": {
            "id": user.id,
            "phone": user.phone,
            "name": user.name,
            "role": user.role,
            "departmentId": user.department_id,
        }
    }


@app.post("/api/analyze-issue")
def analyze_issue(payload: dict[str, Any]) -> dict[str, Any]:
    res = analyze_civic_photo_with_claude(
        str(payload.get("imageBase64", "")),
        str(payload.get("mimeType", "image/jpeg")),
        str(payload.get("address", "Ward 7")),
        str(payload.get("notes", "")),
    )
    sla = SLA_ROUTING_TABLE[res.issue_type]
    return {
        **res.model_dump(),
        "department_id": sla.department_id,
        "department_name": sla.department_name,
        "sla_hours": sla.sla_hours,
    }


@app.get("/api/tickets")
def list_tickets(
    issue_type: Optional[str] = Query(default=None),
    status_filter: Optional[str] = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=50, ge=1, le=100),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    stmt = select(Ticket)
    if issue_type and issue_type != "all":
        stmt = stmt.where(Ticket.issue_type == issue_type)
    if status_filter and status_filter != "all":
        stmt = stmt.where(Ticket.status == status_filter)
    rows = db.scalars(stmt.order_by(Ticket.priority_score.desc(), Ticket.created_at.desc())).all()
    start = (page - 1) * limit
    items = rows[start : start + limit]
    return {
        "items": [
            {
                "id": t.id,
                "code": t.code,
                "issueType": t.issue_type,
                "title": t.title,
                "status": t.status,
                "severity": t.severity,
                "reportsCount": t.reports_count,
                "priorityScore": t.priority_score,
                "escalationLevel": t.escalation_level,
                "address": t.address,
                "lat": t.lat,
                "lng": t.lng,
            }
            for t in items
        ],
        "pagination": {"page": page, "limit": limit, "total": len(rows)},
    }


def create_or_merge_ticket(db: Session, user: User, body: CreateTicketIn) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    open_same_type = db.scalars(
        select(Ticket).where(
            Ticket.issue_type == body.issue_type,
            Ticket.status != "citizen_verified",
        )
    ).all()

    photo_url = body.existing_photo_url or "/src/assets/images/pothole_ar_scan_1796059174388.jpg"
    if body.photo_base64:
        photo_url = get_storage_provider().save_photo(
            body.photo_base64, body.mime_type or "image/jpeg", "before"
        )

    for existing in open_same_type:
        dist = haversine_meters(body.lat, body.lng, existing.lat, existing.lng)
        if dist <= settings.merge_radius_m:
            existing.reports_count += 1
            existing.severity = max(existing.severity, body.severity)
            existing.sensitive_site_visible = (
                existing.sensitive_site_visible or body.sensitive_site_visible
            )
            deadline = (
                existing.deadline_at
                if existing.deadline_at.tzinfo
                else existing.deadline_at.replace(tzinfo=timezone.utc)
            )
            is_overdue = existing.status not in ("fixed", "citizen_verified") and deadline < now
            existing.priority_score = compute_priority_score(
                existing.severity,
                existing.reports_count,
                existing.sensitive_site_visible,
                is_overdue,
            )
            existing.updated_at = now
            db.add(
                TicketReport(
                    id=f"rep-{secrets.token_hex(4)}",
                    ticket_id=existing.id,
                    reporter_id=user.id,
                    reporter_phone=user.phone,
                    note=body.short_description,
                    photo_url=photo_url,
                    lat=body.lat,
                    lng=body.lng,
                    created_at=now,
                )
            )
            db.add(
                Photo(
                    id=f"pho-{secrets.token_hex(4)}",
                    ticket_id=existing.id,
                    kind="merge",
                    url=photo_url,
                    uploaded_by=user.id,
                    created_at=now,
                )
            )
            db.commit()
            return {"merged": True, "distance_m": round(dist, 2), "ticket_id": existing.id, "code": existing.code}

    sla = SLA_ROUTING_TABLE[body.issue_type]
    code = f"CL-{8100 + secrets.randbelow(1899)}"
    t_id = f"tkt-{secrets.token_hex(4)}"
    priority = compute_priority_score(body.severity, 1, body.sensitive_site_visible, False)
    ticket = Ticket(
        id=t_id,
        code=code,
        ward="Ward 7 - Central Delhi",
        issue_type=body.issue_type,
        title=body.title,
        short_description=body.short_description,
        complaint_draft=body.complaint_draft or body.short_description,
        ai_reason=body.ai_reason or "Citizen report",
        severity=body.severity,
        confidence=body.confidence,
        sensitive_site_visible=body.sensitive_site_visible,
        status="submitted",
        department_id=sla.department_id,
        reporter_id=user.id,
        lat=body.lat,
        lng=body.lng,
        address=body.address,
        reports_count=1,
        priority_score=priority,
        before_photo_url=photo_url,
        deadline_at=now + timedelta(hours=sla.sla_hours),
        created_at=now,
        updated_at=now,
    )
    db.add(ticket)
    db.add(
        TicketReport(
            id=f"rep-{secrets.token_hex(4)}",
            ticket_id=t_id,
            reporter_id=user.id,
            reporter_phone=user.phone,
            note=body.short_description,
            photo_url=photo_url,
            lat=body.lat,
            lng=body.lng,
            created_at=now,
        )
    )
    db.commit()
    get_notify_provider().send(user.phone, f"Ticket {code}", f"Routed to {sla.department_name}.")
    return {"merged": False, "distance_m": None, "ticket_id": t_id, "code": code}


@app.post("/api/tickets", status_code=201)
def post_ticket(
    body: CreateTicketIn,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return create_or_merge_ticket(db, user, body)


@app.patch("/api/tickets/{ticket_id}/status")
def transition_status(
    ticket_id: str,
    payload: dict[str, str],
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    ticket = db.get(Ticket, ticket_id)
    if ticket is None:
        raise HTTPException(status_code=404, detail="Ticket not found.")
    next_status = payload.get("status", "")
    if next_status not in VALID_TRANSITIONS.get(ticket.status, ()):
        raise HTTPException(status_code=400, detail=f"Invalid transition {ticket.status} -> {next_status}")
    if next_status in ("citizen_verified", "reopened"):
        if ticket.reporter_id != user.id and user.role != "admin":
            raise HTTPException(status_code=403, detail="Only reporting citizen can verify or reopen.")
    elif user.role not in ("officer", "senior_officer", "admin"):
        raise HTTPException(status_code=403, detail="Officer role required.")

    now = datetime.now(timezone.utc)
    if next_status == "reopened":
        sla = SLA_ROUTING_TABLE[ticket.issue_type]
        ticket.deadline_at = now + timedelta(hours=sla.sla_hours)
        ticket.reopen_count += 1
        ticket.escalation_level = 0
        ticket.verified_at = None
    elif next_status == "citizen_verified":
        ticket.verified_at = now
    ticket.status = next_status
    ticket.updated_at = now
    db.commit()
    return {"id": ticket.id, "status": ticket.status}


@app.post("/api/tickets/{ticket_id}/after-photo")
def upload_after_photo(
    ticket_id: str,
    payload: dict[str, Any],
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    if user.role not in ("officer", "senior_officer", "admin"):
        raise HTTPException(status_code=403, detail="Officer role required.")
    ticket = db.get(Ticket, ticket_id)
    if ticket is None:
        raise HTTPException(status_code=404, detail="Ticket not found.")

    after_b64 = str(payload.get("photoBase64", ""))
    after_url = (
        get_storage_provider().save_photo(after_b64, str(payload.get("mimeType", "image/jpeg")), "after")
        if after_b64
        else "/src/assets/images/road_repair_after_1796059175063.jpg"
    )
    verdict = compare_before_after_with_claude(after_b64, after_b64, ticket.title, ticket.address)
    # Never auto-close on AI alone
    ticket.status = "fixed"
    ticket.after_photo_url = after_url
    ticket.ai_verify_same_place = verdict.same_place
    ticket.ai_verify_repaired = verdict.is_repaired
    ticket.ai_verify_confidence = verdict.confidence
    ticket.ai_verify_reason = verdict.reason
    ticket.updated_at = datetime.now(timezone.utc)
    db.commit()
    return {"id": ticket.id, "status": ticket.status, "verdict": verdict.model_dump()}


@app.post("/api/tickets/{ticket_id}/verify")
def verify_ticket(
    ticket_id: str,
    body: VerifyDecisionIn,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    next_status = "citizen_verified" if body.decision == "confirm" else "reopened"
    return transition_status(ticket_id, {"status": next_status}, user=user, db=db)


@app.post("/api/tickets/escalate-run")
def run_escalations(user: User = Depends(require_user)) -> dict[str, Any]:
    if user.role not in ("officer", "senior_officer", "admin"):
        raise HTTPException(status_code=403, detail="Officer role required.")
    codes = run_escalation_sweep_sync()
    return {"escalated_count": len(codes), "escalated_codes": codes}


@app.get("/api/scoreboard")
def scoreboard(db: Session = Depends(get_db)) -> dict[str, Any]:
    depts = db.scalars(select(Department)).all()
    all_tickets = db.scalars(select(Ticket)).all()
    rows = []
    for d in depts:
        dt = [t for t in all_tickets if t.department_id == d.id]
        total = len(dt) or 1
        verified = [t for t in dt if t.status == "citizen_verified"]
        rows.append(
            {
                "department_id": d.id,
                "department_name": d.name,
                "verified_fix_rate": round(len(verified) / total * 100, 1),
                "reopen_rate": round(len([t for t in dt if t.reopen_count > 0]) / total * 100, 1),
            }
        )
    return {"departments": rows}


@app.post("/api/webhook/whatsapp")
def whatsapp_webhook(payload: dict[str, Any], db: Session = Depends(get_db)) -> dict[str, Any]:
    phone = str(payload.get("from", "+919811099999"))
    user = db.scalars(select(User).where(User.phone == phone)).first()
    if user is None:
        user = User(id=f"usr-wa-{secrets.token_hex(3)}", phone=phone, name=f"WhatsApp {phone[-4:]}", role="citizen")
        db.add(user)
        db.commit()
    loc = payload.get("location", {})
    body = CreateTicketIn(
        issue_type="pothole",
        title="WhatsApp Street Report",
        short_description=str(payload.get("caption", "Reported via WhatsApp")),
        severity=4,
        lat=float(loc.get("latitude", 28.6315)),
        lng=float(loc.get("longitude", 77.2167)),
        address=str(loc.get("address", "Ward 7 Shared Pin")),
    )
    res = create_or_merge_ticket(db, user, body)
    return {"ticket_id": res["code"], "reply": f"Civic Lens AI received {res['code']}."}

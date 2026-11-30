from __future__ import annotations

import hashlib
import secrets
from datetime import datetime, timedelta, timezone

from celery import Celery
from celery.schedules import crontab
from sqlalchemy import select

from app.config import settings
from app.database import SessionLocal
from app.models import Notification, StatusEvent, Ticket
from app.providers import get_notify_provider
from app.scoring import compute_priority_score

celery_app = Celery("civic_lens", broker=settings.redis_url, backend=settings.redis_url)

celery_app.conf.beat_schedule = {
    "escalate-overdue-every-5-minutes": {
        "task": "app.tasks.escalate_overdue_tickets",
        "schedule": 300.0,
    },
    "deadline-warning-reminders-every-30-minutes": {
        "task": "app.tasks.send_deadline_warning_reminders",
        "schedule": 1800.0,
    },
    "nightly-scoreboard-snapshot": {
        "task": "app.tasks.nightly_scoreboard_snapshot",
        "schedule": crontab(hour=2, minute=0),
    },
}


def run_escalation_sweep_sync() -> list[str]:
    now = datetime.now(timezone.utc)
    escalated_codes: list[str] = []
    notifier = get_notify_provider()

    with SessionLocal() as db:
        rows = db.scalars(
            select(Ticket).where(
                Ticket.status.notin_(["fixed", "citizen_verified"]),
                Ticket.escalation_level < 3,
            )
        ).all()

        for ticket in rows:
            deadline = ticket.deadline_at
            if deadline.tzinfo is None:
                deadline = deadline.replace(tzinfo=timezone.utc)
            if deadline >= now:
                continue

            prev_level = ticket.escalation_level
            next_level = min(3, prev_level + 1)
            ticket.escalation_level = next_level
            ticket.priority_score = compute_priority_score(
                ticket.severity,
                ticket.reports_count,
                ticket.sensitive_site_visible,
                True,
            )
            ticket.updated_at = now

            audit_hash = (
                "0x"
                + hashlib.sha256(
                    f"{ticket.id}:esc:{next_level}:{now.isoformat()}".encode()
                ).hexdigest()[:12]
            )
            db.add(
                StatusEvent(
                    id=f"evt-{secrets.token_hex(4)}",
                    ticket_id=ticket.id,
                    from_status=ticket.status,
                    to_status=ticket.status,
                    actor_id="system-escalation",
                    actor_label="Escalation Scheduler",
                    note=f"Overdue SLA escalation Level {prev_level} -> Level {next_level}.",
                    audit_hash=audit_hash,
                    created_at=now,
                )
            )
            db.add(
                Notification(
                    id=f"ntf-{secrets.token_hex(4)}",
                    user_id=ticket.assigned_officer_id or ticket.reporter_id,
                    ticket_id=ticket.id,
                    channel=settings.notify_provider,
                    title=f"Escalation L{next_level}: {ticket.code}",
                    message=f"{ticket.title} at {ticket.address} escalated to Level {next_level}.",
                    is_read=False,
                    created_at=now,
                )
            )
            notifier.send(
                "officer-dispatch",
                f"Escalation L{next_level}: {ticket.code}",
                f"{ticket.address} SLA overdue.",
            )
            escalated_codes.append(ticket.code)

        db.commit()
    return escalated_codes


@celery_app.task(name="app.tasks.escalate_overdue_tickets")
def escalate_overdue_tickets() -> list[str]:
    return run_escalation_sweep_sync()


@celery_app.task(name="app.tasks.send_deadline_warning_reminders")
def send_deadline_warning_reminders() -> int:
    now = datetime.now(timezone.utc)
    soon = now + timedelta(hours=2)
    sent = 0
    notifier = get_notify_provider()
    with SessionLocal() as db:
        rows = db.scalars(
            select(Ticket).where(
                Ticket.status.notin_(["fixed", "citizen_verified"]),
                Ticket.deadline_at > now,
                Ticket.deadline_at <= soon,
            )
        ).all()
        for t in rows:
            notifier.send("officer", f"SLA Warning: {t.code}", f"{t.title} due within 2 hours.")
            sent += 1
    return sent


@celery_app.task(name="app.tasks.nightly_scoreboard_snapshot")
def nightly_scoreboard_snapshot() -> dict[str, int]:
    with SessionLocal() as db:
        total = len(db.scalars(select(Ticket)).all())
    return {"total_tickets_snapshotted": total}

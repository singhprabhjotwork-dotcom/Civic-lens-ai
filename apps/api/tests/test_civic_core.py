from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone

import pytest

os.environ["DATABASE_URL"] = "sqlite:///./test_civic_lens.db"

from app.config import VALID_TRANSITIONS  # noqa: E402
from app.database import SessionLocal, engine, init_db  # noqa: E402
from app.main import create_or_merge_ticket  # noqa: E402
from app.models import Base, Department, Ticket, User  # noqa: E402
from app.schemas import CreateTicketIn  # noqa: E402
from app.scoring import compute_priority_score, haversine_meters  # noqa: E402
from app.tasks import run_escalation_sweep_sync  # noqa: E402


@pytest.fixture(autouse=True)
def clean_db():
    Base.metadata.drop_all(bind=engine)
    init_db()
    with SessionLocal() as db:
        db.add(Department(id="dept-roads", name="Public Works & Roads", ward="Ward 7", sla_target_hours=12))
        db.add(User(id="usr-1", phone="+15550100402", name="Citizen 1", role="citizen"))
        db.add(User(id="usr-2", phone="+15550100403", name="Citizen 2", role="citizen"))
        db.commit()
    yield
    Base.metadata.drop_all(bind=engine)


def test_priority_score_formula() -> None:
    assert compute_priority_score(severity=5, reports_count=1, sensitive_site_visible=False, is_overdue=False) == 53
    assert compute_priority_score(severity=5, reports_count=5, sensitive_site_visible=True, is_overdue=False) == 80
    assert compute_priority_score(severity=4, reports_count=2, sensitive_site_visible=True, is_overdue=True) == 81


def test_merge_radius_within_50_meters() -> None:
    assert haversine_meters(40.7142, -74.0051, 40.71435, -74.0051) < 50.0
    assert haversine_meters(40.7142, -74.0051, 40.7160, -74.0051) > 150.0

    with SessionLocal() as db:
        u1 = db.get(User, "usr-1")
        u2 = db.get(User, "usr-2")
        assert u1 is not None and u2 is not None

        first = create_or_merge_ticket(
            db,
            u1,
            CreateTicketIn(
                issue_type="pothole",
                title="Deep pothole",
                short_description="Blocking lane",
                severity=4,
                lat=40.7142,
                lng=-74.0051,
                address="Oakridge Ave",
            ),
        )
        assert first["merged"] is False

        # ~18 meters away -> must merge
        second = create_or_merge_ticket(
            db,
            u2,
            CreateTicketIn(
                issue_type="pothole",
                title="Same pothole",
                short_description="Second report",
                severity=4,
                lat=40.71435,
                lng=-74.0051,
                address="Oakridge Ave",
            ),
        )
        assert second["merged"] is True
        assert second["ticket_id"] == first["ticket_id"]

        merged_ticket = db.get(Ticket, first["ticket_id"])
        assert merged_ticket is not None
        assert merged_ticket.reports_count == 2
        assert merged_ticket.priority_score == compute_priority_score(4, 2, False, False)


def test_lifecycle_transitions_and_escalation() -> None:
    assert "assigned" in VALID_TRANSITIONS["submitted"]
    assert "citizen_verified" in VALID_TRANSITIONS["fixed"]
    assert "reopened" in VALID_TRANSITIONS["fixed"]
    assert "submitted" not in VALID_TRANSITIONS["fixed"]

    with SessionLocal() as db:
        now = datetime.now(timezone.utc)
        db.add(
            Ticket(
                id="tkt-overdue",
                code="CL-9999",
                ward="Ward 7",
                issue_type="water_leak",
                title="Main leak",
                short_description="Gushing curb",
                complaint_draft="Fix leak",
                ai_reason="Leak",
                severity=5,
                confidence=95,
                sensitive_site_visible=True,
                status="assigned",
                department_id="dept-roads",
                reporter_id="usr-1",
                lat=40.712,
                lng=-74.002,
                address="Main St",
                reports_count=1,
                priority_score=68,
                escalation_level=0,
                before_photo_url="/uploads/x.jpg",
                deadline_at=now - timedelta(hours=2),
                created_at=now - timedelta(hours=6),
                updated_at=now,
            )
        )
        db.commit()

    escalated = run_escalation_sweep_sync()
    assert "CL-9999" in escalated
    with SessionLocal() as db:
        t = db.get(Ticket, "tkt-overdue")
        assert t is not None
        assert t.escalation_level == 1
        assert t.priority_score == compute_priority_score(5, 1, True, True)

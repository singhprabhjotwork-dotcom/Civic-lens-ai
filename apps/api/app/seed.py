from __future__ import annotations

import hashlib
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app.config import SLA_ROUTING_TABLE
from app.database import SessionLocal, init_db
from app.models import Department, StatusEvent, Ticket, TicketReport, User
from app.scoring import compute_priority_score


def seed_database() -> None:
    init_db()
    now = datetime.now(timezone.utc)

    with SessionLocal() as db:
        if db.scalars(select(Ticket)).first() is not None:
            return

        departments = [
            Department(id="dept-roads", name="Public Works & Roads", ward="Ward 7 - Central Delhi", sla_target_hours=12),
            Department(id="dept-sanitation", name="Sanitation & Solid Waste", ward="Ward 7 - Central Delhi", sla_target_hours=8),
            Department(id="dept-electrical", name="Street Lighting & Electrical", ward="Ward 7 - Central Delhi", sla_target_hours=6),
            Department(id="dept-water", name="Water & Drainage Authority", ward="Ward 7 - Central Delhi", sla_target_hours=4),
        ]
        db.add_all(departments)

        users = [
            User(id="usr-cit-1", phone="+919811010402", name="Aarav Sharma (Citizen #402)", role="citizen"),
            User(id="usr-cit-2", phone="+919811010814", name="Ananya Verma (Citizen #814)", role="citizen"),
            User(id="usr-off-1", phone="+919811020001", name="Officer Rajesh Kumar", role="officer", department_id="dept-roads"),
            User(id="usr-off-2", phone="+919811020002", name="Officer Vikram Patel", role="officer", department_id="dept-electrical"),
            User(id="usr-off-3", phone="+919811020003", name="Officer Priya Nair", role="officer", department_id="dept-water"),
            User(id="usr-sen-1", phone="+919811030001", name="Senior Officer Meera Deshmukh", role="senior_officer"),
            User(id="usr-adm-1", phone="+919811090001", name="Commissioner Siddharth Rao", role="admin"),
        ]
        db.add_all(users)
        db.flush()

        specs = [
            ("CL-9481", "pothole", "Pothole & Base Fracture", "Janpath Marg & Outer Circle", 28.6315, 77.2167, 5, True, "fixed", 5, 4, False),
            ("TK-8021", "drain", "Storm Drain Backflow", "Barakhamba Road & Metro Gate 2", 28.6304, 77.2241, 4, False, "in_progress", 2, 2, False),
            ("TK-7980", "streetlight", "Live Transformer Spark", "Baba Kharak Singh Marg Sub-Station", 28.6295, 77.2122, 5, True, "assigned", 4, 14, True),
            ("TK-7994", "garbage", "Illegal Commercial Dumping", "Minto Road Service Lane", 28.6348, 77.2238, 4, False, "in_progress", 3, 10, True),
            ("TK-7965", "water_leak", "Pressurized Main Break", "Sansad Marg & Patel Chowk", 28.6238, 77.2139, 5, True, "reopened", 2, 18, True),
        ]

        issue_cycle = ["pothole", "garbage", "streetlight", "water_leak", "drain", "other"]
        status_cycle = ["submitted", "assigned", "in_progress", "fixed", "citizen_verified"]

        for idx in range(25):
            if idx < len(specs):
                code, itype, title, addr, lat, lng, sev, sens, st, rep_cnt, age_h, overdue = specs[idx]
            else:
                itype = issue_cycle[idx % len(issue_cycle)]
                st = status_cycle[idx % len(status_cycle)]
                code = f"TK-{7900 + idx}"
                title = f"Ward 7 {itype.replace('_', ' ').title()} #{idx}"
                addr = f"{100 + idx * 14} Connaught Circus Sector {idx}"
                lat = 28.6260 + (idx % 6) * 0.0018
                lng = 77.2050 + (idx % 5) * 0.0022
                sev = (idx % 5) + 1
                sens = idx % 4 == 0
                rep_cnt = (idx % 3) + 1
                age_h = 4 + idx * 2
                overdue = idx % 5 == 0 and st not in ("fixed", "citizen_verified")

            sla = SLA_ROUTING_TABLE[itype]
            created_at = now - timedelta(hours=age_h)
            deadline_at = (
                now - timedelta(hours=3)
                if overdue
                else created_at + timedelta(hours=sla.sla_target_hours if hasattr(sla, "sla_target_hours") else sla.sla_hours)
            )
            prio = compute_priority_score(sev, rep_cnt, sens, overdue)
            t_id = f"tkt-{code.lower()}"
            verified_at = created_at + timedelta(hours=3) if st == "citizen_verified" else None

            db.add(
                Ticket(
                    id=t_id,
                    code=code,
                    ward="Ward 7 - Central Delhi",
                    issue_type=itype,
                    title=title,
                    short_description=f"Field report for {title} at {addr}.",
                    complaint_draft=f"To: {sla.department_name}\nLocation: {addr}\nIssue: {title}\nAction: Inspect & restore.",
                    ai_reason="Structured street hazard inspection.",
                    severity=sev,
                    confidence=92,
                    sensitive_site_visible=sens,
                    status=st,
                    department_id=sla.department_id,
                    assigned_officer_id="usr-off-1" if st != "submitted" else None,
                    reporter_id="usr-cit-1" if idx % 2 == 0 else "usr-cit-2",
                    lat=lat,
                    lng=lng,
                    address=addr,
                    reports_count=rep_cnt,
                    priority_score=prio,
                    escalation_level=2 if overdue else 0,
                    reopen_count=1 if st == "reopened" else 0,
                    before_photo_url="/src/assets/images/pothole_ar_scan_1796059174388.jpg",
                    after_photo_url="/src/assets/images/road_repair_after_1796059175063.jpg" if st in ("fixed", "citizen_verified") else None,
                    deadline_at=deadline_at,
                    created_at=created_at,
                    updated_at=now,
                    verified_at=verified_at,
                )
            )
            db.add(
                TicketReport(
                    id=f"rep-{code.lower()}",
                    ticket_id=t_id,
                    reporter_id="usr-cit-1",
                    reporter_phone="+919811010402",
                    note=f"Initial report for {code}",
                    photo_url="/src/assets/images/pothole_ar_scan_1796059174388.jpg",
                    lat=lat,
                    lng=lng,
                    created_at=created_at,
                )
            )
            db.add(
                StatusEvent(
                    id=f"evt-{code.lower()}",
                    ticket_id=t_id,
                    from_status=None,
                    to_status=st,
                    actor_id="usr-cit-1",
                    actor_label="Aarav Sharma",
                    note=f"Seeded event for {code}.",
                    audit_hash="0x" + hashlib.sha256(code.encode()).hexdigest()[:12],
                    created_at=created_at,
                )
            )

        db.commit()


if __name__ == "__main__":
    seed_database()
    print("Seeded Ward 7 database with 4 departments, 7 users, and 25 tickets.")

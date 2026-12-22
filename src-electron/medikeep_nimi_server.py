"""Managed real upstream MediKeep FastAPI + SQLite/Alembic ASGI server launcher for Nimi Desktop.

Starts real upstream `app.main:app` served by `uvicorn.Server` bound strictly to
127.0.0.1 with:
  1. SQLite schema initialization + real Alembic revision stamping (`alembic_version`).
  2. Per-process host secret (`X-Nimi-Host-Key`) enforcement on all HTTP/WebSocket scopes.
  3. Offline privacy guard on `/api/v1/system/releases` (zero background external network calls).
  4. Privacy-safe live SQLite read endpoints under `/_nimi_api/*` for the on-device
     Health Records Copilot and cross-app `integration.provide`.
  5. Non-intrusive Nimi overlay asset injection on `200 text/html` SPA shell responses.
  6. Clean stdin-EOF / SIGTERM shutdown (zero orphan Python processes).
"""

from __future__ import annotations

import argparse
import hmac
import json
import os
import posixpath
import signal
import sqlite3
import sys
import threading
import time
from datetime import date, datetime, timezone
from http.cookies import SimpleCookie
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs

import jwt
import uvicorn
from alembic import command as alembic_command
from alembic.config import Config as AlembicConfig
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine, event as sa_event, inspect as sa_inspect
from sqlalchemy.pool import QueuePool


def _iso_or_none(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return str(value)


def _inject_nimi_overlay(html_bytes: bytes) -> bytes:
    try:
        text = html_bytes.decode("utf-8")
    except UnicodeDecodeError:
        return html_bytes
    if "/_nimi/nimi-overlay.js" in text:
        return html_bytes
    if "</head>" not in text or "</body>" not in text:
        return html_bytes
    text = text.replace(
        "</head>",
        '    <link rel="stylesheet" href="/_nimi/nimi-overlay.css" />\n  </head>',
        1,
    )
    text = text.replace(
        "</body>",
        '    <script type="module" src="/_nimi/nimi-overlay.js"></script>\n  </body>',
        1,
    )
    return text.encode("utf-8")


async def _send_json(send: Any, status_code: int, payload: dict[str, Any]) -> None:
    body = json.dumps(payload, ensure_ascii=False, default=str).encode("utf-8")
    await send(
        {
            "type": "http.response.start",
            "status": status_code,
            "headers": [
                (b"content-type", b"application/json; charset=utf-8"),
                (b"content-length", str(len(body)).encode("ascii")),
                (b"cache-control", b"no-store"),
                (b"x-content-type-options", b"nosniff"),
            ],
        }
    )
    await send({"type": "http.response.body", "body": body, "more_body": False})


def _get_header(scope: dict[str, Any], name: bytes) -> str:
    target = name.lower()
    for raw_key, raw_val in scope.get("headers", ()):
        if raw_key.lower() == target:
            return raw_val.decode("latin-1")
    return ""


def _parse_int_param(params: dict[str, list[str]], key: str) -> tuple[int | None, str | None]:
    raw_list = params.get(key)
    if not raw_list:
        return None, None
    raw = raw_list[0].strip()
    if not raw:
        return None, None
    try:
        val = int(raw)
    except ValueError:
        return None, f"Invalid integer parameter '{key}'."
    if val <= 0:
        return None, f"Parameter '{key}' must be a positive integer."
    return val, None


def _build_alembic_config(project_root: Path, database_url: str) -> AlembicConfig:
    alembic_ini = project_root / "alembic" / "alembic.ini"
    if not alembic_ini.is_file():
        alembic_ini = project_root / "alembic.ini"
    cfg = AlembicConfig(str(alembic_ini))
    cfg.set_main_option("script_location", str(project_root / "alembic" / "migrations"))
    cfg.set_main_option("sqlalchemy.url", database_url.replace("%", "%%"))
    return cfg


def _sync_sqlite_with_alembic(project_root: Path, engine: Any, base_metadata: Any, database_url: str) -> tuple[bool, str | None]:
    """Ensure SQLite schema exists and is tracked by real Alembic revision metadata."""
    try:
        base_metadata.create_all(bind=engine)
        alembic_cfg = _build_alembic_config(project_root, database_url)
        script = ScriptDirectory.from_config(alembic_cfg)
        head_rev = script.get_current_head()

        with engine.connect() as conn:
            current_heads = MigrationContext.configure(conn).get_current_heads()

        if not current_heads:
            alembic_command.stamp(alembic_cfg, "head")
            with engine.connect() as conn:
                current_heads = MigrationContext.configure(conn).get_current_heads()

        revision = current_heads[0] if current_heads else head_rev
        return True, revision
    except Exception as exc:
        print(f"[medikeep-nimi] SQLite Alembic initialization error: {exc}", file=sys.stderr, flush=True)
        return False, None


def _read_current_alembic_revision(engine: Any) -> str | None:
    try:
        with engine.connect() as conn:
            heads = MigrationContext.configure(conn).get_current_heads()
            return heads[0] if heads else None
    except Exception:
        return None


def _serialize_patient_clinical_snapshot(
    db: Any,
    patient_obj: Any,
    *,
    include_notes: bool = True,
) -> dict[str, Any]:
    from app.models.clinical import Allergy, Condition, Encounter, Immunization, Medication, Vitals
    from app.models.labs import LabResult, LabTestComponent

    pid = patient_obj.id
    meds = (
        db.query(Medication)
        .filter(Medication.patient_id == pid)
        .order_by(Medication.id.desc())
        .limit(60)
        .all()
    )
    conditions = (
        db.query(Condition)
        .filter(Condition.patient_id == pid)
        .order_by(Condition.id.desc())
        .limit(50)
        .all()
    )
    allergies = (
        db.query(Allergy)
        .filter(Allergy.patient_id == pid)
        .order_by(Allergy.id.desc())
        .limit(40)
        .all()
    )
    lab_results = (
        db.query(LabResult)
        .filter(LabResult.patient_id == pid)
        .order_by(LabResult.completed_date.desc(), LabResult.id.desc())
        .limit(30)
        .all()
    )
    vitals = (
        db.query(Vitals)
        .filter(Vitals.patient_id == pid)
        .order_by(Vitals.recorded_date.desc(), Vitals.id.desc())
        .limit(15)
        .all()
    )
    immunizations = (
        db.query(Immunization)
        .filter(Immunization.patient_id == pid)
        .order_by(Immunization.id.desc())
        .limit(30)
        .all()
    )
    encounters = (
        db.query(Encounter)
        .filter(Encounter.patient_id == pid)
        .order_by(Encounter.date.desc(), Encounter.id.desc())
        .limit(15)
        .all()
    )

    lab_ids = [lab.id for lab in lab_results]
    components_by_lab: dict[int, list[dict[str, Any]]] = {}
    if lab_ids:
        components = (
            db.query(LabTestComponent)
            .filter(LabTestComponent.lab_result_id.in_(lab_ids))
            .order_by(LabTestComponent.display_order.asc(), LabTestComponent.id.asc())
            .all()
        )
        for comp in components:
            components_by_lab.setdefault(comp.lab_result_id, []).append(
                {
                    "test_name": comp.test_name,
                    "abbreviation": comp.abbreviation,
                    "value": comp.value,
                    "unit": comp.unit,
                    "qualitative_value": comp.qualitative_value,
                    "textual_value": comp.textual_value,
                    "ref_range_min": comp.ref_range_min,
                    "ref_range_max": comp.ref_range_max,
                    "ref_range_text": comp.ref_range_text,
                    "status": comp.status,
                    "category": comp.category,
                }
            )

    display_name = f"{patient_obj.first_name or ''} {patient_obj.last_name or ''}".strip() or f"Patient #{pid}"

    active_meds = [
        m for m in meds if (m.status or "active").lower() in ("active", "on_hold")
    ]
    active_conditions = [
        c for c in conditions if (c.status or "active").lower() in ("active", "chronic", "recurrence", "relapse")
    ]

    return {
        "patient": {
            "id": pid,
            "display_name": display_name,
            "birth_date": _iso_or_none(patient_obj.birth_date),
            "gender": patient_obj.gender,
            "blood_type": patient_obj.blood_type,
        },
        "counts": {
            "medications": len(meds),
            "active_medications": len(active_meds),
            "conditions": len(conditions),
            "active_conditions": len(active_conditions),
            "allergies": len(allergies),
            "lab_results": len(lab_results),
            "vitals": len(vitals),
            "immunizations": len(immunizations),
            "encounters": len(encounters),
        },
        "medications": [
            {
                "id": m.id,
                "medication_name": m.medication_name,
                "alternative_name": m.alternative_name,
                "medication_type": m.medication_type,
                "dosage": m.dosage,
                "frequency": m.frequency,
                "route": m.route,
                "indication": m.indication,
                "status": m.status or "active",
                "effective_period_start": _iso_or_none(m.effective_period_start),
                "effective_period_end": _iso_or_none(m.effective_period_end),
                **({"notes": m.notes, "side_effects": m.side_effects} if include_notes else {}),
                "tags": list(m.tags or []),
            }
            for m in meds
        ],
        "conditions": [
            {
                "id": c.id,
                "condition_name": c.condition_name,
                "diagnosis": c.diagnosis,
                "status": c.status,
                "severity": c.severity,
                "onset_date": _iso_or_none(c.onset_date),
                "end_date": _iso_or_none(c.end_date),
                "icd10_code": c.icd10_code,
                **({"notes": c.notes} if include_notes else {}),
            }
            for c in conditions
        ],
        "allergies": [
            {
                "id": a.id,
                "allergen": a.allergen,
                "reaction": a.reaction,
                "severity": a.severity,
                "status": a.status,
                "onset_date": _iso_or_none(a.onset_date),
            }
            for a in allergies
        ],
        "lab_results": [
            {
                "id": lr.id,
                "test_name": lr.test_name,
                "test_code": lr.test_code,
                "test_category": lr.test_category,
                "status": lr.status,
                "labs_result": lr.labs_result,
                "ordered_date": _iso_or_none(lr.ordered_date),
                "completed_date": _iso_or_none(lr.completed_date),
                "value": lr.value,
                "unit": lr.unit,
                "ref_range_min": lr.ref_range_min,
                "ref_range_max": lr.ref_range_max,
                "ref_range_text": lr.ref_range_text,
                "components": components_by_lab.get(lr.id, []),
            }
            for lr in lab_results
        ],
        "vitals": [
            {
                "id": v.id,
                "recorded_date": _iso_or_none(v.recorded_date),
                "systolic_bp": v.systolic_bp,
                "diastolic_bp": v.diastolic_bp,
                "heart_rate": v.heart_rate,
                "temperature": v.temperature,
                "weight": v.weight,
                "oxygen_saturation": v.oxygen_saturation,
                "blood_glucose": v.blood_glucose,
                "a1c": v.a1c,
                "bmi": v.bmi,
            }
            for v in vitals
        ],
        "immunizations": [
            {
                "id": imm.id,
                "vaccine_name": getattr(imm, "vaccine_name", None),
                "date_administered": _iso_or_none(getattr(imm, "date_administered", None)),
                "dose_number": getattr(imm, "dose_number", None),
            }
            for imm in immunizations
        ],
        "encounters": [
            {
                "id": enc.id,
                "reason": enc.reason,
                "date": _iso_or_none(enc.date),
                "visit_type": enc.visit_type,
                "chief_complaint": enc.chief_complaint,
                "diagnosis": enc.diagnosis,
                "follow_up_instructions": enc.follow_up_instructions if include_notes else None,
            }
            for enc in encounters
        ],
    }


class NimiMediKeepMiddleware:
    """ASGI wrapper providing host-key auth, privacy-safe SQLite endpoints, and overlay injection."""

    def __init__(
        self,
        inner_app: Any,
        *,
        host_key: str,
        inject_overlay: bool,
        project_root: Path,
        database_path: str,
        static_dir: str,
    ) -> None:
        self.inner_app = inner_app
        self.host_key = host_key
        self.inject_overlay = inject_overlay
        self.project_root = project_root
        self.database_path = database_path
        self.static_dir = static_dir

    def _resolve_authenticated_user(self, scope: dict[str, Any], db: Any) -> tuple[Any | None, int, str]:
        from app.core.config import settings
        from app.core.utils.security import ACCESS_TOKEN_TYPE, decode_access_token
        from app.crud.user import user as user_crud

        token: str | None = None
        auth_header = _get_header(scope, b"authorization").strip()
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()

        if not token:
            cookie_header = _get_header(scope, b"cookie")
            if cookie_header:
                jar = SimpleCookie()
                try:
                    jar.load(cookie_header)
                    morsel = jar.get(settings.AUTH_COOKIE_NAME)
                    if morsel and morsel.value:
                        token = morsel.value.strip().strip('"')
                except Exception:
                    token = None

        if not token:
            return None, 401, "Authentication required."

        if len(token.split(".")) != 3:
            return None, 401, "Authentication failed."

        try:
            payload = decode_access_token(token)
            username = payload.get("sub")
            token_type = payload.get("typ")
            if (
                not isinstance(username, str)
                or not username.strip()
                or (token_type is not None and token_type != ACCESS_TOKEN_TYPE)
            ):
                return None, 401, "Authentication failed."
            db_user = user_crud.get_by_username(db, username=username)
            if db_user is None or not db_user.is_active:
                return None, 401, "Authentication failed."

            # Enforce session_version parity with app.api.deps._enforce_current_session
            raw_sv = payload.get("sv", 0)
            expected_sv = getattr(db_user, "session_version", 0)
            if isinstance(raw_sv, bool) or raw_sv != expected_sv:
                return None, 401, "Session has expired."

            # Enforce forced-password-change lock parity with app.api.deps.get_current_user
            if bool(getattr(db_user, "must_change_password", False)):
                return None, 403, "Password change required before accessing this resource."

            return db_user, 200, ""
        except jwt.PyJWTError:
            return None, 401, "Authentication failed."
        except Exception:
            return None, 401, "Authentication failed."

    async def _handle_nimi_api(self, scope: dict[str, Any], send: Any) -> None:
        from app.core.config import settings
        from app.core.database.database import SessionLocal, engine
        from app.models.clinical import Allergy, Condition, Medication
        from app.models.labs import LabResult
        from app.models.patient import Patient
        from app.services.patient_access import PatientAccessService

        path = scope.get("path", "")
        method = str(scope.get("method", "GET")).upper()
        params = parse_qs(scope.get("query_string", b"").decode("utf-8", errors="ignore"))

        if path == "/_nimi_api/health" and method == "GET":
            tables = sa_inspect(engine).get_table_names()
            alembic_rev = _read_current_alembic_revision(engine)
            await _send_json(
                send,
                200,
                {
                    "ok": True,
                    "app": settings.APP_NAME,
                    "version": settings.VERSION,
                    "python_version": f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
                    "sqlite_version": sqlite3.sqlite_version,
                    "alembic_revision": alembic_rev,
                    "database_path": self.database_path,
                    "static_dir": self.static_dir,
                    "tables_count": len(tables),
                },
            )
            return

        if path == "/_nimi_api/copilot/context" and method == "GET":
            requested_pid, pid_err = _parse_int_param(params, "patient_id")
            if pid_err:
                await _send_json(send, 400, {"error": pid_err})
                return

            db = SessionLocal()
            try:
                current_user, auth_status, auth_error = self._resolve_authenticated_user(scope, db)
                if current_user is None:
                    if auth_status == 403:
                        await _send_json(
                            send,
                            403,
                            {
                                "error": auth_error,
                                "authenticated": False,
                                "password_change_required": True,
                                "user_id": None,
                                "app_version": settings.VERSION,
                                "patients": [],
                                "active_patient_id": None,
                                "snapshot": None,
                            },
                        )
                        return
                    await _send_json(
                        send,
                        200,
                        {
                            "authenticated": False,
                            "user_id": None,
                            "app_version": settings.VERSION,
                            "patients": [],
                            "active_patient_id": None,
                            "snapshot": None,
                        },
                    )
                    return

                access_service = PatientAccessService(db)
                accessible = access_service.get_accessible_patients(current_user, permission="view")
                patients_list = [
                    {
                        "id": p.id,
                        "display_name": f"{p.first_name or ''} {p.last_name or ''}".strip() or f"Patient #{p.id}",
                        "is_self_record": bool(p.is_self_record),
                        "birth_date": _iso_or_none(p.birth_date),
                    }
                    for p in accessible
                ]

                selected_patient = None
                if requested_pid is not None:
                    selected_patient = next((p for p in accessible if p.id == requested_pid), None)
                    if selected_patient is None:
                        await _send_json(send, 404, {"error": "Requested patient is not accessible."})
                        return
                elif current_user.active_patient_id is not None:
                    selected_patient = next(
                        (p for p in accessible if p.id == current_user.active_patient_id),
                        None,
                    )
                if selected_patient is None and accessible:
                    selected_patient = accessible[0]

                snapshot = (
                    _serialize_patient_clinical_snapshot(db, selected_patient, include_notes=True)
                    if selected_patient is not None
                    else None
                )
                await _send_json(
                    send,
                    200,
                    {
                        "authenticated": True,
                        "user_id": current_user.id,
                        "app_version": settings.VERSION,
                        "active_patient_id": selected_patient.id if selected_patient else None,
                        "patients": patients_list,
                        "snapshot": snapshot,
                    },
                )
            finally:
                db.close()
            return

        if path == "/_nimi_api/integration/summary" and method == "GET":
            db = SessionLocal()
            try:
                current_user, auth_status, auth_error = self._resolve_authenticated_user(scope, db)
                if current_user is None:
                    await _send_json(send, auth_status, {"error": auth_error})
                    return

                requested_pid, pid_err = _parse_int_param(params, "patient_id")
                if pid_err:
                    await _send_json(send, 400, {"error": pid_err})
                    return

                access_service = PatientAccessService(db)
                if requested_pid is not None:
                    target_patient = db.query(Patient).filter(Patient.id == requested_pid).first()
                    if target_patient is None:
                        await _send_json(send, 404, {"error": "Patient not found."})
                        return
                    if not access_service.can_access_patient(current_user, target_patient, "view"):
                        await _send_json(send, 403, {"error": "Access denied to requested patient."})
                        return
                    patients = [target_patient]
                else:
                    patients = sorted(
                        access_service.get_accessible_patients(current_user, permission="view"),
                        key=lambda p: p.id,
                    )

                patient_summaries = []
                total_medications = 0
                total_active_medications = 0
                total_conditions = 0
                total_lab_results = 0
                total_allergies = 0

                for p in patients:
                    med_count = db.query(Medication).filter(Medication.patient_id == p.id).count()
                    active_med_count = (
                        db.query(Medication)
                        .filter(
                            Medication.patient_id == p.id,
                            Medication.status.in_(["active", "on_hold"]),
                        )
                        .count()
                    )
                    conds = (
                        db.query(Condition)
                        .filter(Condition.patient_id == p.id)
                        .order_by(Condition.id.desc())
                        .limit(20)
                        .all()
                    )
                    allergs = (
                        db.query(Allergy)
                        .filter(Allergy.patient_id == p.id)
                        .order_by(Allergy.id.desc())
                        .limit(20)
                        .all()
                    )
                    labs = (
                        db.query(LabResult)
                        .filter(LabResult.patient_id == p.id)
                        .order_by(LabResult.completed_date.desc(), LabResult.id.desc())
                        .limit(10)
                        .all()
                    )
                    lab_count = db.query(LabResult).filter(LabResult.patient_id == p.id).count()

                    total_medications += med_count
                    total_active_medications += active_med_count
                    total_conditions += len(conds)
                    total_lab_results += lab_count
                    total_allergies += len(allergs)

                    display_name = f"{p.first_name or ''} {p.last_name or ''}".strip() or f"Patient #{p.id}"
                    patient_summaries.append(
                        {
                            "patient_id": p.id,
                            "display_name": display_name,
                            "blood_type": p.blood_type,
                            "counts": {
                                "medications": med_count,
                                "active_medications": active_med_count,
                                "conditions": len(conds),
                                "allergies": len(allergs),
                                "lab_results": lab_count,
                            },
                            "active_conditions": [
                                {
                                    "diagnosis": c.diagnosis,
                                    "status": c.status,
                                    "severity": c.severity,
                                    "onset_date": _iso_or_none(c.onset_date),
                                }
                                for c in conds
                                if (c.status or "active").lower() in ("active", "chronic", "recurrence", "relapse")
                            ],
                            "allergies": [
                                {
                                    "allergen": a.allergen,
                                    "reaction": a.reaction,
                                    "severity": a.severity,
                                    "status": a.status,
                                }
                                for a in allergs
                            ],
                            "recent_lab_results": [
                                {
                                    "test_name": lr.test_name,
                                    "status": lr.status,
                                    "labs_result": lr.labs_result,
                                    "completed_date": _iso_or_none(lr.completed_date),
                                    "value": lr.value,
                                    "unit": lr.unit,
                                }
                                for lr in labs
                            ],
                        }
                    )

                await _send_json(
                    send,
                    200,
                    {
                        "app_version": settings.VERSION,
                        "patient_count": len(patient_summaries),
                        "totals": {
                            "medications": total_medications,
                            "active_medications": total_active_medications,
                            "conditions": total_conditions,
                            "allergies": total_allergies,
                            "lab_results": total_lab_results,
                        },
                        "patients": patient_summaries,
                    },
                )
            finally:
                db.close()
            return

        if path == "/_nimi_api/integration/medications" and method == "GET":
            db = SessionLocal()
            try:
                current_user, auth_status, auth_error = self._resolve_authenticated_user(scope, db)
                if current_user is None:
                    await _send_json(send, auth_status, {"error": auth_error})
                    return

                requested_pid, pid_err = _parse_int_param(params, "patient_id")
                if pid_err:
                    await _send_json(send, 400, {"error": pid_err})
                    return

                limit_val, limit_err = _parse_int_param(params, "limit")
                if limit_err:
                    await _send_json(send, 400, {"error": limit_err})
                    return
                effective_limit = min(limit_val or 50, 100)

                status_filter = (params.get("status", [""])[0] or "").strip().lower()
                allowed_statuses = {"", "active", "inactive", "on_hold", "completed", "cancelled", "stopped"}
                if status_filter not in allowed_statuses:
                    await _send_json(send, 400, {"error": "Unsupported medication status filter."})
                    return

                access_service = PatientAccessService(db)
                if requested_pid is not None:
                    target_patient = db.query(Patient).filter(Patient.id == requested_pid).first()
                    if target_patient is None:
                        await _send_json(send, 404, {"error": "Patient not found."})
                        return
                    if not access_service.can_access_patient(current_user, target_patient, "view"):
                        await _send_json(send, 403, {"error": "Access denied to requested patient."})
                        return
                    accessible_ids = [target_patient.id]
                else:
                    accessible = access_service.get_accessible_patients(current_user, permission="view")
                    accessible_ids = [p.id for p in accessible]

                if not accessible_ids:
                    await _send_json(send, 200, {"count": 0, "medications": []})
                    return

                query = (
                    db.query(Medication, Patient)
                    .join(Patient, Medication.patient_id == Patient.id)
                    .filter(Medication.patient_id.in_(accessible_ids))
                )
                if status_filter:
                    query = query.filter(Medication.status == status_filter)
                rows = query.order_by(Medication.id.desc()).limit(effective_limit).all()

                items = [
                    {
                        "id": med.id,
                        "patient_id": med.patient_id,
                        "patient_name": f"{pat.first_name or ''} {pat.last_name or ''}".strip() or f"Patient #{pat.id}",
                        "medication_name": med.medication_name,
                        "alternative_name": med.alternative_name,
                        "medication_type": med.medication_type,
                        "dosage": med.dosage,
                        "frequency": med.frequency,
                        "route": med.route,
                        "indication": med.indication,
                        "status": med.status or "active",
                        "effective_period_start": _iso_or_none(med.effective_period_start),
                        "effective_period_end": _iso_or_none(med.effective_period_end),
                        "tags": list(med.tags or []),
                    }
                    for med, pat in rows
                ]
                await _send_json(
                    send,
                    200,
                    {
                        "count": len(items),
                        "medications": items,
                    },
                )
            finally:
                db.close()
            return

        await _send_json(send, 404, {"error": "Not found"})

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        scope_type = scope.get("type")
        if scope_type == "lifespan":
            await self.inner_app(scope, receive, send)
            return

        if scope_type not in ("http", "websocket"):
            await self.inner_app(scope, receive, send)
            return

        provided_key = _get_header(scope, b"x-nimi-host-key")
        if not hmac.compare_digest(provided_key, self.host_key):
            if scope_type == "http":
                await _send_json(send, 403, {"error": "Forbidden: missing or invalid host key"})
            else:
                await send({"type": "websocket.close", "code": 4403})
            return

        if scope_type == "websocket":
            await self.inner_app(scope, receive, send)
            return

        path = scope.get("path", "")
        method = str(scope.get("method", "GET")).upper()

        # Keep MediKeep strictly offline: block background GitHub release polling.
        if path == "/api/v1/system/releases" and method == "GET":
            from app.core.config import settings

            await _send_json(
                send,
                200,
                {
                    "releases": [],
                    "current_version": settings.VERSION,
                    "latest_version": None,
                    "whats_new_popup_enabled": False,
                    "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                },
            )
            return

        normalized_path = posixpath.normpath(path) if path else "/"
        if path.startswith("/_nimi_api/") or normalized_path == "/_nimi_api" or normalized_path.startswith("/_nimi_api/"):
            await self._handle_nimi_api(scope, send)
            return

        should_inspect_html = (
            self.inject_overlay
            and method == "GET"
            and not path.startswith("/api/")
            and not path.startswith("/assets/")
            and not path.startswith("/locales/")
            and not path.startswith("/static/")
            and path != "/health"
        )
        if not should_inspect_html:
            await self.inner_app(scope, receive, send)
            return

        response_started = False
        buffered_html = False
        start_message: dict[str, Any] | None = None
        body_chunks: list[bytes] = []

        async def intercept_send(message: dict[str, Any]) -> None:
            nonlocal response_started, buffered_html, start_message
            msg_type = message.get("type")
            if msg_type == "http.response.start":
                status = int(message.get("status", 200))
                headers = list(message.get("headers", []))
                content_type = next(
                    (val.decode("latin-1").lower() for key, val in headers if key.lower() == b"content-type"),
                    "",
                )
                if status == 200 and content_type.startswith("text/html"):
                    buffered_html = True
                    start_message = {"type": "http.response.start", "status": status, "headers": headers}
                    return
                response_started = True
                await send(message)
                return

            if msg_type == "http.response.body":
                if buffered_html:
                    chunk = message.get("body", b"")
                    if chunk:
                        body_chunks.append(chunk)
                    if not message.get("more_body", False):
                        injected = _inject_nimi_overlay(b"".join(body_chunks))
                        headers = [
                            (k, v)
                            for k, v in (start_message["headers"] if start_message else [])
                            if k.lower() != b"content-length"
                        ]
                        headers.append((b"content-length", str(len(injected)).encode("ascii")))
                        await send(
                            {
                                "type": "http.response.start",
                                "status": start_message["status"] if start_message else 200,
                                "headers": headers,
                            }
                        )
                        await send({"type": "http.response.body", "body": injected, "more_body": False})
                    return

                await send(message)
                return

            await send(message)

        await self.inner_app(scope, receive, intercept_send)


def main() -> None:
    parser = argparse.ArgumentParser(description="Managed MediKeep FastAPI/Uvicorn server for Nimi.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--project-root", required=True)
    parser.add_argument("--database-path", required=True)
    parser.add_argument("--static-dir", required=True)
    args = parser.parse_args()

    if args.host not in ("127.0.0.1", "::1", "localhost"):
        print(f"Refusing to bind MediKeep to non-loopback host: {args.host}", file=sys.stderr, flush=True)
        sys.exit(2)

    host_key = os.environ.get("MEDIKEEP_NIMI_HOST_KEY", "")
    if not host_key:
        print("MEDIKEEP_NIMI_HOST_KEY is required", file=sys.stderr, flush=True)
        sys.exit(2)

    project_root = Path(args.project_root).resolve()
    if str(project_root) not in sys.path:
        sys.path.insert(0, str(project_root))

    inject_overlay = os.environ.get("MEDIKEEP_NIMI_INJECT_OVERLAY", "1") == "1"
    watch_stdin = os.environ.get("MEDIKEEP_WATCH_STDIN", "1") == "1"

    # Import upstream MediKeep DB layer & configure thread-safe file-based SQLite pooling
    # (upstream defaults to StaticPool which shares one sqlite3 connection across threads).
    import app.core.database as medikeep_db_pkg
    import app.core.database.database as medikeep_db
    from app.core.config import settings

    if settings.DATABASE_URL.startswith("sqlite") and ":memory:" not in settings.DATABASE_URL:
        medikeep_db.engine.dispose()
        safe_engine = create_engine(
            settings.DATABASE_URL,
            connect_args={"check_same_thread": False, "timeout": 30},
            poolclass=QueuePool,
            pool_size=10,
            max_overflow=20,
            pool_pre_ping=True,
            echo=False,
        )

        @sa_event.listens_for(safe_engine, "connect")
        def _set_sqlite_pragmas(dbapi_connection: Any, _connection_record: Any) -> None:
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.execute("PRAGMA busy_timeout=30000")
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.execute("PRAGMA synchronous=NORMAL")
            cursor.execute("PRAGMA temp_store=memory")
            cursor.close()

        medikeep_db.engine = safe_engine
        medikeep_db_pkg.engine = safe_engine
        medikeep_db.SessionLocal.configure(bind=safe_engine)

    import app.core.startup as medikeep_startup
    from app.main import app as medikeep_app

    def _nimi_sqlite_migrations() -> bool:
        if settings.DATABASE_URL.startswith("sqlite"):
            ok, _rev = _sync_sqlite_with_alembic(
                project_root,
                medikeep_db.engine,
                medikeep_db.Base.metadata,
                settings.DATABASE_URL,
            )
            return ok
        return _orig_migrations()

    _orig_migrations = medikeep_db.database_migrations
    medikeep_db.database_migrations = _nimi_sqlite_migrations
    medikeep_startup.database_migrations = _nimi_sqlite_migrations

    wrapped_app = NimiMediKeepMiddleware(
        medikeep_app,
        host_key=host_key,
        inject_overlay=inject_overlay,
        project_root=project_root,
        database_path=args.database_path,
        static_dir=args.static_dir,
    )

    config = uvicorn.Config(
        app=wrapped_app,
        host=args.host,
        port=args.port,
        reload=False,
        access_log=False,
        log_level=os.environ.get("LOG_LEVEL", "WARNING").lower(),
    )
    server = uvicorn.Server(config)

    shutdown_started = threading.Event()

    def request_shutdown(*_args: Any) -> None:
        if shutdown_started.is_set():
            return
        shutdown_started.set()
        server.should_exit = True

        def _hard_exit_fallback() -> None:
            time.sleep(2.5)
            try:
                medikeep_db.engine.dispose()
            except Exception:
                pass
            os._exit(0)

        threading.Thread(target=_hard_exit_fallback, daemon=True).start()

    signal.signal(signal.SIGINT, request_shutdown)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, request_shutdown)

    if watch_stdin:
        def _watch_parent_stdin() -> None:
            try:
                sys.stdin.read()
            except Exception:
                pass
            request_shutdown()

        threading.Thread(target=_watch_parent_stdin, daemon=True).start()

    try:
        server.run()
    finally:
        try:
            medikeep_db.engine.dispose()
        except Exception:
            pass


if __name__ == "__main__":
    main()

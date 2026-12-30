"""Integration, RBAC, task-queue lease/retry, hard-checks, and TTL tests (spec §14.1)."""
from __future__ import annotations

import io
from datetime import timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw
from sqlalchemy import select

from app.config import reset_settings_cache
from app.db import Base, get_engine, new_session, reset_engine
from app.main import app
from app.models import AuditLog, Department, Job, Task, User, utcnow
from app.pipeline.checks import run_hard_checks
from app.repositories.tasks import claim_next_task, enqueue_task, fail_task
from app.schemas import PageIR
from app.security import hash_password, make_signed_file_url
from app.services.retention import run_ttl_cleanup
from app.worker import run_once


def _make_sample_png() -> bytes:
    img = Image.new("RGB", (600, 850), (255, 255, 255))
    d = ImageDraw.Draw(img)
    d.text((40, 40), "DE KIEM TRA TOAN", fill=(0, 0, 0))
    d.rectangle([150, 620, 450, 780], outline=(0, 0, 0), width=2)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


@pytest.fixture()
def test_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    db_path = data_dir / "test.db"
    monkeypatch.setenv("DATA_DIR", str(data_dir))
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{db_path.as_posix()}")
    monkeypatch.setenv("AI_MOCK", "true")
    monkeypatch.setenv("APP_SECRET", "test-secret-for-pytest-only")
    monkeypatch.setenv("ADMIN_PASSWORD", "")

    reset_settings_cache()
    reset_engine()
    engine = get_engine()
    Base.metadata.create_all(engine)

    # Seed department + admin + teacher A + teacher B (same dept) + teacher C (other dept)
    db = new_session()
    try:
        dept_math = Department(name="Tổ Toán")
        dept_lit = Department(name="Tổ Văn")
        db.add_all([dept_math, dept_lit])
        db.flush()

        admin = User(username="admin", password_hash=hash_password("admin123"), full_name="Quản trị", role="admin")
        t_a = User(
            username="giaovien_a",
            password_hash=hash_password("pass1234"),
            full_name="Nguyễn Văn A",
            role="teacher",
            department_id=dept_math.id,
        )
        t_b = User(
            username="giaovien_b",
            password_hash=hash_password("pass1234"),
            full_name="Trần Thị B",
            role="teacher",
            department_id=dept_math.id,
        )
        t_c = User(
            username="giaovien_c",
            password_hash=hash_password("pass1234"),
            full_name="Lê Văn C",
            role="teacher",
            department_id=dept_lit.id,
        )
        db.add_all([admin, t_a, t_b, t_c])
        db.commit()
    finally:
        db.close()

    yield data_dir

    reset_engine()
    reset_settings_cache()


def _login(client: TestClient, username: str, password: str) -> None:
    r = client.post("/api/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text


def test_full_mock_end_to_end_and_rbac(test_env: Path):
    client_a = TestClient(app)
    client_b = TestClient(app)
    client_c = TestClient(app)
    client_admin = TestClient(app)

    # Health check is public
    assert client_a.get("/healthz").json() == {"status": "ok"}

    # Unauthenticated access rejected
    assert client_a.get("/api/jobs").status_code == 401

    _login(client_a, "giaovien_a", "pass1234")
    _login(client_b, "giaovien_b", "pass1234")
    _login(client_c, "giaovien_c", "pass1234")
    _login(client_admin, "admin", "admin123")

    # Teacher cannot access admin API
    assert client_a.get("/api/admin/users").status_code == 403

    # Upload invalid file rejected (magic bytes check)
    bad_up = client_a.post(
        "/api/jobs",
        data={"mode": "clean_exam", "title": "Bad"},
        files={"files": ("evil.pdf", b"not a real pdf", "application/pdf")},
    )
    assert bad_up.status_code == 400

    # Upload valid PNG exam
    png_bytes = _make_sample_png()
    up = client_a.post(
        "/api/jobs",
        data={"mode": "restore_clean", "title": "Đề Toán HK1", "shared_with_department": "false"},
        files={"files": ("de_toan.png", png_bytes, "image/png")},
    )
    assert up.status_code == 200, up.text
    job_id = up.json()["job"]["id"]

    # Process worker tasks (split_job + process_page + verify_job)
    processed = 0
    while run_once("test-worker"):
        processed += 1
        assert processed < 10
    assert processed == 3

    # RBAC: Teacher B and C cannot view unshared job of Teacher A
    assert client_b.get(f"/api/jobs/{job_id}").status_code == 403
    assert client_c.get(f"/api/jobs/{job_id}").status_code == 403

    # Admin can view Teacher A's job, and it writes an audit_logs entry
    admin_view = client_admin.get(f"/api/jobs/{job_id}")
    assert admin_view.status_code == 200
    db = new_session()
    try:
        audits = db.scalars(select(AuditLog).where(AuditLog.action == "admin_view_job")).all()
        assert len(audits) == 1
        assert audits[0].target_id == job_id
    finally:
        db.close()

    # Teacher A shares job with department -> Teacher B (same dept) can view/export, NOT edit; Teacher C still 403
    assert client_a.patch(f"/api/jobs/{job_id}/share", json={"shared_with_department": True}).status_code == 200
    assert client_b.get(f"/api/jobs/{job_id}").status_code == 200
    assert client_c.get(f"/api/jobs/{job_id}").status_code == 403

    # Teacher A fetches page 0 and edits IR
    p0 = client_a.get(f"/api/jobs/{job_id}/pages/0")
    assert p0.status_code == 200
    body = p0.json()
    assert body["ir"] is not None
    assert body["page"]["image_url"] is not None
    # Signed image URL works
    assert client_a.get(body["page"]["image_url"]).status_code == 200

    # Expired signed link returns 403
    expired_url = f"/api/files/page/{body['page']['id']}?exp=1000&sig=deadbeef"
    assert client_a.get(expired_url).status_code == 403

    # Teacher B cannot edit Teacher A's IR
    assert client_b.put(f"/api/jobs/{job_id}/pages/0/ir", json=body["ir"]).status_code == 403

    # Teacher A clears review flag and saves IR (new version appended)
    edited_ir = body["ir"]
    for blk in edited_ir["blocks"]:
        blk["needs_review"] = False
        blk["review_reason"] = None
    save_res = client_a.put(f"/api/jobs/{job_id}/pages/0/ir", json=edited_ir)
    assert save_res.status_code == 200
    assert save_res.json()["ir_version"] == body["ir_version"] + 1
    assert save_res.json()["review_count"] == 0

    # Reread a block (returns proposal, does not overwrite)
    first_block_id = edited_ir["blocks"][0]["id"]
    rr = client_a.post(f"/api/jobs/{job_id}/pages/0/blocks/{first_block_id}/reread")
    assert rr.status_code == 200
    assert "proposed" in rr.json()

    # Redraw figure block + approve
    fig_block = next(b for b in edited_ir["blocks"] if b["type"] == "figure")
    rd = client_a.post(f"/api/jobs/{job_id}/pages/0/blocks/{fig_block['id']}/redraw")
    assert rd.status_code == 200
    assert rd.json()["asset"]["approved"] is False
    dec = client_a.post(
        f"/api/jobs/{job_id}/pages/0/blocks/{fig_block['id']}/figure-decision",
        json={"decision": "use_redraw"},
    )
    assert dec.status_code == 200

    # Export DOCX both standards (OMML and MathType) and verify matching formula counts (§20.2)
    exp_omml = client_a.post(f"/api/jobs/{job_id}/export", json={"formula": "omml"})
    assert exp_omml.status_code == 200, exp_omml.text
    exp_mt = client_a.post(f"/api/jobs/{job_id}/export", json={"formula": "mathtype"})
    assert exp_mt.status_code == 200, exp_mt.text

    assert exp_omml.json()["formula_exported"] == exp_mt.json()["formula_exported"]
    assert exp_omml.json()["formula_exported"] >= 5

    # Download both DOCX files
    dl1 = client_a.get(exp_omml.json()["download_url"])
    dl2 = client_a.get(exp_mt.json()["download_url"])
    assert dl1.status_code == 200 and len(dl1.content) > 5000
    assert dl2.status_code == 200 and len(dl2.content) > 5000

    # Delete job
    assert client_a.delete(f"/api/jobs/{job_id}").status_code == 200
    assert client_a.get(f"/api/jobs/{job_id}").status_code == 404


def test_task_queue_lease_and_retry(test_env: Path):
    db = new_session()
    try:
        t = enqueue_task(db, kind="process_page", payload={"x": 1})
        db.commit()
        claimed = claim_next_task(db, "w1")
        assert claimed is not None and claimed.attempts == 1

        # Simulate expired lease -> requeued and claimed by w2
        claimed.lease_until = utcnow() - timedelta(minutes=1)
        db.commit()
        claimed2 = claim_next_task(db, "w2")
        assert claimed2 is not None and claimed2.id == t.id and claimed2.attempts == 2

        # Fail retryable -> requeued (attempt 2 < 3)
        fail_task(db, t.id, "temp error", retryable=True)
        claimed3 = claim_next_task(db, "w3")
        assert claimed3 is not None and claimed3.attempts == 3

        # Fail 3rd attempt -> permanently failed
        fail_task(db, t.id, "still failing", retryable=True)
        final_t = db.get(Task, t.id)
        assert final_t is not None and final_t.status == "failed"
    finally:
        db.close()


def test_hard_checks_flags_issues_without_rewriting():
    ir = PageIR.model_validate(
        {
            "schema_version": 1,
            "page_index": 0,
            "size_pt": [595, 842],
            "mode": "restore_clean",
            "blocks": [
                {
                    "id": "b1",
                    "type": "question",
                    "bbox": [0.05, 0.1, 0.95, 0.2],
                    "confidence": 0.95,
                    "runs": [
                        {"t": "text", "s": "Câu 1. Giá trị 3,5 và "},
                        {"t": "math", "latex": "\\frac{1}{2", "display": False},
                    ],
                },
                {
                    "id": "b2",
                    "type": "choices",
                    "bbox": [0.05, 0.22, 0.95, 0.3],
                    "confidence": 0.95,
                    "choices": [{"label": "A.", "runs": [{"t": "text", "s": "1.5"}]}],
                },
                {
                    "id": "b3",
                    "type": "question",
                    "bbox": [0.05, 0.35, 0.95, 0.45],
                    "confidence": 0.95,
                    "runs": [{"t": "text", "s": "Câu 3. Số câu bị nhảy"}],
                },
            ],
        }
    )
    checked = run_hard_checks(ir, ink_regions=[[0.05, 0.35, 0.95, 0.45]])
    assert checked.blocks[0].needs_review is True  # unbalanced latex
    assert checked.blocks[1].needs_review is True  # missing choices B,C,D
    assert checked.blocks[2].needs_review is True  # jumped 1 -> 3 + ink region
    # Original question text was NOT silently rewritten
    assert "Câu 3." in checked.blocks[2].runs[0].s


def test_ttl_cleanup_deletes_expired_job(test_env: Path):
    db = new_session()
    try:
        user = db.scalar(select(User).where(User.username == "giaovien_a"))
        assert user is not None
        old_job = Job(
            owner_id=user.id,
            title="Old expired job",
            mode="clean_exam",
            status="completed",
            original_expires_at=utcnow() - timedelta(hours=2),
            output_expires_at=utcnow() - timedelta(days=1),
        )
        db.add(old_job)
        db.commit()
        res = run_ttl_cleanup(db)
        assert res["deleted_jobs"] == 1
    finally:
        db.close()

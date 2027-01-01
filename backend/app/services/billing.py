"""Commercial wallet, service pricing, SePay QR top-up, Webhook/IPN, and dynamic AI model config."""
from __future__ import annotations

import hmac
import json
import logging
import re
import secrets
from datetime import timedelta
from typing import Any
from urllib.parse import quote

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..config import AI_ROLES, Settings, get_settings
from ..models import PaymentOrder, SepayWebhookLog, User, WalletTransaction, utcnow
from ..repositories.users import get_all_settings, set_setting
from ..security import api_error

logger = logging.getLogger(__name__)

# Default service pricing (VND)
DEFAULT_PRICES: dict[str, int] = {
    "convert_clean_exam": 1000,
    "convert_restore_clean": 1500,
    "convert_handwriting": 2000,
    "convert_auto": 1000,
    "redraw_figure": 1000,
    "reread_block": 500,
    "min_topup_vnd": 10000,
    "signup_bonus_vnd": 5000,
}

PRICE_LABELS: dict[str, dict[str, str]] = {
    "convert_clean_exam": {"label": "Chuyển đề in / scan sạch", "unit": "VNĐ / trang"},
    "convert_restore_clean": {"label": "Khôi phục đề có vết khoanh học sinh", "unit": "VNĐ / trang"},
    "convert_handwriting": {"label": "Nhận diện chữ viết tay", "unit": "VNĐ / trang"},
    "convert_auto": {"label": "Chuyển đề tự nhận diện", "unit": "VNĐ / trang"},
    "redraw_figure": {"label": "AI vẽ lại hình học (SVG)", "unit": "VNĐ / lần"},
    "reread_block": {"label": "AI đọc lại khối văn bản / công thức", "unit": "VNĐ / lần"},
    "min_topup_vnd": {"label": "Số tiền nạp tối thiểu", "unit": "VNĐ"},
    "signup_bonus_vnd": {"label": "Tiền thưởng tài khoản mới đăng ký", "unit": "VNĐ"},
}


def _int_setting(all_s: dict[str, str], key: str, default: int) -> int:
    raw = all_s.get(key)
    if raw is None or raw == "":
        return default
    try:
        return max(0, int(raw))
    except ValueError:
        return default


def get_service_prices(db: Session) -> dict[str, int]:
    all_s = get_all_settings(db)
    return {k: _int_setting(all_s, f"price_{k}", default) for k, default in DEFAULT_PRICES.items()}


def save_service_prices(db: Session, updates: dict[str, int]) -> dict[str, int]:
    for k, val in updates.items():
        if k in DEFAULT_PRICES and val is not None:
            set_setting(db, f"price_{k}", str(max(0, int(val))))
    db.flush()
    return get_service_prices(db)


def price_for_mode(db: Session, mode: str) -> tuple[str, int]:
    prices = get_service_prices(db)
    code = f"convert_{mode}" if f"convert_{mode}" in prices else "convert_auto"
    return code, prices.get(code, 1000)


# ---------------------------------------------------------------------------
# SePay Configuration
# ---------------------------------------------------------------------------
def get_sepay_config(db: Session, *, include_secret: bool = False) -> dict[str, Any]:
    all_s = get_all_settings(db)
    api_key = (all_s.get("sepay_api_key") or "").strip()
    masked = ""
    if api_key:
        masked = api_key[:4] + "••••••••" + api_key[-4:] if len(api_key) > 10 else "••••••••"
    cfg: dict[str, Any] = {
        "enabled": (all_s.get("sepay_enabled") or "true").lower() in {"1", "true", "yes", "on"},
        "bank_code": (all_s.get("sepay_bank_code") or "").strip().upper(),
        "account_number": (all_s.get("sepay_account_number") or "").strip(),
        "account_name": (all_s.get("sepay_account_name") or "").strip().upper(),
        "transfer_prefix": re.sub(r"[^A-Z0-9]", "", (all_s.get("sepay_transfer_prefix") or "NAP").upper()) or "NAP",
        "has_api_key": bool(api_key),
        "api_key_masked": masked,
    }
    if include_secret:
        cfg["api_key"] = api_key
    return cfg


def save_sepay_config(db: Session, data: dict[str, Any]) -> dict[str, Any]:
    if "enabled" in data and data["enabled"] is not None:
        set_setting(db, "sepay_enabled", "true" if data["enabled"] else "false")
    if "bank_code" in data and data["bank_code"] is not None:
        set_setting(db, "sepay_bank_code", str(data["bank_code"]).strip().upper()[:32])
    if "account_number" in data and data["account_number"] is not None:
        set_setting(db, "sepay_account_number", re.sub(r"\s+", "", str(data["account_number"]))[:64])
    if "account_name" in data and data["account_name"] is not None:
        set_setting(db, "sepay_account_name", str(data["account_name"]).strip().upper()[:128])
    if "transfer_prefix" in data and data["transfer_prefix"] is not None:
        clean_prefix = re.sub(r"[^A-Z0-9]", "", str(data["transfer_prefix"]).upper())[:12] or "NAP"
        set_setting(db, "sepay_transfer_prefix", clean_prefix)
    if "api_key" in data and data["api_key"] is not None:
        val = str(data["api_key"]).strip()
        if val:
            set_setting(db, "sepay_api_key", val)
    db.flush()
    return get_sepay_config(db)


# ---------------------------------------------------------------------------
# Dynamic AI Models Configuration (DB overrides .env live)
# ---------------------------------------------------------------------------
AI_SETTING_KEYS = ("ai_base_url", "ai_api_key") + tuple(f"ai_model_{r}" for r in (*AI_ROLES, "fallback"))


def get_effective_settings(db: Session, base: Settings | None = None) -> Settings:
    s = base or get_settings()
    all_s = get_all_settings(db)
    overrides: dict[str, Any] = {}
    for key in AI_SETTING_KEYS:
        val = (all_s.get(key) or "").strip()
        if val:
            if key == "ai_base_url":
                val = val.rstrip("/")
            overrides[key] = val
    if not overrides:
        return s
    return s.model_copy(update=overrides)


def get_ai_models_admin_view(db: Session) -> dict[str, Any]:
    eff = get_effective_settings(db)
    key = eff.ai_api_key or ""
    masked = (key[:6] + "••••••••" + key[-4:]) if len(key) > 12 else ("••••••••" if key else "")
    return {
        "ai_base_url": eff.ai_base_url,
        "has_api_key": bool(key),
        "ai_api_key_masked": masked,
        "models": {
            "planner": eff.ai_model_planner,
            "extractor": eff.ai_model_extractor,
            "specialist": eff.ai_model_specialist,
            "verifier": eff.ai_model_verifier,
            "adjudicator": eff.ai_model_adjudicator,
            "figure": eff.ai_model_figure,
            "fallback": eff.ai_model_fallback,
        },
    }


def save_ai_models_config(db: Session, data: dict[str, Any]) -> dict[str, Any]:
    if "ai_base_url" in data and data["ai_base_url"] is not None:
        url = str(data["ai_base_url"]).strip().rstrip("/")
        if url:
            set_setting(db, "ai_base_url", url)
    if "ai_api_key" in data and data["ai_api_key"] is not None:
        key = str(data["ai_api_key"]).strip()
        if key:
            set_setting(db, "ai_api_key", key)
    models = data.get("models") or {}
    if isinstance(models, dict):
        for role in (*AI_ROLES, "fallback"):
            if role in models and models[role] is not None:
                set_setting(db, f"ai_model_{role}", str(models[role]).strip())
    db.flush()
    return get_ai_models_admin_view(db)


# ---------------------------------------------------------------------------
# Atomic Wallet Operations
# ---------------------------------------------------------------------------
def credit_wallet(
    db: Session,
    user_id: str,
    amount_vnd: int,
    *,
    kind: str,
    description: str,
    service_code: str | None = None,
    ref_type: str | None = None,
    ref_id: str | None = None,
    meta: dict[str, Any] | None = None,
) -> WalletTransaction:
    amt = int(amount_vnd)
    if amt <= 0:
        raise ValueError("Credit amount must be positive")
    db.execute(
        update(User)
        .where(User.id == user_id)
        .values(balance_vnd=User.balance_vnd + amt, updated_at=utcnow())
    )
    db.flush()
    new_bal = int(db.scalar(select(User.balance_vnd).where(User.id == user_id)) or 0)
    tx = WalletTransaction(
        user_id=user_id,
        kind=kind,
        service_code=service_code,
        amount_vnd=amt,
        balance_after=new_bal,
        ref_type=ref_type,
        ref_id=ref_id,
        description=description,
        meta_json=json.dumps(meta or {}, ensure_ascii=False),
    )
    db.add(tx)
    db.flush()
    return tx


def debit_wallet(
    db: Session,
    user_id: str,
    amount_vnd: int,
    *,
    kind: str = "usage",
    description: str,
    service_code: str | None = None,
    ref_type: str | None = None,
    ref_id: str | None = None,
    meta: dict[str, Any] | None = None,
    allow_negative: bool = False,
) -> WalletTransaction | None:
    amt = int(amount_vnd)
    if amt <= 0:
        return None

    stmt = update(User).where(User.id == user_id)
    if not allow_negative:
        stmt = stmt.where(User.balance_vnd >= amt)
    res = db.execute(stmt.values(balance_vnd=User.balance_vnd - amt, updated_at=utcnow()))
    if (res.rowcount or 0) == 0:
        cur = int(db.scalar(select(User.balance_vnd).where(User.id == user_id)) or 0)
        raise api_error(
            402,
            "INSUFFICIENT_BALANCE",
            f"Số dư không đủ (cần {amt:,}đ, hiện có {cur:,}đ). Vui lòng nạp thêm tiền ở mục Hóa đơn - Nạp tiền.",
        )

    db.flush()
    new_bal = int(db.scalar(select(User.balance_vnd).where(User.id == user_id)) or 0)
    tx = WalletTransaction(
        user_id=user_id,
        kind=kind,
        service_code=service_code,
        amount_vnd=-amt,
        balance_after=new_bal,
        ref_type=ref_type,
        ref_id=ref_id,
        description=description,
        meta_json=json.dumps(meta or {}, ensure_ascii=False),
    )
    db.add(tx)
    db.flush()
    return tx


# ---------------------------------------------------------------------------
# Payment Orders (VietQR / SePay)
# ---------------------------------------------------------------------------
def build_vietqr_url(bank_code: str, account_number: str, account_name: str, amount_vnd: int, transfer_code: str) -> str:
    return (
        f"https://img.vietqr.io/image/{quote(bank_code)}-{quote(account_number)}-compact2.png"
        f"?amount={int(amount_vnd)}&addInfo={quote(transfer_code)}&accountName={quote(account_name)}"
    )


def create_topup_order(db: Session, user: User, amount_vnd: int) -> PaymentOrder:
    prices = get_service_prices(db)
    min_topup = prices["min_topup_vnd"]
    if amount_vnd < min_topup:
        raise api_error(400, "AMOUNT_TOO_SMALL", f"Số tiền nạp tối thiểu là {min_topup:,}đ.")
    if amount_vnd > 100_000_000:
        raise api_error(400, "AMOUNT_TOO_LARGE", "Số tiền nạp tối đa mỗi giao dịch là 100.000.000đ.")

    sepay = get_sepay_config(db)
    if not sepay["enabled"]:
        raise api_error(400, "PAYMENT_DISABLED", "Cổng thanh toán QR đang tạm bảo trì. Vui lòng thử lại sau.")
    if not sepay["bank_code"] or not sepay["account_number"]:
        raise api_error(
            400,
            "SEPAY_NOT_CONFIGURED",
            "Quản trị viên chưa cấu hình tài khoản ngân hàng nhận tiền (SePay). Vui lòng liên hệ quản trị viên.",
        )

    prefix = sepay["transfer_prefix"]
    order_code = f"{prefix}{secrets.token_hex(4).upper()}"
    while db.scalar(select(PaymentOrder.id).where(PaymentOrder.order_code == order_code)) is not None:
        order_code = f"{prefix}{secrets.token_hex(4).upper()}"

    qr_url = build_vietqr_url(
        sepay["bank_code"],
        sepay["account_number"],
        sepay["account_name"],
        amount_vnd,
        order_code,
    )
    order = PaymentOrder(
        user_id=user.id,
        order_code=order_code,
        amount_vnd=int(amount_vnd),
        method="vietqr_sepay",
        status="pending",
        bank_code=sepay["bank_code"],
        account_number=sepay["account_number"],
        account_name=sepay["account_name"],
        qr_url=qr_url,
        expires_at=utcnow() + timedelta(minutes=30),
    )
    db.add(order)
    db.flush()
    return order


def mark_order_paid(
    db: Session,
    order_id: str,
    *,
    paid_amount_vnd: int | None = None,
    sepay_tx_id: str | None = None,
    note: str | None = None,
) -> tuple[PaymentOrder, bool]:
    """Atomically transition a pending order to paid and credit the user's wallet.

    Returns ``(order, newly_paid)``.
    """
    stmt = select(PaymentOrder).where(PaymentOrder.id == order_id)
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update()
    order = db.scalar(stmt)
    if order is None:
        raise api_error(404, "ORDER_NOT_FOUND", "Không tìm thấy đơn nạp tiền.")
    if order.status == "paid":
        return order, False
    if order.status not in {"pending", "expired"}:
        raise api_error(400, "INVALID_ORDER_STATUS", f"Đơn nạp tiền đang ở trạng thái '{order.status}'.")

    credit_amt = int(paid_amount_vnd if paid_amount_vnd is not None and paid_amount_vnd > 0 else order.amount_vnd)
    order.status = "paid"
    order.paid_amount_vnd = credit_amt
    order.paid_at = utcnow()
    if sepay_tx_id:
        order.sepay_tx_id = str(sepay_tx_id)[:128]
    if note:
        order.note = note

    credit_wallet(
        db,
        order.user_id,
        credit_amt,
        kind="topup",
        service_code="sepay_qr",
        ref_type="payment_order",
        ref_id=order.id,
        description=f"Nạp tiền qua QR ({order.order_code})" + (f" — {note}" if note else ""),
        meta={"order_code": order.order_code, "sepay_tx_id": sepay_tx_id},
    )
    db.flush()
    return order, True


# ---------------------------------------------------------------------------
# SePay Webhook / IPN Processor
# ---------------------------------------------------------------------------
def _extract_apikey(auth_header: str | None, alt_header: str | None = None) -> str:
    if alt_header and alt_header.strip():
        return alt_header.strip()
    raw = (auth_header or "").strip()
    if not raw:
        return ""
    for prefix in ("Apikey ", "apikey ", "APIKEY ", "Bearer ", "bearer "):
        if raw.startswith(prefix):
            return raw[len(prefix):].strip()
    return raw


def process_sepay_webhook(
    db: Session,
    payload: dict[str, Any],
    *,
    auth_header: str | None = None,
    alt_api_key: str | None = None,
    skip_auth: bool = False,
) -> dict[str, Any]:
    """Process an incoming SePay Webhook / IPN notification idempotently."""
    cfg = get_sepay_config(db, include_secret=True)
    expected_key = (cfg.get("api_key") or "").strip()

    sepay_tx_id = str(payload.get("id") or payload.get("referenceCode") or "").strip() or None
    gateway = str(payload.get("gateway") or "").strip() or None
    account_number = str(payload.get("accountNumber") or "").strip() or None
    transfer_type = str(payload.get("transferType") or "in").strip().lower()
    try:
        transfer_amount = int(float(payload.get("transferAmount") or 0))
    except (ValueError, TypeError):
        transfer_amount = 0
    content = str(payload.get("content") or payload.get("description") or "").strip()
    explicit_code = str(payload.get("code") or "").strip().upper()
    reference_code = str(payload.get("referenceCode") or "").strip() or None

    log_row = SepayWebhookLog(
        sepay_tx_id=sepay_tx_id,
        gateway=gateway,
        account_number=account_number,
        transfer_type=transfer_type,
        transfer_amount=transfer_amount,
        content=content,
        reference_code=reference_code,
        status="received",
        raw_payload=json.dumps(payload, ensure_ascii=False)[:4000],
    )
    db.add(log_row)

    if not skip_auth and expected_key:
        provided = _extract_apikey(auth_header, alt_api_key)
        if not provided or not hmac.compare_digest(provided, expected_key):
            log_row.status = "unauthorized"
            log_row.message = "Sai hoặc thiếu SePay API Key trong header Authorization."
            db.commit()
            raise api_error(401, "INVALID_SEPAY_KEY", "Unauthorized SePay webhook.")

    if transfer_type != "in" or transfer_amount <= 0:
        log_row.status = "ignored"
        log_row.message = f"Bỏ qua giao dịch không phải tiền vào (type={transfer_type}, amount={transfer_amount})."
        db.commit()
        return {"success": True, "status": "ignored"}

    if sepay_tx_id:
        existing_paid = db.scalar(select(PaymentOrder).where(PaymentOrder.sepay_tx_id == sepay_tx_id))
        if existing_paid is not None:
            log_row.status = "duplicate"
            log_row.matched_order_id = existing_paid.id
            log_row.message = f"Giao dịch SePay #{sepay_tx_id} đã được xử lý trước đó cho đơn {existing_paid.order_code}."
            db.commit()
            return {"success": True, "status": "duplicate", "order_code": existing_paid.order_code}

    # Try to find matching pending order by explicit code or regex in transfer content
    prefix = cfg["transfer_prefix"]
    search_blob = f"{explicit_code} {content}".upper()
    candidates = re.findall(rf"{re.escape(prefix)}[A-Z0-9]{{6,14}}", search_blob)
    if explicit_code and explicit_code not in candidates:
        candidates.insert(0, explicit_code)

    matched_order: PaymentOrder | None = None
    for code in candidates:
        found = db.scalar(
            select(PaymentOrder).where(
                PaymentOrder.order_code == code,
                PaymentOrder.status.in_(["pending", "expired"]),
            )
        )
        if found is not None:
            matched_order = found
            break

    # Fallback: scan recent pending orders to see if their order_code appears in content
    if matched_order is None and content:
        recent_pending = db.scalars(
            select(PaymentOrder)
            .where(PaymentOrder.status == "pending")
            .order_by(PaymentOrder.created_at.desc())
            .limit(100)
        ).all()
        upper_content = content.upper()
        for po in recent_pending:
            if po.order_code.upper() in upper_content:
                matched_order = po
                break

    if matched_order is None:
        log_row.status = "unmatched"
        log_row.message = f"Không tìm thấy đơn nạp tiền chờ thanh toán khớp nội dung: '{content[:120]}'."
        db.commit()
        return {"success": True, "status": "unmatched"}

    order, newly_paid = mark_order_paid(
        db,
        matched_order.id,
        paid_amount_vnd=transfer_amount,
        sepay_tx_id=sepay_tx_id,
        note=f"SePay {gateway or 'Bank'} {reference_code or ''}".strip(),
    )
    log_row.matched_order_id = order.id
    log_row.status = "matched" if newly_paid else "duplicate"
    log_row.message = (
        f"Đã cộng {transfer_amount:,}đ cho đơn {order.order_code}."
        if newly_paid
        else f"Đơn {order.order_code} đã thanh toán trước đó."
    )
    db.commit()
    return {
        "success": True,
        "status": log_row.status,
        "order_code": order.order_code,
        "credited_vnd": transfer_amount if newly_paid else 0,
    }

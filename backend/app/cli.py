"""Management CLI: create-admin, cleanup, backup."""
from __future__ import annotations

import argparse
import getpass
import sqlite3
import sys
from pathlib import Path

from .config import get_settings
from .db import new_session
from .models import User
from .repositories.users import get_user_by_username
from .security import hash_password
from .services.retention import run_ttl_cleanup


def cmd_create_admin(args: argparse.Namespace) -> int:
    settings = get_settings()
    username = (args.username or settings.admin_username or "admin").strip().lower()
    password = args.password or settings.admin_password
    if not password:
        if not sys.stdin.isatty():
            print("Lỗi: ADMIN_PASSWORD đang trống và không có terminal tương tác.", file=sys.stderr)
            return 1
        password = getpass.getpass(f"Nhập mật khẩu cho quản trị viên '{username}' (tối thiểu 6 ký tự): ")
        confirm = getpass.getpass("Nhập lại mật khẩu: ")
        if password != confirm:
            print("Lỗi: Mật khẩu xác nhận không khớp.", file=sys.stderr)
            return 1
    if len(password) < 6:
        print("Lỗi: Mật khẩu phải có ít nhất 6 ký tự.", file=sys.stderr)
        return 1

    db = new_session(settings)
    try:
        existing = get_user_by_username(db, username)
        if existing is not None:
            existing.password_hash = hash_password(password)
            existing.role = "admin"
            existing.is_active = True
            db.commit()
            print(f"Đã cập nhật mật khẩu cho quản trị viên '{username}'.")
            return 0
        user = User(
            username=username,
            password_hash=hash_password(password),
            full_name=args.full_name or "Quản trị hệ thống",
            role="admin",
            is_active=True,
        )
        db.add(user)
        db.commit()
        print(f"Đã tạo tài khoản quản trị viên '{username}'.")
        return 0
    finally:
        db.close()


def cmd_cleanup(_args: argparse.Namespace) -> int:
    db = new_session()
    try:
        res = run_ttl_cleanup(db)
        print(f"Đã dọn dẹp: {res}")
        return 0
    finally:
        db.close()


def cmd_backup(args: argparse.Namespace) -> int:
    settings = get_settings()
    src = settings.sqlite_path()
    if src is None or not src.is_file():
        print("Không tìm thấy tệp SQLite để sao lưu.", file=sys.stderr)
        return 1
    dst = Path(args.dest).resolve()
    dst.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(str(src)) as src_conn, sqlite3.connect(str(dst)) as dst_conn:
        src_conn.backup(dst_conn)
    print(f"Đã sao lưu cơ sở dữ liệu an toàn tới {dst}")
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    sub = parser.add_subparsers(dest="command", required=True)

    p_admin = sub.add_parser("create-admin", help="Tạo hoặc đặt lại mật khẩu tài khoản admin")
    p_admin.add_argument("--username", default="")
    p_admin.add_argument("--password", default="")
    p_admin.add_argument("--full-name", default="Quản trị hệ thống")
    p_admin.set_defaults(func=cmd_create_admin)

    p_clean = sub.add_parser("cleanup", help="Chạy dọn tệp hết hạn theo TTL")
    p_clean.set_defaults(func=cmd_cleanup)

    p_bak = sub.add_parser("backup", help="Sao lưu an toàn SQLite (online backup API)")
    p_bak.add_argument("dest")
    p_bak.set_defaults(func=cmd_backup)

    args = parser.parse_args()
    raise SystemExit(args.func(args))


if __name__ == "__main__":
    main()

"""add wallet balance, payment orders, wallet transactions, and sepay webhook logs

Revision ID: 0004
Revises: 0003
Create Date: 2027-01-01 21:05:00.000000
"""
from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0004"
down_revision: Union[str, None] = "0003"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("users") as batch_op:
        batch_op.add_column(
            sa.Column("balance_vnd", sa.BigInteger(), nullable=False, server_default="0")
        )

    op.create_table(
        "payment_orders",
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("user_id", sa.String(length=32), nullable=False),
        sa.Column("order_code", sa.String(length=32), nullable=False),
        sa.Column("amount_vnd", sa.BigInteger(), nullable=False),
        sa.Column("method", sa.String(length=32), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("bank_code", sa.String(length=32), nullable=False),
        sa.Column("account_number", sa.String(length=64), nullable=False),
        sa.Column("account_name", sa.String(length=128), nullable=False),
        sa.Column("qr_url", sa.Text(), nullable=False),
        sa.Column("sepay_tx_id", sa.String(length=128), nullable=True),
        sa.Column("paid_amount_vnd", sa.BigInteger(), nullable=True),
        sa.Column("paid_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("order_code"),
        sa.UniqueConstraint("sepay_tx_id"),
    )
    op.create_index("ix_payment_orders_user_id_created_at", "payment_orders", ["user_id", "created_at"])
    op.create_index("ix_payment_orders_status", "payment_orders", ["status"])

    op.create_table(
        "wallet_transactions",
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("user_id", sa.String(length=32), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("service_code", sa.String(length=64), nullable=True),
        sa.Column("amount_vnd", sa.BigInteger(), nullable=False),
        sa.Column("balance_after", sa.BigInteger(), nullable=False),
        sa.Column("ref_type", sa.String(length=32), nullable=True),
        sa.Column("ref_id", sa.String(length=64), nullable=True),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("meta_json", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_wallet_tx_user_id_created_at", "wallet_transactions", ["user_id", "created_at"])
    op.create_index("ix_wallet_tx_kind_created_at", "wallet_transactions", ["kind", "created_at"])

    op.create_table(
        "sepay_webhook_logs",
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("sepay_tx_id", sa.String(length=128), nullable=True),
        sa.Column("gateway", sa.String(length=64), nullable=True),
        sa.Column("account_number", sa.String(length=64), nullable=True),
        sa.Column("transfer_type", sa.String(length=16), nullable=True),
        sa.Column("transfer_amount", sa.BigInteger(), nullable=False),
        sa.Column("content", sa.Text(), nullable=True),
        sa.Column("reference_code", sa.String(length=128), nullable=True),
        sa.Column("matched_order_id", sa.String(length=32), nullable=True),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("message", sa.Text(), nullable=True),
        sa.Column("raw_payload", sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_sepay_logs_created_at", "sepay_webhook_logs", ["created_at"])
    op.create_index("ix_sepay_logs_tx_id", "sepay_webhook_logs", ["sepay_tx_id"])


def downgrade() -> None:
    op.drop_index("ix_sepay_logs_tx_id", table_name="sepay_webhook_logs")
    op.drop_index("ix_sepay_logs_created_at", table_name="sepay_webhook_logs")
    op.drop_table("sepay_webhook_logs")
    op.drop_index("ix_wallet_tx_kind_created_at", table_name="wallet_transactions")
    op.drop_index("ix_wallet_tx_user_id_created_at", table_name="wallet_transactions")
    op.drop_table("wallet_transactions")
    op.drop_index("ix_payment_orders_status", table_name="payment_orders")
    op.drop_index("ix_payment_orders_user_id_created_at", table_name="payment_orders")
    op.drop_table("payment_orders")
    with op.batch_alter_table("users") as batch_op:
        batch_op.drop_column("balance_vnd")

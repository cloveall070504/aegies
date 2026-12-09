"""add sensor records

传感器记录表：ESP32 上报的传感器数据落库，供实时看板 + 历史曲线查询。

Revision ID: e5f6a7b8c9d0
Revises: d4e5f6a7b8c9
Create Date: 2026-12-09

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e5f6a7b8c9d0'
down_revision: Union[str, Sequence[str], None] = 'd4e5f6a7b8c9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        'sensor_records',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('sensor', sa.String(32), nullable=False, index=True),
        sa.Column('value', sa.Float(), nullable=False, server_default='0'),
        sa.Column('level', sa.String(16), nullable=False, server_default='none'),
        sa.Column('must_warn', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('created_at', sa.DateTime(), server_default=sa.func.now(), index=True),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_table('sensor_records')

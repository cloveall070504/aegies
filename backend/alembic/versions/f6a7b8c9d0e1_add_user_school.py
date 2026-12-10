"""add user school for multi-tenant

新增 users.school 字段：实现「学校」多租户隔离。
- superadmin：school 为空，可跨校查看全部数据、管理所有管理员
- admin/teacher/student：school 标识所属学校，只能看本校数据

Revision ID: f6a7b8c9d0e1
Revises: e5f6a7b8c9d0
Create Date: 2026-12-10

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'f6a7b8c9d0e1'
down_revision: Union[str, Sequence[str], None] = 'e5f6a7b8c9d0'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'users',
        sa.Column('school', sa.String(128), nullable=True, server_default=''),
    )
    # 已有账号默认归入「默认学校」，避免隔离后谁都看不到
    op.execute("UPDATE users SET school = 'default_school' WHERE school IS NULL OR school = ''")
    op.create_index('ix_users_school', 'users', ['school'], unique=False)


def downgrade() -> None:
    op.drop_index('ix_users_school', table_name='users')
    op.drop_column('users', 'school')

"""Add encrypted chat table.

Revision ID: e8a4c2f91b63
Revises: 5e7a2c9d4b13
"""

from alembic import op
import sqlalchemy as sa


revision = 'e8a4c2f91b63'
down_revision = '5e7a2c9d4b13'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'encrypted_chat',
        sa.Column('id', sa.String(), nullable=False),
        sa.Column('user_id', sa.String(), nullable=False),
        sa.Column('vault_id', sa.String(), nullable=False),
        sa.Column('header_resource_id', sa.String(), nullable=False),
        sa.Column('body_resource_id', sa.String(), nullable=False),
        sa.Column('header_envelope', sa.Text(), nullable=False),
        sa.Column('body_envelope', sa.Text(), nullable=False),
        sa.Column('revision', sa.BigInteger(), nullable=False),
        sa.Column('created_at', sa.BigInteger(), nullable=False),
        sa.Column('updated_at', sa.BigInteger(), nullable=False),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint(
            'user_id',
            'vault_id',
            'header_resource_id',
            name='uq_encrypted_chat_header_resource',
        ),
        sa.UniqueConstraint(
            'user_id',
            'vault_id',
            'body_resource_id',
            name='uq_encrypted_chat_body_resource',
        ),
    )

    op.create_index(
        'encrypted_chat_user_vault_updated_idx',
        'encrypted_chat',
        ['user_id', 'vault_id', 'updated_at', 'id'],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(
        'encrypted_chat_user_vault_updated_idx',
        table_name='encrypted_chat',
    )

    op.drop_table('encrypted_chat')

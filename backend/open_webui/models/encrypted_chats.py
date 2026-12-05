"""Encrypted chat persistence models."""

from open_webui.internal.db import Base

from sqlalchemy import (
    BigInteger,
    Column,
    Index,
    String,
    Text,
    UniqueConstraint,
)


class EncryptedChat(Base):
    __tablename__ = 'encrypted_chat'

    id = Column(String, primary_key=True)
    user_id = Column(String, nullable=False)
    vault_id = Column(String, nullable=False)

    header_resource_id = Column(String, nullable=False)
    body_resource_id = Column(String, nullable=False)

    header_envelope = Column(Text, nullable=False)
    body_envelope = Column(Text, nullable=False)

    revision = Column(BigInteger, nullable=False)

    created_at = Column(BigInteger, nullable=False)
    updated_at = Column(BigInteger, nullable=False)

    __table_args__ = (
        Index(
            'encrypted_chat_user_vault_updated_idx',
            'user_id',
            'vault_id',
            'updated_at',
            'id',
        ),
        UniqueConstraint(
            'user_id',
            'vault_id',
            'header_resource_id',
            name='uq_encrypted_chat_header_resource',
        ),
        UniqueConstraint(
            'user_id',
            'vault_id',
            'body_resource_id',
            name='uq_encrypted_chat_body_resource',
        ),
    )

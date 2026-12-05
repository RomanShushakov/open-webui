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

import time

from pydantic import BaseModel, ConfigDict
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError

from open_webui.internal.db import get_async_db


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


####################
# Response models
####################


class EncryptedChatHeaderModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    vault_id: str
    header_resource_id: str
    header_envelope: str
    revision: int
    created_at: int
    updated_at: int


class EncryptedChatModel(EncryptedChatHeaderModel):
    body_resource_id: str
    body_envelope: str


####################
# Database operations
####################


class EncryptedChatConflict(Exception):
    """The encrypted chat already exists or its revision has changed."""


class EncryptedChatTable:
    async def insert_new_chat(
        self,
        user_id: str,
        chat_id: str,
        vault_id: str,
        header_resource_id: str,
        body_resource_id: str,
        header_envelope: str,
        body_envelope: str,
    ) -> EncryptedChatModel:
        now = int(time.time())

        async with get_async_db() as db:
            chat = EncryptedChat(
                id=chat_id,
                user_id=user_id,
                vault_id=vault_id,
                header_resource_id=header_resource_id,
                body_resource_id=body_resource_id,
                header_envelope=header_envelope,
                body_envelope=body_envelope,
                revision=1,
                created_at=now,
                updated_at=now,
            )

            db.add(chat)

            try:
                await db.commit()
            except IntegrityError:
                await db.rollback()
                raise EncryptedChatConflict() from None

            await db.refresh(chat)

            return EncryptedChatModel.model_validate(chat)

    async def get_chat_headers(
        self,
        user_id: str,
        vault_id: str,
        offset: int = 0,
        limit: int = 50,
    ) -> list[EncryptedChatHeaderModel]:
        async with get_async_db() as db:
            statement = (
                select(
                    EncryptedChat.id,
                    EncryptedChat.vault_id,
                    EncryptedChat.header_resource_id,
                    EncryptedChat.header_envelope,
                    EncryptedChat.revision,
                    EncryptedChat.created_at,
                    EncryptedChat.updated_at,
                )
                .where(
                    EncryptedChat.user_id == user_id,
                    EncryptedChat.vault_id == vault_id,
                )
                .order_by(
                    EncryptedChat.updated_at.desc(),
                    EncryptedChat.id.desc(),
                )
                .offset(offset)
                .limit(limit)
            )

            result = await db.execute(statement)

            return [
                EncryptedChatHeaderModel.model_validate(row)
                for row in result.mappings().all()
            ]

    async def get_chat_by_id(
        self,
        user_id: str,
        vault_id: str,
        chat_id: str,
    ) -> EncryptedChatModel | None:
        async with get_async_db() as db:
            statement = select(EncryptedChat).where(
                EncryptedChat.id == chat_id,
                EncryptedChat.user_id == user_id,
                EncryptedChat.vault_id == vault_id,
            )

            result = await db.execute(statement)
            chat = result.scalar_one_or_none()

            if chat is None:
                return None

            return EncryptedChatModel.model_validate(chat)

    async def update_chat(
        self,
        user_id: str,
        vault_id: str,
        chat_id: str,
        expected_revision: int,
        header_resource_id: str,
        body_resource_id: str,
        header_envelope: str,
        body_envelope: str,
    ) -> EncryptedChatModel | None:
        async with get_async_db() as db:
            statement = (
                update(EncryptedChat)
                .where(
                    EncryptedChat.id == chat_id,
                    EncryptedChat.user_id == user_id,
                    EncryptedChat.vault_id == vault_id,
                    EncryptedChat.revision == expected_revision,
                    EncryptedChat.header_resource_id == header_resource_id,
                    EncryptedChat.body_resource_id == body_resource_id,
                )
                .values(
                    header_envelope=header_envelope,
                    body_envelope=body_envelope,
                    revision=EncryptedChat.revision + 1,
                    updated_at=int(time.time()),
                )
                .returning(EncryptedChat)
            )

            result = await db.execute(statement)
            chat = result.scalar_one_or_none()

            if chat is None:
                existing = await db.execute(
                    select(EncryptedChat.id).where(
                        EncryptedChat.id == chat_id,
                        EncryptedChat.user_id == user_id,
                        EncryptedChat.vault_id == vault_id,
                    )
                )

                if existing.scalar_one_or_none() is None:
                    return None

                raise EncryptedChatConflict()

            response = EncryptedChatModel.model_validate(chat)

            await db.commit()

            return response

    async def delete_chat(
        self,
        user_id: str,
        vault_id: str,
        chat_id: str,
        expected_revision: int,
    ) -> bool:
        async with get_async_db() as db:
            statement = delete(EncryptedChat).where(
                EncryptedChat.id == chat_id,
                EncryptedChat.user_id == user_id,
                EncryptedChat.vault_id == vault_id,
                EncryptedChat.revision == expected_revision,
            )

            result = await db.execute(statement)

            if result.rowcount == 0:
                existing = await db.execute(
                    select(EncryptedChat.id).where(
                        EncryptedChat.id == chat_id,
                        EncryptedChat.user_id == user_id,
                        EncryptedChat.vault_id == vault_id,
                    )
                )

                if existing.scalar_one_or_none() is None:
                    return False

                raise EncryptedChatConflict()

            await db.commit()

            return True


EncryptedChats = EncryptedChatTable()

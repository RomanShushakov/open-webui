"""Authenticated persistence API for client-side encrypted chats."""

import base64
import binascii
import json

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from open_webui.models.encrypted_chats import (
    EncryptedChatConflict,
    EncryptedChatHeaderModel,
    EncryptedChatModel,
    EncryptedChats,
)
from open_webui.utils.auth import get_verified_user


router = APIRouter()


####################
# Resource limits
####################


MAX_RESOURCE_CONTENT_SIZE = 16 * 1024 * 1024
MAX_RESOURCE_CIPHERTEXT_SIZE = MAX_RESOURCE_CONTENT_SIZE + 16

MAX_ENVELOPE_SIZE = (
    4 * ((MAX_RESOURCE_CIPHERTEXT_SIZE + 2) // 3)
    + 4096
)

MAX_HEADER_CONTENT_SIZE = 64 * 1024

MAX_HEADER_ENVELOPE_SIZE = (
    4 * ((MAX_HEADER_CONTENT_SIZE + 16 + 2) // 3)
    + 4096
)

MAX_REQUEST_SIZE = 2 * MAX_ENVELOPE_SIZE + 65536
MAX_REVISION = 2**53 - 1


####################
# Request models
####################


class EncryptedChatCreateForm(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)

    id: str
    vault_id: str

    header_resource_id: str
    body_resource_id: str

    header_envelope: str = Field(max_length=MAX_HEADER_ENVELOPE_SIZE)
    body_envelope: str = Field(max_length=MAX_ENVELOPE_SIZE)


class EncryptedChatUpdateForm(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)

    vault_id: str
    expected_revision: int = Field(ge=1, lt=MAX_REVISION)

    header_resource_id: str
    body_resource_id: str

    header_envelope: str = Field(max_length=MAX_HEADER_ENVELOPE_SIZE)
    body_envelope: str = Field(max_length=MAX_ENVELOPE_SIZE)


####################
# Request validation
####################


def invalid_request() -> HTTPException:
    return HTTPException(
        status_code=400,
        detail='Invalid encrypted chat request',
    )


def validate_id(value: str) -> None:
    try:
        identifier = UUID(value)

        if identifier.int == 0 or str(identifier) != value:
            raise ValueError()
    except (ValueError, TypeError, AttributeError):
        raise invalid_request() from None


def unique_object(pairs: list) -> dict:
    result = {}

    for key, value in pairs:
        if key in result:
            raise ValueError('Duplicate JSON field')

        result[key] = value

    return result


async def parse_request(
    request: Request,
    model: type[BaseModel],
):
    # Bound the request before parsing its JSON content.

    body = bytearray()

    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_REQUEST_SIZE:
            raise HTTPException(
                status_code=413,
                detail='Encrypted chat request is too large',
            )

        body.extend(chunk)

    try:
        data = json.loads(
            body,
            object_pairs_hook=unique_object,
        )

        return model.model_validate(data)

    except (ValueError, ValidationError, RecursionError):
        raise invalid_request() from None


def validate_base64(
    value: str,
    minimum: int,
    maximum: int,
) -> None:
    if not isinstance(value, str):
        raise ValueError()

    if len(value) > 4 * ((maximum + 2) // 3):
        raise ValueError()

    decoded = base64.b64decode(value, validate=True)

    if not minimum <= len(decoded) <= maximum:
        raise ValueError()

    if base64.b64encode(decoded).decode('ascii') != value:
        raise ValueError()


def validate_encrypted_data(
    value: dict,
    minimum: int,
    maximum: int,
) -> None:
    if not isinstance(value, dict):
        raise ValueError()

    if set(value) != {'nonce', 'ciphertext'}:
        raise ValueError()

    validate_base64(value['nonce'], 12, 12)

    validate_base64(
        value['ciphertext'],
        minimum,
        maximum,
    )


def validate_envelope(
    envelope: str,
    vault_id: str,
    resource_id: str,
) -> None:
    try:
        if len(envelope.encode('utf-8')) > MAX_ENVELOPE_SIZE:
            raise ValueError()

        data = json.loads(
            envelope,
            object_pairs_hook=unique_object,
        )

        if not isinstance(data, dict):
            raise ValueError()

        if set(data) != {
            'version',
            'identity',
            'cipher',
            'wrapped_key',
            'content',
        }:
            raise ValueError()

        if type(data['version']) is not int:
            raise ValueError()

        if data['version'] != 1:
            raise ValueError()

        if data['identity'] != {
            'vault_id': vault_id,
            'resource_type': 'chat',
            'resource_id': resource_id,
        }:
            raise ValueError()

        if data['cipher'] != 'AES-256-GCM':
            raise ValueError()

        validate_encrypted_data(
            data['wrapped_key'],
            48,
            48,
        )

        validate_encrypted_data(
            data['content'],
            16,
            MAX_RESOURCE_CIPHERTEXT_SIZE,
        )

    except (
        ValueError,
        TypeError,
        KeyError,
        binascii.Error,
        RecursionError,
    ):
        raise invalid_request() from None


def validate_resources(form) -> None:
    validate_id(form.vault_id)
    validate_id(form.header_resource_id)
    validate_id(form.body_resource_id)

    if form.header_resource_id == form.body_resource_id:
        raise invalid_request()

    validate_envelope(
        form.header_envelope,
        form.vault_id,
        form.header_resource_id,
    )

    validate_envelope(
        form.body_envelope,
        form.vault_id,
        form.body_resource_id,
    )


def chat_not_found() -> HTTPException:
    return HTTPException(
        status_code=404,
        detail='Encrypted chat not found',
    )


def chat_conflict() -> HTTPException:
    return HTTPException(
        status_code=409,
        detail='Encrypted chat identity or revision conflict',
    )


####################
# List encrypted chat headers
####################


@router.get('/', response_model=list[EncryptedChatHeaderModel])
async def get_chat_headers(
    vault_id: str,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=100),
    user=Depends(get_verified_user),
):
    validate_id(vault_id)

    return await EncryptedChats.get_chat_headers(
        user_id=user.id,
        vault_id=vault_id,
        offset=offset,
        limit=limit,
    )


####################
# Create encrypted chat
####################


@router.post(
    '/',
    response_model=EncryptedChatModel,
    status_code=201,
)
async def create_chat(
    request: Request,
    user=Depends(get_verified_user),
):
    form = await parse_request(
        request,
        EncryptedChatCreateForm,
    )

    validate_id(form.id)
    validate_resources(form)

    try:
        return await EncryptedChats.insert_new_chat(
            user_id=user.id,
            chat_id=form.id,
            vault_id=form.vault_id,
            header_resource_id=form.header_resource_id,
            body_resource_id=form.body_resource_id,
            header_envelope=form.header_envelope,
            body_envelope=form.body_envelope,
        )
    except EncryptedChatConflict:
        raise chat_conflict() from None


####################
# Retrieve encrypted chat
####################


@router.get('/{id}', response_model=EncryptedChatModel)
async def get_chat(
    id: str,
    vault_id: str,
    user=Depends(get_verified_user),
):
    validate_id(id)
    validate_id(vault_id)

    chat = await EncryptedChats.get_chat_by_id(
        user_id=user.id,
        vault_id=vault_id,
        chat_id=id,
    )

    if chat is None:
        raise chat_not_found()

    return chat


####################
# Update encrypted chat
####################


@router.put('/{id}', response_model=EncryptedChatModel)
async def update_chat(
    id: str,
    request: Request,
    user=Depends(get_verified_user),
):
    validate_id(id)

    form = await parse_request(
        request,
        EncryptedChatUpdateForm,
    )

    validate_resources(form)

    try:
        chat = await EncryptedChats.update_chat(
            user_id=user.id,
            vault_id=form.vault_id,
            chat_id=id,
            expected_revision=form.expected_revision,
            header_resource_id=form.header_resource_id,
            body_resource_id=form.body_resource_id,
            header_envelope=form.header_envelope,
            body_envelope=form.body_envelope,
        )
    except EncryptedChatConflict:
        raise chat_conflict() from None

    if chat is None:
        raise chat_not_found()

    return chat


####################
# Delete encrypted chat
####################


@router.delete('/{id}', response_model=bool)
async def delete_chat(
    id: str,
    vault_id: str,
    expected_revision: int = Query(ge=1, le=MAX_REVISION),
    user=Depends(get_verified_user),
):
    validate_id(id)
    validate_id(vault_id)

    try:
        deleted = await EncryptedChats.delete_chat(
            user_id=user.id,
            vault_id=vault_id,
            chat_id=id,
            expected_revision=expected_revision,
        )
    except EncryptedChatConflict:
        raise chat_conflict() from None

    if not deleted:
        raise chat_not_found()

    return True

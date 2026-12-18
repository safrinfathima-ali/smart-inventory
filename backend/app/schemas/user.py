from datetime import datetime

import re

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

_IMAGE_DATA_URL = re.compile(r"^data:image/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$")
MAX_PICTURE_CHARS = 1_000_000  # the app already limits photos to 500 KB (about 670,000 characters)


def _check_password_length(value: str) -> str:
    if len(value.encode("utf-8")) > 72:
        raise ValueError("Password is too long (maximum 72 bytes).")
    return value


class UserCreate(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    name: str = Field(min_length=1, max_length=150)

    @field_validator("password")
    @classmethod
    def password_length(cls, value):
        return _check_password_length(value)

    @field_validator("name", mode="before")
    @classmethod
    def clean_name(cls, value):
        if isinstance(value, str):
            return value.strip()
        return value


class UserLogin(BaseModel):
    email: EmailStr
    password: str = Field(max_length=128)


class UserUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=150)
    profile_picture: str | None = Field(default=None, max_length=MAX_PICTURE_CHARS)

    @field_validator("name", mode="before")
    @classmethod
    def clean_name(cls, value):
        if isinstance(value, str):
            value = value.strip()
            return value or None
        return value

    @field_validator("profile_picture")
    @classmethod
    def picture_must_be_an_image(cls, value):
        if value is not None and not _IMAGE_DATA_URL.match(value):
            raise ValueError("Profile picture must be a PNG, JPEG, GIF or WebP image.")
        return value


class PasswordChange(BaseModel):
    current_password: str = Field(max_length=128)
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("new_password")
    @classmethod
    def password_length(cls, value):
        return _check_password_length(value)


class PasswordResetRequest(BaseModel):
    email: EmailStr


class PasswordResetConfirm(BaseModel):
    token: str = Field(min_length=10, max_length=2000)
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("new_password")
    @classmethod
    def password_length(cls, value):
        return _check_password_length(value)


class UserSettingsUpdate(BaseModel):
    theme: str | None = Field(default=None, pattern="^(light|dark|system)$")
    notify_low_stock: bool | None = None
    notify_expiry: bool | None = None
    notify_shopping: bool | None = None


class UserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: EmailStr
    name: str
    profile_picture: str | None = None
    theme: str
    notify_low_stock: bool
    notify_expiry: bool
    notify_shopping: bool
    created_at: datetime


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserResponse

import hashlib
import hmac
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from passlib.context import CryptContext

from app.core.config import (
    ACCESS_TOKEN_EXPIRE_MINUTES,
    ALGORITHM,
    PASSWORD_RESET_EXPIRE_MINUTES,
    SECRET_KEY,
)

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    return pwd_context.verify(plain_password, hashed_password)


def get_password_hash(password: str) -> str:
    return pwd_context.hash(password)


def password_version(hashed_password: str) -> str:
    """Short fingerprint of the current password.

    It is stored inside each login token. When the password changes the fingerprint
    changes, so every older token (for example on a lost phone) stops working.
    """
    return hashlib.sha256(hashed_password.encode("utf-8")).hexdigest()[:16]


def create_access_token(data: dict[str, Any], expires_delta: timedelta | None = None) -> str:
    to_encode = data.copy()
    now = datetime.now(timezone.utc)
    expire = now + (expires_delta or timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES))
    to_encode.update({"exp": expire, "iat": now})
    to_encode.setdefault("type", "access")
    return jwt.encode(to_encode, SECRET_KEY, algorithm=ALGORITHM)


def create_user_token(user) -> str:
    return create_access_token(
        {"sub": str(user.id), "pv": password_version(user.hashed_password)}
    )


def create_password_reset_token(user) -> str:
    """Time-limited link token. It is tied to the CURRENT password, so it works once:
    as soon as the password changes, the token stops matching and is rejected."""
    return create_access_token(
        {"sub": str(user.id), "pv": password_version(user.hashed_password), "type": "reset"},
        expires_delta=timedelta(minutes=PASSWORD_RESET_EXPIRE_MINUTES),
    )


def token_matches_password(payload: dict[str, Any], user) -> bool:
    expected = password_version(user.hashed_password)
    return hmac.compare_digest(str(payload.get("pv", "")), expected)


def decode_token(token: str) -> dict[str, Any] | None:
    try:
        # Expiry is mandatory and checked; only HS256 is accepted (10 s clock tolerance).
        return jwt.decode(
            token,
            SECRET_KEY,
            algorithms=[ALGORITHM],
            options={"require": ["exp", "sub"]},
            leeway=10,
        )
    except jwt.InvalidTokenError:
        return None

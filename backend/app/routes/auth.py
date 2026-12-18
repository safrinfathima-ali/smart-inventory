from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.core.deps import get_current_user
from app.core.config import FRONTEND_URL, PASSWORD_RESET_ENABLED, PASSWORD_RESET_EXPIRE_MINUTES
from app.core.mailer import build_reset_email, send_email
from app.core.ratelimit import (
    login_failures,
    reset_failures,
    reset_requests_email,
    reset_requests_ip,
    signups,
)
from app.core.security import (
    create_password_reset_token,
    create_user_token,
    decode_token,
    get_password_hash,
    pwd_context,
    token_matches_password,
    verify_password,
)
from app.database import get_db
from app.models.user import User
from app.schemas.user import (
    PasswordChange,
    PasswordResetConfirm,
    PasswordResetRequest,
    TokenResponse,
    UserCreate,
    UserLogin,
    UserResponse,
    UserSettingsUpdate,
    UserUpdate,
)

router = APIRouter(prefix="/api/auth", tags=["Auth"])


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def register(request: Request, payload: UserCreate, db: Session = Depends(get_db)):
    ip = _client_ip(request)
    if signups.is_blocked(ip):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many sign-ups from this network. Please try again later.",
        )
    signups.record(ip)
    existing = db.query(User).filter(User.email == payload.email.lower()).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Email already registered",
        )

    user = User(
        email=payload.email.lower(),
        hashed_password=get_password_hash(payload.password),
        name=payload.name,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    return TokenResponse(access_token=create_user_token(user), user=UserResponse.model_validate(user))


@router.post("/login", response_model=TokenResponse)
def login(request: Request, payload: UserLogin, db: Session = Depends(get_db)):
    email = payload.email.lower()
    attempt_key = f"{_client_ip(request)}|{email}"
    if login_failures.is_blocked(attempt_key):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed sign-in attempts. Please wait a few minutes and try again.",
        )

    user = db.query(User).filter(User.email == email).first()
    if user is None:
        pwd_context.dummy_verify()  # same response time whether or not the email exists
    if not user or not verify_password(payload.password, user.hashed_password):
        login_failures.record(attempt_key)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password",
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is disabled",
        )

    login_failures.reset(attempt_key)
    return TokenResponse(access_token=create_user_token(user), user=UserResponse.model_validate(user))


@router.get("/me", response_model=UserResponse)
def get_me(current_user: User = Depends(get_current_user)):
    return UserResponse.model_validate(current_user)


@router.patch("/me", response_model=UserResponse)
def update_me(
    payload: UserUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if payload.name is not None:
        current_user.name = payload.name
    if payload.profile_picture is not None:
        current_user.profile_picture = payload.profile_picture

    db.commit()
    db.refresh(current_user)
    return UserResponse.model_validate(current_user)


@router.post("/change-password")
def change_password(
    payload: PasswordChange,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not verify_password(payload.current_password, current_user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect",
        )
    current_user.hashed_password = get_password_hash(payload.new_password)
    db.commit()
    # Old login tokens (other phones/browsers) stop working; this device gets a fresh one.
    return {
        "message": "Password updated successfully",
        "access_token": create_user_token(current_user),
    }


# ── Password reset by e-mail ───────────────────────────────────────────────
# 1. /forgot-password: always answers the same way, so nobody can find out which
#    e-mail addresses have an account. If the account exists, a time-limited link is
#    e-mailed. The link carries a signed token in the part after '#', which browsers
#    never send to servers.
# 2. /reset-password: checks the token and sets the new password (hashed with bcrypt).
#    The token only works once and only before it expires.
RESET_UNAVAILABLE = (
    "Password reset by e-mail is not available right now. "
    "Please contact the person who runs this app to reset your password."
)
RESET_SENT = "If an account exists for that e-mail address, we have sent a link to reset the password."
RESET_INVALID = "This reset link is invalid or has expired. Please request a new one."
RESET_DONE = "Your password has been changed. You can now sign in."


@router.post("/forgot-password")
def forgot_password(
    request: Request,
    payload: PasswordResetRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    if not PASSWORD_RESET_ENABLED:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=RESET_UNAVAILABLE)

    ip = _client_ip(request)
    email = payload.email.lower()
    if reset_requests_ip.is_blocked(ip) or reset_requests_email.is_blocked(email):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many reset requests. Please wait a while and try again.",
        )
    reset_requests_ip.record(ip)
    reset_requests_email.record(email)

    user = db.query(User).filter(User.email == email, User.is_active.is_(True)).first()
    if user is not None:
        link = f"{FRONTEND_URL}/#reset-token={create_password_reset_token(user)}"
        subject, text, html = build_reset_email(user.name, link, PASSWORD_RESET_EXPIRE_MINUTES)
        # Sent after the answer is returned, so the response time never reveals anything.
        background_tasks.add_task(send_email, user.email, user.name, subject, text, html)
    return {"message": RESET_SENT}


@router.post("/reset-password")
def reset_password(request: Request, payload: PasswordResetConfirm, db: Session = Depends(get_db)):
    if not PASSWORD_RESET_ENABLED:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=RESET_UNAVAILABLE)

    ip = _client_ip(request)
    if reset_failures.is_blocked(ip):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many attempts. Please wait a few minutes and try again.",
        )

    data = decode_token(payload.token)  # also rejects expired tokens
    user = None
    if data is not None and data.get("type") == "reset":
        try:
            user = db.query(User).filter(User.id == int(data.get("sub")), User.is_active.is_(True)).first()
        except (TypeError, ValueError):
            user = None
    if user is None or not token_matches_password(data, user):
        reset_failures.record(ip)
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=RESET_INVALID)

    user.hashed_password = get_password_hash(payload.new_password)
    db.commit()
    return {"message": RESET_DONE}


@router.patch("/settings", response_model=UserResponse)
def update_settings(
    payload: UserSettingsUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if payload.theme is not None:
        current_user.theme = payload.theme
    if payload.notify_low_stock is not None:
        current_user.notify_low_stock = payload.notify_low_stock
    if payload.notify_expiry is not None:
        current_user.notify_expiry = payload.notify_expiry
    if payload.notify_shopping is not None:
        current_user.notify_shopping = payload.notify_shopping

    db.commit()
    db.refresh(current_user)
    return UserResponse.model_validate(current_user)


@router.delete("/me")
def delete_account(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    db.delete(current_user)
    db.commit()
    return {"message": "Account deleted successfully"}

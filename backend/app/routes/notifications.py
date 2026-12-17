from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.deps import get_current_user
from app.database import get_db
from app.models.notification import Notification
from app.models.product import Product
from app.models.user import User
from app.schemas.notification import (
    NotificationResponse,
    UnreadCountResponse,
)
from app.services.expiry_alerts import (
    DISMISSED_EXPIRY_TYPE,
    check_expiry_alerts,
)

router = APIRouter(
    prefix="/api/notifications",
    tags=["Notifications"],
)


def _find_matching_product(
    db: Session, notification: Notification, user_id: int
) -> Product | None:
    if notification.type not in ("expired", "expiring_soon"):
        return None

    products = db.query(Product).filter(Product.user_id == user_id).all()
    for product in products:
        if notification.type == "expired" and notification.message.startswith(
            f"{product.name} expired on "
        ):
            return product
        if notification.type == "expiring_soon" and (
            notification.message.startswith(f"{product.name} expires in ")
            or notification.message == f"{product.name} expires today."
        ):
            return product
    return None


@router.get("/", response_model=list[NotificationResponse])
def get_notifications(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    check_expiry_alerts(db, current_user)

    notifications = (
        db.query(Notification)
        .filter(
            Notification.user_id == current_user.id,
            Notification.type != DISMISSED_EXPIRY_TYPE,
        )
        .order_by(Notification.created_at.desc())
        .all()
    )
    return notifications


@router.get("/unread-count", response_model=UnreadCountResponse)
def get_unread_count(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    check_expiry_alerts(db, current_user)
    unread_count = (
        db.query(Notification)
        .filter(
            Notification.user_id == current_user.id,
            Notification.type != DISMISSED_EXPIRY_TYPE,
            Notification.is_read == False,
        )
        .count()
    )
    return {"unread_count": unread_count}


@router.put("/{notification_id}/read")
def mark_as_read(
    notification_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    notification = (
        db.query(Notification)
        .filter(
            Notification.id == notification_id,
            Notification.user_id == current_user.id,
            Notification.type != DISMISSED_EXPIRY_TYPE,
        )
        .first()
    )
    if not notification:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notification not found",
        )
    notification.is_read = True
    db.commit()
    db.refresh(notification)
    return {
        "message": "Notification marked as read",
        "notification": NotificationResponse.model_validate(notification),
    }


@router.put("/read-all")
def mark_all_as_read(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db.query(Notification).filter(
        Notification.user_id == current_user.id,
        Notification.type != DISMISSED_EXPIRY_TYPE,
        Notification.is_read == False,
    ).update(
        {Notification.is_read: True},
        synchronize_session=False,
    )
    db.commit()
    return {"message": "All notifications marked as read"}


@router.delete("/{notification_id}")
def delete_notification(
    notification_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    notification = (
        db.query(Notification)
        .filter(
            Notification.id == notification_id,
            Notification.user_id == current_user.id,
            Notification.type != DISMISSED_EXPIRY_TYPE,
        )
        .first()
    )
    if not notification:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notification not found",
        )

    matched_product = _find_matching_product(db, notification, current_user.id)
    if matched_product is not None:
        dismiss_key = (
            f"product:{matched_product.id}|type:{notification.type}|expiry:{matched_product.expiry}"
        )
        already_dismissed = (
            db.query(Notification)
            .filter(
                Notification.user_id == current_user.id,
                Notification.type == DISMISSED_EXPIRY_TYPE,
                Notification.message == dismiss_key,
            )
            .first()
        )
        if already_dismissed is None:
            db.add(
                Notification(
                    user_id=current_user.id,
                    title="Dismissed Expiry Alert",
                    message=dismiss_key,
                    type=DISMISSED_EXPIRY_TYPE,
                    is_read=True,
                )
            )

    db.delete(notification)
    db.commit()
    return {"message": "Notification deleted successfully"}

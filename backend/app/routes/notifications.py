
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.notification import Notification
from app.schemas.notification import (
    NotificationResponse,
    UnreadCountResponse,
)
from app.services.expiry_alerts import check_expiry_alerts

router = APIRouter(
    prefix="/api/notifications",
    tags=["Notifications"],
)


# Get all notifications
@router.get("/", response_model=list[NotificationResponse])
def get_notifications(db: Session = Depends(get_db)):
    check_expiry_alerts(db)

    notifications = (
        db.query(Notification)
        .order_by(Notification.created_at.desc())
        .all()
    )

    return notifications


# Get unread notification count
@router.get("/unread-count", response_model=UnreadCountResponse)
def get_unread_count(db: Session = Depends(get_db)):
    count = (
        db.query(Notification)
        .filter(Notification.is_read == False)
        .count()
    )

    return {"unread_count": count}


# Mark one notification as read
@router.put("/{notification_id}/read")
def mark_as_read(
    notification_id: int,
    db: Session = Depends(get_db),
):
    notification = db.query(Notification).filter(
        Notification.id == notification_id
    ).first()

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


# Mark all notifications as read
@router.put("/read-all")
def mark_all_as_read(db: Session = Depends(get_db)):
    db.query(Notification).filter(
        Notification.is_read == False
    ).update(
        {Notification.is_read: True},
        synchronize_session=False,
    )

    db.commit()

    return {"message": "All notifications marked as read"}


# Delete one notification
@router.delete("/{notification_id}")
def delete_notification(
    notification_id: int,
    db: Session = Depends(get_db),
):
    notification = db.query(Notification).filter(
        Notification.id == notification_id
    ).first()

    if not notification:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Notification not found",
        )

    db.delete(notification)
    db.commit()

    return {"message": "Notification deleted successfully"}

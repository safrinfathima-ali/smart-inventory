from datetime import date, timedelta

from sqlalchemy.orm import Session

from app.models.product import Product
from app.models.notification import Notification
from app.models.user import User

EXPIRY_WARNING_DAYS = 7
DISMISSED_EXPIRY_TYPE = "dismissed_expiry"


def _matches_product_alert(message: str, product_name: str, alert_type: str) -> bool:
    if alert_type == "expired":
        return message.startswith(f"{product_name} expired on ")
    if alert_type == "expiring_soon":
        return (
            message.startswith(f"{product_name} expires in ")
            or message == f"{product_name} expires today."
        )
    return message.startswith(f"{product_name} ")


def check_expiry_alerts(db: Session, user: User | None = None):
    """Generate expiry notifications for the given user (or all users if None)."""
    today = date.today()
    warning_date = today + timedelta(days=EXPIRY_WARNING_DAYS)

    if user is not None:
        if not user.notify_expiry:
            return
        users = [user]
    else:
        users = db.query(User).filter(User.is_active.is_(True)).all()

    for current_user in users:
        if not current_user.notify_expiry:
            continue

        products = (
            db.query(Product)
            .filter(Product.user_id == current_user.id)
            .all()
        )
        existing_notifications = (
            db.query(Notification)
            .filter(Notification.user_id == current_user.id)
            .all()
        )

        for product in products:
            if product.quantity <= 0:
                continue

            if product.expiry < today:
                alert_type = "expired"
                title = "Product Expired"
                message = f"{product.name} expired on {product.expiry}."
            elif product.expiry <= warning_date:
                alert_type = "expiring_soon"
                days_left = (product.expiry - today).days
                title = "Expiry Warning"
                message = (
                    f"{product.name} expires in {days_left} days."
                    if days_left > 0
                    else f"{product.name} expires today."
                )
            else:
                continue

            dismiss_key = (
                f"product:{product.id}|type:{alert_type}|expiry:{product.expiry}"
            )

            is_dismissed = any(
                notif.type == DISMISSED_EXPIRY_TYPE and notif.message == dismiss_key
                for notif in existing_notifications
            )
            if is_dismissed:
                continue

            already_exists = any(
                notif.type == alert_type
                and _matches_product_alert(notif.message, product.name, alert_type)
                for notif in existing_notifications
            )

            if not already_exists:
                notification = Notification(
                    user_id=current_user.id,
                    title=title,
                    message=message,
                    type=alert_type,
                )
                db.add(notification)
                existing_notifications.append(notification)

    db.commit()

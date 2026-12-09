
from datetime import date, timedelta

from sqlalchemy.orm import Session

from app.models.product import Product
from app.models.notification import Notification

EXPIRY_WARNING_DAYS = 7


def check_expiry_alerts(db: Session):
    today = date.today()
    warning_date = today + timedelta(days=EXPIRY_WARNING_DAYS)

    products = db.query(Product).all()

    for product in products:

        # Do not generate new expiry alerts for products with no stock.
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

        existing = db.query(Notification).filter(
            Notification.type == alert_type,
            Notification.message.startswith(f"{product.name} "),
        ).first()

        if existing is None:
            notification = Notification(
                title=title,
                message=message,
                type=alert_type,
            )

            db.add(notification)

    db.commit()

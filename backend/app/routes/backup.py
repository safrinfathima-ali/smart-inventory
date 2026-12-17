from datetime import date, datetime
from typing import Any

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.deps import get_current_user
from app.database import get_db
from app.models.notification import Notification
from app.models.product import Product
from app.models.purchase import Purchase
from app.models.shopping_item import ShoppingItem
from app.models.user import User
from app.services.pdf_export import build_backup_pdf

router = APIRouter(prefix="/api/backup", tags=["Backup"])


def _serialize(obj: Any) -> Any:
    if isinstance(obj, (datetime, date)):
        return obj.isoformat()
    return obj


def _collect_user_data(db: Session, user_id: int) -> dict:
    products = db.query(Product).filter(Product.user_id == user_id).all()
    shopping = db.query(ShoppingItem).filter(ShoppingItem.user_id == user_id).all()
    purchases = db.query(Purchase).filter(Purchase.user_id == user_id).all()
    notifications = (
        db.query(Notification).filter(Notification.user_id == user_id).all()
    )

    return {
        "products": [
            {
                "name": p.name,
                "brand": p.brand,
                "barcode": p.barcode,
                "category": p.category,
                "quantity": p.quantity,
                "unit": p.unit,
                "expiry": _serialize(p.expiry),
                "price": p.price,
            }
            for p in products
        ],
        "shopping_items": [
            {
                "product_name": s.product_name,
                "required_quantity": s.required_quantity,
                "unit": s.unit,
                "is_purchased": s.is_purchased,
                "date_added": _serialize(s.date_added),
            }
            for s in shopping
        ],
        "purchases": [
            {
                "product_name": p.product_name,
                "category": p.category,
                "quantity": p.quantity,
                "unit": p.unit,
                "unit_price": p.unit_price,
                "total_price": p.total_price,
                "purchase_date": _serialize(p.purchase_date),
                "platform": p.platform,
                "bill_reference": p.bill_reference,
            }
            for p in purchases
        ],
        "notifications": [
            {
                "title": n.title,
                "message": n.message,
                "type": n.type,
                "is_read": n.is_read,
                "created_at": _serialize(n.created_at),
            }
            for n in notifications
        ],
    }


@router.get("/export")
def export_data(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """JSON restore file (for importing back into the app)."""
    data = _collect_user_data(db, current_user.id)
    payload = {
        "version": 1,
        "exported_at": datetime.utcnow().isoformat() + "Z",
        "user_email": current_user.email,
        **data,
    }
    return JSONResponse(content=payload)


@router.get("/export-pdf")
def export_pdf(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Human-readable PDF backup you can open on any device."""
    data = _collect_user_data(db, current_user.id)
    pdf_bytes = build_backup_pdf(
        user_name=current_user.name or "",
        user_email=current_user.email,
        products=data["products"],
        shopping_items=data["shopping_items"],
        purchases=data["purchases"],
        notifications=data["notifications"],
    )
    filename = f"smart-inventory-backup-{date.today().isoformat()}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
        },
    )


MAX_RESTORE_ROWS = 20_000  # per list, so one request can never flood the database


class RestorePayload(BaseModel):
    products: list[dict] = Field(default=[], max_length=MAX_RESTORE_ROWS)
    shopping_items: list[dict] = Field(default=[], max_length=MAX_RESTORE_ROWS)
    purchases: list[dict] = Field(default=[], max_length=MAX_RESTORE_ROWS)
    notifications: list[dict] = Field(default=[], max_length=MAX_RESTORE_ROWS)
    replace_existing: bool = False


@router.post("/restore")
def restore_data(
    payload: RestorePayload,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if payload.replace_existing:
        db.query(Product).filter(Product.user_id == current_user.id).delete()
        db.query(ShoppingItem).filter(ShoppingItem.user_id == current_user.id).delete()
        db.query(Purchase).filter(Purchase.user_id == current_user.id).delete()
        db.query(Notification).filter(Notification.user_id == current_user.id).delete()
        db.flush()

    for item in payload.products:
        try:
            product = Product(
                user_id=current_user.id,
                name=item["name"],
                brand=item.get("brand"),
                barcode=item.get("barcode"),
                category=item["category"],
                quantity=float(item.get("quantity", 0)),
                unit=item.get("unit", "Pieces"),
                expiry=date.fromisoformat(item["expiry"])
                if isinstance(item.get("expiry"), str)
                else item["expiry"],
                price=float(item.get("price", 0)),
            )
            db.add(product)
        except Exception:
            continue

    for item in payload.shopping_items:
        try:
            si = ShoppingItem(
                user_id=current_user.id,
                product_name=item["product_name"],
                required_quantity=float(item.get("required_quantity", 1)),
                unit=item.get("unit", "Pieces"),
                is_purchased=bool(item.get("is_purchased", False)),
            )
            db.add(si)
        except Exception:
            continue

    for item in payload.purchases:
        try:
            p = Purchase(
                user_id=current_user.id,
                product_name=item["product_name"],
                category=item.get("category", "Other"),
                quantity=float(item.get("quantity", 1)),
                unit=item.get("unit", "Pieces"),
                unit_price=float(item.get("unit_price", 0)),
                total_price=float(item.get("total_price", 0)),
                purchase_date=date.fromisoformat(item["purchase_date"])
                if isinstance(item.get("purchase_date"), str)
                else item.get("purchase_date", date.today()),
                platform=item.get("platform"),
                bill_reference=item.get("bill_reference"),
            )
            db.add(p)
        except Exception:
            continue

    for item in payload.notifications:
        try:
            n = Notification(
                user_id=current_user.id,
                title=item["title"],
                message=item["message"],
                type=item.get("type", "info"),
                is_read=bool(item.get("is_read", False)),
            )
            db.add(n)
        except Exception:
            continue

    db.commit()
    return {"message": "Data restored successfully"}

from datetime import date, datetime
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.deps import get_current_user
from app.database import get_db
from app.models.purchase import Purchase
from app.models.user import User
from app.schemas.spending import (
    PurchaseCreate,
    PurchaseResponse,
    SpendingSummary,
)

router = APIRouter(
    prefix="/api/spending",
    tags=["Spending"],
)

INDIA_TIMEZONE = ZoneInfo("Asia/Kolkata")


def india_today() -> date:
    return datetime.now(INDIA_TIMEZONE).date()


class ImportedOrderItem(BaseModel):
    product_name: str = Field(min_length=1, max_length=200)
    category: str = Field(default="Other", max_length=100)
    quantity: float = Field(gt=0)
    unit: str = Field(default="Pieces", max_length=50)
    unit_price: float = Field(ge=0)
    total_price: float = Field(ge=0)


class ImportedOrder(BaseModel):
    platform: str = Field(min_length=1, max_length=100)
    external_order_id: str = Field(min_length=1, max_length=200)
    purchase_date: date
    items: list[ImportedOrderItem] = Field(min_length=1)


@router.get("/", response_model=list[PurchaseResponse])
def get_purchases(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return (
        db.query(Purchase)
        .filter(Purchase.user_id == current_user.id)
        .order_by(Purchase.purchase_date.desc(), Purchase.id.desc())
        .all()
    )


@router.post(
    "/",
    response_model=PurchaseResponse,
    status_code=status.HTTP_201_CREATED,
)
def add_purchase(
    purchase: PurchaseCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if abs(purchase.total_price - (purchase.quantity * purchase.unit_price)) > 0.05:
        raise HTTPException(
            status_code=400,
            detail="Total price must equal quantity multiplied by unit price.",
        )

    new_purchase = Purchase(
        user_id=current_user.id,
        **purchase.model_dump(),
    )
    db.add(new_purchase)
    db.commit()
    db.refresh(new_purchase)
    return new_purchase


@router.post("/import-order", status_code=status.HTTP_201_CREATED)
def import_order(
    order: ImportedOrder,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    platform = order.platform.strip()
    order_id = order.external_order_id.strip()

    if not platform or not order_id:
        raise HTTPException(
            status_code=400,
            detail="Platform and order ID are required.",
        )

    if order.purchase_date > india_today():
        raise HTTPException(
            status_code=400,
            detail="Future purchase dates are not allowed.",
        )

    existing_order = (
        db.query(Purchase.id)
        .filter(
            Purchase.user_id == current_user.id,
            func.lower(Purchase.platform) == platform.lower(),
            func.lower(Purchase.bill_reference) == order_id.lower(),
        )
        .first()
    )

    if existing_order:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This order has already been imported.",
        )

    new_purchases: list[Purchase] = []

    for item in order.items:
        product_name = item.product_name.strip()
        category = (item.category or "Other").strip() or "Other"
        unit = (item.unit or "Pieces").strip() or "Pieces"

        if not product_name:
            raise HTTPException(
                status_code=400,
                detail="Every imported item must have a product name.",
            )

        expected_total = item.quantity * item.unit_price
        if abs(item.total_price - expected_total) > 0.05:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Price calculation mismatch for {product_name}. "
                    "Total price must equal quantity multiplied by unit price."
                ),
            )

        new_purchases.append(
            Purchase(
                user_id=current_user.id,
                product_name=product_name,
                category=category,
                quantity=item.quantity,
                unit=unit,
                unit_price=item.unit_price,
                total_price=item.total_price,
                purchase_date=order.purchase_date,
                platform=platform,
                bill_reference=order_id,
            )
        )

    try:
        db.add_all(new_purchases)
        db.commit()
        for purchase in new_purchases:
            db.refresh(purchase)
    except Exception as exc:
        db.rollback()
        raise HTTPException(
            status_code=500,
            detail="The order could not be imported. No items were saved.",
        ) from exc

    return {
        "message": "Order imported successfully.",
        "platform": platform,
        "order_id": order_id,
        "imported_count": len(new_purchases),
        "imported_total": round(sum(p.total_price for p in new_purchases), 2),
        "purchases": [
            PurchaseResponse.model_validate(p).model_dump() for p in new_purchases
        ],
    }


@router.put("/{purchase_id}", response_model=PurchaseResponse)
def update_purchase(
    purchase_id: int,
    purchase: PurchaseCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    existing_purchase = (
        db.query(Purchase)
        .filter(Purchase.id == purchase_id, Purchase.user_id == current_user.id)
        .first()
    )
    if not existing_purchase:
        raise HTTPException(status_code=404, detail="Purchase not found.")

    if abs(purchase.total_price - (purchase.quantity * purchase.unit_price)) > 0.05:
        raise HTTPException(
            status_code=400,
            detail="Total price must equal quantity multiplied by unit price.",
        )

    for key, value in purchase.model_dump().items():
        setattr(existing_purchase, key, value)

    db.commit()
    db.refresh(existing_purchase)
    return existing_purchase


@router.delete("/{purchase_id}")
def delete_purchase(
    purchase_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    purchase = (
        db.query(Purchase)
        .filter(Purchase.id == purchase_id, Purchase.user_id == current_user.id)
        .first()
    )
    if not purchase:
        raise HTTPException(status_code=404, detail="Purchase not found.")

    db.delete(purchase)
    db.commit()
    return {"message": "Purchase deleted successfully."}


@router.get("/summary", response_model=SpendingSummary)
def get_spending_summary(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    today = india_today()
    month_start = today.replace(day=1)

    base = db.query(Purchase).filter(Purchase.user_id == current_user.id)

    total = (
        base.with_entities(func.coalesce(func.sum(Purchase.total_price), 0)).scalar()
        or 0
    )
    today_sum = (
        base.filter(Purchase.purchase_date == today)
        .with_entities(func.coalesce(func.sum(Purchase.total_price), 0))
        .scalar()
        or 0
    )
    monthly = (
        base.filter(Purchase.purchase_date >= month_start)
        .with_entities(func.coalesce(func.sum(Purchase.total_price), 0))
        .scalar()
        or 0
    )
    count = base.count()

    return SpendingSummary(
        total_spending=float(total),
        today_spending=float(today_sum),
        monthly_spending=float(monthly),
        purchase_count=count,
    )

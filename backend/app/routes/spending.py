from datetime import date

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from sqlalchemy import func

from app.database import get_db
from app.models.purchase import Purchase
from app.schemas.spending import (
    PurchaseCreate,
    PurchaseResponse,
    SpendingSummary,
)

router = APIRouter(
    prefix="/api/spending",
    tags=["Spending"],
)


@router.get("/", response_model=list[PurchaseResponse])
def get_purchases(db: Session = Depends(get_db)):
    return db.query(Purchase).order_by(
        Purchase.purchase_date.desc(),
        Purchase.id.desc()
    ).all()


@router.post(
    "/",
    response_model=PurchaseResponse,
    status_code=status.HTTP_201_CREATED
)
def add_purchase(
    purchase: PurchaseCreate,
    db: Session = Depends(get_db)
):
    if abs(
        purchase.total_price -
        (purchase.quantity * purchase.unit_price)
    ) > 0.01:
        raise HTTPException(
            status_code=400,
            detail="Total price must equal quantity multiplied by unit price."
        )

    new_purchase = Purchase(**purchase.model_dump())

    db.add(new_purchase)
    db.commit()
    db.refresh(new_purchase)

    return new_purchase


@router.put("/{purchase_id}", response_model=PurchaseResponse)
def update_purchase(
    purchase_id: int,
    purchase: PurchaseCreate,
    db: Session = Depends(get_db)
):
    existing_purchase = db.query(Purchase).filter(
        Purchase.id == purchase_id
    ).first()

    if not existing_purchase:
        raise HTTPException(
            status_code=404,
            detail="Purchase not found."
        )

    if abs(
        purchase.total_price -
        (purchase.quantity * purchase.unit_price)
    ) > 0.01:
        raise HTTPException(
            status_code=400,
            detail="Total price must equal quantity multiplied by unit price."
        )

    for key, value in purchase.model_dump().items():
        setattr(existing_purchase, key, value)

    db.commit()
    db.refresh(existing_purchase)

    return existing_purchase


@router.delete("/{purchase_id}")
def delete_purchase(
    purchase_id: int,
    db: Session = Depends(get_db)
):
    purchase = db.query(Purchase).filter(
        Purchase.id == purchase_id
    ).first()

    if not purchase:
        raise HTTPException(
            status_code=404,
            detail="Purchase not found."
        )

    db.delete(purchase)
    db.commit()

    return {"message": "Purchase deleted successfully."}


@router.get("/summary", response_model=SpendingSummary)
def get_spending_summary(db: Session = Depends(get_db)):
    today = date.today()
    month_start = today.replace(day=1)

    total = db.query(
        func.coalesce(func.sum(Purchase.total_price), 0)
    ).scalar()

    today_total = db.query(
        func.coalesce(func.sum(Purchase.total_price), 0)
    ).filter(
        Purchase.purchase_date == today
    ).scalar()

    monthly_total = db.query(
        func.coalesce(func.sum(Purchase.total_price), 0)
    ).filter(
        Purchase.purchase_date >= month_start,
        Purchase.purchase_date <= today
    ).scalar()

    count = db.query(Purchase).count()

    return SpendingSummary(
        total_spending=float(total),
        today_spending=float(today_total),
        monthly_spending=float(monthly_total),
        purchase_count=count,
    )
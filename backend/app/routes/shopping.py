
from datetime import datetime
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from sqlalchemy import func

from app.database import get_db
from app.models.shopping_item import ShoppingItem
from app.models.product import Product
from app.models.purchase import Purchase

from app.schemas.shopping import (
    ShoppingItemCreate,
    ShoppingQuantityUpdate,
    ShoppingPurchaseCreate,
)

from app.routes.products import check_stock_notification


router = APIRouter(
    prefix="/api/shopping",
    tags=["Shopping"],
)


def find_duplicate_item(product_name, db):
    return db.query(ShoppingItem).filter(
        func.lower(ShoppingItem.product_name)
        == product_name.strip().lower()
    ).first()


@router.get("/")
def get_shopping_list(db: Session = Depends(get_db)):
    return db.query(ShoppingItem).order_by(
        ShoppingItem.date_added.desc()
    ).all()


@router.post(
    "/manual",
    status_code=status.HTTP_201_CREATED,
)
def add_manual_item(
    item_data: ShoppingItemCreate,
    db: Session = Depends(get_db),
):
    existing = find_duplicate_item(item_data.product_name, db)

    if existing:
        raise HTTPException(
            status_code=409,
            detail="This product is already in your shopping list.",
        )

    shopping_item = ShoppingItem(
        product_id=None,
        product_name=item_data.product_name,
        required_quantity=item_data.required_quantity,
        unit=item_data.unit,
        is_purchased=False,
    )

    db.add(shopping_item)
    db.commit()
    db.refresh(shopping_item)

    return shopping_item


@router.post("/{product_id}")
def add_to_shopping_list(
    product_id: int,
    db: Session = Depends(get_db),
):
    product = db.query(Product).filter(
        Product.id == product_id
    ).first()

    if product is None:
        raise HTTPException(
            status_code=404,
            detail="Product not found",
        )

    existing = db.query(ShoppingItem).filter(
        ShoppingItem.product_id == product_id
    ).first()

    if existing:
        return existing

    duplicate_name = find_duplicate_item(product.name, db)

    if duplicate_name:
        raise HTTPException(
            status_code=409,
            detail="A product with this name is already in your shopping list.",
        )

    shopping_item = ShoppingItem(
        product_id=product.id,
        product_name=product.name,
        required_quantity=1,
        unit=product.unit,
        is_purchased=False,
    )

    db.add(shopping_item)
    db.commit()
    db.refresh(shopping_item)

    return shopping_item


@router.patch("/{item_id}/quantity")
def update_required_quantity(
    item_id: int,
    quantity_data: ShoppingQuantityUpdate,
    db: Session = Depends(get_db),
):
    item = db.query(ShoppingItem).filter(
        ShoppingItem.id == item_id
    ).first()

    if item is None:
        raise HTTPException(
            status_code=404,
            detail="Shopping item not found",
        )

    if item.is_purchased:
        raise HTTPException(
            status_code=400,
            detail="Purchased items cannot be edited.",
        )

    item.required_quantity = quantity_data.required_quantity

    db.commit()
    db.refresh(item)

    return item


@router.post("/{item_id}/purchase")
def purchase_shopping_item(
    item_id: int,
    purchase_data: ShoppingPurchaseCreate,
    db: Session = Depends(get_db),
):
    try:
        item = db.query(ShoppingItem).filter(
            ShoppingItem.id == item_id
        ).first()

        if item is None:
            raise HTTPException(
                status_code=404,
                detail="Shopping item not found",
            )

        if item.is_purchased:
            raise HTTPException(
                status_code=409,
                detail="This item has already been purchased.",
            )

        today_in_india = datetime.now(
            ZoneInfo("Asia/Kolkata")
        ).date()

        if purchase_data.purchase_date > today_in_india:
            raise HTTPException(
                status_code=400,
                detail="Future purchase dates are not allowed.",
            )

        product = None

        if item.product_id is not None:
            product = db.query(Product).filter(
                Product.id == item.product_id
            ).first()

            if product is None:
                raise HTTPException(
                    status_code=404,
                    detail="Linked inventory product not found.",
                )

        else:
            product = db.query(Product).filter(
                func.lower(Product.name)
                == item.product_name.strip().lower()
            ).first()

        if product is None:
            if not purchase_data.category:
                raise HTTPException(
                    status_code=422,
                    detail="Category is required to add a new inventory product.",
                )

            if purchase_data.expiry is None:
                raise HTTPException(
                    status_code=422,
                    detail="Expiry date is required to add a new inventory product.",
                )

            product = Product(
                name=item.product_name,
                brand=purchase_data.brand,
                barcode=purchase_data.barcode,
                category=purchase_data.category,
                quantity=item.required_quantity,
                unit=item.unit,
                expiry=purchase_data.expiry,
                price=purchase_data.unit_price or 0,
            )

            db.add(product)
            db.flush()

            item.product_id = product.id

        else:
            old_quantity = product.quantity

            product.quantity += item.required_quantity

            if purchase_data.unit_price is not None:
                product.price = purchase_data.unit_price

            item.product_id = product.id

            check_stock_notification(
                product,
                old_quantity,
                db,
            )

        new_purchase = None

        # Only create a Spending record when the user enters a cost.
        if purchase_data.unit_price is not None:
            total_price = (
                item.required_quantity * purchase_data.unit_price
            )

            new_purchase = Purchase(
                product_name=item.product_name,
                category=product.category,
                quantity=item.required_quantity,
                unit=item.unit,
                unit_price=purchase_data.unit_price,
                total_price=total_price,
                purchase_date=purchase_data.purchase_date,
                platform=purchase_data.platform,
                bill_reference=purchase_data.bill_reference,
            )

            db.add(new_purchase)

        item.is_purchased = True

        db.commit()

        db.refresh(item)
        db.refresh(product)

        if new_purchase is not None:
            db.refresh(new_purchase)

        return {
            "message": "Purchase completed successfully.",
            "item": {
                "id": item.id,
                "product_id": item.product_id,
                "product_name": item.product_name,
                "required_quantity": item.required_quantity,
                "unit": item.unit,
                "is_purchased": item.is_purchased,
            },
            "product": {
                "id": product.id,
                "name": product.name,
                "quantity": product.quantity,
                "unit": product.unit,
            },
            "purchase": (
                {
                    "id": new_purchase.id,
                    "product_name": new_purchase.product_name,
                    "quantity": new_purchase.quantity,
                    "unit_price": new_purchase.unit_price,
                    "total_price": new_purchase.total_price,
                    "purchase_date": new_purchase.purchase_date,
                }
                if new_purchase is not None
                else None
            ),
        }

    except Exception:
        db.rollback()
        raise


@router.delete("/{item_id}")
def remove_from_shopping_list(
    item_id: int,
    db: Session = Depends(get_db),
):
    item = db.query(ShoppingItem).filter(
        ShoppingItem.id == item_id
    ).first()

    if item is None:
        raise HTTPException(
            status_code=404,
            detail="Shopping item not found",
        )

    db.delete(item)
    db.commit()

    return {
        "message": "Item removed successfully"
    }

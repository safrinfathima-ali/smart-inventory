from datetime import date

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.deps import get_current_user
from app.database import get_db
from app.models.shopping_item import ShoppingItem
from app.models.product import Product
from app.models.purchase import Purchase
from app.models.user import User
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

# Pending list rule: stock less than 2 (0 or 1) OR product already expired
LOW_STOCK_LIMIT = 2  # quantity < LOW_STOCK_LIMIT


def _is_expired(product: Product) -> bool:
    if product.expiry is None:
        return False
    return product.expiry < date.today()


def _needs_shopping(product: Product) -> bool:
    """Only low stock (< 2) or expired products belong on the pending list."""
    try:
        qty = float(product.quantity or 0)
    except (TypeError, ValueError):
        qty = 0
    return qty < LOW_STOCK_LIMIT or _is_expired(product)


def sync_pending_shopping_list(db: Session, user_id: int) -> None:
    """
    Keep pending shopping items in sync with inventory rules:
    - Ensure every low-stock or expired product has a pending row
    - Remove pending rows for products that are healthy (stock >= 2 and not expired)
    - Remove orphan pending rows with no product link (not driven by inventory rules)
    """
    products = db.query(Product).filter(Product.user_id == user_id).all()
    product_by_id = {p.id: p for p in products}

    pending_items = (
        db.query(ShoppingItem)
        .filter(
            ShoppingItem.user_id == user_id,
            ShoppingItem.is_purchased.is_(False),
        )
        .all()
    )

    # Drop pending items that no longer qualify
    for item in pending_items:
        if item.product_id is None:
            # Manual / non-inventory rows are not part of the auto pending rules
            db.delete(item)
            continue

        product = product_by_id.get(item.product_id)
        if product is None:
            db.delete(item)
            continue

        if not _needs_shopping(product):
            db.delete(item)

    # Ensure low-stock / expired products appear as pending
    existing_pending_product_ids = {
        item.product_id
        for item in db.query(ShoppingItem)
        .filter(
            ShoppingItem.user_id == user_id,
            ShoppingItem.is_purchased.is_(False),
            ShoppingItem.product_id.isnot(None),
        )
        .all()
        if item.product_id is not None
    }

    for product in products:
        if not _needs_shopping(product):
            continue
        if product.id in existing_pending_product_ids:
            # Keep name/unit fresh
            item = (
                db.query(ShoppingItem)
                .filter(
                    ShoppingItem.user_id == user_id,
                    ShoppingItem.product_id == product.id,
                    ShoppingItem.is_purchased.is_(False),
                )
                .first()
            )
            if item:
                item.product_name = product.name
                item.unit = product.unit
            continue

        # Re-open a purchased row for same product if present, else create
        previous = (
            db.query(ShoppingItem)
            .filter(
                ShoppingItem.user_id == user_id,
                ShoppingItem.product_id == product.id,
            )
            .order_by(ShoppingItem.id.desc())
            .first()
        )
        if previous and previous.is_purchased:
            previous.is_purchased = False
            previous.required_quantity = 1
            previous.product_name = product.name
            previous.unit = product.unit
        elif previous is None:
            db.add(
                ShoppingItem(
                    user_id=user_id,
                    product_id=product.id,
                    product_name=product.name,
                    required_quantity=1,
                    unit=product.unit or "Pieces",
                    is_purchased=False,
                )
            )
        else:
            # pending already handled via existing_pending_product_ids
            pass

    db.commit()


def find_duplicate_item(product_name: str, db: Session, user_id: int):
    return (
        db.query(ShoppingItem)
        .filter(
            ShoppingItem.user_id == user_id,
            func.lower(ShoppingItem.product_name) == product_name.strip().lower(),
            ShoppingItem.is_purchased.is_(False),
        )
        .first()
    )


@router.get("/")
def get_shopping_list(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    sync_pending_shopping_list(db, current_user.id)
    return (
        db.query(ShoppingItem)
        .filter(ShoppingItem.user_id == current_user.id)
        .order_by(ShoppingItem.date_added.desc())
        .all()
    )


@router.post("/manual", status_code=status.HTTP_201_CREATED)
def add_manual_item(
    item_data: ShoppingItemCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Manual add is only allowed when the name matches an inventory product
    that is low stock or expired. Otherwise reject.
    """
    product = (
        db.query(Product)
        .filter(
            Product.user_id == current_user.id,
            func.lower(Product.name) == item_data.product_name.strip().lower(),
        )
        .first()
    )
    if product is None:
        raise HTTPException(
            status_code=400,
            detail=(
                "Pending list only includes inventory products that are low stock "
                "(less than 2) or expired. Add the product in Inventory first."
            ),
        )
    if not _needs_shopping(product):
        raise HTTPException(
            status_code=400,
            detail=(
                "This product is not low stock or expired, so it is not added to the pending list."
            ),
        )

    existing = find_duplicate_item(item_data.product_name, db, current_user.id)
    if existing:
        raise HTTPException(
            status_code=409,
            detail="This product is already in your shopping list.",
        )

    shopping_item = ShoppingItem(
        user_id=current_user.id,
        product_id=product.id,
        product_name=product.name,
        required_quantity=item_data.required_quantity,
        unit=item_data.unit or product.unit,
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
    current_user: User = Depends(get_current_user),
):
    product = (
        db.query(Product)
        .filter(Product.id == product_id, Product.user_id == current_user.id)
        .first()
    )
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")

    if not _needs_shopping(product):
        raise HTTPException(
            status_code=400,
            detail="Only low-stock (less than 2) or expired products can be added to the pending list.",
        )

    existing = (
        db.query(ShoppingItem)
        .filter(
            ShoppingItem.user_id == current_user.id,
            ShoppingItem.product_id == product.id,
            ShoppingItem.is_purchased.is_(False),
        )
        .first()
    )
    if existing:
        return existing

    previous = (
        db.query(ShoppingItem)
        .filter(
            ShoppingItem.user_id == current_user.id,
            ShoppingItem.product_id == product.id,
        )
        .order_by(ShoppingItem.id.desc())
        .first()
    )
    if previous and previous.is_purchased:
        previous.is_purchased = False
        previous.required_quantity = 1
        previous.product_name = product.name
        previous.unit = product.unit
        db.commit()
        db.refresh(previous)
        return previous

    item = ShoppingItem(
        user_id=current_user.id,
        product_id=product.id,
        product_name=product.name,
        required_quantity=1,
        unit=product.unit,
        is_purchased=False,
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


@router.patch("/{item_id}/quantity")
def update_required_quantity(
    item_id: int,
    payload: ShoppingQuantityUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    item = (
        db.query(ShoppingItem)
        .filter(ShoppingItem.id == item_id, ShoppingItem.user_id == current_user.id)
        .first()
    )
    if not item:
        raise HTTPException(status_code=404, detail="Shopping item not found")
    item.required_quantity = payload.required_quantity
    db.commit()
    db.refresh(item)
    return item


@router.post("/{item_id}/purchase")
def purchase_shopping_item(
    item_id: int,
    payload: ShoppingPurchaseCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    item = (
        db.query(ShoppingItem)
        .filter(ShoppingItem.id == item_id, ShoppingItem.user_id == current_user.id)
        .first()
    )
    if not item:
        raise HTTPException(status_code=404, detail="Shopping item not found")

    qty = item.required_quantity
    unit = item.unit
    name = item.product_name

    if payload.unit_price is not None:
        total = float(payload.unit_price) * qty
        purchase = Purchase(
            user_id=current_user.id,
            product_name=name,
            category=payload.category or "Other",
            quantity=qty,
            unit=unit,
            unit_price=float(payload.unit_price),
            total_price=total,
            purchase_date=payload.purchase_date or date.today(),
            platform=payload.platform,
            bill_reference=payload.bill_reference,
        )
        db.add(purchase)

    product = None
    if item.product_id:
        product = (
            db.query(Product)
            .filter(Product.id == item.product_id, Product.user_id == current_user.id)
            .first()
        )

    if product is None:
        product = (
            db.query(Product)
            .filter(
                Product.user_id == current_user.id,
                func.lower(Product.name) == name.lower(),
            )
            .first()
        )

    if product:
        old_qty = product.quantity
        product.quantity = product.quantity + qty
        if payload.expiry:
            product.expiry = payload.expiry
        if payload.brand:
            product.brand = payload.brand
        if payload.barcode:
            product.barcode = payload.barcode
        if payload.unit_price is not None:
            product.price = float(payload.unit_price)
        check_stock_notification(product, old_qty, db, current_user)
    else:
        expiry = payload.expiry or date.today()
        product = Product(
            user_id=current_user.id,
            name=name,
            brand=payload.brand,
            barcode=payload.barcode,
            category=payload.category or "Other",
            quantity=qty,
            unit=unit,
            expiry=expiry,
            price=float(payload.unit_price or 0),
        )
        db.add(product)

    item.is_purchased = True
    db.commit()
    if product:
        db.refresh(product)
    db.refresh(item)
    return {"message": "Purchase recorded", "item": item, "product": product}


@router.delete("/{item_id}")
def remove_from_shopping_list(
    item_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    item = (
        db.query(ShoppingItem)
        .filter(ShoppingItem.id == item_id, ShoppingItem.user_id == current_user.id)
        .first()
    )
    if not item:
        raise HTTPException(status_code=404, detail="Shopping item not found")
    db.delete(item)
    db.commit()
    return {"message": "Item removed from shopping list"}

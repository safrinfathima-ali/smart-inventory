from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.core.deps import get_current_user
from app.database import get_db
from app.models.product import Product as ProductDB
from app.models.shopping_item import ShoppingItem
from app.models.notification import Notification
from app.models.user import User

from app.schemas.product import (
    Product as ProductSchema,
    ProductCreate,
    ProductUpdate,
    QuantityChange,
)

router = APIRouter(
    prefix="/api/products",
    tags=["Products"],
)

LOW_STOCK_THRESHOLD = 1  # low when quantity <= 1 (less than 2)


def add_to_shopping_if_low(product: ProductDB, db: Session, user_id: int):
    if product.quantity > LOW_STOCK_THRESHOLD:
        return

    existing_item = (
        db.query(ShoppingItem)
        .filter(
            ShoppingItem.user_id == user_id,
            ShoppingItem.product_id == product.id,
        )
        .first()
    )

    if existing_item is None:
        existing_item = (
            db.query(ShoppingItem)
            .filter(
                ShoppingItem.user_id == user_id,
                ShoppingItem.product_name.ilike(product.name),
            )
            .first()
        )

    if existing_item is None:
        shopping_item = ShoppingItem(
            user_id=user_id,
            product_id=product.id,
            product_name=product.name,
            required_quantity=1,
            unit=product.unit,
            is_purchased=False,
        )
        db.add(shopping_item)
    elif existing_item.is_purchased:
        existing_item.is_purchased = False
        existing_item.required_quantity = 1


def check_stock_notification(
    product: ProductDB, old_quantity: float, db: Session, user: User
):
    if not user.notify_low_stock:
        return

    new_quantity = product.quantity

    if new_quantity <= 0 and old_quantity > 0:
        notification = Notification(
            user_id=user.id,
            title="Out of Stock",
            message=f"{product.name} is currently out of stock.",
            type="out_of_stock",
        )
        db.add(notification)

    elif 0 < new_quantity <= LOW_STOCK_THRESHOLD and (
        old_quantity <= 0 or old_quantity > LOW_STOCK_THRESHOLD
    ):
        notification = Notification(
            user_id=user.id,
            title="Low Stock Alert",
            message=(
                f"Only {new_quantity:g} {product.unit} "
                f"of {product.name} remaining."
            ),
            type="low_stock",
        )
        db.add(notification)


def check_initial_stock_notification(product: ProductDB, db: Session, user: User):
    if not user.notify_low_stock:
        return

    if product.quantity <= 0:
        notification = Notification(
            user_id=user.id,
            title="Out of Stock",
            message=f"{product.name} is currently out of stock.",
            type="out_of_stock",
        )
        db.add(notification)
    elif product.quantity <= LOW_STOCK_THRESHOLD:
        notification = Notification(
            user_id=user.id,
            title="Low Stock Alert",
            message=(
                f"Only {product.quantity:g} {product.unit} "
                f"of {product.name} remaining."
            ),
            type="low_stock",
        )
        db.add(notification)


@router.get("", response_model=list[ProductSchema])
def get_products(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return (
        db.query(ProductDB)
        .filter(ProductDB.user_id == current_user.id)
        .all()
    )


@router.post(
    "",
    response_model=ProductSchema,
    status_code=status.HTTP_201_CREATED,
)
def create_product(
    product_data: ProductCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    product = ProductDB(
        **product_data.model_dump(),
        user_id=current_user.id,
    )

    db.add(product)
    db.flush()

    add_to_shopping_if_low(product, db, current_user.id)
    check_initial_stock_notification(product, db, current_user)

    db.commit()
    db.refresh(product)
    return product


@router.get("/{product_id}", response_model=ProductSchema)
def get_product(
    product_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    product = (
        db.query(ProductDB)
        .filter(
            ProductDB.id == product_id,
            ProductDB.user_id == current_user.id,
        )
        .first()
    )
    if product is None:
        raise HTTPException(status_code=404, detail="Product not found")
    return product


@router.put("/{product_id}", response_model=ProductSchema)
def update_product(
    product_id: int,
    product_data: ProductUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    product = (
        db.query(ProductDB)
        .filter(
            ProductDB.id == product_id,
            ProductDB.user_id == current_user.id,
        )
        .first()
    )
    if product is None:
        raise HTTPException(status_code=404, detail="Product not found")

    old_quantity = product.quantity
    for key, value in product_data.model_dump().items():
        setattr(product, key, value)

    add_to_shopping_if_low(product, db, current_user.id)
    check_stock_notification(product, old_quantity, db, current_user)

    db.commit()
    db.refresh(product)
    return product


@router.delete("/{product_id}")
def delete_product(
    product_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    product = (
        db.query(ProductDB)
        .filter(
            ProductDB.id == product_id,
            ProductDB.user_id == current_user.id,
        )
        .first()
    )
    if product is None:
        raise HTTPException(status_code=404, detail="Product not found")

    db.delete(product)
    db.commit()
    return {"message": "Product deleted successfully"}


@router.patch(
    "/{product_id}/quantity",
    response_model=ProductSchema,
)
def change_quantity(
    product_id: int,
    quantity_change: QuantityChange,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    product = (
        db.query(ProductDB)
        .filter(
            ProductDB.id == product_id,
            ProductDB.user_id == current_user.id,
        )
        .first()
    )
    if product is None:
        raise HTTPException(status_code=404, detail="Product not found")

    old_quantity = product.quantity
    new_quantity = old_quantity + quantity_change.amount

    if new_quantity < 0:
        raise HTTPException(
            status_code=400,
            detail="Quantity cannot be negative",
        )

    product.quantity = new_quantity
    add_to_shopping_if_low(product, db, current_user.id)
    check_stock_notification(product, old_quantity, db, current_user)

    db.commit()
    db.refresh(product)
    return product

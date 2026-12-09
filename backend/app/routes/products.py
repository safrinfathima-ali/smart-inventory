
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.product import Product as ProductDB
from app.models.shopping_item import ShoppingItem
from app.models.notification import Notification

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

LOW_STOCK_THRESHOLD = 2


def add_to_shopping_if_low(product, db):
    if product.quantity > LOW_STOCK_THRESHOLD:
        return

    existing_item = db.query(ShoppingItem).filter(
        ShoppingItem.product_id == product.id
    ).first()

    if existing_item is None:
        existing_item = db.query(ShoppingItem).filter(
            ShoppingItem.product_name.ilike(product.name)
        ).first()

    if existing_item is None:
        shopping_item = ShoppingItem(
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
        return

    existing_item = db.query(ShoppingItem).filter(
        ShoppingItem.product_id == product.id
    ).first()

    if existing_item is None:
        existing_item = db.query(ShoppingItem).filter(
            ShoppingItem.product_name.ilike(product.name)
        ).first()

    if existing_item is None:
        shopping_item = ShoppingItem(
            product_id=product.id,
            product_name=product.name,
            required_quantity=1,
            unit=product.unit,
        )
        db.add(shopping_item)


def check_stock_notification(product, old_quantity, db):
    new_quantity = product.quantity

    if new_quantity <= 0 and old_quantity > 0:
        notification = Notification(
            title="Out of Stock",
            message=f"{product.name} is currently out of stock.",
            type="out_of_stock",
        )
        db.add(notification)

    elif (
        0 < new_quantity <= LOW_STOCK_THRESHOLD
        and (
            old_quantity <= 0
            or old_quantity > LOW_STOCK_THRESHOLD
        )
    ):
        notification = Notification(
            title="Low Stock Alert",
            message=(
                f"Only {new_quantity:g} {product.unit} "
                f"of {product.name} remaining."
            ),
            type="low_stock",
        )
        db.add(notification)


def check_initial_stock_notification(product, db):
    if product.quantity <= 0:
        notification = Notification(
            title="Out of Stock",
            message=f"{product.name} is currently out of stock.",
            type="out_of_stock",
        )
        db.add(notification)

    elif product.quantity <= LOW_STOCK_THRESHOLD:
        notification = Notification(
            title="Low Stock Alert",
            message=(
                f"Only {product.quantity:g} {product.unit} "
                f"of {product.name} remaining."
            ),
            type="low_stock",
        )
        db.add(notification)


@router.get("", response_model=list[ProductSchema])
def get_products(db: Session = Depends(get_db)):
    return db.query(ProductDB).all()


@router.post(
    "",
    response_model=ProductSchema,
    status_code=status.HTTP_201_CREATED,
)
def create_product(
    product_data: ProductCreate,
    db: Session = Depends(get_db),
):
    product = ProductDB(**product_data.model_dump())

    db.add(product)
    db.flush()

    add_to_shopping_if_low(product, db)
    check_initial_stock_notification(product, db)

    db.commit()
    db.refresh(product)

    return product


@router.get("/{product_id}", response_model=ProductSchema)
def get_product(
    product_id: int,
    db: Session = Depends(get_db),
):
    product = db.query(ProductDB).filter(
        ProductDB.id == product_id
    ).first()

    if product is None:
        raise HTTPException(
            status_code=404,
            detail="Product not found",
        )

    return product


@router.put("/{product_id}", response_model=ProductSchema)
def update_product(
    product_id: int,
    product_data: ProductUpdate,
    db: Session = Depends(get_db),
):
    product = db.query(ProductDB).filter(
        ProductDB.id == product_id
    ).first()

    if product is None:
        raise HTTPException(
            status_code=404,
            detail="Product not found",
        )

    old_quantity = product.quantity

    for key, value in product_data.model_dump().items():
        setattr(product, key, value)

    add_to_shopping_if_low(product, db)
    check_stock_notification(product, old_quantity, db)

    db.commit()
    db.refresh(product)

    return product


@router.delete("/{product_id}")
def delete_product(
    product_id: int,
    db: Session = Depends(get_db),
):
    product = db.query(ProductDB).filter(
        ProductDB.id == product_id
    ).first()

    if product is None:
        raise HTTPException(
            status_code=404,
            detail="Product not found",
        )

    db.delete(product)
    db.commit()

    return {
        "message": "Product deleted successfully"
    }


@router.patch(
    "/{product_id}/quantity",
    response_model=ProductSchema,
)
def change_quantity(
    product_id: int,
    quantity_change: QuantityChange,
    db: Session = Depends(get_db),
):
    product = db.query(ProductDB).filter(
        ProductDB.id == product_id
    ).first()

    if product is None:
        raise HTTPException(
            status_code=404,
            detail="Product not found",
        )

    old_quantity = product.quantity
    new_quantity = old_quantity + quantity_change.amount

    if new_quantity < 0:
        raise HTTPException(
            status_code=400,
            detail="Quantity cannot be negative",
        )

    product.quantity = new_quantity

    add_to_shopping_if_low(product, db)
    check_stock_notification(product, old_quantity, db)

    db.commit()
    db.refresh(product)

    return product

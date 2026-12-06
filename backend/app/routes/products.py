
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.product import Product as ProductDB
from app.models.shopping_item import ShoppingItem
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
    existing_item = db.query(ShoppingItem).filter(
        ShoppingItem.product_id == product.id
    ).first()

    if product.quantity <= LOW_STOCK_THRESHOLD:
        if existing_item is None:
            shopping_item = ShoppingItem(
                product_id=product.id,
                product_name=product.name,
            )
            db.add(shopping_item)

    else:
        if existing_item is not None:
            db.delete(existing_item)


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

    for key, value in product_data.model_dump().items():
        setattr(product, key, value)

    add_to_shopping_if_low(product, db)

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

    new_quantity = product.quantity + quantity_change.amount

    if new_quantity < 0:
        raise HTTPException(
            status_code=400,
            detail="Quantity cannot be negative",
        )

    product.quantity = new_quantity

    add_to_shopping_if_low(product, db)

    db.commit()
    db.refresh(product)

    return product

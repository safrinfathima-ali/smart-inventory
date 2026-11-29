
from fastapi import APIRouter, HTTPException, status

from app.schemas.product import (
    Product,
    ProductCreate,
    ProductUpdate,
    QuantityChange,
)

router = APIRouter(
    prefix="/api/products",
    tags=["Products"],
)

products: dict[int, Product] = {}
next_id = 1


@router.get("", response_model=list[Product])
def get_products():
    return list(products.values())


@router.post(
    "",
    response_model=Product,
    status_code=status.HTTP_201_CREATED,
)
def create_product(product_data: ProductCreate):
    global next_id

    product = Product(
        id=next_id,
        **product_data.model_dump(),
    )

    products[next_id] = product
    next_id += 1

    return product


@router.get("/{product_id}", response_model=Product)
def get_product(product_id: int):
    product = products.get(product_id)

    if product is None:
        raise HTTPException(
            status_code=404,
            detail="Product not found",
        )

    return product


@router.put("/{product_id}", response_model=Product)
def update_product(
    product_id: int,
    product_data: ProductUpdate,
):
    if product_id not in products:
        raise HTTPException(
            status_code=404,
            detail="Product not found",
        )

    updated_product = Product(
        id=product_id,
        **product_data.model_dump(),
    )

    products[product_id] = updated_product

    return updated_product


@router.delete("/{product_id}")
def delete_product(product_id: int):
    if product_id not in products:
        raise HTTPException(
            status_code=404,
            detail="Product not found",
        )

    del products[product_id]

    return {
        "message": "Product deleted successfully"
    }


@router.patch(
    "/{product_id}/quantity",
    response_model=Product,
)
def change_quantity(
    product_id: int,
    quantity_change: QuantityChange,
):
    product = products.get(product_id)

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

    updated_product = product.model_copy(
        update={"quantity": new_quantity}
    )

    products[product_id] = updated_product

    return updated_product

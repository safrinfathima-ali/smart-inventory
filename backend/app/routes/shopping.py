
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.shopping_item import ShoppingItem
from app.models.product import Product

router = APIRouter(
    prefix="/shopping",
    tags=["Shopping"],
)


@router.get("/")
def get_shopping_list(db: Session = Depends(get_db)):
    return db.query(ShoppingItem).order_by(
        ShoppingItem.date_added.desc()
    ).all()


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

    shopping_item = ShoppingItem(
        product_id=product.id,
        product_name=product.name,
    )

    db.add(shopping_item)
    db.commit()
    db.refresh(shopping_item)

    return shopping_item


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

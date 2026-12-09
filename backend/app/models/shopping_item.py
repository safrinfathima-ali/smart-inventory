
from sqlalchemy import (
    Column,
    Integer,
    String,
    DateTime,
    ForeignKey,
    Float,
    Boolean,
    text,
)
from sqlalchemy.sql import func

from app.database import Base


class ShoppingItem(Base):
    __tablename__ = "shopping_items"

    id = Column(Integer, primary_key=True, index=True)

    product_id = Column(
        Integer,
        ForeignKey("products.id"),
        nullable=True,
    )

    product_name = Column(String, nullable=False)

    required_quantity = Column(
        Float,
        nullable=False,
        default=1,
        server_default=text("1"),
    )

    unit = Column(
        String,
        nullable=False,
        default="Pieces",
        server_default=text("'Pieces'"),
    )

    is_purchased = Column(
        Boolean,
        nullable=False,
        default=False,
        server_default=text("0"),
    )

    date_added = Column(
        DateTime(timezone=True),
        server_default=func.now(),
    )

from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    false,
    text,
)
from sqlalchemy.orm import backref, relationship
from sqlalchemy.sql import func

from app.database import Base


class ShoppingItem(Base):
    __tablename__ = "shopping_items"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)

    product_id = Column(
        Integer,
        ForeignKey("products.id", ondelete="SET NULL"),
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
        server_default=false(),
    )

    date_added = Column(
        DateTime(timezone=True),
        server_default=func.now(),
    )

    user = relationship(
        "User",
        backref=backref("shopping_items", cascade="all, delete-orphan", passive_deletes=True),
    )

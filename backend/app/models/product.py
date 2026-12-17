from sqlalchemy import Column, Date, Float, ForeignKey, Integer, String
from sqlalchemy.orm import backref, relationship

from app.database import Base


class Product(Base):
    __tablename__ = "products"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)

    name = Column(String, nullable=False)
    brand = Column(String, nullable=True)
    barcode = Column(String, nullable=True, index=True)
    category = Column(String, nullable=False)
    quantity = Column(Float, nullable=False, default=0)
    unit = Column(String, nullable=False)
    expiry = Column(Date, nullable=False)
    price = Column(Float, nullable=False, default=0)

    user = relationship(
        "User",
        backref=backref("products", cascade="all, delete-orphan", passive_deletes=True),
    )

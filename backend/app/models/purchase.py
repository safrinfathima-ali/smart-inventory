from datetime import date

from sqlalchemy import Column, Date, Float, ForeignKey, Integer, String
from sqlalchemy.orm import backref, relationship

from app.database import Base


class Purchase(Base):
    __tablename__ = "purchases"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)

    product_name = Column(String, nullable=False)
    category = Column(String, nullable=False)

    quantity = Column(Float, nullable=False, default=1)
    unit = Column(String, nullable=False, default="Pieces")

    unit_price = Column(Float, nullable=False)
    total_price = Column(Float, nullable=False)

    purchase_date = Column(Date, nullable=False, default=date.today)

    platform = Column(String, nullable=True)
    bill_reference = Column(String, nullable=True)

    user = relationship(
        "User",
        backref=backref("purchases", cascade="all, delete-orphan", passive_deletes=True),
    )

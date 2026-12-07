
from datetime import date

from sqlalchemy import Column, Date, Float, Integer, String

from app.database import Base


class Purchase(Base):
    __tablename__ = "purchases"

    id = Column(Integer, primary_key=True, index=True)

    product_name = Column(String, nullable=False)
    category = Column(String, nullable=False)

    quantity = Column(Float, nullable=False, default=1)
    unit = Column(String, nullable=False, default="Pieces")

    unit_price = Column(Float, nullable=False)
    total_price = Column(Float, nullable=False)

    purchase_date = Column(Date, nullable=False, default=date.today)

    platform = Column(String, nullable=True)
    bill_reference = Column(String, nullable=True)

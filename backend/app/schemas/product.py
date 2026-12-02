
from datetime import date

from pydantic import BaseModel, ConfigDict, Field


class ProductCreate(BaseModel):
    name: str = Field(min_length=1)
    brand: str | None = None
    barcode: str | None = None
    category: str
    quantity: float = Field(ge=0)
    unit: str
    expiry: date
    price: float = Field(ge=0)


class ProductUpdate(ProductCreate):
    pass


class Product(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    brand: str | None = None
    barcode: str | None = None
    category: str
    quantity: float
    unit: str
    expiry: date
    price: float


class QuantityChange(BaseModel):
    amount: float


from datetime import date

from pydantic import BaseModel, ConfigDict, Field, field_validator


class ProductCreate(BaseModel):
    name: str = Field(min_length=1)
    brand: str | None = None
    barcode: str | None = None
    category: str = Field(min_length=1)
    quantity: float = Field(ge=0, allow_inf_nan=False)
    unit: str = Field(min_length=1)
    expiry: date
    price: float = Field(ge=0, allow_inf_nan=False)

    @field_validator("name", "category", "unit", mode="before")
    @classmethod
    def validate_required_text(cls, value):
        if isinstance(value, str):
            value = value.strip()
        return value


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
    amount: float = Field(allow_inf_nan=False)

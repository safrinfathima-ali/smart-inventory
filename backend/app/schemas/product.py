
from datetime import date

from pydantic import BaseModel, ConfigDict, Field, field_validator


class ProductCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    brand: str | None = Field(default=None, max_length=100)
    barcode: str | None = Field(default=None, max_length=100)
    category: str = Field(min_length=1, max_length=100)
    quantity: float = Field(ge=0, le=1_000_000_000, allow_inf_nan=False)
    unit: str = Field(min_length=1, max_length=50)
    expiry: date
    price: float = Field(ge=0, le=1_000_000_000, allow_inf_nan=False)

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

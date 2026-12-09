
from datetime import date

from pydantic import BaseModel, Field, field_validator


class ShoppingItemCreate(BaseModel):
    product_name: str = Field(min_length=1, max_length=200)
    required_quantity: float = Field(gt=0, allow_inf_nan=False)
    unit: str = Field(min_length=1, max_length=50)

    @field_validator("product_name", "unit", mode="before")
    @classmethod
    def clean_text(cls, value):
        if isinstance(value, str):
            value = value.strip()
        return value


class ShoppingQuantityUpdate(BaseModel):
    required_quantity: float = Field(gt=0, allow_inf_nan=False)


class ShoppingStatusUpdate(BaseModel):
    is_purchased: bool


class ShoppingPurchaseCreate(BaseModel):
    # Optional: leave empty to skip Spending.
    unit_price: float | None = Field(
        default=None,
        ge=0,
        allow_inf_nan=False,
    )

    purchase_date: date = Field(default_factory=date.today)

    category: str | None = Field(default=None, max_length=100)
    expiry: date | None = None

    brand: str | None = Field(default=None, max_length=100)
    barcode: str | None = Field(default=None, max_length=100)

    platform: str | None = None
    bill_reference: str | None = None

    @field_validator(
        "category",
        "brand",
        "barcode",
        "platform",
        "bill_reference",
        mode="before",
    )
    @classmethod
    def clean_optional_text(cls, value):
        if isinstance(value, str):
            value = value.strip()
            return value or None
        return value


from datetime import date, datetime
from zoneinfo import ZoneInfo

from pydantic import BaseModel, ConfigDict, Field, field_validator


class PurchaseCreate(BaseModel):
    product_name: str = Field(min_length=1, max_length=200)
    category: str = Field(min_length=1, max_length=100)
    quantity: float = Field(gt=0)
    unit: str = Field(min_length=1, max_length=50)
    unit_price: float = Field(ge=0)
    total_price: float = Field(ge=0)
    purchase_date: date
    platform: str | None = None
    bill_reference: str | None = None

    @field_validator("purchase_date")
    @classmethod
    def validate_purchase_date(cls, value: date):
        today_in_india = datetime.now(
            ZoneInfo("Asia/Kolkata")
        ).date()

        if value > today_in_india:
            raise ValueError("Future purchase dates are not allowed.")

        return value


class PurchaseResponse(PurchaseCreate):
    id: int

    model_config = ConfigDict(from_attributes=True)


class SpendingSummary(BaseModel):
    total_spending: float
    today_spending: float
    monthly_spending: float
    purchase_count: int

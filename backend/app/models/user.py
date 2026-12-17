from sqlalchemy import Boolean, Column, DateTime, Integer, String, Text
from sqlalchemy.sql import func

from app.database import Base


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String(255), unique=True, index=True, nullable=False)
    hashed_password = Column(String(255), nullable=False)
    name = Column(String(150), nullable=False, default="")
    profile_picture = Column(Text, nullable=True)  # base64 or URL

    # Settings stored on user for simplicity
    theme = Column(String(20), nullable=False, default="system")  # light | dark | system
    notify_low_stock = Column(Boolean, nullable=False, default=True)
    notify_expiry = Column(Boolean, nullable=False, default=True)
    notify_shopping = Column(Boolean, nullable=False, default=True)

    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
    updated_at = Column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

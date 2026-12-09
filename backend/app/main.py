
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.database import Base, engine

from app.models.product import Product
from app.models.shopping_item import ShoppingItem
from app.models.purchase import Purchase
from app.models.notification import Notification

from app.routes.products import router as products_router
from app.routes.shopping import router as shopping_router
from app.routes.spending import router as spending_router
from app.routes.notifications import router as notifications_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    Base.metadata.create_all(bind=engine)
    yield


app = FastAPI(
    title="Smart Inventory API",
    description="Backend API for Smart Inventory App",
    version="1.0.0",
    lifespan=lifespan,
)


# CORS configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:5175",
        "http://127.0.0.1:5175",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Register API routes
app.include_router(products_router)
app.include_router(shopping_router)
app.include_router(spending_router)
app.include_router(notifications_router)

@app.get("/")
def home():
    return {
        "message": "Smart Inventory API is running!"
    }


@app.get("/api/health")
def health_check():
    return {
        "status": "healthy",
        "message": "Backend is working correctly",
    }

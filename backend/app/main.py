import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.core.config import CORS_ORIGINS, IS_PRODUCTION, MAX_REQUEST_BYTES, PASSWORD_RESET_ENABLED
from app.core.mailer import describe_api_key
from app.database import IS_SQLITE, Base, check_database, engine

from app.models.user import User  # noqa: F401
from app.models.product import Product  # noqa: F401
from app.models.shopping_item import ShoppingItem  # noqa: F401
from app.models.purchase import Purchase  # noqa: F401
from app.models.notification import Notification  # noqa: F401

from app.routes.auth import router as auth_router
from app.routes.products import router as products_router
from app.routes.shopping import router as shopping_router
from app.routes.spending import router as spending_router
from app.routes.notifications import router as notifications_router
from app.routes.backup import router as backup_router

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("smart_inventory")


@asynccontextmanager
async def lifespan(app: FastAPI):
    if IS_SQLITE:
        Base.metadata.create_all(bind=engine)  # PostgreSQL uses `alembic upgrade head`
    if IS_PRODUCTION and not CORS_ORIGINS:
        logger.warning("CORS_ORIGINS is empty: no website will be allowed to call this API.")
    if PASSWORD_RESET_ENABLED:
        level, message = describe_api_key()
        getattr(logger, level)("Password reset e-mail is ON. %s", message)
    else:
        logger.info("Password reset e-mail is OFF (BREVO_API_KEY, EMAIL_FROM_ADDRESS and FRONTEND_URL must all be set).")
    yield


app = FastAPI(
    title="Smart Inventory API",
    description="Backend API for Smart Inventory App – multi-user household inventory",
    version="2.0.0",
    lifespan=lifespan,
    # The interactive API docs are only available on your own computer.
    docs_url=None if IS_PRODUCTION else "/docs",
    redoc_url=None if IS_PRODUCTION else "/redoc",
    openapi_url=None if IS_PRODUCTION else "/openapi.json",
)

# Login uses an "Authorization: Bearer ..." header, not cookies, so credentials
# are not needed and only the websites listed in CORS_ORIGINS are allowed.
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    max_age=600,
)


class _BodySizeLimit:
    """Reject oversized request bodies before they are read."""

    def __init__(self, asgi_app, max_bytes: int):
        self.app = asgi_app
        self.max_bytes = max_bytes

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            for name, value in scope["headers"]:
                if name == b"content-length":
                    try:
                        too_big = int(value) > self.max_bytes
                    except ValueError:
                        too_big = True
                    if too_big:
                        response = JSONResponse({"detail": "Request is too large."}, status_code=413)
                        await response(scope, receive, send)
                        return
        await self.app(scope, receive, send)


app.add_middleware(_BodySizeLimit, max_bytes=MAX_REQUEST_BYTES)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Frame-Options"] = "DENY"
    if request.url.path.startswith("/api/") and request.url.path != "/api/health":
        # Private data must never be stored by browsers, proxies or the service worker.
        response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError):
    # Same format as FastAPI's default, but without echoing the submitted values back
    # (they could contain passwords).
    errors = [
        {"loc": list(e.get("loc", [])), "msg": e.get("msg", "Invalid value"), "type": e.get("type", "value_error")}
        for e in exc.errors()
    ]
    return JSONResponse(status_code=422, content={"detail": errors})


@app.exception_handler(Exception)
async def unhandled_error_handler(request: Request, exc: Exception):
    # Log only WHAT went wrong and WHERE: never the message, request body or headers,
    # because those can contain passwords, tokens or personal data.
    logger.error("Unhandled %s on %s %s", type(exc).__name__, request.method, request.url.path)
    return JSONResponse(status_code=500, content={"detail": "Something went wrong on the server."})


app.include_router(auth_router)
app.include_router(products_router)
app.include_router(shopping_router)
app.include_router(spending_router)
app.include_router(notifications_router)
app.include_router(backup_router)


@app.get("/")
def home():
    return {"message": "Smart Inventory API is running!", "version": "2.0.0"}


@app.get("/api/health")
def health_check():
    # Does not touch the database, so uptime pings never wake it up.
    return {
        "status": "healthy",
        "message": "Backend is working correctly",
    }


@app.get("/api/health/db")
def health_check_database():
    ok = check_database()
    return JSONResponse(
        status_code=200 if ok else 503,
        content={"database": "ok" if ok else "unavailable"},
    )

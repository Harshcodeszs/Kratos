import asyncio
from contextlib import asynccontextmanager, suppress
from .community_cleanup import cleanup_loop
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from .community import router as community_router
from .profile import router
from .assessment import router as assessment_router
from .nutrition import router as nutrition_router
from .workout import router as workout_router
from .schedule import router as schedule_router
from .plan_pdf import router as plan_pdf_router
import logging

from .supplement import router as supplement_router
logging.basicConfig(level=logging.INFO)
@asynccontextmanager
async def lifespan(app: FastAPI):
    task = asyncio.create_task(cleanup_loop())

    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


app = FastAPI(title="Kratos API", lifespan=lifespan)
app.include_router(community_router)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5500",
        "http://127.0.0.1:5500",
        "https://kratos-frontend-eta.vercel.app",
    ],
    allow_methods=["GET", "PATCH", "PUT", "POST", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
    expose_headers=["Content-Disposition"],
)

app.include_router(router)
app.include_router(assessment_router)
app.include_router(nutrition_router)
app.include_router(workout_router)
app.include_router(schedule_router)
app.include_router(supplement_router)
app.include_router(plan_pdf_router)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}

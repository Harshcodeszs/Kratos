from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .profile import router
from .assessment import router as assessment_router
from .nutrition import router as nutrition_router
from .workout import router as workout_router
from .schedule import router as schedule_router

app = FastAPI(title="Kratos API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5500", "http://127.0.0.1:5500"],
    allow_methods=["GET", "PATCH", "PUT", "POST"],
    allow_headers=["Authorization", "Content-Type"],
)
app.include_router(router)
app.include_router(assessment_router)
app.include_router(nutrition_router)
app.include_router(workout_router)
app.include_router(schedule_router)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}

"""Optional Groq prose; invalid output never supplies or changes targets."""

import json
import re

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

FALLBACK = (
    "These numbers are estimates, not strict rules. Aim for varied meals and "
    "adjust gradually with a qualified professional if you have health concerns."
)
GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"


class Explanation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    explanation: str = Field(min_length=30, max_length=500)

    @field_validator("explanation")
    @classmethod
    def safe_plain_language(cls, value: str) -> str:
        value = value.strip()
        if (re.search(r"\d", value)
                or re.search(r"\b(?:prescri\w*|medicat\w*|diagnos\w*|fast\w*|starv\w*|purge\w*|guarantee\w*)\b", value, re.I)
                or any(ord(ch) < 32 for ch in value)):
            raise ValueError("Potentially unsafe or numeric guidance")
        return value


def explain(assessment: dict, targets: dict, key: str | None, http: httpx.Client) -> str:
    if not key:
        return FALLBACK
    context = {
        "age": assessment.get("age"), "sex": assessment.get("sex"),
        "goal": assessment.get("fitness_goal"),
        "daily_calories": str(targets["daily_calories"]),
    }
    try:
        response = http.post(
            GROQ_URL,
            headers={"Authorization": f"Bearer {key}"},
            json={
                "model": "openai/gpt-oss-20b",
                "temperature": 0,
                "max_completion_tokens": 300,
                "response_format": {"type": "json_object"},
                "messages": [
                    {"role": "system", "content": (
                        "Return JSON with exactly one string field, explanation. Give a short, "
                        "beginner-friendly, non-medical explanation of estimated nutrition targets. "
                        "Do not include any numbers, calorie prescriptions, diagnoses, or guarantees."
                    )},
                    {"role": "user", "content": json.dumps(context)},
                ],
            },
            timeout=5,
        )
        response.raise_for_status()
        content = response.json()["choices"][0]["message"]["content"]
        return Explanation.model_validate_json(content).explanation
    except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError, ValidationError):
        return FALLBACK

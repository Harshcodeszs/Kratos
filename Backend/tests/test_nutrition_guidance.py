import json

import httpx

from app.nutrition_guidance import explain, FALLBACK


def test_groq_explanation_cannot_replace_numeric_targets_or_receive_identity():
    requests = []

    def respond(request):
        requests.append(request)
        return httpx.Response(200, json={
            "choices": [{"message": {"content": json.dumps({
                "explanation": "These estimates are a starting point. Eat varied foods and adjust gradually with professional support."
            })}}],
        })

    with httpx.Client(transport=httpx.MockTransport(respond)) as client:
        result = explain(
            {"age": 30, "sex": "female", "fitness_goal": "maintenance", "email": "private@example.test"},
            {"daily_calories": "2249.83"}, "server-key", client,
        )
    assert result.startswith("These estimates")
    payload = json.loads(requests[0].content)
    assert payload["model"] == "openai/gpt-oss-20b"
    assert "private@example.test" not in requests[0].content.decode()
    assert requests[0].headers["authorization"] == "Bearer server-key"


def test_unsafe_or_nonconforming_ai_response_falls_back_without_changing_targets():
    for content in ('{"explanation":"Eat 700 kcal daily."}', 'not json',
                    '{"explanation":"Take prescription medication."}'):
        with httpx.Client(transport=httpx.MockTransport(
            lambda request: httpx.Response(200, json={"choices": [{"message": {"content": content}}]})
        )) as client:
            assert explain({"age": 30, "sex": "female", "fitness_goal": "maintenance"},
                           {"daily_calories": "2249.83"}, "key", client) == FALLBACK


def test_provider_outage_and_missing_key_use_fallback():
    with httpx.Client(transport=httpx.MockTransport(lambda request: httpx.Response(503))) as client:
        assert explain({}, {"daily_calories": "2249.83"}, "key", client) == FALLBACK
        assert explain({}, {}, None, client) == FALLBACK

import httpx

from app.supabase_client import SupabaseREST


def test_user_scoped_request_sends_only_public_key_and_current_token():
    seen = []

    def respond(request):
        seen.append(request)
        return httpx.Response(200, json=[])

    with httpx.Client(transport=httpx.MockTransport(respond)) as http:
        client = SupabaseREST("https://demo.supabase.co", "public-key", http)
        assert client.get("fitness_assessment", "first-token") == []
        assert client.get("fitness_assessment", "second-token") == []

    assert [r.headers["authorization"] for r in seen] == [
        "Bearer first-token", "Bearer second-token",
    ]
    assert all(r.headers["apikey"] == "public-key" for r in seen)
    assert all(r.url.path == "/rest/v1/fitness_assessment" for r in seen)


def test_table_name_cannot_change_request_destination():
    with httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(200))) as http:
        client = SupabaseREST("https://demo.supabase.co", "public-key", http)
        try:
            client.get("../auth/v1/admin/users", "token")
        except ValueError:
            pass
        else:
            raise AssertionError("Unsafe table name accepted")

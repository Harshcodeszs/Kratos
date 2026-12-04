from datetime import datetime, timedelta, timezone
from uuid import uuid4

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from jwt.algorithms import RSAAlgorithm

from app.auth import TokenVerifier

ISSUER = "https://demo.supabase.co/auth/v1"
USER_ID = str(uuid4())


@pytest.fixture
def keys():
    private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public = RSAAlgorithm.to_jwk(private.public_key(), as_dict=True)
    public["kid"] = "test-key"
    return private, {"keys": [public]}


def token(private, **overrides):
    now = datetime.now(timezone.utc)
    claims = {
        "iss": ISSUER, "aud": "authenticated", "sub": USER_ID,
        "role": "authenticated", "iat": now, "exp": now + timedelta(minutes=5),
    }
    claims.update(overrides)
    return jwt.encode(claims, private, algorithm="RS256", headers={"kid": "test-key"})


def test_verifier_accepts_signed_user_token(keys):
    private, jwks = keys
    assert TokenVerifier(ISSUER, lambda: jwks).verify(token(private)) == USER_ID


@pytest.mark.parametrize("override", [
    {"iss": "https://elsewhere.supabase.co/auth/v1"},
    {"aud": "anon"},
    {"exp": datetime(2000, 1, 1, tzinfo=timezone.utc)},
    {"role": "service_role"},
    {"sub": "not-a-uuid"},
])
def test_verifier_rejects_incorrect_or_expired_claims(keys, override):
    private, jwks = keys
    with pytest.raises(ValueError):
        TokenVerifier(ISSUER, lambda: jwks).verify(token(private, **override))


def test_verifier_rejects_unsigned_token(keys):
    _, jwks = keys
    unsigned = jwt.encode(
        {"iss": ISSUER, "aud": "authenticated", "sub": USER_ID},
        key="", algorithm="none",
    )
    with pytest.raises(ValueError):
        TokenVerifier(ISSUER, lambda: jwks).verify(unsigned)


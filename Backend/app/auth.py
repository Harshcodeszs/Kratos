from collections.abc import Callable
from uuid import UUID

import jwt
from jwt import PyJWKClient


class TokenVerifier:
    """Verify asymmetric Supabase user JWTs; never trust unverified claims."""

    def __init__(self, issuer: str, jwks: Callable[[], dict] | None = None):
        self.issuer = issuer.rstrip("/")
        self.jwks = jwks
        self.key_client = PyJWKClient(
            f"{self.issuer}/.well-known/jwks.json",
            cache_jwk_set=True,
            lifespan=300,
            timeout=5,
        ) if jwks is None else None

    def verify(self, token: str) -> str:
        try:
            if self.jwks is None:
                key = self.key_client.get_signing_key_from_jwt(token).key
            else:
                header = jwt.get_unverified_header(token)
                candidates = [
                    item for item in self.jwks()["keys"]
                    if item.get("kid") == header.get("kid")
                ]
                if len(candidates) != 1:
                    raise ValueError("Signing key not found")
                key = jwt.PyJWK.from_dict(candidates[0]).key
            claims = jwt.decode(
                token, key, algorithms=["RS256", "ES256"],
                audience="authenticated", issuer=self.issuer,
                options={"require": ["sub", "iss", "aud", "iat", "exp"]},
            )
            if claims.get("role") != "authenticated":
                raise ValueError("Not a user token")
            return str(UUID(claims["sub"]))
        except (jwt.PyJWTError, KeyError, TypeError, ValueError) as exc:
            raise ValueError("Invalid access token") from exc

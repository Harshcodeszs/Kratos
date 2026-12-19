"""Private community photo storage and image validation."""

from io import BytesIO
from urllib.parse import quote

from PIL import Image, ImageOps, UnidentifiedImageError

BUCKET = "community-photos"
MAX_INPUT_BYTES = 5 * 1024 * 1024
MAX_OUTPUT_BYTES = 5 * 1024 * 1024
MAX_DIMENSION = 4096
MAX_PIXELS = 12_000_000
OUTPUT_DIMENSION = 1600

TYPES = {
    "image/jpeg": "JPEG",
    "image/png": "PNG",
    "image/webp": "WEBP",
}


def prepare_photo(data: bytes, content_type: str) -> bytes:
    """Validate, resize, and convert a photo to WebP."""

    if not 0 < len(data) <= MAX_INPUT_BYTES or content_type not in TYPES:
        raise ValueError("Invalid photo size or type")

    try:
        with Image.open(BytesIO(data)) as original:
            if original.format != TYPES[content_type]:
                raise ValueError("Photo content does not match its type")

            width, height = original.size

            if not (
                0 < width <= MAX_DIMENSION
                and 0 < height <= MAX_DIMENSION
                and width * height <= MAX_PIXELS
            ):
                raise ValueError("Photo dimensions are not supported")

            if getattr(original, "is_animated", False):
                raise ValueError("Animated images are not supported")

            original.verify()

        with Image.open(BytesIO(data)) as original:
            frame = ImageOps.exif_transpose(original).convert("RGBA")

            frame.thumbnail(
                (OUTPUT_DIMENSION, OUTPUT_DIMENSION),
                Image.Resampling.LANCZOS,
            )

            frame.info.clear()

            out = BytesIO()
            frame.save(out, format="WEBP", quality=80, method=4)
            result = out.getvalue()

    except (
        UnidentifiedImageError,
        Image.DecompressionBombError,
        OSError,
        SyntaxError,
        OverflowError,
    ) as exc:
        raise ValueError("Invalid image content") from exc

    if len(result) > MAX_OUTPUT_BYTES:
        raise ValueError("Photo output is too large")

    return result


def _url(project_url: str, operation: str, path: str) -> str:
    segment = f"{operation}/" if operation else ""
    return (
        f"{project_url.rstrip('/')}/storage/v1/object/"
        f"{segment}{BUCKET}/{quote(path, safe='/')}"
    )


def _headers(publishable_key: str, token: str) -> dict:
    return {
        "apikey": publishable_key,
        "Authorization": f"Bearer {token}",
    }


def upload(http, project_url, publishable_key, token, path, image):
    response = http.post(
        _url(project_url, "", path),
        content=image,
        headers={
            **_headers(publishable_key, token),
            "Content-Type": "image/webp",
            "x-upsert": "false",
        },
    )
    response.raise_for_status()


def object_exists(http, project_url, publishable_key, token, path):
    response = http.get(
        _url(project_url, "info", path),
        headers=_headers(publishable_key, token),
    )

    if response.status_code == 404:
        return False

    if response.status_code == 400:
        try:
            error = response.json()
            if isinstance(error, dict) and error.get("code") == "NoSuchKey":
                return False
        except ValueError:
            pass

    response.raise_for_status()
    return True


def signed_url(http, project_url, publishable_key, token, path):
    response = http.post(
        _url(project_url, "sign", path),
        json={"expiresIn": 900},
        headers=_headers(publishable_key, token),
    )
    response.raise_for_status()

    result = response.json()
    relative = result.get("signedURL") if isinstance(result, dict) else None
    expected = f"/object/sign/{BUCKET}/{quote(path, safe='/')}?"

    if not isinstance(relative, str) or not relative.startswith(expected):
        raise ValueError("Invalid Storage response")

    return f"{project_url.rstrip('/')}/storage/v1{relative}"


def remove(http, project_url, publishable_key, token, path):
    response = http.request(
        "DELETE",
        f"{project_url.rstrip('/')}/storage/v1/object/{BUCKET}",
        json={"prefixes": [path]},
        headers=_headers(publishable_key, token),
    )
    response.raise_for_status()

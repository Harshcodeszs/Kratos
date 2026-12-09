import logging

import httpx

from . import community_storage
from .supabase_client import TrustedCommunity

logger = logging.getLogger(__name__)


def cleanup_expired_photos(rest, service_key: str) -> dict:
    trusted = TrustedCommunity(
        rest.url, service_key, rest.http
    )

    photos = trusted.get_expired_photos()

    deleted = 0
    failed = 0
    for photo in photos:
        try:
            community_storage.remove(
                rest.http,
                rest.url,
                service_key,
                service_key,
                photo["image_path"],
            )

            if trusted.finalize_photo_cleanup(
                photo["photo_id"]
            ):
                deleted += 1

        except httpx.HTTPError:
            failed += 1
            logger.warning("Community photo cleanup failed")

    return {
        "deleted": deleted,
        "failed": failed,
    }

def run_cleanup_cycle():
    from .profile import get_settings, get_rest, avatar_write_key

    settings = get_settings()
    service_key = avatar_write_key(settings)

    for rest in get_rest():
        return cleanup_expired_photos(rest, service_key)


async def cleanup_loop():
    import asyncio

    while True:
        try:
            result = await asyncio.to_thread(run_cleanup_cycle)
            logger.info("Community cleanup: %s", result)

        except Exception:
            logger.warning("Community cleanup cycle failed")

        await asyncio.sleep(1800)
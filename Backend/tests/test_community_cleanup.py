from unittest.mock import Mock, patch

import httpx

from app.community_cleanup import cleanup_expired_photos


PHOTO = {
    "photo_id": "test-photo",
    "image_path": "test-user/test-photo.webp",
}


@patch("app.community_cleanup.community_storage.remove")
@patch("app.community_cleanup.TrustedCommunity")
def test_successful_cleanup(trusted_class, remove):
    rest = Mock()
    trusted = trusted_class.return_value
    trusted.get_expired_photos.return_value = [PHOTO]
    trusted.finalize_photo_cleanup.return_value = True

    result = cleanup_expired_photos(rest, "test-key")

    remove.assert_called_once_with(
        rest.http,
        rest.url,
        "test-key",
        "test-key",
        PHOTO["image_path"],
    )

    trusted.finalize_photo_cleanup.assert_called_once_with(
        PHOTO["photo_id"]
    )

    assert result == {"deleted": 1, "failed": 0}


@patch("app.community_cleanup.community_storage.remove")
@patch("app.community_cleanup.TrustedCommunity")
def test_failed_cleanup_retains_record(trusted_class, remove):
    rest = Mock()
    trusted = trusted_class.return_value
    trusted.get_expired_photos.return_value = [PHOTO]

    remove.side_effect = httpx.ConnectError("Storage unavailable")

    result = cleanup_expired_photos(rest, "test-key")

    trusted.finalize_photo_cleanup.assert_not_called()

    assert result == {"deleted": 0, "failed": 1}


@patch("app.community_cleanup.community_storage.remove")
@patch("app.community_cleanup.TrustedCommunity")
def test_no_expired_photos(trusted_class, remove):
    rest = Mock()
    trusted = trusted_class.return_value
    trusted.get_expired_photos.return_value = []

    result = cleanup_expired_photos(rest, "test-key")

    remove.assert_not_called()
    trusted.finalize_photo_cleanup.assert_not_called()

    assert result == {"deleted": 0, "failed": 0}
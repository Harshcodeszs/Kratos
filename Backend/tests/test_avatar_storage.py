import io
import unittest

from PIL import Image

from app.avatar_storage import prepare_avatar, upload, signed_url, object_exists


def image_bytes(format="PNG", size=(420, 280)):
    out = io.BytesIO()
    Image.new("RGB", size, "red").save(out, format=format)
    return out.getvalue()


class AvatarImageTests(unittest.TestCase):
    def test_decodes_and_reencodes_square_webp(self):
        result = prepare_avatar(image_bytes(), "image/png")
        with Image.open(io.BytesIO(result)) as image:
            self.assertEqual(image.format, "WEBP")
            self.assertEqual(image.size, (256, 256))
            self.assertFalse(image.info.get("exif"))

    def test_rejects_content_that_is_not_an_image(self):
        with self.assertRaises(ValueError):
            prepare_avatar(b"<script>not an image</script>", "image/png")

    def test_rejects_declared_type_mismatch_and_excessive_pixels(self):
        with self.assertRaises(ValueError):
            prepare_avatar(image_bytes(), "image/jpeg")
        with self.assertRaises(ValueError):
            prepare_avatar(image_bytes(size=(4097, 2)), "image/png")

    def test_rejects_input_over_five_megabytes(self):
        with self.assertRaises(ValueError):
            prepare_avatar(b"x" * (5 * 1024 * 1024 + 1), "image/webp")

    def test_storage_calls_use_user_bearer_and_private_signed_link(self):
        class Response:
            status_code = 200

            def raise_for_status(self):
                pass

            def json(self):
                return {"signedURL": "/object/sign/profile-avatars/owner/photo.webp?token=short"}

        class Client:
            calls = []

            def post(self, url, **kwargs):
                self.calls.append((url, kwargs))
                return Response()

            def get(self, url, **kwargs):
                self.calls.append((url, kwargs))
                return Response()

        client = Client()
        upload(client, "https://example.supabase.co", "publishable", "user-jwt",
               "owner/photo.webp", b"RIFFimage")
        self.assertEqual(client.calls[0][0],
                         "https://example.supabase.co/storage/v1/object/profile-avatars/owner/photo.webp")
        self.assertEqual(client.calls[0][1]["headers"]["Authorization"], "Bearer user-jwt")
        self.assertTrue(object_exists(client, "https://example.supabase.co", "publishable",
                                      "user-jwt", "owner/photo.webp"))
        link = signed_url(client, "https://example.supabase.co", "publishable",
                          "user-jwt", "owner/photo.webp")
        self.assertEqual(client.calls[-1][1]["json"], {"expiresIn": 900})
        self.assertEqual(link, "https://example.supabase.co/storage/v1/object/sign/"
                               "profile-avatars/owner/photo.webp?token=short")

    def test_signed_link_rejects_unexpected_object_path(self):
        class Client:
            def post(self, *_args, **_kwargs):
                class Response:
                    def raise_for_status(self):
                        pass

                    def json(self):
                        return {"signedURL": "/object/sign/other-bucket/owner/photo.webp?token=wrong"}

                return Response()

        with self.assertRaises(ValueError):
            signed_url(Client(), "https://example.supabase.co", "publishable",
                       "user-jwt", "owner/photo.webp")


if __name__ == "__main__":
    unittest.main()

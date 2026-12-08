"""Web Push (WP72): the encryption against the worked example of RFC 8291, and which addresses the server will post to."""
from cortex_leads.notify import webpush


def test_a_message_is_encrypted_exactly_as_rfc_8291_appendix_a_shows():
    body = webpush.encrypt(webpush.unb64("V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24"),
                           "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
                           "BTBZMqHH6r4Tts7J_aSIgg",
                           sender=webpush.private_key("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
                           salt=webpush.unb64("DGv6ra1nlYgDCS1FRnbzlw"))
    header = ("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIg"
              "Dll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8")
    cipher = "8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ"
    assert body == webpush.unb64(header) + webpush.unb64(cipher)


def test_only_a_push_service_is_ever_posted_to():
    assert all(webpush.allowed(x) for x in ("https://fcm.googleapis.com/fcm/send/abc", "https://updates.push.services.mozilla.com/wpush/v2/x",
                                            "https://web.push.apple.com/QK", "https://wns2-sg2p.notify.windows.com/w/?token=x"))
    assert not any(webpush.allowed(x) for x in (
        "http://fcm.googleapis.com/x", "https://localhost/x", "https://169.254.169.254/latest", "https://fcm.googleapis.com.evil.test/x",
        "https://user@fcm.googleapis.com/x", "https://fcm.googleapis.com:8443/x", "https://push.apple.com.evil.test/x", "nonsense", "https://[bad"))

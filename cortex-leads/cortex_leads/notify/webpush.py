"""Web Push (WP72): a message encrypted for one browser (RFC 8291, `aes128gcm`) and signed with this server's key (VAPID, RFC 8292).
The push service that carries it (Google, Mozilla, Apple, Microsoft) cannot read it."""
import base64
import hashlib
import hmac
import logging
import os
import struct
from datetime import datetime, timedelta
from urllib.parse import urlsplit

import httpx
import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from cortex_leads.config import get_settings

log = logging.getLogger(__name__)
# The address a browser hands us is one we will POST to, so it must be a push service and nothing else.
HOSTS = ("fcm.googleapis.com", "updates.push.services.mozilla.com")
HOST_ENDINGS = (".push.apple.com", ".notify.windows.com", ".push.services.mozilla.com")
RECORD_SIZE = 4096


def b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def allowed(endpoint: str) -> bool:
    try:
        u = urlsplit(endpoint)
        host, port = u.hostname or "", u.port
    except ValueError:
        return False
    return (u.scheme == "https" and not u.username and not u.password and port in (None, 443)
            and (host in HOSTS or host.endswith(HOST_ENDINGS)))


def private_key(text: str) -> ec.EllipticCurvePrivateKey:
    return ec.derive_private_key(int.from_bytes(unb64(text), "big"), ec.SECP256R1())


def point(key: ec.EllipticCurvePublicKey) -> bytes:
    return key.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)


def new_key() -> str:
    return b64(ec.generate_private_key(ec.SECP256R1()).private_numbers().private_value.to_bytes(32, "big"))


def public_key() -> str | None:
    """What a browser subscribes with. None: this server does not push."""
    secret = get_settings().VAPID_PRIVATE_KEY
    if not secret or subject() is None:
        return None
    try:
        return b64(point(private_key(secret).public_key()))
    except ValueError:
        log.error("CL_VAPID_PRIVATE_KEY is not a P-256 key: nothing is pushed")
        return None


def subject() -> str | None:
    s = get_settings()
    if s.VAPID_SUBJECT:
        return s.VAPID_SUBJECT
    if s.CONTACT_EMAIL:
        return f"mailto:{s.CONTACT_EMAIL}"
    return s.PUBLIC_BASE_URL


def _hmac(key: bytes, data: bytes) -> bytes:
    return hmac.new(key, data, hashlib.sha256).digest()


def encrypt(plain: bytes, p256dh: str, auth: str, *, sender: ec.EllipticCurvePrivateKey | None = None, salt: bytes | None = None) -> bytes:
    """The request body for one browser. `sender` and `salt` are new for every message; a test passes the RFC's."""
    sender = sender or ec.generate_private_key(ec.SECP256R1())
    salt = salt or os.urandom(16)
    theirs = unb64(p256dh)
    shared = sender.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), theirs))
    ours = point(sender.public_key())
    ikm = _hmac(_hmac(unb64(auth), shared), b"WebPush: info\x00" + theirs + ours + b"\x01")
    prk = _hmac(salt, ikm)
    key = _hmac(prk, b"Content-Encoding: aes128gcm\x00\x01")[:16]
    nonce = _hmac(prk, b"Content-Encoding: nonce\x00\x01")[:12]
    return salt + struct.pack("!IB", RECORD_SIZE, len(ours)) + ours + AESGCM(key).encrypt(nonce, plain + b"\x02", None)


async def send(client: httpx.AsyncClient, endpoint: str, p256dh: str, auth: str, plain: bytes, *, ttl: int, now: datetime) -> int:
    """The push service's status; 0 when it could not be reached. 404 / 410: the browser dropped the subscription.
    -1: the subscription itself is unusable."""
    if not allowed(endpoint):
        return -1
    secret = get_settings().VAPID_PRIVATE_KEY or ""
    try:
        body = encrypt(plain, p256dh, auth)
    except ValueError:
        return -1
    key = private_key(secret)
    u = urlsplit(endpoint)
    token = jwt.encode({"aud": f"{u.scheme}://{u.netloc}", "exp": int((now + timedelta(hours=12)).timestamp()), "sub": subject()}, key, algorithm="ES256")
    try:
        r = await client.post(endpoint, content=body, timeout=10, headers={
            "Authorization": f"vapid t={token}, k={b64(point(key.public_key()))}", "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream", "TTL": str(max(ttl, 0)), "Urgency": "high"})
        return r.status_code
    except httpx.HTTPError:
        return 0

"""Cortex's own file store (WP64): an S3-compatible bucket, Cloudflare R2 when running for real, MinIO on a developer's machine. Recordings and
lesson documents live here, not in a teacher's Drive, so playing one back never depends on somebody's Google sign-in.

The browser sends a file straight to the bucket, in parts, through URLs signed here (each writes one part of one upload, for a few hours);
this server never holds the bytes of an upload. Reading goes through Cortex (`open_stream`), which has checked who is asking.

Only the few S3 calls Cortex needs, signed with AWS Signature V4 by hand: no SDK, the network stays in connectors/. `memory://` is a store
that lives in this process, for tests."""
import hashlib
import hmac
import xml.etree.ElementTree as ET
from collections.abc import AsyncIterator
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Protocol
from urllib.parse import quote, urlsplit

import httpx

from cortex_leads.config import get_settings
from cortex_leads.core.errors import CortexError
from cortex_leads.core.timefmt import amz

UNSIGNED = "UNSIGNED-PAYLOAD"
PART_URL_TTL_S = 6 * 3600  # long enough for a slow connection to send a long recording
READ_CHUNK = 1024 * 1024


class StoreError(CortexError):
    """`.code`: UNCONFIGURED (no bucket set up) | NOT_FOUND | BAD_RANGE | INCOMPLETE (the parts do not add up to the file) | UPSTREAM"""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class Part:
    number: int
    etag: str
    size: int


@dataclass(frozen=True)
class Head:
    size: int
    content_type: str


class ObjectStream:
    """A file being read: its headers now, its bytes as they come. Closing matters: it holds a connection."""

    def __init__(self, status: int, headers: dict[str, str], media_type: str, body: AsyncIterator[bytes], close: Any = None) -> None:
        self.status, self.headers, self.media_type, self._body, self._close = status, headers, media_type, body, close

    async def chunks(self) -> AsyncIterator[bytes]:
        try:
            async for chunk in self._body:
                yield chunk
        finally:
            await self.close()

    async def close(self) -> None:
        if self._close is not None:
            close, self._close = self._close, None
            await close()


class Store(Protocol):
    def part_url(self, key: str, upload_id: str, number: int) -> str: ...
    async def start_upload(self, key: str, content_type: str) -> str: ...
    async def parts(self, key: str, upload_id: str) -> list[Part]: ...
    async def finish_upload(self, key: str, upload_id: str, parts: list[Part]) -> None: ...
    async def abort_upload(self, key: str, upload_id: str) -> None: ...
    async def head(self, key: str) -> Head | None: ...
    async def open_stream(self, key: str, range_header: str | None = None) -> ObjectStream: ...
    async def download(self, key: str, to: Path) -> None: ...
    async def put_file(self, key: str, path: Path, content_type: str) -> None: ...
    async def delete(self, key: str) -> None: ...
    def public_origin(self) -> str | None: ...


# --- signing ---------------------------------------------------------------------------------------------------------------------------------
def _enc(s: str, safe: str = "-_.~") -> str:
    return quote(s, safe=safe)


def _hmac(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode(), hashlib.sha256).digest()


def signing_key(secret: str, day: str, region: str, service: str = "s3") -> bytes:
    return _hmac(_hmac(_hmac(_hmac(("AWS4" + secret).encode(), day), region), service), "aws4_request")


def canonical_query(params: dict[str, str]) -> str:
    return "&".join(f"{_enc(k)}={_enc(v)}" for k, v in sorted(params.items()))


def signature(secret: str, region: str, when: datetime, method: str, path: str, params: dict[str, str], headers: dict[str, str],
              payload_hash: str) -> tuple[str, str]:
    """(signature, signed header names) of one request. `headers` are lower-case names with their values; `path` is already encoded."""
    stamp, day = amz(when)
    names = sorted(headers)
    canonical = "\n".join([method, path, canonical_query(params), "".join(f"{n}:{headers[n].strip()}\n" for n in names), ";".join(names), payload_hash])
    scope = f"{day}/{region}/s3/aws4_request"
    to_sign = "\n".join(["AWS4-HMAC-SHA256", stamp, scope, hashlib.sha256(canonical.encode()).hexdigest()])
    return hmac.new(signing_key(secret, day, region), to_sign.encode(), hashlib.sha256).hexdigest(), ";".join(names)


def _strip(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _find(root: ET.Element, name: str) -> list[ET.Element]:
    return [e for e in root.iter() if _strip(e.tag) == name]


def _text(el: ET.Element, name: str) -> str:
    found = next((c for c in el if _strip(c.tag) == name), None)
    return (found.text or "") if found is not None else ""


# --- an S3 bucket ----------------------------------------------------------------------------------------------------------------------------
class S3Store:
    """Path-style addressing (`<endpoint>/<bucket>/<key>`), which R2 and MinIO both take. `public` is the address a browser reaches the bucket
    at, when it is not the one this server uses (MinIO in Docker); part URLs are signed for it."""

    def __init__(self, endpoint: str, bucket: str, access_key: str, secret_key: str, region: str = "auto", public: str | None = None,
                 transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._end, self._pub = endpoint.rstrip("/"), (public or endpoint).rstrip("/")
        self._bucket, self._ak, self._sk, self._region, self._transport = bucket, access_key, secret_key, region, transport

    def public_origin(self) -> str | None:
        u = urlsplit(self._pub)
        return f"{u.scheme}://{u.netloc}"

    def _path(self, key: str) -> str:
        return f"{urlsplit(self._end).path.rstrip('/')}/{_enc(self._bucket)}/{_enc(key, safe='-_.~/')}" if key else f"{urlsplit(self._end).path.rstrip('/')}/{_enc(self._bucket)}"

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=self._transport, timeout=httpx.Timeout(60, read=300))

    def _signed(self, method: str, key: str, params: dict[str, str] | None = None, headers: dict[str, str] | None = None,
                payload_hash: str = UNSIGNED, now: datetime | None = None) -> tuple[str, dict[str, str]]:
        when = now or datetime.now(UTC)
        params = params or {}
        host = urlsplit(self._end).netloc
        stamp, day = amz(when)
        signed = {"host": host, "x-amz-content-sha256": payload_hash, "x-amz-date": stamp}
        sig, names = signature(self._sk, self._region, when, method, self._path(key), params, signed, payload_hash)
        cred = f"{self._ak}/{day}/{self._region}/s3/aws4_request"
        out = {**(headers or {}), "x-amz-content-sha256": payload_hash, "x-amz-date": signed["x-amz-date"],
               "Authorization": f"AWS4-HMAC-SHA256 Credential={cred}, SignedHeaders={names}, Signature={sig}"}
        query = canonical_query(params)
        return f"{self._end.split('://')[0]}://{host}{self._path(key)}" + (f"?{query}" if query else ""), out

    def presign(self, method: str, key: str, params: dict[str, str] | None = None, ttl_s: int = PART_URL_TTL_S, now: datetime | None = None) -> str:
        """A URL that does this one request, for anyone who has it, until it expires. Signed for the public address."""
        when = now or datetime.now(UTC)
        u = urlsplit(self._pub)
        path = f"{u.path.rstrip('/')}/{_enc(self._bucket)}/{_enc(key, safe='-_.~/')}"
        stamp, day = amz(when)
        q = {**(params or {}), "X-Amz-Algorithm": "AWS4-HMAC-SHA256", "X-Amz-Credential": f"{self._ak}/{day}/{self._region}/s3/aws4_request",
             "X-Amz-Date": stamp, "X-Amz-Expires": str(ttl_s), "X-Amz-SignedHeaders": "host"}
        sig, _ = signature(self._sk, self._region, when, method, path, q, {"host": u.netloc}, UNSIGNED)
        return f"{u.scheme}://{u.netloc}{path}?{canonical_query({**q, 'X-Amz-Signature': sig})}"

    async def _call(self, method: str, key: str, params: dict[str, str] | None = None, *, body: bytes | None = None,
                    headers: dict[str, str] | None = None, ok: tuple[int, ...] = (200,)) -> httpx.Response:
        payload = hashlib.sha256(body).hexdigest() if body is not None else hashlib.sha256(b"").hexdigest()
        url, h = self._signed(method, key, params, headers, payload)
        try:
            async with self._client() as c:
                r = await c.request(method, url, headers=h, content=body)
        except httpx.HTTPError:
            raise StoreError("UPSTREAM") from None
        if r.status_code == 404 and 404 not in ok:
            raise StoreError("NOT_FOUND")
        if r.status_code not in ok or (r.status_code == 200 and r.content.startswith(b"<?xml") and b"<Error>" in r.content[:200]):
            raise StoreError("UPSTREAM")
        return r

    def part_url(self, key: str, upload_id: str, number: int) -> str:
        return self.presign("PUT", key, {"partNumber": str(number), "uploadId": upload_id})

    async def start_upload(self, key: str, content_type: str) -> str:
        r = await self._call("POST", key, {"uploads": ""}, headers={"Content-Type": content_type})
        found = _find(ET.fromstring(r.content), "UploadId")
        if not found or not found[0].text:
            raise StoreError("UPSTREAM")
        return found[0].text

    async def parts(self, key: str, upload_id: str) -> list[Part]:
        out: list[Part] = []
        marker = "0"
        while True:
            r = await self._call("GET", key, {"uploadId": upload_id, "part-number-marker": marker, "max-parts": "1000"})
            root = ET.fromstring(r.content)
            out += [Part(int(_text(p, "PartNumber")), _text(p, "ETag"), int(_text(p, "Size") or 0)) for p in _find(root, "Part")]
            if (_find(root, "IsTruncated") or [None])[0] is None or (_find(root, "IsTruncated")[0].text or "").lower() != "true":
                return sorted(out, key=lambda p: p.number)
            marker = (_find(root, "NextPartNumberMarker")[0].text or "0") if _find(root, "NextPartNumberMarker") else str(out[-1].number)

    async def finish_upload(self, key: str, upload_id: str, parts: list[Part]) -> None:
        body = ("<CompleteMultipartUpload>" + "".join(f"<Part><PartNumber>{p.number}</PartNumber><ETag>{p.etag}</ETag></Part>" for p in parts)
                + "</CompleteMultipartUpload>").encode()
        await self._call("POST", key, {"uploadId": upload_id}, body=body, headers={"Content-Type": "application/xml"})

    async def abort_upload(self, key: str, upload_id: str) -> None:
        await self._call("DELETE", key, {"uploadId": upload_id}, ok=(200, 204, 404))

    async def head(self, key: str) -> Head | None:
        r = await self._call("HEAD", key, ok=(200, 404))
        return None if r.status_code == 404 else Head(int(r.headers.get("content-length") or 0), r.headers.get("content-type") or "application/octet-stream")

    async def open_stream(self, key: str, range_header: str | None = None) -> ObjectStream:
        url, h = self._signed("GET", key, payload_hash=hashlib.sha256(b"").hexdigest())
        if range_header:
            h["Range"] = range_header
        c = self._client()
        try:
            r = await c.send(c.build_request("GET", url, headers=h), stream=True)
        except httpx.HTTPError:
            await c.aclose()
            raise StoreError("UPSTREAM") from None
        if r.status_code >= 300:
            await r.aclose()
            await c.aclose()
            raise StoreError({404: "NOT_FOUND", 416: "BAD_RANGE"}.get(r.status_code, "UPSTREAM"))

        async def close() -> None:
            await r.aclose()
            await c.aclose()
        kept = {k: r.headers[k] for k in ("content-length", "content-range") if k in r.headers}
        return ObjectStream(r.status_code, {"accept-ranges": "bytes", **kept}, r.headers.get("content-type") or "application/octet-stream",
                            r.aiter_raw(READ_CHUNK), close)

    async def download(self, key: str, to: Path) -> None:
        stream = await self.open_stream(key)
        with to.open("wb") as out:
            async for chunk in stream.chunks():
                out.write(chunk)

    async def put_file(self, key: str, path: Path, content_type: str) -> None:
        """One file the worker made (a video for playback, a PDF) into the bucket. A single PUT: S3 and R2 take up to 5 GB that way."""
        size = path.stat().st_size

        async def body() -> AsyncIterator[bytes]:
            with path.open("rb") as f:
                while chunk := f.read(READ_CHUNK):
                    yield chunk
        url, h = self._signed("PUT", key, headers={"Content-Type": content_type, "Content-Length": str(size)})
        try:
            async with self._client() as c:
                r = await c.put(url, headers=h, content=body())
        except httpx.HTTPError:
            raise StoreError("UPSTREAM") from None
        if r.status_code != 200:
            raise StoreError("UPSTREAM")

    async def delete(self, key: str) -> None:
        await self._call("DELETE", key, ok=(200, 204, 404))

    async def ensure_bucket(self) -> None:
        """For a developer's MinIO: make the bucket when it is not there. A real bucket is made once by the operator."""
        r = await self._call("HEAD", "", ok=(200, 404))
        if r.status_code == 404:
            await self._call("PUT", "", ok=(200,))


# --- a store in memory, for tests ------------------------------------------------------------------------------------------------------------
class MemoryStore:
    """The same calls, kept in this process. `put_part` stands in for the browser sending a part to its URL."""

    def __init__(self) -> None:
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.uploads: dict[str, tuple[str, str, dict[int, bytes]]] = {}
        self._n = 0

    def public_origin(self) -> str | None:
        return None

    def part_url(self, key: str, upload_id: str, number: int) -> str:
        return f"memory://store/{key}?partNumber={number}&uploadId={upload_id}"

    def put_part(self, upload_id: str, number: int, data: bytes) -> None:
        self.uploads[upload_id][2][number] = data

    async def start_upload(self, key: str, content_type: str) -> str:
        self._n += 1
        uid = f"up{self._n}"
        self.uploads[uid] = (key, content_type, {})
        return uid

    async def parts(self, key: str, upload_id: str) -> list[Part]:
        if upload_id not in self.uploads:
            raise StoreError("NOT_FOUND")
        return [Part(n, hashlib.md5(d).hexdigest(), len(d)) for n, d in sorted(self.uploads[upload_id][2].items())]  # an ETag, not security

    async def finish_upload(self, key: str, upload_id: str, parts: list[Part]) -> None:
        k, ctype, got = self.uploads.pop(upload_id)
        self.objects[k] = (b"".join(got[p.number] for p in parts), ctype)

    async def abort_upload(self, key: str, upload_id: str) -> None:
        self.uploads.pop(upload_id, None)

    async def head(self, key: str) -> Head | None:
        return Head(len(self.objects[key][0]), self.objects[key][1]) if key in self.objects else None

    async def open_stream(self, key: str, range_header: str | None = None) -> ObjectStream:
        if key not in self.objects:
            raise StoreError("NOT_FOUND")
        data, ctype = self.objects[key]
        status, headers = 200, {"accept-ranges": "bytes", "content-length": str(len(data))}
        if range_header and range_header.startswith("bytes="):
            a, _, b = range_header[6:].partition("-")
            start, end = int(a or 0), min(int(b) if b else len(data) - 1, len(data) - 1)
            if start >= len(data):
                raise StoreError("BAD_RANGE")
            status, headers = 206, {"accept-ranges": "bytes", "content-length": str(end - start + 1), "content-range": f"bytes {start}-{end}/{len(data)}"}
            data = data[start:end + 1]

        async def body() -> AsyncIterator[bytes]:
            yield data
        return ObjectStream(status, headers, ctype, body())

    async def download(self, key: str, to: Path) -> None:
        if key not in self.objects:
            raise StoreError("NOT_FOUND")
        to.write_bytes(self.objects[key][0])

    async def put_file(self, key: str, path: Path, content_type: str) -> None:
        self.objects[key] = (path.read_bytes(), content_type)

    async def delete(self, key: str) -> None:
        self.objects.pop(key, None)


_MEMORY = MemoryStore()


def memory_store() -> MemoryStore:
    return _MEMORY


def get_store() -> Store:
    """The store set up in the settings. Raises StoreError("UNCONFIGURED") when there is none."""
    s = get_settings()
    if not s.STORAGE_ENDPOINT:
        raise StoreError("UNCONFIGURED")
    if s.STORAGE_ENDPOINT == "memory://":
        return _MEMORY
    if not (s.STORAGE_BUCKET and s.STORAGE_ACCESS_KEY and s.STORAGE_SECRET_KEY):
        raise StoreError("UNCONFIGURED")
    return S3Store(s.STORAGE_ENDPOINT, s.STORAGE_BUCKET, s.STORAGE_ACCESS_KEY, s.STORAGE_SECRET_KEY, s.STORAGE_REGION, s.STORAGE_PUBLIC_ENDPOINT)


def configured() -> bool:
    try:
        get_store()
    except StoreError:
        return False
    return True

"""WP64: the S3 calls Cortex signs by hand. The signature is checked against AWS's own published example; the calls themselves against a real
MinIO when one is running (docker compose up minio), skipped otherwise."""
import socket
from datetime import UTC, datetime

import httpx
import pytest

from cortex_leads.connectors.object_store import UNSIGNED, S3Store, signature


def test_the_signature_is_the_one_aws_publishes_for_its_example():
    """docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html: GET test.txt, presigned for a day."""
    when = datetime(2013, 5, 24, tzinfo=UTC)
    params = {"X-Amz-Algorithm": "AWS4-HMAC-SHA256", "X-Amz-Credential": "AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request",
              "X-Amz-Date": "20130524T000000Z", "X-Amz-Expires": "86400", "X-Amz-SignedHeaders": "host"}
    sig, names = signature("wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", "us-east-1", when, "GET", "/test.txt", params,
                           {"host": "examplebucket.s3.amazonaws.com"}, UNSIGNED)
    assert (sig, names) == ("aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404", "host")


def test_a_part_url_is_signed_for_the_address_the_browser_uses_and_names_the_bucket_and_key_encoded():
    st = S3Store("http://minio:9000", "cortex", "ak", "sk", "us-east-1", public="https://files.example")
    url = st.part_url("t/1/class/2/lessons/3/original ồ.mp4", "UP1", 2)
    assert url.startswith("https://files.example/cortex/t/1/class/2/lessons/3/original%20%E1%BB%93.mp4?")
    assert "partNumber=2" in url and "uploadId=UP1" in url and "X-Amz-Signature=" in url and "X-Amz-Expires=21600" in url
    assert st.public_origin() == "https://files.example"


def _minio_up() -> bool:
    try:
        socket.create_connection(("localhost", 9544), timeout=0.3).close()
        return True
    except OSError:
        return False


@pytest.mark.skipif(not _minio_up(), reason="needs the MinIO of docker compose on :9544")
async def test_against_a_real_minio_an_upload_in_parts_is_put_together_read_in_ranges_and_removed(tmp_path):
    st = S3Store("http://localhost:9544", "cortex-tests", "cl_minio", "cl_minio_dev_secret", "us-east-1")
    await st.ensure_bucket()
    key = "t/test/class/c/lessons/u/original buổi 1.mp4"
    ref = await st.start_upload(key, "video/mp4")
    first, last = b"a" * (5 * 1024 * 1024), b"end"
    async with httpx.AsyncClient() as browser:  # what the page does: no credential, only the signed URL
        for n, data in ((1, first), (2, last)):
            assert (await browser.put(st.part_url(key, ref, n), content=data)).status_code == 200
    parts = await st.parts(key, ref)
    assert [(p.number, p.size) for p in parts] == [(1, len(first)), (2, 3)]
    await st.finish_upload(key, ref, parts)
    assert (await st.head(key)).size == len(first) + 3
    stream = await st.open_stream(key, f"bytes={len(first)}-")
    assert stream.status == 206 and b"".join([c async for c in stream.chunks()]) == b"end"
    made = tmp_path / "p.pdf"
    made.write_bytes(b"%PDF")
    await st.put_file("t/test/p.pdf", made, "application/pdf")
    await st.download("t/test/p.pdf", tmp_path / "back")
    assert (tmp_path / "back").read_bytes() == b"%PDF"
    for k in (key, "t/test/p.pdf"):
        await st.delete(k)
    assert await st.head(key) is None
    ref = await st.start_upload("t/test/never", "x/y")
    await st.abort_upload("t/test/never", ref)
    with pytest.raises(Exception):
        await st.parts("t/test/never", ref)

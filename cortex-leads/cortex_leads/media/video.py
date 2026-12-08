"""A recording -> the version the lesson player streams (WP64): H.264 video and AAC sound in an mp4 whose index is at the front, so the player
starts at once and seeks without reading the whole file. Since WP66 it is at most 720p and at most ~1.5 Mbit/s, which a lesson (a board,
slides, a person talking) needs and a phone on 4G can pull: a recording that is already that (Meet, Zoom) is only rewrapped, in seconds;
anything else, a phone's 1080p included, is encoded again. Needs `ffmpeg`, and runs at the lowest CPU priority: the words come first. The file
came from a browser, so ffmpeg may read only that file and only as one of the formats a recording comes in: a playlist naming other files or
addresses is refused."""
import asyncio
import json
import shutil
from pathlib import Path

from cortex_leads.core.errors import CortexError

FORMATS = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,wav,ogg"
ENCODE_TIMEOUT_S = 4 * 3600
MAX_HEIGHT = 720
MAX_VIDEO_BPS = 2_500_000  # above this a file is encoded again even when it is H.264 at 720p
ENCODE = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-maxrate", "1500k", "-bufsize", "3000k", "-pix_fmt", "yuv420p",
          "-vf", f"scale=-2:'min({MAX_HEIGHT},ih)'"]
SOUND = ["-c:a", "aac", "-b:a", "96k", "-ac", "1"]  # one voice in a room: mono is enough
_encoding = asyncio.Semaphore(1)  # one encode at a time on the worker: it takes every core it gets


async def _probe(src: Path) -> dict:
    proc = await asyncio.create_subprocess_exec(
        "ffprobe", "-v", "error", "-protocol_whitelist", "file", "-format_whitelist", FORMATS, "-print_format", "json", "-show_streams",
        "-show_format", str(src), stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
    out, _ = await proc.communicate()
    if proc.returncode != 0:
        raise CortexError("not a media file")
    return json.loads(out or b"{}")


def _number(x: object) -> float | None:
    try:
        return float(x) if x not in (None, "", "N/A") else None  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None


async def small_enough(src: Path) -> bool:
    """True when the video is already what the player is given (at most 720p and ~2.5 Mbit/s): rewrapping it is enough. A file that does not
    say its bitrate is judged by its whole size over its length."""
    info = await _probe(src)
    video = next((st for st in info.get("streams", []) if st.get("codec_type") == "video" and not (st.get("disposition") or {}).get("attached_pic")), None)
    if video is None:
        return True
    height = _number(video.get("height")) or 0
    bps = _number(video.get("bit_rate")) or _number((info.get("format") or {}).get("bit_rate"))
    return height <= MAX_HEIGHT and (bps is None or bps <= MAX_VIDEO_BPS)


async def streams(src: Path) -> dict[str, str | None]:
    """{video, audio}: the codec of the first stream of each kind, None when there is none. CortexError when it is not a media file."""
    found: dict[str, str | None] = {"video": None, "audio": None}
    for st in (await _probe(src)).get("streams", []):
        kind = st.get("codec_type")
        if kind in found and found[kind] is None and not (st.get("disposition") or {}).get("attached_pic"):  # cover art is not a video
            found[kind] = st.get("codec_name") or "?"
    return found


async def for_player(src: Path, out: Path) -> bool:
    """Writes the player's version of `src` to `out` (mp4). False when there is nothing to make: a sound-only recording plays as it is.
    CortexError when ffmpeg cannot read or write it."""
    have = await streams(src)
    if have["video"] is None:
        return False
    copy = have["video"] == "h264" and have["audio"] in (None, "aac") and await small_enough(src)
    video = ["-c:v", "copy"] if copy else ENCODE
    audio = ["-c:a", "copy"] if copy else SOUND
    gentle = ["nice", "-n", "19"] if shutil.which("nice") else []  # the speech and the web server come first
    async with _encoding:
        proc = await asyncio.create_subprocess_exec(
            *gentle, "ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-protocol_whitelist", "file", "-format_whitelist", FORMATS, "-i", str(src),
            "-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn", "-map_metadata", "-1", *video, *audio, "-movflags", "+faststart", str(out),
            stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.PIPE)
        try:
            _, err = await asyncio.wait_for(proc.communicate(), ENCODE_TIMEOUT_S)
        except TimeoutError:
            proc.kill()
            await proc.wait()
            raise CortexError("ffmpeg took too long") from None
    if proc.returncode != 0 or not out.exists():
        raise CortexError(f"ffmpeg failed: {err.decode(errors='replace')[-300:]}")
    return True

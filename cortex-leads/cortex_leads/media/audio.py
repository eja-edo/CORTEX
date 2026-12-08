"""Recording or spoken answer -> the sound a speech model hears (the API takes 25 MB per file). Needs `ffmpeg`.
A lesson (WP66) becomes ONE small file (`speech_audio`), sent whole when it fits: a cut every few minutes broke words and the teacher's
questions in two, and each piece started again without what came before. Only a recording too long for one file is cut, at a pause."""
import asyncio
import itertools
import math
import re
from pathlib import Path

from cortex_leads.core.errors import CortexError

CHUNK_S = 600  # 10 minutes of mono 16 kHz opus at 24 kbit/s is about 1.8 MB


async def split_audio(src: Path, out_dir: Path, chunk_s: int = CHUNK_S) -> list[Path]:
    proc = await asyncio.create_subprocess_exec(
        "ffmpeg", "-nostdin", "-loglevel", "error", "-i", str(src), "-vn", "-ac", "1", "-ar", "16000",
        "-c:a", "libopus", "-b:a", "24k", "-f", "segment", "-segment_time", str(chunk_s),
        str(out_dir / "part%03d.ogg"), stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.PIPE)
    _, err = await proc.communicate()
    if proc.returncode != 0:
        raise CortexError(f"ffmpeg failed: {err.decode(errors='replace')[-300:]}")
    parts = sorted(out_dir.glob("part*.ogg"))
    if not parts:
        raise CortexError("ffmpeg produced no audio (no sound track?)")
    return parts


SPEECH = ["-vn", "-sn", "-dn", "-map_metadata", "-1", "-ac", "1", "-ar", "16000", "-c:a", "libopus", "-b:a", "24k"]  # ≈ 11 MB an hour
MEDIA_FORMATS = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,wav,ogg"  # what a lesson recording comes in; a playlist naming other files is not one
PIECE_BYTES = 24 * 1024 * 1024  # under the 25 MB a Whisper endpoint takes, with room to spare: a lesson of up to two hours is one piece
NEAR_S = 600.0  # a recording too long for one piece is cut at the longest pause in the ten minutes before each mark
_PAUSE = re.compile(r"silence_(start|end): (-?[0-9.]+)")


async def _ffmpeg(*args: str | Path) -> str:
    """Runs ffmpeg on files of this machine only; returns what it wrote to stderr. CortexError when it fails."""
    proc = await asyncio.create_subprocess_exec("ffmpeg", "-nostdin", "-protocol_whitelist", "file", *map(str, args),
                                                stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.PIPE)
    _, err = await proc.communicate()
    text = err.decode(errors="replace")
    if proc.returncode != 0:
        raise CortexError(f"ffmpeg failed: {text[-300:]}")
    return text


async def speech_audio(src: Path, out: Path) -> Path:
    """The sound of a recording as the speech model hears it (mono 16 kHz opus at 24 kbit/s), in one file: two hours are about 22 MB.
    CortexError when there is no sound to take ("no sound track" / "does not contain any stream")."""
    await _ffmpeg("-loglevel", "error", "-y", "-format_whitelist", MEDIA_FORMATS, "-i", src, *SPEECH, "-f", "ogg", out)
    if not out.exists() or out.stat().st_size == 0:
        raise CortexError("ffmpeg produced no audio (no sound track?)")
    return out


async def pauses(audio: Path, noise_db: int = -35, min_s: float = 0.4) -> list[tuple[float, float]]:
    """Where nobody speaks: (start s, end s) of each stretch quieter than `noise_db` for at least `min_s`."""
    text = await _ffmpeg("-nostats", "-loglevel", "info", "-i", audio, "-af", f"silencedetect=noise={noise_db}dB:d={min_s}", "-f", "null", "-")
    out: list[tuple[float, float]] = []
    start: float | None = None
    for kind, at in _PAUSE.findall(text):
        if kind == "start":
            start = max(0.0, float(at))
        elif start is not None:
            out.append((start, float(at)))
            start = None
    return out


async def audio_pieces(audio: Path, out_dir: Path, max_bytes: int = PIECE_BYTES) -> list[tuple[Path, float]]:
    """`audio` (from `speech_audio`) as pieces a speech model takes, each with where it starts in the recording (s). One piece, the file
    itself, when it fits; else cut at the longest pause before each mark (at the mark itself when nobody paused), so no word is cut in two."""
    size = audio.stat().st_size
    if size <= max_bytes:
        return [(audio, 0.0)]
    seconds = float((await probe(audio))["seconds"])
    if seconds <= 0:
        raise CortexError("a recording too big for one piece has no length")
    longest = max_bytes * seconds / size  # how many seconds fit in one piece
    near = min(NEAR_S, longest / 4)
    count = math.ceil(seconds / (longest - near))  # a piece may run up to `near` past its share, so each share leaves that room
    quiet = await pauses(audio)
    cuts: list[float] = []
    for k in range(1, count):
        mark = k * seconds / count
        here = [(b - a, (a + b) / 2) for a, b in quiet if mark - near <= (a + b) / 2 <= mark and (a + b) / 2 > (cuts[-1] if cuts else 0)]
        cuts.append(max(here)[1] if here else mark)
    bounds = [0.0, *cuts, seconds]
    out: list[tuple[Path, float]] = []
    for i, (a, b) in enumerate(itertools.pairwise(bounds)):
        piece = out_dir / f"piece{i:03d}.ogg"
        await _ffmpeg("-loglevel", "error", "-y", "-i", audio, "-ss", f"{a:.3f}", "-to", f"{b:.3f}", "-c", "copy", piece)
        out.append((piece, round(a, 3)))
    return out


async def probe(path: Path) -> dict[str, float | bool]:
    """{has_audio, has_video, seconds} of a media file, or CortexError if it is not one. Run on a file somebody just uploaded: the pipeline
    would only find out minutes later, in the middle of a transcription."""
    import json

    proc = await asyncio.create_subprocess_exec(
        "ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path),
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
    out, _ = await proc.communicate()
    if proc.returncode != 0:
        raise CortexError("not a media file")
    info = json.loads(out or b"{}")
    kinds = {st.get("codec_type") for st in info.get("streams", [])}
    try:
        seconds = float(info.get("format", {}).get("duration", 0) or 0)
    except ValueError:
        seconds = 0.0
    return {"has_audio": "audio" in kinds, "has_video": "video" in kinds, "seconds": seconds}


VOICE_FORMATS = "matroska,mov,ogg,wav,mp3"  # what a browser's recorder makes; a playlist that names other files is not among them
_voices = asyncio.Semaphore(2)


async def voice_m4a(raw: bytes, max_s: float) -> tuple[bytes, float]:
    """A short recording sent by a browser, written out again as mono AAC (plays everywhere), and how long it is. Nothing of the original file is
    kept. CortexError when it is not sound."""
    import tempfile

    async with _voices:
        with tempfile.TemporaryDirectory() as tmp:
            src, out = Path(tmp) / "in", Path(tmp) / "out.m4a"
            src.write_bytes(raw)
            proc = await asyncio.create_subprocess_exec(
                "ffmpeg", "-nostdin", "-loglevel", "error", "-protocol_whitelist", "file", "-format_whitelist", VOICE_FORMATS, "-i", str(src),
                "-vn", "-sn", "-dn", "-map_metadata", "-1", "-t", str(max_s), "-ac", "1", "-ar", "24000", "-c:a", "aac", "-b:a", "48k",
                "-movflags", "+faststart", str(out), stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
            try:
                await asyncio.wait_for(proc.wait(), 60)
            except TimeoutError:
                proc.kill()
                await proc.wait()
            if proc.returncode != 0 or not out.exists():
                raise CortexError("not a sound recording")
            seconds = float((await probe(out))["seconds"])
            if seconds < 0.5:
                raise CortexError("too short")
            return out.read_bytes(), seconds

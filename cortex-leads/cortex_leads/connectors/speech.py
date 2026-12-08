"""Speech -> text. `api` sends the audio to a Whisper endpoint (it leaves this machine: only for recordings you
may share, DESIGN §6); `local` runs faster-whisper here and sends nothing anywhere."""
import asyncio
import inspect
import re
from pathlib import Path
from typing import Any, Protocol

import httpx

from cortex_leads.config import Settings
from cortex_leads.core.errors import CortexError


class Transcriber(Protocol):
    async def transcribe(self, audio: Path, language: str | None = None) -> str: ...  # None: let the model recognise the language


Timed = list[list[Any]]  # [[start s, end s, text]]
_ENDS = re.compile(r"[.?!…]$")
TIMEOUT_S = 900  # a whole lesson goes in one request (WP66): two hours of sound take a while to read
PROMPT_CHARS = 600  # Whisper reads at most 224 tokens of prompt; past that it is dropped anyway


class SpeechBusy(CortexError):
    """The speech endpoint said "too many" (429: the free tier's audio seconds for this hour are used up). Nothing is wrong with the
    recording: it waits, without losing a try, until `retry_after` seconds have passed."""

    def __init__(self, retry_after: float) -> None:
        super().__init__(f"speech endpoint busy for {retry_after:.0f} s")
        self.retry_after = retry_after


def _wait_of(r: httpx.Response) -> float:
    try:
        return max(1.0, min(3600.0, float(r.headers.get("retry-after", "60"))))
    except ValueError:
        return 60.0


def _fields(model: str, fmt: str, language: str | None, prompt: str | None) -> dict[str, str]:
    return {"model": model, "response_format": fmt, **({"language": language} if language else {}),
            **({"prompt": prompt[:PROMPT_CHARS]} if prompt else {})}


class WhisperApi:
    def __init__(self, base_url: str, api_key: str, model: str, client: httpx.AsyncClient) -> None:
        self.url, self.key, self.model, self._http = base_url.rstrip("/") + "/audio/transcriptions", api_key, model, client

    async def _post(self, audio: Path, fmt: str, language: str | None, prompt: str | None) -> httpx.Response:
        r = await self._http.post(self.url, headers={"Authorization": f"Bearer {self.key}"}, timeout=TIMEOUT_S,
                                  data=_fields(self.model, fmt, language, prompt), files={"file": (audio.name, audio.read_bytes(), "audio/ogg")})
        if r.status_code == 429:
            raise SpeechBusy(_wait_of(r))
        return r

    async def transcribe(self, audio: Path, language: str | None = None, prompt: str | None = None) -> str:
        r = await self._post(audio, "json", language, prompt)
        r.raise_for_status()
        return r.json()["text"].strip()

    async def timed(self, audio: Path, language: str | None = None, prompt: str | None = None) -> tuple[str, Timed]:
        """The words and when each stretch was said. An endpoint that cannot give times (400) still gives the words, with no times."""
        r = await self._post(audio, "verbose_json", language, prompt)
        if r.status_code == 400:
            return await self.transcribe(audio, language, prompt), []
        r.raise_for_status()
        got = r.json()
        return got["text"].strip(), [[float(x["start"]), float(x["end"]), x["text"].strip()] for x in got.get("segments") or [] if x["text"].strip()]


class LocalWhisper:
    def __init__(self, model_size: str) -> None:
        self.size, self._model = model_size, None

    def _run(self, audio: Path, language: str | None, words: bool = False, prompt: str | None = None) -> list[Any]:
        if self._model is None:
            try:
                from faster_whisper import WhisperModel
            except ImportError as e:
                raise CortexError("CL_TRANSCRIBER=local needs `pip install faster-whisper`") from e
            self._model = WhisperModel(self.size, compute_type="int8")
        segments, _ = self._model.transcribe(str(audio), language=language, word_timestamps=words, initial_prompt=prompt or None)  # a language forced onto speech in another one comes out as nonsense
        return list(segments)

    async def transcribe(self, audio: Path, language: str | None = None, prompt: str | None = None) -> str:
        return " ".join(s.text.strip() for s in await asyncio.to_thread(self._run, audio, language, False, prompt))

    async def timed(self, audio: Path, language: str | None = None, prompt: str | None = None) -> tuple[str, Timed]:
        got = await asyncio.to_thread(self._run, audio, language, True, prompt)
        return " ".join(s.text.strip() for s in got), [x for s in got for x in sentences(s)]


def sentences(segment: Any) -> Timed:
    """One segment of faster-whisper cut at the ends of its sentences, by the times of its words: a question often shares one with what came before."""
    if not segment.words:
        return [[segment.start, segment.end, segment.text.strip()]] if segment.text.strip() else []
    out: Timed = []
    open_ = False
    for w in segment.words:
        if open_:
            out[-1][1], out[-1][2] = w.end, out[-1][2] + w.word
        else:
            out.append([w.start, w.end, w.word])
        open_ = not _ENDS.search(w.word.strip())
    return [[float(a), float(b), t.strip()] for a, b, t in out if t.strip()]


def _takes_prompt(fn: Any) -> bool:
    try:
        return "prompt" in inspect.signature(fn).parameters
    except (TypeError, ValueError):
        return False


async def timed(transcriber: Transcriber, audio: Path, language: str | None = None, prompt: str | None = None) -> tuple[str, Timed]:
    """The words with their times, from any transcriber: one that cannot say when gives no times, one that takes no prompt gets none."""
    read = getattr(transcriber, "timed", None)
    fn = read or transcriber.transcribe
    extra = {"prompt": prompt} if prompt and _takes_prompt(fn) else {}
    return await read(audio, language=language, **extra) if read else (await transcriber.transcribe(audio, language=language, **extra), [])


def make_transcriber(s: Settings, client: httpx.AsyncClient) -> Transcriber:
    if s.TRANSCRIBER == "api":
        if not s.WHISPER_API_KEY:
            raise CortexError("CL_TRANSCRIBER=api needs CL_WHISPER_API_KEY")
        return WhisperApi(s.WHISPER_BASE_URL, s.WHISPER_API_KEY, s.WHISPER_MODEL, client)
    if s.TRANSCRIBER == "local":
        return LocalWhisper(s.WHISPER_LOCAL_MODEL)
    raise CortexError(f"CL_TRANSCRIBER must be 'local' or 'api', got {s.TRANSCRIBER!r}")


def open_transcriber() -> Transcriber:
    """The transcriber the settings name; the HTTP client for the API kind is made here so no other package imports a network library."""
    from cortex_leads.config import get_settings

    return make_transcriber(get_settings(), httpx.AsyncClient())

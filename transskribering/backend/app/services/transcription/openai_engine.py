"""OpenAI Whisper API som transskriberingsmotor."""
from __future__ import annotations

import time
from pathlib import Path
from typing import Any

from ...config import settings
from .base import EngineError, PermanentEngineError, Segment, TranscriptionEngine, TranscriptionResult

# Whisper bruger prompten som "foregående tekst", ikke som instruktioner. En kort dansk
# stiltekst med æ/ø/å og tegnsætning styrer retskrivning uden at blive gentaget i outputtet.
_STYLE_PROMPT = "Hej, og velkommen. Vi gennemgår dagsordenen, og så følger vi op på de næste skridt."

MAX_ATTEMPTS = 3


def _field(obj: Any, name: str, default: Any = None) -> Any:
    """SDK'et returnerer segmenter som objekter; ældre versioner/mocks som dicts."""
    if isinstance(obj, dict):
        return obj.get(name, default)
    return getattr(obj, name, default)


def translate_openai_error(exc: Exception) -> EngineError:
    """Oversæt OpenAI-fejl til forståelige danske beskeder."""
    import openai

    if isinstance(exc, openai.AuthenticationError):
        return PermanentEngineError(
            "OpenAI-nøglen er ugyldig eller slettet. Opret en ny nøgle på platform.openai.com og start systemet igen."
        )
    if isinstance(exc, openai.PermissionDeniedError):
        return PermanentEngineError("OpenAI-nøglen har ikke adgang til den valgte model.")
    if isinstance(exc, openai.RateLimitError):
        code = _field(getattr(exc, "body", None) or {}, "code") or getattr(exc, "code", None)
        if code == "insufficient_quota" or "insufficient_quota" in str(exc):
            return PermanentEngineError(
                "OpenAI-kontoen mangler kredit. Tilføj betaling under Billing på platform.openai.com og prøv igen."
            )
        return EngineError("OpenAI har travlt lige nu (rate limit). Prøv igen om lidt.")
    if isinstance(exc, openai.APIConnectionError):
        return EngineError("Kunne ikke få forbindelse til OpenAI. Tjek netværket og prøv igen.")
    if isinstance(exc, openai.BadRequestError):
        return PermanentEngineError(f"OpenAI afviste lydfilen: {getattr(exc, 'message', exc)}")
    return EngineError(f"Fejl fra OpenAI: {exc}")


class OpenAIWhisperEngine(TranscriptionEngine):
    name = "openai-whisper"

    def __init__(self) -> None:
        self._client = None
        if settings.openai_api_key:
            from openai import OpenAI

            self._client = OpenAI(api_key=settings.openai_api_key, timeout=600, max_retries=0)

    def transcribe(self, audio_path: Path, language: str = "da") -> TranscriptionResult:
        if self._client is None:
            raise PermanentEngineError(
                "OPENAI_API_KEY mangler. Start systemet med start.sh, eller tilføj nøglen i .env."
            )

        backoff = 4.0
        last: EngineError | None = None
        for attempt in range(1, MAX_ATTEMPTS + 1):
            try:
                with audio_path.open("rb") as fh:
                    response = self._client.audio.transcriptions.create(
                        model=settings.openai_transcription_model,
                        file=fh,
                        language=language,
                        response_format="verbose_json",
                        prompt=_STYLE_PROMPT,
                    )
                return self._parse(response)
            except Exception as exc:  # noqa: BLE001
                last = translate_openai_error(exc)
                if isinstance(last, PermanentEngineError) or attempt == MAX_ATTEMPTS:
                    raise last from exc
                time.sleep(backoff)
                backoff *= 2
        raise last or EngineError("Transskriberingen kunne ikke gennemføres.")

    @staticmethod
    def _parse(response: Any) -> TranscriptionResult:
        segments = [
            Segment(
                start_seconds=float(_field(s, "start", 0.0) or 0.0),
                end_seconds=float(_field(s, "end", 0.0) or 0.0),
                text=str(_field(s, "text", "") or "").strip(),
            )
            for s in (_field(response, "segments") or [])
        ]
        text = str(_field(response, "text", "") or "").strip()
        return TranscriptionResult(text=text, segments=segments)

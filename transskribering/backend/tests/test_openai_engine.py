"""Tests af OpenAI-motoren med et falsk SDK-client (ingen netværkskald)."""
from types import SimpleNamespace

import httpx
import openai
import pytest
from openai.types.audio import TranscriptionVerbose

from app.services.transcription import openai_engine
from app.services.transcription.base import EngineError, PermanentEngineError
from app.services.transcription.openai_engine import OpenAIWhisperEngine

_REQ = httpx.Request("POST", "https://api.openai.com/v1/audio/transcriptions")


def _verbose_response() -> TranscriptionVerbose:
    return TranscriptionVerbose.model_validate(
        {
            "duration": "4.0",
            "language": "danish",
            "text": "Hej og velkommen. Vi starter mødet nu.",
            "segments": [
                {"id": 0, "seek": 0, "start": 0.0, "end": 1.8, "text": " Hej og velkommen.", "tokens": [1],
                 "temperature": 0.0, "avg_logprob": -0.1, "compression_ratio": 1.0, "no_speech_prob": 0.0},
                {"id": 1, "seek": 0, "start": 1.8, "end": 4.0, "text": " Vi starter mødet nu.", "tokens": [2],
                 "temperature": 0.0, "avg_logprob": -0.1, "compression_ratio": 1.0, "no_speech_prob": 0.0},
            ],
        }
    )


def _engine_with(create) -> OpenAIWhisperEngine:
    engine = OpenAIWhisperEngine.__new__(OpenAIWhisperEngine)
    engine._client = SimpleNamespace(audio=SimpleNamespace(transcriptions=SimpleNamespace(create=create)))
    return engine


@pytest.fixture
def audio_file(tmp_path):
    p = tmp_path / "del.mp3"
    p.write_bytes(b"ID3fake")
    return p


@pytest.fixture(autouse=True)
def no_sleep(monkeypatch):
    monkeypatch.setattr(openai_engine.time, "sleep", lambda _s: None)


def test_parses_typed_sdk_segments(audio_file):
    calls = {}

    def create(**kwargs):
        calls.update(kwargs)
        return _verbose_response()

    result = _engine_with(create).transcribe(audio_file, language="da")
    assert result.text.startswith("Hej og velkommen")
    assert [s.text for s in result.segments] == ["Hej og velkommen.", "Vi starter mødet nu."]
    assert result.segments[1].start_seconds == 1.8
    assert calls["language"] == "da"


def test_missing_api_key_is_permanent(audio_file):
    engine = OpenAIWhisperEngine.__new__(OpenAIWhisperEngine)
    engine._client = None
    with pytest.raises(PermanentEngineError, match="OPENAI_API_KEY mangler"):
        engine.transcribe(audio_file)


def test_invalid_key_is_not_retried(audio_file):
    attempts = []

    def create(**_):
        attempts.append(1)
        raise openai.AuthenticationError("bad key", response=httpx.Response(401, request=_REQ), body=None)

    with pytest.raises(PermanentEngineError, match="ugyldig"):
        _engine_with(create).transcribe(audio_file)
    assert len(attempts) == 1


def test_insufficient_quota_is_not_retried(audio_file):
    attempts = []

    def create(**_):
        attempts.append(1)
        raise openai.RateLimitError(
            "You exceeded your current quota",
            response=httpx.Response(429, request=_REQ),
            body={"code": "insufficient_quota"},
        )

    with pytest.raises(PermanentEngineError, match="kredit"):
        _engine_with(create).transcribe(audio_file)
    assert len(attempts) == 1


def test_rate_limit_is_retried_then_succeeds(audio_file):
    attempts = []

    def create(**_):
        attempts.append(1)
        if len(attempts) < 3:
            raise openai.RateLimitError("slow down", response=httpx.Response(429, request=_REQ), body=None)
        return _verbose_response()

    result = _engine_with(create).transcribe(audio_file)
    assert len(attempts) == 3
    assert result.segments


def test_network_error_gives_danish_message(audio_file):
    def create(**_):
        raise openai.APIConnectionError(request=_REQ)

    with pytest.raises(EngineError, match="forbindelse"):
        _engine_with(create).transcribe(audio_file)

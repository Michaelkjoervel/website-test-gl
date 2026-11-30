"""Upload i stykker — omgår body-grænser i proxies som Codespaces og hosting-platforme."""
import shutil
import subprocess
import uuid
from pathlib import Path

import pytest

from app.config import settings


@pytest.fixture
def mp3_bytes(tmp_path: Path) -> bytes:
    if not shutil.which("ffmpeg"):
        pytest.skip("ffmpeg ikke installeret")
    target = tmp_path / "tale.mp3"
    subprocess.run(
        ["ffmpeg", "-y", "-f", "lavfi", "-i", "sine=frequency=300:duration=20", "-ac", "1", str(target)],
        check=True,
        capture_output=True,
    )
    return target.read_bytes()


def _send_parts(client, upload_id: str, data: bytes, part_size: int) -> int:
    parts = [data[i : i + part_size] for i in range(0, len(data), part_size)]
    for i, part in enumerate(parts):
        r = client.put(f"/api/transcriptions/upload-parts/{upload_id}/{i}", content=part)
        assert r.status_code == 204, r.text
    return len(parts)


def test_upload_in_parts_creates_job(client, mp3_bytes):
    upload_id = uuid.uuid4().hex
    total = _send_parts(client, upload_id, mp3_bytes, part_size=40_000)
    assert total > 1

    # Et stykke sendt igen (fx efter netværksfejl) må ikke ødelægge filen
    client.put(f"/api/transcriptions/upload-parts/{upload_id}/1", content=mp3_bytes[40_000:80_000])

    r = client.post(
        f"/api/transcriptions/upload-parts/{upload_id}/complete",
        data={"filename": "møde.mp3", "total_parts": str(total), "title": "Møde"},
    )
    assert r.status_code == 201, r.text
    job = r.json()
    assert job["file_size"] == len(mp3_bytes)
    assert job["title"] == "Møde"
    assert 19 < job["duration_seconds"] < 21
    assert not (settings.temp_path / "parts" / upload_id).exists()


def test_missing_part_is_rejected(client, mp3_bytes):
    upload_id = uuid.uuid4().hex
    _send_parts(client, upload_id, mp3_bytes[:40_000], part_size=40_000)
    r = client.post(
        f"/api/transcriptions/upload-parts/{upload_id}/complete",
        data={"filename": "a.mp3", "total_parts": "3"},
    )
    assert r.status_code == 400
    assert "ikke fuldført" in r.json()["detail"]


def test_invalid_upload_id_is_rejected(client):
    r = client.put("/api/transcriptions/upload-parts/..%2F..%2Fetc/0", content=b"x")
    assert r.status_code in (400, 404)
    r = client.put("/api/transcriptions/upload-parts/not-a-valid-id/0", content=b"x")
    assert r.status_code == 400


def test_total_size_limit_is_enforced(client, monkeypatch):
    monkeypatch.setattr(settings, "max_upload_size_mb", 1)
    upload_id = uuid.uuid4().hex
    chunk = b"\0" * (700 * 1024)
    assert client.put(f"/api/transcriptions/upload-parts/{upload_id}/0", content=chunk).status_code == 204
    r = client.put(f"/api/transcriptions/upload-parts/{upload_id}/1", content=chunk)
    assert r.status_code == 413
    assert "for stor" in r.json()["detail"]


def test_wrong_file_type_is_rejected_on_complete(client):
    upload_id = uuid.uuid4().hex
    client.put(f"/api/transcriptions/upload-parts/{upload_id}/0", content=b"MZ not audio")
    r = client.post(
        f"/api/transcriptions/upload-parts/{upload_id}/complete",
        data={"filename": "virus.exe", "total_parts": "1"},
    )
    assert r.status_code == 400
    assert r.json()["detail"] == "Filtypen understøttes ikke."

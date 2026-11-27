"""Tests for LocalStorage working/original separation and CID path safety."""

from __future__ import annotations

from pathlib import Path
import pytest

from app.merkle import build_manifest
from app.storage import InvalidCidError, LocalStorage, StorageNotFoundError


def test_local_storage_roundtrip_and_tamper_isolation(tmp_path: Path) -> None:
    store = LocalStorage(tmp_path)
    content = b"line 1\nline 2\nline 3\n"
    manifest = build_manifest(content)
    rec = store.put_record(content, label="spec", manifest=manifest)

    assert rec.cid.startswith("local:")
    assert rec.manifest_cid.startswith("local:manifest:")
    assert store.get_working(rec.cid) == content
    assert store.get_original(rec.cid) == content
    assert store.get_manifest(rec.manifest_cid) == manifest

    # Simulate direct platform mutation of working copy only.
    digest = rec.cid.split(":")[1]
    (tmp_path / "working" / digest).write_bytes(b"line 1\nline TWO\nline 3\n")
    assert store.get_working(rec.cid) == b"line 1\nline TWO\nline 3\n"
    assert store.get_original(rec.cid) == content


def test_local_storage_rejects_traversal_and_missing(tmp_path: Path) -> None:
    store = LocalStorage(tmp_path)
    with pytest.raises(InvalidCidError):
        store.get_working("../../etc/passwd")
    with pytest.raises(InvalidCidError):
        store.get_manifest("local:manifest:nothex")
    with pytest.raises(StorageNotFoundError):
        store.get_working("local:" + ("ab" * 32))

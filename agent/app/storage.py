"""Storage adapters (Pinata IPFS or local content-addressed store) for records and manifests."""

from __future__ import annotations

import hashlib
import json
import re
from abc import ABC, abstractmethod
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx

LOCAL_CID_RE = re.compile(r"^local:([0-9a-f]{64})$")
LOCAL_MANIFEST_CID_RE = re.compile(r"^local:manifest:([0-9a-f]{64})$")
IPFS_CID_RE = re.compile(r"^[A-Za-z0-9_-]{10,128}$")


@dataclass(frozen=True)
class StoredRecord:
    cid: str
    manifest_cid: str
    storage: str


class StorageNotFoundError(FileNotFoundError):
    """Raised when a requested record or manifest does not exist."""


class InvalidCidError(ValueError):
    """Raised when a CID has an invalid or unsafe format."""


class StorageAdapter(ABC):
    storage_mode: str

    @abstractmethod
    def put_record(self, text_bytes: bytes, label: str, manifest: dict[str, Any]) -> StoredRecord:
        """Persist immutable original, working copy, and manifest."""

    @abstractmethod
    def get_working(self, cid: str) -> bytes:
        """Fetch current working copy (what a platform operator could alter)."""

    @abstractmethod
    def get_original(self, cid: str) -> bytes:
        """Fetch immutable original bytes."""

    @abstractmethod
    def get_manifest(self, manifest_cid: str) -> dict[str, Any]:
        """Fetch manifest JSON."""

    @abstractmethod
    def record_anchor_meta(
        self,
        escrow_id: int,
        kind: int,
        index: int,
        cid: str,
        manifest_cid: str,
        root: str,
    ) -> None:
        """Persist lookup metadata mapping (escrowId, kind, index) -> cid & manifestCid."""

    @abstractmethod
    def get_anchor_meta(self, escrow_id: int, kind: int, index: int) -> dict[str, Any] | None:
        """Lookup stored cid & manifestCid for a record if known."""


class LocalStorage(StorageAdapter):
    """Content-addressed local filesystem store (`local:<sha256>`).

    Separates `originals/` (immutable) from `working/` (mutable working copy) so tamper
    detection tests and operator audits compare the working copy against the on-chain root.
    """

    storage_mode = "local"

    def __init__(self, base_dir: Path) -> None:
        self.base_dir = base_dir
        self.originals_dir = base_dir / "originals"
        self.working_dir = base_dir / "working"
        self.manifests_dir = base_dir / "manifests"
        self.anchors_dir = base_dir / "anchors"
        self.cid_meta_dir = base_dir / "cid_meta"
        for d in (
            self.originals_dir,
            self.working_dir,
            self.manifests_dir,
            self.anchors_dir,
            self.cid_meta_dir,
        ):
            d.mkdir(parents=True, exist_ok=True)

    @staticmethod
    def _extract_hash(cid: str, manifest: bool = False) -> str:
        pattern = LOCAL_MANIFEST_CID_RE if manifest else LOCAL_CID_RE
        m = pattern.match(cid.strip())
        if not m:
            raise InvalidCidError(f"Invalid local CID: {cid}")
        return m.group(1)

    def put_record(self, text_bytes: bytes, label: str, manifest: dict[str, Any]) -> StoredRecord:
        digest = hashlib.sha256(text_bytes).hexdigest()
        cid = f"local:{digest}"
        manifest_cid = f"local:manifest:{digest}"

        orig_path = self.originals_dir / digest
        work_path = self.working_dir / digest
        man_path = self.manifests_dir / f"{digest}.json"
        meta_path = self.cid_meta_dir / f"{digest}.json"

        if not orig_path.exists():
            orig_path.write_bytes(text_bytes)
        if not work_path.exists():
            work_path.write_bytes(text_bytes)
        man_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        meta_path.write_text(
            json.dumps({"cid": cid, "manifestCid": manifest_cid, "label": label, "root": manifest.get("root")}),
            encoding="utf-8",
        )
        return StoredRecord(cid=cid, manifest_cid=manifest_cid, storage="local")

    def get_working(self, cid: str) -> bytes:
        digest = self._extract_hash(cid, manifest=False)
        path = self.working_dir / digest
        if not path.exists():
            raise StorageNotFoundError(f"Working copy not found for {cid}")
        return path.read_bytes()

    def get_original(self, cid: str) -> bytes:
        digest = self._extract_hash(cid, manifest=False)
        path = self.originals_dir / digest
        if not path.exists():
            raise StorageNotFoundError(f"Original record not found for {cid}")
        return path.read_bytes()

    def get_manifest(self, manifest_cid: str) -> dict[str, Any]:
        # Accept either local:manifest:<sha256> or local:<sha256> for convenience.
        if manifest_cid.startswith("local:manifest:"):
            digest = self._extract_hash(manifest_cid, manifest=True)
        else:
            digest = self._extract_hash(manifest_cid, manifest=False)
        path = self.manifests_dir / f"{digest}.json"
        if not path.exists():
            raise StorageNotFoundError(f"Manifest not found for {manifest_cid}")
        return json.loads(path.read_text(encoding="utf-8"))

    def get_cid_meta(self, cid: str) -> dict[str, Any] | None:
        digest = self._extract_hash(cid, manifest=False)
        path = self.cid_meta_dir / f"{digest}.json"
        if not path.exists():
            return None
        return json.loads(path.read_text(encoding="utf-8"))

    def record_anchor_meta(
        self,
        escrow_id: int,
        kind: int,
        index: int,
        cid: str,
        manifest_cid: str,
        root: str,
    ) -> None:
        path = self.anchors_dir / f"{int(escrow_id)}_{int(kind)}_{int(index)}.json"
        path.write_text(
            json.dumps(
                {
                    "escrowId": int(escrow_id),
                    "kind": int(kind),
                    "index": int(index),
                    "cid": cid,
                    "manifestCid": manifest_cid,
                    "root": root,
                },
                indent=2,
            ),
            encoding="utf-8",
        )

    def get_anchor_meta(self, escrow_id: int, kind: int, index: int) -> dict[str, Any] | None:
        path = self.anchors_dir / f"{int(escrow_id)}_{int(kind)}_{int(index)}.json"
        if not path.exists():
            return None
        return json.loads(path.read_text(encoding="utf-8"))


class PinataStorage(StorageAdapter):
    """Pins original bytes & manifest JSON to Pinata IPFS while caching working copy locally."""

    storage_mode = "pinata"
    PIN_FILE_URL = "https://api.pinata.cloud/pinning/pinFileToIPFS"
    PIN_JSON_URL = "https://api.pinata.cloud/pinning/pinJSONToIPFS"

    def __init__(self, jwt: str, gateway_url: str, cache_dir: Path) -> None:
        self.jwt = jwt
        self.gateway_url = gateway_url.rstrip("/")
        self.local_cache = LocalStorage(cache_dir)
        self.working_dir = cache_dir / "ipfs_working"
        self.manifests_dir = cache_dir / "ipfs_manifests"
        self.working_dir.mkdir(parents=True, exist_ok=True)
        self.manifests_dir.mkdir(parents=True, exist_ok=True)

    @staticmethod
    def _validate_ipfs_cid(cid: str) -> str:
        c = cid.strip()
        if not IPFS_CID_RE.match(c):
            raise InvalidCidError(f"Invalid IPFS CID: {cid}")
        return c

    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.jwt}"}

    def put_record(self, text_bytes: bytes, label: str, manifest: dict[str, Any]) -> StoredRecord:
        safe_label = re.sub(r"[^A-Za-z0-9._-]", "_", label or "record")[:54]
        if not safe_label.startswith("fm-backer-"):
            safe_label = f"fm-backer-{safe_label}"[:64]
        with httpx.Client(timeout=30.0) as client:
            r1 = client.post(
                self.PIN_FILE_URL,
                headers=self._headers(),
                files={"file": (f"{safe_label}.txt", text_bytes, "text/plain")},
            )
            r1.raise_for_status()
            cid = self._validate_ipfs_cid(r1.json()["IpfsHash"])

            r2 = client.post(
                self.PIN_JSON_URL,
                headers=self._headers(),
                json={
                    "pinataMetadata": {"name": f"{safe_label}-manifest.json"},
                    "pinataContent": manifest,
                },
            )
            r2.raise_for_status()
            manifest_cid = self._validate_ipfs_cid(r2.json()["IpfsHash"])

        (self.working_dir / cid).write_bytes(text_bytes)
        (self.manifests_dir / f"{cid}.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        (self.manifests_dir / f"by_man_{manifest_cid}.json").write_text(
            json.dumps(manifest, indent=2), encoding="utf-8"
        )
        return StoredRecord(cid=cid, manifest_cid=manifest_cid, storage="pinata")

    def get_working(self, cid: str) -> bytes:
        if cid.startswith("local:"):
            return self.local_cache.get_working(cid)
        c = self._validate_ipfs_cid(cid)
        path = self.working_dir / c
        if path.exists():
            return path.read_bytes()
        data = self.get_original(c)
        path.write_bytes(data)
        return data

    def get_original(self, cid: str) -> bytes:
        if cid.startswith("local:"):
            return self.local_cache.get_original(cid)
        c = self._validate_ipfs_cid(cid)
        with httpx.Client(timeout=30.0) as client:
            resp = client.get(f"{self.gateway_url}/{c}")
            if resp.status_code == 404:
                raise StorageNotFoundError(f"IPFS record not found: {c}")
            resp.raise_for_status()
            return resp.content

    def get_manifest(self, manifest_cid: str) -> dict[str, Any]:
        if manifest_cid.startswith("local:"):
            return self.local_cache.get_manifest(manifest_cid)
        c = self._validate_ipfs_cid(manifest_cid)
        cached_by_man = self.manifests_dir / f"by_man_{c}.json"
        if cached_by_man.exists():
            return json.loads(cached_by_man.read_text(encoding="utf-8"))
        cached_by_cid = self.manifests_dir / f"{c}.json"
        if cached_by_cid.exists():
            return json.loads(cached_by_cid.read_text(encoding="utf-8"))
        with httpx.Client(timeout=30.0) as client:
            resp = client.get(f"{self.gateway_url}/{c}")
            if resp.status_code == 404:
                raise StorageNotFoundError(f"IPFS manifest not found: {c}")
            resp.raise_for_status()
            return resp.json()

    def record_anchor_meta(
        self,
        escrow_id: int,
        kind: int,
        index: int,
        cid: str,
        manifest_cid: str,
        root: str,
    ) -> None:
        self.local_cache.record_anchor_meta(escrow_id, kind, index, cid, manifest_cid, root)

    def get_anchor_meta(self, escrow_id: int, kind: int, index: int) -> dict[str, Any] | None:
        return self.local_cache.get_anchor_meta(escrow_id, kind, index)


def build_storage(pinata_jwt: str, gateway_url: str, local_dir: Path) -> StorageAdapter:
    if pinata_jwt:
        return PinataStorage(pinata_jwt, gateway_url, local_dir)
    return LocalStorage(local_dir)

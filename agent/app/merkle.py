"""Line-level Merkle hashing and tamper localization per shared/MERKLE_SPEC.md."""

from __future__ import annotations

import struct
from typing import Any

from eth_hash.auto import keccak

ZERO32 = "0x" + ("00" * 32)


def _to_bytes(data: str | bytes) -> bytes:
    if isinstance(data, bytes):
        return data
    return data.encode("utf-8")


def _hex32(raw: bytes) -> str:
    return "0x" + raw.hex()


def _from_hex32(value: str) -> bytes:
    if not isinstance(value, str):
        raise ValueError("Expected hex string")
    s = value[2:] if value.startswith(("0x", "0X")) else value
    if len(s) != 64:
        raise ValueError(f"Expected 32-byte hex string, got length {len(s)}")
    return bytes.fromhex(s)


def normalize_lines(text: str | bytes) -> list[bytes]:
    """Normalize raw bytes per MERKLE_SPEC.md section 2.

    1. Replace CRLF (0x0D 0x0A) with LF (0x0A).
    2. If empty -> 0 lines.
    3. Remove at most one trailing LF.
    4. Split on LF (empty lines are preserved).
    """
    raw = _to_bytes(text)
    norm = raw.replace(b"\r\n", b"\n")
    if len(norm) == 0:
        return []
    if norm.endswith(b"\n"):
        norm = norm[:-1]
    return norm.split(b"\n")


def leaf_hash(index: int, line: bytes) -> str:
    """leaf_i = keccak256(0x00 || uint32_be(i) || line_bytes)."""
    if index < 0 or index > 0xFFFFFFFF:
        raise ValueError("uint32 index out of range")
    return _hex32(keccak(b"\x00" + struct.pack(">I", index) + line))


def node_hash(left: str, right: str) -> str:
    """node = keccak256(0x01 || left || right)."""
    return _hex32(keccak(b"\x01" + _from_hex32(left) + _from_hex32(right)))


def build_leaves(lines: list[bytes]) -> list[str]:
    """Compute leaf hashes for normalized line bytes."""
    return [leaf_hash(i, line) for i, line in enumerate(lines)]


def tree_root(leaves: list[str]) -> str:
    """Build binary Merkle tree promoting odd last nodes unchanged."""
    if len(leaves) == 0:
        return ZERO32
    level = [_hex32(_from_hex32(leaf)) for leaf in leaves]
    while len(level) > 1:
        nxt: list[str] = []
        for k in range(0, len(level), 2):
            if k + 1 < len(level):
                nxt.append(node_hash(level[k], level[k + 1]))
            else:
                nxt.append(level[k])
        level = nxt
    return level[0]


def compute_root(leaves: list[str]) -> str:
    """anchoredRoot = keccak256(0x02 || uint32_be(leafCount) || treeRoot)."""
    n = len(leaves)
    if n > 0xFFFFFFFF:
        raise ValueError("uint32 leafCount out of range")
    tr = tree_root(leaves)
    return _hex32(keccak(b"\x02" + struct.pack(">I", n) + _from_hex32(tr)))


def anchored_root(text: str | bytes) -> str:
    """Convenience helper: normalize, build leaves, compute anchored root."""
    return compute_root(build_leaves(normalize_lines(text)))


def build_manifest(text: str | bytes) -> dict[str, Any]:
    """Build IPFS manifest JSON object per MERKLE_SPEC.md section 6."""
    leaves = build_leaves(normalize_lines(text))
    return {
        "version": 1,
        "leafCount": len(leaves),
        "leaves": leaves,
        "root": compute_root(leaves),
    }


def locate_tamper(
    current_text: str | bytes,
    manifest: dict[str, Any] | None,
    anchored_root_hex: str,
) -> dict[str, Any]:
    """Localize tampering per MERKLE_SPEC.md section 7."""
    cur_lines = normalize_lines(current_text)
    cur_leaves = build_leaves(cur_lines)
    cur_root = compute_root(cur_leaves)
    want = anchored_root_hex.lower()

    if cur_root.lower() == want:
        return {"status": "verified", "lineCount": len(cur_leaves)}

    if not manifest:
        return {"status": "manifest_invalid", "reason": "manifest required to localize tampering"}

    if (
        manifest.get("version") != 1
        or not isinstance(manifest.get("leaves"), list)
        or manifest.get("leafCount") != len(manifest["leaves"])
    ):
        return {"status": "manifest_invalid", "reason": "malformed manifest"}

    try:
        manifest_leaves = [_hex32(_from_hex32(x)) for x in manifest["leaves"]]
        manifest_root = compute_root(manifest_leaves)
    except ValueError as exc:
        return {"status": "manifest_invalid", "reason": f"invalid leaf hex in manifest: {exc}"}

    if manifest_root.lower() != want:
        return {"status": "manifest_invalid", "reason": "manifest root does not match on-chain anchor"}

    orig = [leaf.lower() for leaf in manifest_leaves]
    cur_lower = [leaf.lower() for leaf in cur_leaves]
    common = min(len(orig), len(cur_lower))
    first = common
    for k in range(common):
        if orig[k] != cur_lower[k]:
            first = k
            break

    expected_leaf = orig[first] if first < len(orig) else None
    actual_leaf = cur_lower[first] if first < len(cur_lower) else None

    return {
        "status": "tampered",
        "firstDifferingLine": first + 1,
        "linesAddedOrRemoved": len(orig) != len(cur_lower),
        "originalLineCount": len(orig),
        "currentLineCount": len(cur_lower),
        "expected": expected_leaf,
        "actual": actual_leaf,
    }

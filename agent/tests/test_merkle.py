"""Tests for Python Merkle parity against shared/merkle.vectors.json and shared/merkle.ts."""

from __future__ import annotations

import json
import random
import subprocess
from pathlib import Path

from app.merkle import (
    ZERO32,
    anchored_root,
    build_leaves,
    build_manifest,
    compute_root,
    leaf_hash,
    locate_tamper,
    node_hash,
    normalize_lines,
    tree_root,
)

ROOT_DIR = Path(__file__).resolve().parents[2]
VECTORS = json.loads((ROOT_DIR / "shared" / "merkle.vectors.json").read_text(encoding="utf-8"))["vectors"]


def _by_name(name: str) -> dict:
    for v in VECTORS:
        if v["name"] == name:
            return v
    raise KeyError(name)


def test_all_vectors_byte_for_byte() -> None:
    assert len(VECTORS) >= 8
    for v in VECTORS:
        raw = bytes.fromhex(v["input_hex"][2:])
        lines = normalize_lines(raw)
        assert ["0x" + line.hex() for line in lines] == v["lines_hex"], v["name"]
        leaves = build_leaves(lines)
        assert leaves == v["leaves"], v["name"]
        assert len(leaves) == v["lineCount"], v["name"]
        assert tree_root(leaves) == v["treeRoot"], v["name"]
        assert compute_root(leaves) == v["root"], v["name"]
        assert anchored_root(v["input_utf8"]) == v["root"], v["name"]


def test_empty_and_structural_cases() -> None:
    assert _by_name("empty_file")["treeRoot"] == ZERO32
    l0 = leaf_hash(0, b"hello world")
    assert _by_name("single_line")["treeRoot"] == l0
    a, b, c = _by_name("three_lines_odd_promotion")["leaves"]
    assert _by_name("three_lines_odd_promotion")["treeRoot"] == node_hash(node_hash(a, b), c)
    assert anchored_root("a\nb") != anchored_root("b\na")


def test_tamper_localization() -> None:
    original = "# Spec\nDeliver API\nDeliver UI\nDeliver docs\nTotal 1.0 AVAX"
    manifest = build_manifest(original)

    assert locate_tamper(original, manifest, manifest["root"]) == {
        "status": "verified",
        "lineCount": 5,
    }

    changed = original.replace("Deliver UI", "Deliver UJ")
    res_changed = locate_tamper(changed, manifest, manifest["root"])
    assert res_changed["status"] == "tampered"
    assert res_changed["firstDifferingLine"] == 3
    assert res_changed["linesAddedOrRemoved"] is False

    added = original + "\nExtra line"
    res_added = locate_tamper(added, manifest, manifest["root"])
    assert res_added["status"] == "tampered"
    assert res_added["firstDifferingLine"] == 6
    assert res_added["linesAddedOrRemoved"] is True

    removed = "# Spec\nDeliver UI\nDeliver docs\nTotal 1.0 AVAX"
    res_removed = locate_tamper(removed, manifest, manifest["root"])
    assert res_removed["status"] == "tampered"
    assert res_removed["firstDifferingLine"] == 2
    assert res_removed["linesAddedOrRemoved"] is True

    reordered = "# Spec\nDeliver UI\nDeliver API\nDeliver docs\nTotal 1.0 AVAX"
    res_reordered = locate_tamper(reordered, manifest, manifest["root"])
    assert res_reordered["status"] == "tampered"
    assert res_reordered["firstDifferingLine"] == 2

    forged = dict(manifest)
    forged["leaves"] = list(manifest["leaves"])
    forged["leaves"][1] = leaf_hash(1, b"forged")
    res_forged = locate_tamper(changed, forged, manifest["root"])
    assert res_forged["status"] == "manifest_invalid"


def test_cross_language_random_unicode_parity() -> None:
    rng = random.Random(20261128)
    tokens = [
        "Deliverable",
        "فری لانسر",
        "naïve café",
        "🚀",
        "",
        "0.4 AVAX",
        "line\rwith\rcr",
        '{"event":"submit"}',
    ]
    lines = [" ".join(rng.choices(tokens, k=rng.randint(1, 5))) for _ in range(17)]
    sample = "\r\n".join(lines[:5]) + "\n" + "\n".join(lines[5:]) + "\n"
    py_root = anchored_root(sample)

    ts_code = (
        "import { anchoredRoot } from './shared/merkle.ts'; "
        "const s = JSON.parse(process.argv[1]); "
        "console.log(anchoredRoot(s));"
    )
    proc = subprocess.run(
        [
            "node",
            "--experimental-strip-types",
            "--input-type=module",
            "-e",
            ts_code,
            json.dumps(sample),
        ],
        cwd=str(ROOT_DIR),
        capture_output=True,
        text=True,
        check=True,
    )
    assert py_root == proc.stdout.strip()

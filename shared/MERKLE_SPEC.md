# Merkle Spec v1 — line-level evidence hashing

This is the single source of truth for how files are hashed before their root is anchored on
`FreelanceEscrow`. The reference implementation is [`merkle.ts`](./merkle.ts); test vectors are in
[`merkle.vectors.json`](./merkle.vectors.json). Any re-implementation (Python agent, web app) **must**
reproduce every vector byte for byte. Use the `input_hex` field as the input — never re-encode
`input_utf8` with a library that might normalize Unicode.

Hash function: **keccak256** (Ethereum Keccak, not NIST SHA3-256).
`||` means byte concatenation. `u32be(n)` is the 4-byte big-endian encoding of `n`.

## 1. Input
A UTF-8 text file: a markdown spec, a deliverable manifest, or an activity log written as one JSON
event per line (JSONL). Records are **never re-serialized** — we hash the stored bytes of each line.
A UTF-8 BOM, if present, is part of line 0 (do not strip it; in Python decode nothing — work on bytes).

## 2. Normalization (on raw bytes)
1. Replace every `CR LF` (`0x0D 0x0A`) with `LF` (`0x0A`). A lone `CR` is kept as a normal byte.
2. If the result is empty (zero bytes) → **0 lines**.
3. Remove **exactly one** trailing `LF` if present.
4. Split on `LF`. Empty lines are kept as empty lines.

Consequences (all covered by vectors):

| Input | Lines |
|---|---|
| `""` | `[]` (0 lines) |
| `"\n"` | `[""]` (1 empty line) |
| `"a\n"` | `["a"]` |
| `"a\n\n"` | `["a", ""]` |
| `"a\r\nb\r\n"` | `["a", "b"]` |
| `"a\rb"` | `["a\rb"]` |

## 3. Leaves
`leaf_i = keccak256( 0x00 || u32be(i) || line_i_bytes )` for 0-based `i`.
The index is inside the leaf, so moved/reordered lines change the root.

## 4. Tree
`node = keccak256( 0x01 || left || right )`.
Build level by level, pairing left to right. If a level has an odd number of nodes, the **last node is
promoted unchanged** to the next level (it is *not* duplicated or re-hashed). The tree root of a single
leaf is that leaf. The tree root of zero leaves is 32 zero bytes.

## 5. Anchored root
`root = keccak256( 0x02 || u32be(leafCount) || treeRoot )`

This 32-byte value is what goes on-chain (`specRoot`, `deliverableRoot`, `evidenceRoot`, `briefRoot`,
and AI action-log roots). The domain bytes `0x00/0x01/0x02` prevent leaf/node/root confusion, and
committing `leafCount` binds the line count.

## 6. Manifest (stored next to the file on IPFS)
```json
{ "version": 1, "leafCount": 3, "leaves": ["0x…", "0x…", "0x…"], "root": "0x…" }
```
Hex strings are lowercase, `0x`-prefixed, 32 bytes.

## 7. Tamper localization algorithm
Given the current file, the on-chain anchored root (`getAnchor(recordId)`), and the original manifest:

1. Recompute the current root. If it equals the on-chain root → **verified**. Stop.
2. Fetch the original manifest by its CID. Check `version == 1`, `leafCount == len(leaves)`, and that
   `root(manifest.leaves)` (steps 4–5 over the manifest's leaves) **equals the on-chain root**.
   If not → **manifest invalid** (the manifest itself is untrustworthy; report "tampered, cannot localize").
3. Recompute the current leaves. Walk `k = 0 … min(n_orig, n_cur) - 1`; the first `k` where the leaves
   differ is the tampered line. Report it as **line `k + 1`** (1-based for humans).
4. If no difference was found in the common prefix, the first differing line is `min(n_orig, n_cur) + 1`.
5. If `n_orig != n_cur`, additionally flag **"lines added/removed"** (lines after the first difference
   may only be shifted, not edited).

The record id used to look up the anchor is `recordId(escrowId, kind, index) = keccak256(abi.encode(uint256 escrowId, uint8 kind, uint8 index))`
with `kind`: `0 Spec, 1 Delivery, 2 EvidenceClient, 3 EvidenceFreelancer, 4 AIBrief, 5 AIActionLog`.

## 8. Vectors
`merkle.vectors.json` contains 14 cases: empty file, single line, two lines, three lines (odd
promotion), unicode, empty middle line, CRLF, trailing newline, no trailing newline, only newline,
double trailing newline, bare CR, five lines (multi-level promotion), and a JSONL activity log.
Each case lists `input_hex`, `lines_hex`, `leaves`, `treeRoot`, and `root`.
Regenerate only if the spec version changes: `cd contracts && npm run vectors`.

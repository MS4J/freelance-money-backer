/**
 * Generates shared/merkle.vectors.json from the reference implementation.
 * Run: npx ts-node scripts/gen-merkle-vectors.ts
 * Vectors are committed and then treated as frozen; Merkle.test.ts checks them.
 */
import { writeFileSync } from "fs";
import { join } from "path";
import { hexlify, toUtf8Bytes } from "ethers";
import { computeLeaves, splitLines, treeRoot, anchoredRootFromLeaves } from "../../shared/merkle";

const cases: { name: string; description: string; input: string }[] = [
  { name: "empty_file", description: "Zero bytes -> 0 lines, treeRoot = 32 zero bytes", input: "" },
  { name: "single_line", description: "One line, no trailing newline", input: "hello world" },
  { name: "two_lines", description: "Two lines -> one internal node", input: "line one\nline two" },
  { name: "three_lines_odd_promotion", description: "Third leaf promoted unchanged to the next level", input: "alpha\nbeta\ngamma" },
  { name: "unicode_line", description: "Multi-byte UTF-8 (Urdu, emoji, accents) hashed as raw bytes", input: "Payment: 200 USD \u2713\n\u0641\u0631\u06cc \u0644\u0627\u0646\u0633\u0631 \u2014 Lahore \ud83c\uddf5\ud83c\uddf0\nna\u00efve caf\u00e9" },
  { name: "empty_middle_line", description: "Empty lines are kept as empty leaves", input: "first\n\nthird" },
  { name: "crlf_input", description: "CRLF normalized to LF; same root as trailing_newline", input: "a\r\nb\r\nc\r\n" },
  { name: "trailing_newline", description: "Exactly one trailing LF removed; same root as no_trailing_newline", input: "a\nb\nc\n" },
  { name: "no_trailing_newline", description: "Reference for the two cases above", input: "a\nb\nc" },
  { name: "only_newline", description: "A single LF is ONE empty line (file is not zero characters)", input: "\n" },
  { name: "double_trailing_newline", description: "Only one trailing LF removed -> last line is empty", input: "a\n\n" },
  { name: "bare_cr_kept", description: "A CR not followed by LF is part of the line", input: "a\rb\nc" },
  { name: "five_lines_multi_level", description: "Odd promotion across two levels", input: "1\n2\n3\n4\n5" },
  { name: "jsonl_activity_log", description: "Activity log, one JSON event per line, hashed verbatim", input: '{"t":1700000000,"actor":"freelancer","event":"submit","milestone":0}\n{"t":1700000100,"actor":"client","event":"dispute","milestone":0}\n' },
];

const vectors = cases.map((c) => {
  const bytes = toUtf8Bytes(c.input);
  const lines = splitLines(bytes);
  const leaves = computeLeaves(bytes);
  return {
    name: c.name,
    description: c.description,
    input_utf8: c.input,
    input_hex: hexlify(bytes),
    lineCount: lines.length,
    lines_hex: lines.map((l) => hexlify(l)),
    leaves,
    treeRoot: treeRoot(leaves),
    root: anchoredRootFromLeaves(leaves),
  };
});

const out = {
  spec: "shared/MERKLE_SPEC.md",
  version: 1,
  hash: "keccak256",
  note: "Use input_hex as the source of truth. leaf=keccak256(0x00||u32be(i)||line), node=keccak256(0x01||L||R), root=keccak256(0x02||u32be(n)||treeRoot)",
  vectors,
};
const path = join(__dirname, "..", "..", "shared", "merkle.vectors.json");
writeFileSync(path, JSON.stringify(out, null, 2) + "\n");
console.log(`Wrote ${vectors.length} vectors to ${path}`);

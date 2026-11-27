import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { encodeAbiParameters, keccak256, toBytes, type Hex } from "viem";
import {
  anchoredRoot,
  buildManifest,
  computeLeaves,
  leafHash,
  locateTamper,
  nodeHash,
  normalizeLines,
  recordId,
  RecordKind,
  treeRoot,
  ZERO32,
} from "../lib/merkle";

const vectorsFile = JSON.parse(
  readFileSync(join(__dirname, "..", "..", "shared", "merkle.vectors.json"), "utf8")
);
const vectors: Array<{
  name: string;
  input_utf8: string;
  input_hex: Hex;
  lineCount: number;
  lines_hex: Hex[];
  leaves: Hex[];
  treeRoot: Hex;
  root: Hex;
}> = vectorsFile.vectors;

const byName = (name: string) => {
  const found = vectors.find((v) => v.name === name);
  if (!found) throw new Error(`Missing vector ${name}`);
  return found;
};

describe("web/lib/merkle.ts parity", () => {
  it("matches all vectors from shared/merkle.vectors.json", () => {
    expect(vectors.length).toBeGreaterThanOrEqual(8);
    for (const v of vectors) {
      const hexBytes = new Uint8Array(
        (v.input_hex.slice(2).match(/.{1,2}/g) ?? []).map((b) => parseInt(b, 16))
      );
      const lines = normalizeLines(hexBytes);
      expect(lines.length).toBe(v.lineCount);
      const leaves = computeLeaves(hexBytes);
      expect(leaves).toEqual(v.leaves);
      expect(treeRoot(leaves)).toBe(v.treeRoot);
      expect(anchoredRoot(hexBytes)).toBe(v.root);
      expect(anchoredRoot(v.input_utf8)).toBe(v.root);
    }
  });

  it("matches empty, single-line, and 3-line odd promotion rules", () => {
    expect(byName("empty_file").treeRoot).toBe(ZERO32);
    expect(byName("single_line").treeRoot).toBe(leafHash(0, toBytes("hello world")));
    const [a, b, c] = byName("three_lines_odd_promotion").leaves;
    expect(byName("three_lines_odd_promotion").treeRoot).toBe(nodeHash(nodeHash(a, b), c));
    expect(anchoredRoot("a\nb")).not.toBe(anchoredRoot("b\na"));
  });

  it("localizes changed, added, removed lines and rejects forged manifest", () => {
    const original = "# Spec\nDeliver API\nDeliver UI\nDeliver docs";
    const manifest = buildManifest(original);
    expect(locateTamper(original, manifest.root, manifest)).toEqual({
      status: "verified",
      lineCount: 4,
    });

    const changed = original.replace("Deliver UI", "Deliver UJ");
    expect(locateTamper(changed, manifest.root, manifest)).toMatchObject({
      status: "tampered",
      firstDifferingLine: 3,
      linesAddedOrRemoved: false,
    });

    expect(locateTamper(original + "\nnew line", manifest.root, manifest)).toMatchObject({
      status: "tampered",
      firstDifferingLine: 5,
      linesAddedOrRemoved: true,
    });

    expect(
      locateTamper("# Spec\nDeliver UI\nDeliver docs", manifest.root, manifest)
    ).toMatchObject({
      status: "tampered",
      firstDifferingLine: 2,
      linesAddedOrRemoved: true,
    });

    const forged = { ...manifest, leaves: [...manifest.leaves] };
    forged.leaves[1] = leafHash(1, toBytes("forged"));
    expect(locateTamper(changed, manifest.root, forged).status).toBe("manifest_invalid");
  });

  it("computes recordId identically to FreelanceEscrow.sol", () => {
    const expected = keccak256(
      encodeAbiParameters(
        [{ type: "uint256" }, { type: "uint8" }, { type: "uint8" }],
        [1n, RecordKind.Spec, 0]
      )
    );
    expect(recordId(1n, RecordKind.Spec, 0)).toBe(expected);
    expect(recordId(1n, RecordKind.Spec, 0)).toBe(
      keccak256(`0x${"0".repeat(63)}1${"0".repeat(128)}` as Hex)
    );
  });
});

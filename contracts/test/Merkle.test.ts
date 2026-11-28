import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { readFileSync } from "fs";
import { join } from "path";
import {
  anchoredRoot,
  anchoredRootFromLeaves,
  buildManifest,
  computeLeaves,
  leafHash,
  localizeTamper,
  nodeHash,
  splitLines,
  treeRoot,
  ZERO32,
} from "../../shared/merkle";

const vectorsFile = JSON.parse(readFileSync(join(__dirname, "..", "..", "shared", "merkle.vectors.json"), "utf8"));
const vectors: any[] = vectorsFile.vectors;
const byName = (n: string) => vectors.find((v) => v.name === n);

describe("Merkle spec (shared/merkle.ts)", () => {
  it("has the required vector cases", () => {
    expect(vectors.length).to.be.greaterThanOrEqual(8);
    for (const n of ["empty_file", "single_line", "two_lines", "three_lines_odd_promotion", "unicode_line", "empty_middle_line", "crlf_input", "trailing_newline"]) {
      expect(byName(n), n).to.not.equal(undefined);
    }
  });

  for (const v of vectors) {
    it(`vector: ${v.name}`, () => {
      const bytes = ethers.getBytes(v.input_hex);
      expect(ethers.hexlify(ethers.toUtf8Bytes(v.input_utf8))).to.equal(v.input_hex);
      expect(splitLines(bytes).map((l) => ethers.hexlify(l))).to.deep.equal(v.lines_hex);
      const leaves = computeLeaves(bytes);
      expect(leaves).to.deep.equal(v.leaves);
      expect(leaves.length).to.equal(v.lineCount);
      expect(treeRoot(leaves)).to.equal(v.treeRoot);
      expect(anchoredRoot(bytes)).to.equal(v.root);
      expect(anchoredRoot(v.input_utf8)).to.equal(v.root);
    });
  }

  it("hand-computed structure: empty, single, three-line promotion", () => {
    expect(byName("empty_file").treeRoot).to.equal(ZERO32);
    expect(byName("empty_file").root).to.equal(ethers.keccak256("0x02" + "00000000" + "00".repeat(32)));
    const l0 = leafHash(0, ethers.toUtf8Bytes("hello world"));
    expect(l0).to.equal(ethers.keccak256(ethers.concat(["0x00", "0x00000000", ethers.toUtf8Bytes("hello world")])));
    expect(byName("single_line").treeRoot).to.equal(l0);
    const [a, b, c] = byName("three_lines_odd_promotion").leaves;
    expect(byName("three_lines_odd_promotion").treeRoot).to.equal(nodeHash(nodeHash(a, b), c));
  });

  it("normalization equivalences", () => {
    expect(byName("crlf_input").root).to.equal(byName("trailing_newline").root);
    expect(byName("trailing_newline").root).to.equal(byName("no_trailing_newline").root);
    expect(byName("only_newline").lineCount).to.equal(1);
    expect(byName("double_trailing_newline").lineCount).to.equal(2);
  });

  it("detects a reordered line (index is part of the leaf)", () => {
    expect(anchoredRoot("a\nb")).to.not.equal(anchoredRoot("b\na"));
  });

  describe("tamper localization", () => {
    const original = "# Spec\nDeliver logo\nDeliver website\nDeliver docs\nPayment 200/400/400";
    const manifest = buildManifest(original);

    it("verified when unchanged", () => {
      expect(localizeTamper(original, manifest.root, manifest)).to.deep.equal({ status: "verified", lineCount: 5 });
    });
    it("reports line 3 when line 3 changed", () => {
      const r = localizeTamper(original.replace("Deliver website", "Deliver websitE"), manifest.root, manifest);
      expect(r).to.deep.include({ status: "tampered", firstDifferingLine: 3, linesAddedOrRemoved: false });
    });
    it("flags added lines", () => {
      const r = localizeTamper(original + "\nextra", manifest.root, manifest);
      expect(r).to.deep.include({ status: "tampered", firstDifferingLine: 6, linesAddedOrRemoved: true, originalLineCount: 5, currentLineCount: 6 });
    });
    it("flags removed lines", () => {
      const r = localizeTamper("# Spec\nDeliver website\nDeliver docs\nPayment 200/400/400", manifest.root, manifest);
      expect(r).to.deep.include({ status: "tampered", firstDifferingLine: 2, linesAddedOrRemoved: true });
    });
    it("rejects a manifest that does not match the on-chain root", () => {
      const forged = { ...manifest, leaves: [...manifest.leaves] };
      forged.leaves[1] = leafHash(1, ethers.toUtf8Bytes("forged"));
      expect(localizeTamper("x", manifest.root, forged).status).to.equal("manifest_invalid");
      expect(anchoredRootFromLeaves(forged.leaves)).to.not.equal(manifest.root);
    });
  });

  it("on-chain: anchored vector root verifies; one-line-changed variant does not", async () => {
    const [, agent, treasury, client, freelancer, a1, a2, a3] = await ethers.getSigners();
    const escrow: any = await (await ethers.getContractFactory("FreelanceEscrow")).deploy(
      agent.address,
      treasury.address,
      [600, 600, 600, 600, 120, 600, 300],
      2,
      200,
      50
    );
    const v = byName("jsonl_activity_log");
    const now = await time.latest();
    await escrow
      .connect(client)
      .createContract(freelancer.address, [a1.address, a2.address, a3.address], v.root, "bafySpec", [1n, 1n, 1n], [now + 1000, now + 2000, now + 3000]);
    const id = await escrow.recordId(1, 0, 0);
    expect(await escrow.verifyRoot(id, v.root)).to.equal(true);

    const tampered = v.input_utf8.replace('"event":"dispute"', '"event":"approve"');
    const tamperedRoot = anchoredRoot(tampered);
    expect(await escrow.verifyRoot(id, tamperedRoot)).to.equal(false);

    const [onChainRoot] = await escrow.getAnchor(id);
    const manifest = { version: 1 as const, leafCount: v.leaves.length, leaves: v.leaves, root: v.root };
    expect(localizeTamper(tampered, onChainRoot, manifest)).to.deep.include({ status: "tampered", firstDifferingLine: 2 });

    // AI action log anchoring via the agent uses the same root format.
    await escrow.connect(agent).anchorRoot(1, 0, byName("five_lines_multi_level").root);
    expect(await escrow.verifyRoot(await escrow.recordId(1, 5, 0), byName("five_lines_multi_level").root)).to.equal(true);
  });
});

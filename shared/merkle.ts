/**
 * Reference implementation of the line-level Merkle scheme defined in MERKLE_SPEC.md.
 * Phase 2 (Python agent, web app) MUST reproduce merkle.vectors.json byte for byte.
 */
import { keccak256, concat, toUtf8Bytes, getBytes, hexlify } from "ethers";

export const ZERO32 = "0x" + "00".repeat(32);

export interface Manifest {
  version: 1;
  leafCount: number;
  leaves: string[];
  root: string;
}

export type TamperResult =
  | { status: "verified"; lineCount: number }
  | { status: "manifest_invalid"; reason: string }
  | {
      status: "tampered";
      /** 1-based line number of the first differing line (for humans). */
      firstDifferingLine: number;
      linesAddedOrRemoved: boolean;
      originalLineCount: number;
      currentLineCount: number;
    };

function uint32be(n: number): Uint8Array {
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw new Error("uint32 out of range");
  return new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
}

/**
 * Normalization (operates on raw bytes, never re-serializes):
 *  1. replace every CRLF (0x0D 0x0A) with LF (0x0A)
 *  2. if the result is empty -> 0 lines
 *  3. remove exactly one trailing LF if present
 *  4. split on LF (empty lines are kept)
 */
export function splitLines(input: Uint8Array | string): Uint8Array[] {
  const bytes = typeof input === "string" ? toUtf8Bytes(input) : input;
  const norm: number[] = [];
  for (let k = 0; k < bytes.length; k++) {
    if (bytes[k] === 0x0d && k + 1 < bytes.length && bytes[k + 1] === 0x0a) continue;
    norm.push(bytes[k]);
  }
  if (norm.length === 0) return [];
  if (norm[norm.length - 1] === 0x0a) norm.pop();
  const lines: Uint8Array[] = [];
  let start = 0;
  for (let k = 0; k <= norm.length; k++) {
    if (k === norm.length || norm[k] === 0x0a) {
      lines.push(Uint8Array.from(norm.slice(start, k)));
      start = k + 1;
    }
  }
  return lines;
}

/** leaf_i = keccak256(0x00 || uint32_be(i) || line_bytes) */
export function leafHash(index: number, line: Uint8Array): string {
  return keccak256(concat([new Uint8Array([0x00]), uint32be(index), line]));
}

/** node = keccak256(0x01 || left || right) */
export function nodeHash(left: string, right: string): string {
  return keccak256(concat([new Uint8Array([0x01]), getBytes(left), getBytes(right)]));
}

export function computeLeaves(input: Uint8Array | string): string[] {
  return splitLines(input).map((line, i) => leafHash(i, line));
}

/** Binary tree; an odd last node at any level is promoted unchanged. Zero leaves -> 32 zero bytes. */
export function treeRoot(leaves: string[]): string {
  if (leaves.length === 0) return ZERO32;
  let level = leaves.map((l) => hexlify(getBytes(l)));
  while (level.length > 1) {
    const next: string[] = [];
    for (let k = 0; k < level.length; k += 2) {
      next.push(k + 1 < level.length ? nodeHash(level[k], level[k + 1]) : level[k]);
    }
    level = next;
  }
  return level[0];
}

/** anchoredRoot = keccak256(0x02 || uint32_be(leafCount) || treeRoot) */
export function anchoredRootFromLeaves(leaves: string[]): string {
  return keccak256(concat([new Uint8Array([0x02]), uint32be(leaves.length), getBytes(treeRoot(leaves))]));
}

export function anchoredRoot(input: Uint8Array | string): string {
  return anchoredRootFromLeaves(computeLeaves(input));
}

export function buildManifest(input: Uint8Array | string): Manifest {
  const leaves = computeLeaves(input);
  return { version: 1, leafCount: leaves.length, leaves, root: anchoredRootFromLeaves(leaves) };
}

/**
 * Tamper localization (MERKLE_SPEC.md section 7).
 * @param current       current file contents
 * @param onChainRoot   root read from the contract (getAnchor / verifyRoot)
 * @param manifest      original manifest fetched from IPFS (only needed when roots differ)
 */
export function localizeTamper(current: Uint8Array | string, onChainRoot: string, manifest?: Manifest): TamperResult {
  const curLeaves = computeLeaves(current);
  const want = onChainRoot.toLowerCase();
  if (anchoredRootFromLeaves(curLeaves).toLowerCase() === want) {
    return { status: "verified", lineCount: curLeaves.length };
  }
  if (!manifest) return { status: "manifest_invalid", reason: "manifest required to localize tampering" };
  if (manifest.version !== 1 || manifest.leafCount !== manifest.leaves.length) {
    return { status: "manifest_invalid", reason: "malformed manifest" };
  }
  if (anchoredRootFromLeaves(manifest.leaves).toLowerCase() !== want) {
    return { status: "manifest_invalid", reason: "manifest root does not match on-chain anchor" };
  }
  const orig = manifest.leaves.map((l) => l.toLowerCase());
  const n = Math.min(orig.length, curLeaves.length);
  let first = n; // if no differing leaf within the common prefix, the first extra/missing line differs
  for (let k = 0; k < n; k++) {
    if (orig[k] !== curLeaves[k].toLowerCase()) {
      first = k;
      break;
    }
  }
  return {
    status: "tampered",
    firstDifferingLine: first + 1,
    linesAddedOrRemoved: orig.length !== curLeaves.length,
    originalLineCount: orig.length,
    currentLineCount: curLeaves.length,
  };
}

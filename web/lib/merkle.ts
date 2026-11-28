import {
  bytesToHex,
  concat,
  encodeAbiParameters,
  type Hex,
  hexToBytes,
  keccak256,
  toBytes,
} from "viem";

export const ZERO32: Hex = `0x${"00".repeat(32)}`;

export enum RecordKind {
  Spec = 0,
  Delivery = 1,
  EvidenceClient = 2,
  EvidenceFreelancer = 3,
  AIBrief = 4,
  AIActionLog = 5,
  RevisionRequest = 6,
  Settlement = 7,
}

export const RECORD_KIND_LABELS: Record<number, string> = {
  [RecordKind.Spec]: "Contract Spec",
  [RecordKind.Delivery]: "Milestone Delivery",
  [RecordKind.EvidenceClient]: "Client Evidence",
  [RecordKind.EvidenceFreelancer]: "Freelancer Evidence",
  [RecordKind.AIBrief]: "AI Advisory Brief",
  [RecordKind.AIActionLog]: "AI Action Log",
  [RecordKind.RevisionRequest]: "Fix Request",
  [RecordKind.Settlement]: "Settlement Record",
};

export const MAX_REVISIONS_PER_MILESTONE = 2;

export function deliveryRecordIndex(
  milestoneIndex: number,
  revisionNumber: number
): number {
  return milestoneIndex * (MAX_REVISIONS_PER_MILESTONE + 1) + revisionNumber;
}

export interface Manifest {
  version: 1;
  leafCount: number;
  leaves: Hex[];
  root: Hex;
}

export type TamperResult =
  | { status: "verified"; lineCount: number }
  | { status: "manifest_invalid"; reason: string }
  | {
      status: "tampered";
      firstDifferingLine: number;
      linesAddedOrRemoved: boolean;
      originalLineCount: number;
      currentLineCount: number;
      expected: Hex | null;
      actual: Hex | null;
    };

function uint32be(n: number): Uint8Array {
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) {
    throw new Error("uint32 out of range");
  }
  return new Uint8Array([
    (n >>> 24) & 0xff,
    (n >>> 16) & 0xff,
    (n >>> 8) & 0xff,
    n & 0xff,
  ]);
}

/**
 * Normalize raw bytes per shared/MERKLE_SPEC.md section 2:
 *  1. replace CRLF (0x0D 0x0A) with LF (0x0A)
 *  2. empty -> 0 lines
 *  3. remove at most one trailing LF
 *  4. split on LF (empty lines preserved)
 */
export function normalizeLines(input: Uint8Array | string): Uint8Array[] {
  const bytes = typeof input === "string" ? toBytes(input) : input;
  const norm: number[] = [];
  for (let k = 0; k < bytes.length; k++) {
    if (bytes[k] === 0x0d && k + 1 < bytes.length && bytes[k + 1] === 0x0a) {
      continue;
    }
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

export function leafHash(index: number, line: Uint8Array): Hex {
  return keccak256(concat([new Uint8Array([0x00]), uint32be(index), line]));
}

export function nodeHash(left: Hex, right: Hex): Hex {
  return keccak256(
    concat([new Uint8Array([0x01]), hexToBytes(left), hexToBytes(right)])
  );
}

export function buildLeaves(lines: Uint8Array[]): Hex[] {
  return lines.map((line, i) => leafHash(i, line));
}

export function computeLeaves(input: Uint8Array | string): Hex[] {
  return buildLeaves(normalizeLines(input));
}

export function treeRoot(leaves: Hex[]): Hex {
  if (leaves.length === 0) return ZERO32;
  let level: Hex[] = leaves.map((l) => bytesToHex(hexToBytes(l)));
  while (level.length > 1) {
    const next: Hex[] = [];
    for (let k = 0; k < level.length; k += 2) {
      next.push(
        k + 1 < level.length ? nodeHash(level[k], level[k + 1]) : level[k]
      );
    }
    level = next;
  }
  return level[0];
}

export function computeRoot(leaves: Hex[]): Hex {
  return keccak256(
    concat([
      new Uint8Array([0x02]),
      uint32be(leaves.length),
      hexToBytes(treeRoot(leaves)),
    ])
  );
}

export function anchoredRoot(input: Uint8Array | string): Hex {
  return computeRoot(computeLeaves(input));
}

export function buildManifest(input: Uint8Array | string): Manifest {
  const leaves = computeLeaves(input);
  return {
    version: 1,
    leafCount: leaves.length,
    leaves,
    root: computeRoot(leaves),
  };
}

export function locateTamper(
  current: Uint8Array | string,
  onChainRoot: Hex,
  manifest?: Manifest | null
): TamperResult {
  const curLeaves = computeLeaves(current);
  const want = onChainRoot.toLowerCase();
  if (computeRoot(curLeaves).toLowerCase() === want) {
    return { status: "verified", lineCount: curLeaves.length };
  }
  if (!manifest) {
    return {
      status: "manifest_invalid",
      reason: "manifest required to localize tampering",
    };
  }
  if (
    manifest.version !== 1 ||
    !Array.isArray(manifest.leaves) ||
    manifest.leafCount !== manifest.leaves.length
  ) {
    return { status: "manifest_invalid", reason: "malformed manifest" };
  }
  try {
    if (computeRoot(manifest.leaves).toLowerCase() !== want) {
      return {
        status: "manifest_invalid",
        reason: "manifest root does not match on-chain anchor",
      };
    }
  } catch {
    return { status: "manifest_invalid", reason: "invalid leaf hex in manifest" };
  }

  const orig = manifest.leaves.map((l) => l.toLowerCase() as Hex);
  const curLower = curLeaves.map((l) => l.toLowerCase() as Hex);
  const n = Math.min(orig.length, curLower.length);
  let first = n;
  for (let k = 0; k < n; k++) {
    if (orig[k] !== curLower[k]) {
      first = k;
      break;
    }
  }
  return {
    status: "tampered",
    firstDifferingLine: first + 1,
    linesAddedOrRemoved: orig.length !== curLower.length,
    originalLineCount: orig.length,
    currentLineCount: curLower.length,
    expected: first < orig.length ? orig[first] : null,
    actual: first < curLower.length ? curLower[first] : null,
  };
}

/** Matches FreelanceEscrow.recordId(uint256 escrowId, uint8 kind, uint8 index). */
export function recordId(
  escrowId: bigint,
  kind: RecordKind | number,
  index: number
): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "uint256" }, { type: "uint8" }, { type: "uint8" }],
      [escrowId, kind, index]
    )
  );
}

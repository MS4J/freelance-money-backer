"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { Hex } from "viem";
import {
  fetchAnchorMeta,
  fetchManifest,
  fetchWorkingRecordText,
} from "@/lib/agent";
import { verifyRootOnChain } from "@/lib/chain";
import { explorerAddressUrl, shortHash } from "@/lib/config";
import {
  anchoredRoot,
  buildManifest,
  computeLeaves,
  locateTamper,
  nodeHash,
  normalizeLines,
  recordId,
  ZERO32,
  type Manifest,
} from "@/lib/merkle";

export interface TamperPanelProps {
  title: string;
  escrowId: bigint;
  kind: number;
  index: number;
  cid: string | null;
  anchoredRootOnChain: Hex;
  anchoredAt: number;
  contractAddress: string;
  /** Optional dependency injection for unit testing without network calls. */
  loaders?: {
    loadText?: (cid: string) => Promise<string>;
    loadManifest?: (manifestCid: string) => Promise<Manifest>;
    loadAnchorMeta?: (
      escrowId: number,
      kind: number,
      index: number
    ) => Promise<{ cid: string; manifestCid: string; root: Hex } | null>;
    verifyOnChain?: (recId: Hex, root: Hex) => Promise<boolean>;
  };
  pollIntervalMs?: number;
}

type PanelState =
  | { kind: "grey"; reason: string }
  | { kind: "green"; root: Hex; lineCount: number; anchoredAt: number }
  | {
      kind: "red";
      message: string;
      line?: number;
      linesAddedOrRemoved?: boolean;
      expectedPrefix?: string;
      actualPrefix?: string;
      actualLineText?: string;
      manifestTrustworthy: boolean;
    };

function buildMerkleLevels(leaves: Hex[]): Hex[][] {
  if (leaves.length === 0) return [[ZERO32]];
  const levels: Hex[][] = [leaves];
  let current = leaves;
  while (current.length > 1) {
    const next: Hex[] = [];
    for (let k = 0; k < current.length; k += 2) {
      next.push(
        k + 1 < current.length ? nodeHash(current[k], current[k + 1]) : current[k]
      );
    }
    levels.push(next);
    current = next;
  }
  return levels;
}

function mutateSampleLine(original: string): string {
  const lines = original.split(/\r?\n/);
  const targetIdx = lines.length >= 2 ? 1 : 0;
  lines[targetIdx] = `${lines[targetIdx]} [SIMULATED_TAMPER]`;
  return lines.join("\n");
}

export function TamperPanel({
  title,
  escrowId,
  kind,
  index,
  cid,
  anchoredRootOnChain,
  anchoredAt,
  contractAddress,
  loaders,
  pollIntervalMs = 10000,
}: TamperPanelProps) {
  const [state, setState] = useState<PanelState>({
    kind: "grey",
    reason: "Checking record...",
  });
  const [checking, setChecking] = useState(false);
  const [loadedText, setLoadedText] = useState<string | null>(null);
  const [loadedManifest, setLoadedManifest] = useState<Manifest | null>(null);
  const [resolvedCid, setResolvedCid] = useState<string | null>(cid);

  // Purely client-side inspection state (never mutates on-chain or backend files)
  const [expandedHashes, setExpandedHashes] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [sandboxText, setSandboxText] = useState<string | null>(null);

  const recId = useMemo(
    () => recordId(escrowId, kind, index),
    [escrowId, kind, index]
  );

  const runVerification = useCallback(async () => {
    if (!anchoredRootOnChain || anchoredRootOnChain.toLowerCase() === ZERO32.toLowerCase()) {
      setState({ kind: "grey", reason: "Not anchored yet" });
      return;
    }

    setChecking(true);
    try {
      const loadMeta = loaders?.loadAnchorMeta ?? fetchAnchorMeta;
      const loadText = loaders?.loadText ?? fetchWorkingRecordText;
      const loadManifest = loaders?.loadManifest ?? fetchManifest;
      const verifyFn = loaders?.verifyOnChain ?? verifyRootOnChain;

      let effectiveCid = cid;
      let manifestCid: string | null = null;
      if (!effectiveCid || !effectiveCid.startsWith("local:")) {
        try {
          const meta = await loadMeta(Number(escrowId), kind, index);
          if (meta) {
            if (!effectiveCid) effectiveCid = meta.cid;
            manifestCid = meta.manifestCid;
          }
        } catch {
          // optional metadata lookup
        }
      } else {
        manifestCid = effectiveCid.replace("local:", "local:manifest:");
      }
      setResolvedCid(effectiveCid);

      if (!effectiveCid) {
        setState({ kind: "grey", reason: "Could not load record (CID unavailable)" });
        return;
      }

      let text: string;
      try {
        text = await loadText(effectiveCid);
      } catch {
        setState({
          kind: "grey",
          reason: "Could not load record from agent or gateway",
        });
        return;
      }

      setLoadedText(text);
      const computed = anchoredRoot(text);
      const ok = await verifyFn(recId, computed);

      if (ok) {
        setLoadedManifest(buildManifest(text));
        setState({
          kind: "green",
          root: computed,
          lineCount: normalizeLines(text).length,
          anchoredAt,
        });
        return;
      }

      let manifest: Manifest | null = null;
      if (manifestCid) {
        try {
          manifest = await loadManifest(manifestCid);
        } catch {
          manifest = null;
        }
      }
      setLoadedManifest(manifest);

      const loc = locateTamper(text, anchoredRootOnChain, manifest);
      if (loc.status === "manifest_invalid") {
        setState({
          kind: "red",
          message: "Manifest not trustworthy — tampered record, cannot localize exact line",
          manifestTrustworthy: false,
          expectedPrefix: anchoredRootOnChain.slice(0, 14),
          actualPrefix: computed.slice(0, 14),
        });
        return;
      }

      if (loc.status === "tampered") {
        const lines = normalizeLines(text);
        const rawLine =
          loc.firstDifferingLine - 1 < lines.length
            ? new TextDecoder().decode(lines[loc.firstDifferingLine - 1])
            : "";
        setState({
          kind: "red",
          message: `Line ${loc.firstDifferingLine} tampered`,
          line: loc.firstDifferingLine,
          linesAddedOrRemoved: loc.linesAddedOrRemoved,
          expectedPrefix: (loc.expected ?? anchoredRootOnChain).slice(0, 14),
          actualPrefix: (loc.actual ?? computed).slice(0, 14),
          actualLineText: rawLine,
          manifestTrustworthy: true,
        });
      }
    } finally {
      setChecking(false);
    }
  }, [anchoredRootOnChain, anchoredAt, cid, escrowId, index, kind, loaders, recId]);

  useEffect(() => {
    void runVerification();
  }, [runVerification]);

  useEffect(() => {
    if (pollIntervalMs <= 0) return;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        void runVerification();
      }
    }, pollIntervalMs);
    return () => clearInterval(timer);
  }, [pollIntervalMs, runVerification]);

  const sandboxResult = useMemo(() => {
    if (sandboxText === null || loadedText === null) return null;
    const computed = anchoredRoot(sandboxText);
    const matches = computed.toLowerCase() === anchoredRootOnChain.toLowerCase();
    const loc = matches
      ? null
      : locateTamper(sandboxText, anchoredRootOnChain, loadedManifest);
    const leaves = computeLeaves(sandboxText);
    const levels = buildMerkleLevels(leaves);
    return { computed, matches, loc, leaves, levels };
  }, [sandboxText, loadedText, anchoredRootOnChain, loadedManifest]);

  const activeTextForTree = sandboxText ?? loadedText;
  const proofLevels = useMemo(() => {
    if (!inspectorOpen || activeTextForTree === null) return null;
    const leaves = computeLeaves(activeTextForTree);
    return {
      leaves,
      levels: buildMerkleLevels(leaves),
      root: anchoredRoot(activeTextForTree),
    };
  }, [inspectorOpen, activeTextForTree]);

  const isSimulatingTamper = Boolean(sandboxResult && !sandboxResult.matches);
  const isRedVisual = state.kind === "red" || isSimulatingTamper;
  const isGreenVisual = state.kind === "green" && !isSimulatingTamper;

  function handleSimulateToggle() {
    if (loadedText === null) return;
    if (isSimulatingTamper) {
      setSandboxText(null);
      return;
    }
    setSandboxText(mutateSampleLine(loadedText));
    setInspectorOpen(true);
  }

  return (
    <div
      className={`neo-ink-card p-4 ${
        isRedVisual
          ? "neo-tampered-card"
          : isGreenVisual
          ? "neo-verified-card"
          : ""
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="font-display text-lg leading-none text-[var(--paper)]">
              {title}
            </h4>
            {isGreenVisual && (
              <span className="border border-[var(--verified)] bg-[var(--verified)] px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-[var(--ink)]">
                ✓ VERIFIED
              </span>
            )}
            {isRedVisual && (
              <span className="border border-[var(--red)] bg-[var(--red)] px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-white">
                ⚠ {isSimulatingTamper ? "SIMULATED TAMPER" : "TAMPERED"}
              </span>
            )}
            {state.kind === "grey" && (
              <span className="border border-[var(--border-bright)] bg-[var(--ink)] px-2 py-0.5 font-mono text-[10px] uppercase text-[var(--muted-on-dark)]">
                UNANCHORED / OFFLINE
              </span>
            )}
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] text-[var(--muted-on-dark)]">
            <button
              type="button"
              onClick={() => setExpandedHashes((v) => !v)}
              className="text-left hover:text-[var(--paper)]"
              title="Click to toggle full cryptographic hashes"
            >
              recordId:{" "}
              <span className="text-[var(--paper)]">
                {expandedHashes ? recId : shortHash(recId)}
              </span>
            </button>
            {resolvedCid && (
              <span className="break-all">
                CID: <span className="text-[var(--paper)]">{resolvedCid}</span>
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {loadedText !== null && state.kind === "green" && (
            <button
              type="button"
              onClick={handleSimulateToggle}
              className={
                isSimulatingTamper
                  ? "neo-btn-verified px-2.5 py-1 text-[10px]"
                  : "neo-btn-red px-2.5 py-1 text-[10px]"
              }
            >
              {isSimulatingTamper ? "Restore & Verify" : "Simulate Tamper"}
            </button>
          )}
          {loadedText !== null && (
            <button
              type="button"
              onClick={() => setInspectorOpen((v) => !v)}
              aria-expanded={inspectorOpen}
              className="neo-btn-ink px-2.5 py-1 text-[10px]"
            >
              {inspectorOpen ? "Hide Proof" : "Proof & Payload"}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setSandboxText(null);
              void runVerification();
            }}
            disabled={checking}
            className="neo-btn-ink px-2.5 py-1 text-[10px] disabled:opacity-50"
          >
            {checking ? "Checking..." : "Re-verify"}
          </button>
        </div>
      </div>

      {state.kind === "grey" && (
        <div className="mt-3 border-l-4 border-[var(--border-bright)] bg-[var(--ink)] px-3 py-2 font-mono text-xs text-[var(--muted-on-dark)]">
          Status: <span className="font-bold text-[var(--paper)]">Unchecked / Unavailable</span> — {state.reason}
        </div>
      )}

      {isGreenVisual && state.kind === "green" && (
        <div className="mt-3 border-l-4 border-[var(--verified)] bg-[var(--verified-bg)] px-3 py-2 text-xs text-[var(--verified-text)]">
          <p className="font-mono font-bold">
            ✓ Verified: matches on-chain root ({state.lineCount} line{state.lineCount === 1 ? "" : "s"})
          </p>
          <p className="mt-1 break-all font-mono text-[11px] text-[var(--muted-on-dark)]">
            Root:{" "}
            <span className="text-[var(--paper)]">
              {expandedHashes ? state.root : shortHash(state.root)}
            </span>{" "}
            · Anchored:{" "}
            {state.anchoredAt ? new Date(state.anchoredAt * 1000).toLocaleString() : "on-chain"}
            {contractAddress && (
              <>
                {" · "}
                <a
                  href={explorerAddressUrl(contractAddress)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[var(--paper)] underline hover:text-[var(--gold)]"
                >
                  Explorer
                </a>
              </>
            )}
          </p>
        </div>
      )}

      {isSimulatingTamper && sandboxResult && (
        <div
          role="alert"
          className="mt-3 border-l-4 border-[var(--red)] bg-[var(--danger-bg)] px-3 py-2.5 text-xs text-[var(--danger-text)]"
        >
          <p className="font-mono text-sm font-bold text-white">
            ⚠ Root divergence detected (local simulation) —{" "}
            {sandboxResult.loc?.status === "tampered"
              ? `Line ${sandboxResult.loc.firstDifferingLine} modified`
              : "Payload hash mismatch"}
          </p>
          {sandboxResult.loc?.status === "tampered" && sandboxResult.loc.linesAddedOrRemoved && (
            <p className="mt-0.5 font-mono font-bold">
              Flag: lines added/removed (line count mismatch).
            </p>
          )}
          <p className="mt-1 break-all font-mono text-[11px]">
            On-chain Root: {shortHash(anchoredRootOnChain)} · Live Computed: {shortHash(sandboxResult.computed)}
          </p>
          <p className="mt-1 text-[11px] opacity-90">
            Local inspection only — on-chain anchor and stored file are untouched. Click &quot;Restore &amp; Verify&quot; to reset.
          </p>
        </div>
      )}

      {state.kind === "red" && (
        <div
          role="alert"
          className="mt-3 border-l-4 border-[var(--red)] bg-[var(--danger-bg)] px-3 py-2.5 text-xs text-[var(--danger-text)]"
        >
          <p className="font-mono text-sm font-bold text-white">
            ⚠ {state.message}
          </p>
          {state.linesAddedOrRemoved && (
            <p className="mt-0.5 font-mono font-bold">
              Flag: lines added/removed (line count mismatch).
            </p>
          )}
          <p className="mt-1 font-mono text-[11px]">
            Expected: {state.expectedPrefix}… · Actual: {state.actualPrefix}…
          </p>
          {state.manifestTrustworthy && state.actualLineText !== undefined && (
            <pre className="mt-2 overflow-x-auto border border-[var(--red)] bg-[var(--ink)] p-2 font-mono text-[11px] text-white">
              {`L${state.line}: ${state.actualLineText}`}
            </pre>
          )}
        </div>
      )}

      {inspectorOpen && activeTextForTree !== null && proofLevels && (
        <div className="mt-3 space-y-3 border-2 border-[var(--border-bright)] bg-[var(--ink)] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="neo-eyebrow">
              ◆ Live Merkle Proof Path &amp; Raw Payload Inspector
            </span>
            {sandboxText !== null && (
              <button
                type="button"
                onClick={() => setSandboxText(null)}
                className="neo-btn-verified px-2 py-0.5 text-[10px]"
              >
                Restore Original
              </button>
            )}
          </div>

          <div className="space-y-1.5 font-mono text-[11px]">
            <div className="flex flex-wrap items-center justify-between gap-2 border border-[var(--border-ink)] bg-[var(--ink-surface)] px-2.5 py-1.5">
              <span className="text-[var(--muted-on-dark)]">ANCHORED ROOT</span>
              <span
                className={
                  proofLevels.root.toLowerCase() === anchoredRootOnChain.toLowerCase()
                    ? "font-bold text-[var(--verified-text)]"
                    : "font-bold text-[var(--red)]"
                }
              >
                {proofLevels.root}
              </span>
            </div>
            <div className="space-y-1 border-l-2 border-[var(--gold)] pl-2.5">
              {proofLevels.levels.map((level, depth) => (
                <div key={depth} className="text-[10px]">
                  <span className="text-[var(--muted-on-dark)]">
                    {depth === 0
                      ? `L0 · Leaves (${level.length})`
                      : depth === proofLevels.levels.length - 1
                      ? `L${depth} · Tree Root`
                      : `L${depth} · Internal Nodes (${level.length})`}
                  </span>
                  <div className="mt-0.5 flex flex-wrap gap-1">
                    {level.slice(0, 6).map((hash, nodeIdx) => {
                      const origLeaf =
                        depth === 0 && loadedManifest ? loadedManifest.leaves[nodeIdx] : null;
                      const diverged =
                        depth === 0 &&
                        origLeaf &&
                        origLeaf.toLowerCase() !== hash.toLowerCase();
                      return (
                        <span
                          key={`${depth}-${nodeIdx}`}
                          className={`border px-1.5 py-0.5 ${
                            diverged
                              ? "border-[var(--red)] bg-[var(--red)] text-white"
                              : "border-[var(--border-ink)] bg-[var(--ink-surface)] text-[var(--paper)]"
                          }`}
                        >
                          {depth === 0 ? `L${nodeIdx + 1}: ` : ""}
                          {shortHash(hash)}
                        </span>
                      );
                    })}
                    {level.length > 6 && (
                      <span className="px-1.5 py-0.5 text-[var(--muted-on-dark)]">
                        +{level.length - 6} more
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor={`payload-inspector-${recId}`}
              className="block font-mono text-[11px] text-[var(--muted-on-dark)]"
            >
              Editable Payload Copy (edit any char to test live root divergence — local sandbox only)
            </label>
            <textarea
              id={`payload-inspector-${recId}`}
              rows={Math.min(8, Math.max(3, activeTextForTree.split("\n").length + 1))}
              value={activeTextForTree}
              onChange={(e) => setSandboxText(e.target.value)}
              className="neo-input mt-1.5 w-full p-2.5 font-mono text-xs"
            />
          </div>
        </div>
      )}
    </div>
  );
}

"use client";

import React, { useCallback, useEffect, useState } from "react";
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
  locateTamper,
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

      const recId = recordId(escrowId, kind, index);
      const computed = anchoredRoot(text);
      const ok = await verifyFn(recId, computed);

      if (ok) {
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
  }, [anchoredRootOnChain, anchoredAt, cid, escrowId, index, kind, loaders]);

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

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold text-slate-900">{title}</h4>
          {cid && (
            <p className="font-mono text-xs text-slate-500 break-all">CID: {cid}</p>
          )}
        </div>
        <button
          type="button"
          onClick={() => void runVerification()}
          disabled={checking}
          className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          {checking ? "Checking..." : "Re-verify"}
        </button>
      </div>

      {state.kind === "grey" && (
        <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          Status: <span className="font-semibold">Unchecked / Unavailable</span> — {state.reason}
        </div>
      )}

      {state.kind === "green" && (
        <div className="mt-2 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-950">
          <p className="font-semibold">
            ✓ Verified: matches on-chain root ({state.lineCount} line{state.lineCount === 1 ? "" : "s"})
          </p>
          <p className="mt-1 font-mono text-[11px]">
            Root: {shortHash(state.root)} · Anchored:{" "}
            {state.anchoredAt ? new Date(state.anchoredAt * 1000).toLocaleString() : "on-chain"}
            {contractAddress && (
              <>
                {" · "}
                <a
                  href={explorerAddressUrl(contractAddress)}
                  target="_blank"
                  rel="noreferrer"
                  className="underline"
                >
                  Explorer
                </a>
              </>
            )}
          </p>
        </div>
      )}

      {state.kind === "red" && (
        <div
          role="alert"
          className="tamper-alert-animate mt-2 rounded-md border-2 border-red-600 bg-red-50 px-3 py-2.5 text-xs text-red-950"
        >
          <p className="text-sm font-bold text-red-800">
            ⚠ {state.message}
          </p>
          {state.linesAddedOrRemoved && (
            <p className="mt-0.5 font-semibold text-red-800">
              Flag: lines added/removed (line count mismatch).
            </p>
          )}
          <p className="mt-1 font-mono text-[11px]">
            Expected: {state.expectedPrefix}… · Actual: {state.actualPrefix}…
          </p>
          {state.manifestTrustworthy && state.actualLineText !== undefined && (
            <pre className="mt-1.5 overflow-x-auto rounded bg-red-100 p-2 font-mono text-[11px] text-red-950">
              {`L${state.line}: ${state.actualLineText}`}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

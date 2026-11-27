"use client";

import React, { useState } from "react";
import { getAnchorOnChain, verifyRootOnChain } from "@/lib/chain";
import { explorerAddressUrl, shortHash } from "@/lib/config";
import {
  anchoredRoot,
  locateTamper,
  normalizeLines,
  recordId,
  RecordKind,
  ZERO32,
  type Manifest,
  type TamperResult,
} from "@/lib/merkle";

const KIND_OPTIONS = [
  { value: RecordKind.Spec, label: "0 — Spec (index 0)" },
  { value: RecordKind.Delivery, label: "1 — Delivery (milestone index)" },
  { value: RecordKind.EvidenceClient, label: "2 — EvidenceClient (milestone index)" },
  { value: RecordKind.EvidenceFreelancer, label: "3 — EvidenceFreelancer (milestone index)" },
  { value: RecordKind.AIBrief, label: "4 — AIBrief (milestone index)" },
  { value: RecordKind.AIActionLog, label: "5 — AIActionLog (milestone index)" },
];

export default function VerifyStandalonePage() {
  const [escrowId, setEscrowId] = useState("1");
  const [kind, setKind] = useState<number>(RecordKind.Spec);
  const [index, setIndex] = useState("0");
  const [text, setText] = useState("");
  const [manifestJson, setManifestJson] = useState("");
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<{
    onChainVerified: boolean;
    anchoredRoot: string;
    computedRoot: string;
    recId: string;
    tamper?: TamperResult;
    actualLineText?: string;
    error?: string;
  } | null>(null);

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    setText(await f.text());
  }

  async function handleManifestFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    setManifestJson(await f.text());
  }

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    setChecking(true);
    setResult(null);
    try {
      const idBig = BigInt(escrowId.trim() || "1");
      const idxNum = Number(index);
      const recId = recordId(idBig, kind, idxNum);
      const computed = anchoredRoot(text);
      const [anchor, onChainVerified] = await Promise.all([
        getAnchorOnChain(recId),
        verifyRootOnChain(recId, computed),
      ]);

      if (anchor.root.toLowerCase() === ZERO32.toLowerCase()) {
        setResult({
          onChainVerified: false,
          anchoredRoot: anchor.root,
          computedRoot: computed,
          recId,
          error: "No root is anchored on-chain for this (escrowId, kind, index).",
        });
        return;
      }

      let manifest: Manifest | null = null;
      if (!onChainVerified && manifestJson.trim()) {
        try {
          manifest = JSON.parse(manifestJson) as Manifest;
        } catch {
          manifest = null;
        }
      }

      const tamper = !onChainVerified
        ? locateTamper(text, anchor.root, manifest)
        : ({ status: "verified", lineCount: normalizeLines(text).length } as TamperResult);

      let actualLineText: string | undefined;
      if (tamper.status === "tampered") {
        const lines = normalizeLines(text);
        if (tamper.firstDifferingLine - 1 < lines.length) {
          actualLineText = new TextDecoder().decode(lines[tamper.firstDifferingLine - 1]);
        }
      }

      setResult({
        onChainVerified,
        anchoredRoot: anchor.root,
        computedRoot: computed,
        recId,
        tamper,
        actualLineText,
      });
    } catch (err) {
      setResult({
        onChainVerified: false,
        anchoredRoot: ZERO32,
        computedRoot: ZERO32,
        recId: ZERO32,
        error: err instanceof Error ? err.message : "Verification failed.",
      });
    } finally {
      setChecking(false);
    }
  }

  const contractAddr = process.env.NEXT_PUBLIC_CONTRACT_ADDRESS || "";

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Independent Record Verification</h1>
        <p className="mt-1 text-sm text-slate-600">
          Works with <strong>no AI agent running</strong>. Computes the line-level Merkle root directly
          in your browser and calls <code className="font-mono">verifyRoot</code> against Avalanche Fuji.
        </p>
      </div>

      <form onSubmit={handleVerify} className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <label htmlFor="v-escrow" className="block text-xs font-semibold text-slate-700">
              Escrow ID
            </label>
            <input
              id="v-escrow"
              name="escrowId"
              type="text"
              inputMode="numeric"
              value={escrowId}
              onChange={(e) => setEscrowId(e.target.value)}
              className="mt-1 w-full min-h-10 rounded border border-slate-400 px-3 py-1.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor="v-kind" className="block text-xs font-semibold text-slate-700">
              Record Kind
            </label>
            <select
              id="v-kind"
              name="kind"
              value={kind}
              onChange={(e) => setKind(Number(e.target.value))}
              className="mt-1 w-full min-h-10 rounded border border-slate-400 bg-white px-2.5 py-1.5 text-sm"
            >
              {KIND_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="v-idx" className="block text-xs font-semibold text-slate-700">
              Index (0 for Spec, 0..2 for Milestones)
            </label>
            <input
              id="v-idx"
              name="index"
              type="text"
              inputMode="numeric"
              value={index}
              onChange={(e) => setIndex(e.target.value)}
              className="mt-1 w-full min-h-10 rounded border border-slate-400 px-3 py-1.5 text-sm"
            />
          </div>
        </div>

        <div>
          <label htmlFor="v-file" className="block text-xs font-semibold text-slate-700">
            Load UTF-8 record file or paste text below
          </label>
          <input id="v-file" type="file" onChange={(e) => void handleFile(e)} className="mt-1 text-xs" />
          <textarea
            id="v-text"
            aria-label="Record text"
            rows={6}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Paste exact spec, deliverable, evidence, brief, or NDJSON log..."
            className="mt-2 w-full rounded border border-slate-400 p-3 font-mono text-xs"
          />
        </div>

        <div>
          <label htmlFor="v-man" className="block text-xs font-semibold text-slate-700">
            Optional Manifest JSON (required only to pinpoint the exact tampered line if roots differ)
          </label>
          <input id="v-man" type="file" accept=".json" onChange={(e) => void handleManifestFile(e)} className="mt-1 text-xs" />
          <textarea
            aria-label="Manifest JSON"
            rows={3}
            value={manifestJson}
            onChange={(e) => setManifestJson(e.target.value)}
            placeholder='{"version":1,"leafCount":...,"leaves":[...],"root":"0x..."}'
            className="mt-2 w-full rounded border border-slate-400 p-2 font-mono text-xs"
          />
        </div>

        <button
          type="submit"
          disabled={checking}
          className="min-h-11 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
        >
          {checking ? "Verifying on Fuji..." : "Compute Merkle Root & Verify On-Chain"}
        </button>
      </form>

      {result && (
        <div
          role="status"
          className={`rounded-xl border-2 p-4 text-sm ${
            result.error
              ? "border-slate-300 bg-slate-50 text-slate-900"
              : result.onChainVerified
              ? "border-emerald-500 bg-emerald-50 text-emerald-950"
              : "border-red-600 bg-red-50 text-red-950"
          }`}
        >
          {result.error ? (
            <p className="font-semibold">{result.error}</p>
          ) : result.onChainVerified ? (
            <p className="font-bold">✓ Verified: matches on-chain root</p>
          ) : (
            <div>
              <p className="font-bold">
                ⚠{" "}
                {result.tamper?.status === "tampered"
                  ? `Line ${result.tamper.firstDifferingLine} tampered${
                      result.tamper.linesAddedOrRemoved ? " (lines added/removed)" : ""
                    }`
                  : result.tamper?.status === "manifest_invalid"
                  ? `Mismatch against on-chain root (${result.tamper.reason})`
                  : "Mismatch against on-chain root"}
              </p>
              {result.actualLineText !== undefined && (
                <pre className="mt-2 overflow-x-auto rounded bg-red-100 p-2 font-mono text-xs">
                  {result.actualLineText}
                </pre>
              )}
            </div>
          )}
          <div className="mt-2 space-y-0.5 font-mono text-xs">
            <p>recordId: {shortHash(result.recId)}</p>
            <p>computedRoot: {result.computedRoot}</p>
            <p>anchoredRoot: {result.anchoredRoot}</p>
            {contractAddr && (
              <a href={explorerAddressUrl(contractAddr)} target="_blank" rel="noreferrer" className="underline">
                View contract on Fuji Explorer
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

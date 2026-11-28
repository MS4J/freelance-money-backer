"use client";

import React, { useEffect, useState } from "react";
import type { Hex } from "viem";
import {
  fetchAgentHealth,
  fetchWorkingRecordText,
  pollAnalysisProgress,
  triggerDisputeAnalysis,
  type AgentHealth,
  type DisputeBrief,
  type PipelineStep,
} from "@/lib/agent";
import {
  formatAssistantLabel,
  formatModelName,
  shortHash,
} from "@/lib/config";
import { RECOMMENDATION_LABELS } from "@/lib/validation";
import { ExplorerButton } from "./ExplorerButton";

interface AIBriefPanelProps {
  escrowId: bigint;
  milestoneIndex: number;
  aiBriefAttached: boolean;
  onChainRecommendation: number;
  briefCid: string | null;
  briefRoot: Hex;
  actionLogRoot: Hex;
  briefTxHash?: string | null;
  actionLogTxHash?: string | null;
  contractAddress: string;
  canRequestAnalysis: boolean;
  hideAdvisoryBanner?: boolean;
  onAnalyzed: () => Promise<void>;
}

function parseBriefFromMarkdown(md: string): DisputeBrief | null {
  const marker = "## JSON\n";
  const idx = md.indexOf(marker);
  if (idx === -1) return null;
  try {
    return JSON.parse(md.slice(idx + marker.length).trim()) as DisputeBrief;
  } catch {
    return null;
  }
}

export function AIBriefPanel({
  escrowId,
  milestoneIndex,
  aiBriefAttached,
  onChainRecommendation,
  briefCid,
  briefRoot,
  actionLogRoot,
  briefTxHash,
  actionLogTxHash,
  contractAddress,
  canRequestAnalysis,
  hideAdvisoryBanner = false,
  onAnalyzed,
}: AIBriefPanelProps) {
  const [health, setHealth] = useState<AgentHealth | null>(null);
  const [brief, setBrief] = useState<DisputeBrief | null>(null);
  const [loading, setLoading] = useState(false);
  const [steps, setSteps] = useState<PipelineStep[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [lastAttachTx, setLastAttachTx] = useState<string | null>(null);
  const [lastAnchorTx, setLastAnchorTx] = useState<string | null>(null);

  useEffect(() => {
    fetchAgentHealth().then(setHealth).catch(() => setHealth(null));
  }, []);

  useEffect(() => {
    if (!aiBriefAttached || !briefCid) return;
    fetchWorkingRecordText(briefCid)
      .then((txt) => setBrief(parseBriefFromMarkdown(txt)))
      .catch(() => setBrief(null));
  }, [aiBriefAttached, briefCid]);

  async function handleAnalyze() {
    setLoading(true);
    setError(null);
    const poller = setInterval(() => {
      pollAnalysisProgress(Number(escrowId), milestoneIndex)
        .then(setSteps)
        .catch(() => {});
    }, 800);
    try {
      const res = await triggerDisputeAnalysis(Number(escrowId), milestoneIndex);
      setBrief(res.brief);
      setSteps(res.steps);
      setLastAttachTx(res.attachTxHash);
      setLastAnchorTx(res.anchorTxHash);
      await onAnalyzed();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to run AI analysis."
      );
    } finally {
      clearInterval(poller);
      setLoading(false);
    }
  }

  const effectiveBriefTx = briefTxHash || lastAttachTx;
  const effectiveActionTx = actionLogTxHash || lastAnchorTx;

  const assistantBadge = brief?.model
    ? brief.model === "mock"
      ? "AI assistant: demo/mock mode"
      : `AI assistant: ${formatModelName(brief.model)} on ${brief.provider || "Groq"}`
    : formatAssistantLabel(health);

  const statusBadge: Record<string, string> = {
    MET: "bg-[var(--verified)] text-[var(--ink)]",
    PARTIAL: "bg-[var(--warning)] text-[var(--ink)]",
    NOT_MET: "bg-[var(--red)] text-white",
    UNVERIFIABLE: "bg-[var(--ink)] text-[var(--paper)]",
  };

  return (
    <section className="neo-paper-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="neo-eyebrow">◆ AI EVIDENCE SUMMARY</p>
          <h3 className="font-display mt-1 text-2xl leading-none text-[var(--ink)]">
            AI Evidence Brief — Milestone #{milestoneIndex + 1}
          </h3>
        </div>
        <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
          <span className="border-2 border-[var(--ink)] bg-[var(--paper-stone)] px-2 py-0.5 font-bold text-[var(--ink)]">
            {assistantBadge}
          </span>
          {health?.storage === "local" && (
            <span className="border-2 border-[var(--ink)] bg-[var(--paper-stone)] px-2 py-0.5 font-bold text-[var(--ink)]">
              Local storage
            </span>
          )}
        </div>
      </div>

      {!hideAdvisoryBanner && (
        <div
          role="note"
          className="mt-3 border-l-4 border-[var(--gold)] bg-[var(--ink)] px-3 py-2 font-mono text-xs text-[var(--paper)]"
        >
          Advisory only. Human arbitrators decide.
        </div>
      )}

      {!aiBriefAttached && canRequestAnalysis && (
        <div className="mt-3">
          <button
            type="button"
            onClick={handleAnalyze}
            disabled={loading}
            className="neo-btn-gold min-h-10 px-4 py-2 text-xs disabled:opacity-60"
          >
            {loading ? "Summarizing verified evidence..." : "Generate AI summary"}
          </button>
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="mt-2 border-2 border-[var(--ink)] bg-[var(--red)] p-2 font-mono text-xs text-white"
        >
          {error}
        </p>
      )}

      {steps.length > 0 && (
        <ul className="mt-3 space-y-1 font-mono text-xs text-[var(--ink)]">
          {steps.map((s, idx) => (
            <li key={`${s.step}-${idx}`}>
              <span className="font-bold">
                [{s.status}] {s.step}:
              </span>{" "}
              {s.detail}
            </li>
          ))}
        </ul>
      )}

      {aiBriefAttached && (
        <div className="mt-3 space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-2 border-2 border-[var(--ink)] bg-[var(--paper-stone)] px-3 py-2 font-mono text-xs text-[var(--ink)]">
            <span>
              Advisory Tag:{" "}
              <strong className="bg-[var(--ink)] px-1.5 py-0.5 text-[var(--paper)]">
                {RECOMMENDATION_LABELS[onChainRecommendation] ?? "Unknown"}
              </strong>
            </span>
            <span>
              Brief fingerprint: <code>{shortHash(briefRoot)}</code>
            </span>
            <span>
              Action log: <code>{shortHash(actionLogRoot)}</code>
            </span>
            {effectiveBriefTx && (
              <ExplorerButton
                kind="tx"
                value={effectiveBriefTx}
                label="Brief tx"
              />
            )}
            {effectiveActionTx && (
              <ExplorerButton
                kind="tx"
                value={effectiveActionTx}
                label="Action log tx"
              />
            )}
            {!effectiveBriefTx && !effectiveActionTx && contractAddress && (
              <ExplorerButton
                kind="contract"
                value={contractAddress}
                label="View on Explorer"
              />
            )}
          </div>

          {brief ? (
            <>
              {brief.missing_evidence_note && (
                <div className="border-2 border-[var(--ink)] bg-[var(--warning)]/25 p-2.5 font-mono text-xs text-[var(--ink)]">
                  <strong>Missing evidence note:</strong>{" "}
                  {brief.missing_evidence_note}
                </div>
              )}

              {brief.tamper_findings && brief.tamper_findings.length > 0 && (
                <div
                  role="alert"
                  className="border-2 border-[var(--ink)] bg-[var(--red)] p-3 font-mono text-xs text-white"
                >
                  <p className="font-bold uppercase">
                    Tampered files excluded from AI summary:
                  </p>
                  <ul className="mt-1 list-disc pl-4">
                    {brief.tamper_findings.map((tf, idx) => (
                      <li key={idx}>
                        <strong>{tf.recordKind}</strong> ({tf.cid}): {tf.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {brief.suspected_manipulation?.detected && (
                <div
                  role="alert"
                  className="border-2 border-[var(--ink)] bg-[var(--warning)] p-3 font-mono text-xs text-[var(--ink)]"
                >
                  <strong>PROMPT-MANIPULATION WARNING:</strong>{" "}
                  {brief.suspected_manipulation.note}
                </div>
              )}

              <div className="grid gap-3 md:grid-cols-2">
                <div className="border-2 border-[var(--ink)] bg-[var(--paper-stone)] p-3">
                  <h4 className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--gold-paper)]">
                    01 ◆ Client Objections
                  </h4>
                  <p className="mt-1 text-xs text-[var(--ink)]">
                    {brief.client_objections_summary}
                  </p>
                </div>
                <div className="border-2 border-[var(--ink)] bg-[var(--paper-stone)] p-3">
                  <h4 className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--gold-paper)]">
                    02 ◆ Freelancer Rebuttal
                  </h4>
                  <p className="mt-1 text-xs text-[var(--ink)]">
                    {brief.freelancer_rebuttal_summary}
                  </p>
                </div>
              </div>

              {brief.missing_features.length > 0 && (
                <div className="font-mono text-xs text-[var(--ink)]">
                  <strong>Missing items noted:</strong>{" "}
                  {brief.missing_features.join("; ")}
                </div>
              )}

              <div
                tabIndex={0}
                role="region"
                aria-labelledby={`criteria-cap-${milestoneIndex}`}
                className="table-wrapper border-2 border-[var(--ink)] bg-[var(--paper)]"
              >
                <table className="responsive-table text-left text-xs">
                  <caption
                    id={`criteria-cap-${milestoneIndex}`}
                    className="sr-only"
                  >
                    AI criteria verification table
                  </caption>
                  <thead className="bg-[var(--ink)] font-mono uppercase text-[var(--paper)]">
                    <tr>
                      <th scope="col" className="px-3 py-2">Criterion</th>
                      <th scope="col" className="px-3 py-2">Status</th>
                      <th scope="col" className="px-3 py-2">Evidence Lines</th>
                      <th scope="col" className="px-3 py-2">Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--ink)]/25 text-[var(--ink)]">
                    {brief.criteria.map((c) => (
                      <tr key={c.id}>
                        <td
                          data-label="Criterion"
                          className="px-3 py-2 font-bold"
                        >
                          {c.id}: {c.text}
                        </td>
                        <td data-label="Status" className="px-3 py-2">
                          <span
                            className={`inline-block px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                              statusBadge[c.status] ?? ""
                            }`}
                          >
                            {c.status}
                          </span>
                        </td>
                        <td
                          data-label="Evidence Lines"
                          className="px-3 py-2 font-mono text-[11px]"
                        >
                          {c.evidence_lines.join(", ") || "—"}
                        </td>
                        <td
                          data-label="Note"
                          className="px-3 py-2 text-[var(--muted-on-paper)]"
                        >
                          {c.note}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p className="font-mono text-xs text-[var(--muted-on-paper)]">
              Brief anchored on-chain ({briefCid ?? "file ID logged"}). Start the local agent to view full text.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

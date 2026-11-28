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
import { explorerAddressUrl, shortHash } from "@/lib/config";
import { RECOMMENDATION_LABELS } from "@/lib/validation";

interface AIBriefPanelProps {
  escrowId: bigint;
  milestoneIndex: number;
  aiBriefAttached: boolean;
  onChainRecommendation: number;
  briefCid: string | null;
  briefRoot: Hex;
  actionLogRoot: Hex;
  contractAddress: string;
  canRequestAnalysis: boolean;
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
  contractAddress,
  canRequestAnalysis,
  onAnalyzed,
}: AIBriefPanelProps) {
  const [health, setHealth] = useState<AgentHealth | null>(null);
  const [brief, setBrief] = useState<DisputeBrief | null>(null);
  const [loading, setLoading] = useState(false);
  const [steps, setSteps] = useState<PipelineStep[]>([]);
  const [error, setError] = useState<string | null>(null);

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
      await onAnalyzed();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run AI analysis.");
    } finally {
      clearInterval(poller);
      setLoading(false);
    }
  }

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
          <p className="neo-eyebrow">◆ AI SENTINEL DOSSIER // NON-BINDING</p>
          <h3 className="font-display mt-1 text-2xl leading-none text-[var(--ink)]">
            AI Evidence Brief — Milestone #{milestoneIndex + 1}
          </h3>
        </div>
        <div className="flex flex-wrap gap-1.5 font-mono text-[10px] uppercase">
          {health?.groqMode === "mock" && (
            <span className="border-2 border-[var(--ink)] bg-[var(--warning)] px-2 py-0.5 font-bold text-[var(--ink)]">
              AI Mock Mode
            </span>
          )}
          {health?.storage === "local" && (
            <span className="border-2 border-[var(--ink)] bg-[var(--paper-stone)] px-2 py-0.5 font-bold text-[var(--ink)]">
              Stored locally, not on IPFS
            </span>
          )}
        </div>
      </div>

      <div
        role="note"
        className="mt-3 border-l-4 border-[var(--gold)] bg-[var(--ink)] px-3 py-2 font-mono text-xs text-[var(--paper)]"
      >
        ADVISORY ONLY. Human arbitrators decide. The AI recommendation never moves funds or alters contract payouts.
      </div>

      {!aiBriefAttached && canRequestAnalysis && (
        <div className="mt-3">
          <button
            type="button"
            onClick={handleAnalyze}
            disabled={loading}
            className="neo-btn-gold min-h-10 px-4 py-2 text-xs disabled:opacity-60"
          >
            {loading ? "Analyzing verified evidence..." : "Request AI analysis"}
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 border-2 border-[var(--ink)] bg-[var(--red)] p-2 font-mono text-xs text-white">
          {error}
        </p>
      )}

      {steps.length > 0 && (
        <ul className="mt-3 space-y-1 font-mono text-xs text-[var(--ink)]">
          {steps.map((s, idx) => (
            <li key={`${s.step}-${idx}`}>
              <span className="font-bold">[{s.status}] {s.step}:</span> {s.detail}
            </li>
          ))}
        </ul>
      )}

      {aiBriefAttached && (
        <div className="mt-3 space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-3 border-2 border-[var(--ink)] bg-[var(--paper-stone)] px-3 py-2 font-mono text-xs text-[var(--ink)]">
            <span>
              Advisory Tag:{" "}
              <strong className="bg-[var(--ink)] px-1.5 py-0.5 text-[var(--paper)]">
                {RECOMMENDATION_LABELS[onChainRecommendation] ?? "Unknown"}
              </strong>
            </span>
            <span>
              Brief Root: <code>{shortHash(briefRoot)}</code>
            </span>
            <span>
              Log Root: <code>{shortHash(actionLogRoot)}</code>
            </span>
            {contractAddress && (
              <a
                href={explorerAddressUrl(contractAddress)}
                target="_blank"
                rel="noreferrer"
                className="font-bold text-[var(--gold-paper)] underline"
              >
                Explorer ↗
              </a>
            )}
          </div>

          {brief ? (
            <>
              {brief.tamper_findings && brief.tamper_findings.length > 0 && (
                <div role="alert" className="border-2 border-[var(--ink)] bg-[var(--red)] p-3 font-mono text-xs text-white">
                  <p className="font-bold uppercase">Tampered records excluded from AI analysis:</p>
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
                <div role="alert" className="border-2 border-[var(--ink)] bg-[var(--warning)] p-3 font-mono text-xs text-[var(--ink)]">
                  <strong>PROMPT-MANIPULATION WARNING:</strong> {brief.suspected_manipulation.note}
                </div>
              )}

              <div className="grid gap-3 md:grid-cols-2">
                <div className="border-2 border-[var(--ink)] bg-[var(--paper-stone)] p-3">
                  <h4 className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--gold-paper)]">
                    01 ◆ Client Objections
                  </h4>
                  <p className="mt-1 text-xs text-[var(--ink)]">{brief.client_objections_summary}</p>
                </div>
                <div className="border-2 border-[var(--ink)] bg-[var(--paper-stone)] p-3">
                  <h4 className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--gold-paper)]">
                    02 ◆ Freelancer Rebuttal
                  </h4>
                  <p className="mt-1 text-xs text-[var(--ink)]">{brief.freelancer_rebuttal_summary}</p>
                </div>
              </div>

              {brief.missing_features.length > 0 && (
                <div className="font-mono text-xs text-[var(--ink)]">
                  <strong>Missing features noted:</strong> {brief.missing_features.join("; ")}
                </div>
              )}

              <div
                tabIndex={0}
                role="region"
                aria-labelledby={`criteria-cap-${milestoneIndex}`}
                className="table-wrapper border-2 border-[var(--ink)] bg-[var(--paper)]"
              >
                <table className="responsive-table text-left text-xs">
                  <caption id={`criteria-cap-${milestoneIndex}`} className="sr-only">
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
                        <td data-label="Criterion" className="px-3 py-2 font-bold">
                          {c.id}: {c.text}
                        </td>
                        <td data-label="Status" className="px-3 py-2">
                          <span className={`inline-block px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${statusBadge[c.status] ?? ""}`}>
                            {c.status}
                          </span>
                        </td>
                        <td data-label="Evidence Lines" className="px-3 py-2 font-mono text-[11px]">
                          {c.evidence_lines.join(", ") || "—"}
                        </td>
                        <td data-label="Note" className="px-3 py-2 text-[var(--muted-on-paper)]">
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
              Brief anchored on-chain ({briefCid ?? "CID logged"}). Start the local agent to render full markdown text if stored locally.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

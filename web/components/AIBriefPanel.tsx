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
    MET: "bg-emerald-100 text-emerald-900",
    PARTIAL: "bg-amber-100 text-amber-900",
    NOT_MET: "bg-red-100 text-red-900",
    UNVERIFIABLE: "bg-slate-100 text-slate-800",
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-bold text-slate-900">
          AI Evidence Brief (Milestone #{milestoneIndex + 1})
        </h3>
        <div className="flex flex-wrap gap-1.5 text-xs">
          {health?.groqMode === "mock" && (
            <span className="rounded bg-amber-100 px-2 py-0.5 font-semibold text-amber-900">
              AI Mock Mode
            </span>
          )}
          {health?.storage === "local" && (
            <span className="rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-800">
              Stored locally, not on IPFS
            </span>
          )}
        </div>
      </div>

      <div
        role="note"
        className="mt-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-950"
      >
        Advisory only. Human arbitrators decide. The AI recommendation never moves funds or alters contract payouts.
      </div>

      {!aiBriefAttached && canRequestAnalysis && (
        <div className="mt-3">
          <button
            type="button"
            onClick={handleAnalyze}
            disabled={loading}
            className="min-h-10 rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
          >
            {loading ? "Analyzing verified evidence..." : "Request AI analysis"}
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 rounded bg-red-50 p-2 text-xs text-red-900">
          {error}
        </p>
      )}

      {steps.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-slate-700">
          {steps.map((s, idx) => (
            <li key={`${s.step}-${idx}`}>
              <span className="font-semibold">[{s.status}] {s.step}:</span> {s.detail}
            </li>
          ))}
        </ul>
      )}

      {aiBriefAttached && (
        <div className="mt-3 space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700">
            <span>
              On-chain advisory tag:{" "}
              <strong>{RECOMMENDATION_LABELS[onChainRecommendation] ?? "Unknown"}</strong>
            </span>
            <span>
              Brief root: <code className="font-mono">{shortHash(briefRoot)}</code>
            </span>
            <span>
              Action log root: <code className="font-mono">{shortHash(actionLogRoot)}</code>
            </span>
            {contractAddress && (
              <a
                href={explorerAddressUrl(contractAddress)}
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                Contract on explorer
              </a>
            )}
          </div>

          {brief ? (
            <>
              {brief.tamper_findings && brief.tamper_findings.length > 0 && (
                <div role="alert" className="rounded-md border border-red-400 bg-red-50 p-3 text-xs text-red-950">
                  <p className="font-bold">Tampered records excluded from AI analysis:</p>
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
                <div role="alert" className="rounded-md border border-amber-400 bg-amber-50 p-3 text-xs text-amber-950">
                  <strong>Prompt-manipulation warning:</strong> {brief.suspected_manipulation.note}
                </div>
              )}

              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-md border border-slate-200 p-3">
                  <h4 className="text-xs font-bold uppercase text-slate-600">Client Objections</h4>
                  <p className="mt-1 text-xs text-slate-800">{brief.client_objections_summary}</p>
                </div>
                <div className="rounded-md border border-slate-200 p-3">
                  <h4 className="text-xs font-bold uppercase text-slate-600">Freelancer Rebuttal</h4>
                  <p className="mt-1 text-xs text-slate-800">{brief.freelancer_rebuttal_summary}</p>
                </div>
              </div>

              {brief.missing_features.length > 0 && (
                <div className="text-xs text-slate-700">
                  <strong>Missing features noted:</strong> {brief.missing_features.join("; ")}
                </div>
              )}

              <div
                tabIndex={0}
                role="region"
                aria-labelledby={`criteria-cap-${milestoneIndex}`}
                className="table-wrapper rounded-md border border-slate-200"
              >
                <table className="responsive-table text-left text-xs">
                  <caption id={`criteria-cap-${milestoneIndex}`} className="sr-only">
                    AI criteria verification table
                  </caption>
                  <thead className="bg-slate-50 text-slate-700">
                    <tr>
                      <th scope="col" className="px-3 py-2">Criterion</th>
                      <th scope="col" className="px-3 py-2">Status</th>
                      <th scope="col" className="px-3 py-2">Evidence Lines</th>
                      <th scope="col" className="px-3 py-2">Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {brief.criteria.map((c) => (
                      <tr key={c.id}>
                        <td data-label="Criterion" className="px-3 py-2 font-medium text-slate-900">
                          {c.id}: {c.text}
                        </td>
                        <td data-label="Status" className="px-3 py-2">
                          <span className={`inline-block rounded px-2 py-0.5 font-semibold ${statusBadge[c.status] ?? ""}`}>
                            {c.status}
                          </span>
                        </td>
                        <td data-label="Evidence Lines" className="px-3 py-2 font-mono text-[11px]">
                          {c.evidence_lines.join(", ") || "—"}
                        </td>
                        <td data-label="Note" className="px-3 py-2 text-slate-700">
                          {c.note}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p className="text-xs text-slate-600">
              Brief anchored on-chain ({briefCid ?? "CID logged"}). Start the local agent to render full markdown text if stored locally.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { prepareRecord } from "@/lib/agent";
import {
  getEscrowFull,
  getPendingWithdrawal,
  type EscrowBundle,
} from "@/lib/chain";
import {
  explorerAddressUrl,
  formatApproxUsd,
  formatAvax,
  shortAddr,
} from "@/lib/config";
import { RecordKind } from "@/lib/merkle";
import {
  detectRole,
  ESCROW_STATUS_LABELS,
  getAvailableActions,
  MILESTONE_STATUS_LABELS,
  OUTCOME_LABELS,
} from "@/lib/validation";
import { AIBriefPanel } from "@/components/AIBriefPanel";
import { ProofList } from "@/components/ProofList";
import { TamperPanel } from "@/components/TamperPanel";
import { VotePanel } from "@/components/VotePanel";
import { useWallet } from "@/components/WalletProvider";
import { useToasts } from "@/components/ToastProvider";

function countdownLabel(targetSec: number, nowSec: number): string {
  const diff = targetSec - nowSec;
  if (diff <= 0) return "Expired";
  const d = Math.floor(diff / 86400);
  const h = Math.floor((diff % 86400) / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  return `${m}m ${s}s`;
}

export default function EscrowDetailPage() {
  const params = useParams<{ id: string }>();
  const escrowId = BigInt(params.id || "0");
  const { account, isWrongNetwork, sendContractTx } = useWallet();
  const { pushToast } = useToasts();

  const [bundle, setBundle] = useState<EscrowBundle | null>(null);
  const [pendingWithdrawal, setPendingWithdrawal] = useState<bigint>(0n);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [draftText, setDraftText] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);

  const refresh = useCallback(async () => {
    if (escrowId <= 0n) {
      setError("Invalid escrow ID.");
      setLoading(false);
      return;
    }
    try {
      const data = await getEscrowFull(escrowId);
      setBundle(data);
      if (account) {
        const pw = await getPendingWithdrawal(account);
        setPendingWithdrawal(pw);
      } else {
        setPendingWithdrawal(0n);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load escrow.");
    } finally {
      setLoading(false);
    }
  }, [escrowId, account]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function runTx(key: string, fn: () => Promise<void>) {
    setBusyKey(key);
    try {
      await fn();
      await refresh();
    } catch {
      // toast already handled by WalletProvider
    } finally {
      setBusyKey(null);
    }
  }

  async function handleTextSubmit(
    key: string,
    label: string,
    txName: string,
    buildArgs: (cid: string, root: string) => unknown[]
  ) {
    const txt = (draftText[key] || "").trim();
    if (!txt) {
      pushToast({ tone: "warning", title: "Text required", detail: `Enter ${label} text before submitting.` });
      return;
    }
    await runTx(key, async () => {
      const prep = await prepareRecord(txt, label);
      await sendContractTx({
        functionName: txName,
        args: buildArgs(prep.cid, prep.root),
        label,
      });
      setDraftText((p) => ({ ...p, [key]: "" }));
    });
  }

  if (loading) return <p className="text-sm text-slate-600">Loading escrow #{escrowId.toString()}...</p>;
  if (error || !bundle) {
    return (
      <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900">
        {error ?? "Escrow not found."}
      </div>
    );
  }

  const { escrow, milestones, disputes, anchors, windows, contractBalance, proofs } = bundle;
  const role = detectRole(account, escrow.client, escrow.freelancer, escrow.arbitrators);
  const actions = getAvailableActions({
    role,
    account,
    escrowStatus: escrow.status,
    milestones,
    disputes,
    arbitrators: escrow.arbitrators,
    windows,
    nowSec,
    pendingWithdrawalWei: pendingWithdrawal,
    isWrongNetwork,
  });

  const contractAddr = process.env.NEXT_PUBLIC_CONTRACT_ADDRESS || "";

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold text-slate-900">Escrow #{escrow.id.toString()}</h1>
              <span className="rounded-full bg-slate-100 px-3 py-0.5 text-xs font-bold text-slate-800">
                {ESCROW_STATUS_LABELS[escrow.status]}
              </span>
              <span className="rounded-full bg-blue-50 px-3 py-0.5 text-xs font-semibold text-blue-900 capitalize">
                Viewing as: {role}
              </span>
            </div>
            <div className="mt-2 grid gap-1 text-xs text-slate-700">
              <p>
                Client:{" "}
                <Link href={`/profile/${escrow.client}`} className="font-mono underline">
                  {escrow.client}
                </Link>
              </p>
              <p>
                Freelancer:{" "}
                <Link href={`/profile/${escrow.freelancer}`} className="font-mono underline">
                  {escrow.freelancer}
                </Link>
              </p>
              <p className="font-mono">
                Arbitrators: {escrow.arbitrators.map((a) => shortAddr(a)).join(" · ")}
              </p>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-right text-xs">
            <p className="text-slate-600">Total Escrow Value</p>
            <p className="text-lg font-bold text-slate-900">{formatAvax(escrow.totalAmount)}</p>
            <p className="text-slate-500">{formatApproxUsd(escrow.totalAmount)}</p>
            <p className="mt-1 text-slate-600">
              Paid: {formatAvax(escrow.paidToFreelancer)} · Contract vault: {formatAvax(contractBalance)}
            </p>
          </div>
        </div>

        {/* Escrow-level role-aware actions */}
        <div className="mt-4 flex flex-wrap gap-2">
          {actions.canAccept && (
            <button
              type="button"
              disabled={busyKey === "accept"}
              onClick={() =>
                void runTx("accept", () =>
                  sendContractTx({ functionName: "acceptContract", args: [escrow.id], label: "Accept Escrow" }).then(() => {})
                )
              }
              className="min-h-10 rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
            >
              Accept Contract &amp; Arbitrator Panel
            </button>
          )}
          {actions.canDeposit && (
            <button
              type="button"
              disabled={busyKey === "deposit"}
              onClick={() =>
                void runTx("deposit", () =>
                  sendContractTx({
                    functionName: "depositFunds",
                    args: [escrow.id],
                    value: escrow.totalAmount,
                    label: `Deposit ${formatAvax(escrow.totalAmount)}`,
                  }).then(() => {})
                )
              }
              className="min-h-10 rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              Deposit {formatAvax(escrow.totalAmount)}
            </button>
          )}
          {actions.canCancel && (
            <button
              type="button"
              disabled={busyKey === "cancel"}
              onClick={() =>
                void runTx("cancel", () =>
                  sendContractTx({ functionName: "cancelContract", args: [escrow.id], label: "Cancel Contract" }).then(() => {})
                )
              }
              className="min-h-10 rounded-md border border-red-300 bg-red-50 px-4 py-2 text-sm font-semibold text-red-900 hover:bg-red-100"
            >
              Cancel Contract
            </button>
          )}
          {actions.canClaimMissedDeadline && (
            <button
              type="button"
              disabled={busyKey === "missed"}
              onClick={() =>
                void runTx("missed", () =>
                  sendContractTx({ functionName: "claimMissedDeadline", args: [escrow.id], label: "Claim Missed Deadline Refund" }).then(() => {})
                )
              }
              className="min-h-10 rounded-md bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700"
            >
              Claim Missed Deadline Refund
            </button>
          )}
          {actions.canWithdraw && (
            <button
              type="button"
              disabled={busyKey === "withdraw"}
              onClick={() =>
                void runTx("withdraw", () =>
                  sendContractTx({ functionName: "withdraw", args: [], label: `Withdraw ${formatAvax(pendingWithdrawal)}` }).then(() => {})
                )
              }
              className="min-h-10 rounded-md bg-purple-600 px-4 py-2 text-sm font-semibold text-white hover:bg-purple-700"
            >
              Withdraw Pending {formatAvax(pendingWithdrawal)}
            </button>
          )}
        </div>
      </section>

      {/* Spec tamper verification */}
      <TamperPanel
        title="Contract Specification (Anchored Spec)"
        escrowId={escrow.id}
        kind={RecordKind.Spec}
        index={0}
        cid={escrow.specCid}
        anchoredRootOnChain={anchors.spec.root}
        anchoredAt={anchors.spec.timestamp}
        contractAddress={contractAddr}
      />

      {/* 3-Milestone Timeline */}
      <section className="space-y-4">
        <h2 className="text-xl font-bold text-slate-900">Milestone Timeline</h2>
        {milestones.map((m, i) => {
          const act = actions.milestoneActions[i];
          const d = disputes[i];
          const reviewDeadline = m.submittedAt + windows.reviewWindow;
          const delivKey = `deliv-${i}`;
          const disputeKey = `dispute-${i}`;
          const evKey = `ev-${i}`;

          return (
            <div key={i} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-lg font-bold text-slate-900">
                    Milestone #{i + 1} — {formatAvax(m.amount)}{" "}
                    <span className="text-xs font-normal text-slate-500">
                      ({formatApproxUsd(m.amount)})
                    </span>
                  </h3>
                  <p className="text-xs text-slate-600">
                    Deadline: {new Date(m.deadline * 1000).toLocaleString()} ({countdownLabel(m.deadline, nowSec)})
                  </p>
                </div>
                <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-900">
                  {MILESTONE_STATUS_LABELS[m.status]}
                </span>
              </div>

              {m.status === 1 && (
                <p className="rounded bg-blue-50 px-3 py-2 text-xs text-blue-950">
                  Submitted {new Date(m.submittedAt * 1000).toLocaleString()} · Review window remaining:{" "}
                  <strong>{countdownLabel(reviewDeadline, nowSec)}</strong>
                </p>
              )}

              {/* Freelancer submit deliverable */}
              {act.canSubmit && (
                <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <label htmlFor={`deliv-txt-${i}`} className="block text-xs font-bold text-slate-800">
                    Submit Milestone #{i + 1} Deliverable (anchored as line-level Merkle root)
                  </label>
                  <textarea
                    id={`deliv-txt-${i}`}
                    rows={4}
                    value={draftText[delivKey] || ""}
                    onChange={(e) => setDraftText((p) => ({ ...p, [delivKey]: e.target.value }))}
                    placeholder="Paste deliverable manifest, repo commit URLs, verification notes..."
                    className="w-full rounded border border-slate-400 bg-white p-2 font-mono text-xs"
                  />
                  <button
                    type="button"
                    disabled={busyKey === delivKey}
                    onClick={() =>
                      void handleTextSubmit(
                        delivKey,
                        `Submit Milestone ${i + 1}`,
                        "submitMilestone",
                        (cid, root) => [escrow.id, i, cid, root]
                      )
                    }
                    className="min-h-10 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                  >
                    Prepare Root &amp; Submit Milestone #{i + 1}
                  </button>
                </div>
              )}

              {/* Client approve / Freelancer timeout claim / Open dispute */}
              <div className="flex flex-wrap gap-2">
                {act.canApprove && (
                  <button
                    type="button"
                    disabled={busyKey === `app-${i}`}
                    onClick={() =>
                      void runTx(`app-${i}`, () =>
                        sendContractTx({
                          functionName: "approveMilestone",
                          args: [escrow.id, i],
                          label: `Approve Milestone ${i + 1}`,
                        }).then(() => {})
                      )
                    }
                    className="min-h-10 rounded-md bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    Approve &amp; Release {formatAvax(m.amount)}
                  </button>
                )}
                {act.canClaimReviewTimeout && (
                  <button
                    type="button"
                    disabled={busyKey === `timeout-${i}`}
                    onClick={() =>
                      void runTx(`timeout-${i}`, () =>
                        sendContractTx({
                          functionName: "claimAfterReviewTimeout",
                          args: [escrow.id, i],
                          label: `Claim Review Timeout M${i + 1}`,
                        }).then(() => {})
                      )
                    }
                    className="min-h-10 rounded-md bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700"
                  >
                    Claim After Review Timeout
                  </button>
                )}
                {act.canExecuteFallback && (
                  <button
                    type="button"
                    disabled={busyKey === `fb-${i}`}
                    onClick={() =>
                      void runTx(`fb-${i}`, () =>
                        sendContractTx({
                          functionName: "executeFallback",
                          args: [escrow.id, i],
                          label: `Execute 50/50 Fallback M${i + 1}`,
                        }).then(() => {})
                      )
                    }
                    className="min-h-10 rounded-md bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-900"
                  >
                    Execute 50/50 Fallback (Voting Expired)
                  </button>
                )}
              </div>

              {act.canOpenDispute && (
                <div className="space-y-2 rounded-lg border border-red-200 bg-red-50/50 p-3">
                  <label htmlFor={`disp-txt-${i}`} className="block text-xs font-bold text-red-950">
                    Open Dispute &amp; Anchor Opening Evidence
                  </label>
                  <textarea
                    id={`disp-txt-${i}`}
                    rows={3}
                    value={draftText[disputeKey] || ""}
                    onChange={(e) => setDraftText((p) => ({ ...p, [disputeKey]: e.target.value }))}
                    placeholder="Describe the dispute and cite specific deliverable or spec lines..."
                    className="w-full rounded border border-red-300 bg-white p-2 font-mono text-xs"
                  />
                  <button
                    type="button"
                    disabled={busyKey === disputeKey}
                    onClick={() =>
                      void handleTextSubmit(
                        disputeKey,
                        `Open Dispute M${i + 1}`,
                        "openDispute",
                        (cid, root) => [escrow.id, i, cid, root]
                      )
                    }
                    className="min-h-10 rounded-md bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
                  >
                    Open Dispute (Freezes Milestone Funds)
                  </button>
                </div>
              )}

              {/* Deliverable Tamper Panel */}
              {m.status >= 1 && (
                <TamperPanel
                  title={`Milestone #${i + 1} Deliverable`}
                  escrowId={escrow.id}
                  kind={RecordKind.Delivery}
                  index={i}
                  cid={m.deliverableCid}
                  anchoredRootOnChain={anchors.deliveries[i].root}
                  anchoredAt={anchors.deliveries[i].timestamp}
                  contractAddress={contractAddr}
                />
              )}

              {/* Dispute section */}
              {(m.status === 3 || (m.status === 4 && d.opener !== "0x0000000000000000000000000000000000000000")) && (
                <div className="space-y-3 border-t border-slate-200 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
                    <span>
                      Dispute opened by <code className="font-mono">{shortAddr(d.opener)}</code>
                    </span>
                    <span>
                      Evidence deadline: {new Date(d.evidenceDeadline * 1000).toLocaleString()} (
                      {countdownLabel(d.evidenceDeadline, nowSec)})
                    </span>
                  </div>

                  {act.canSubmitEvidence && (
                    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <label htmlFor={`ev-txt-${i}`} className="block text-xs font-bold text-slate-800">
                        Submit Counter-Evidence ({role})
                      </label>
                      <textarea
                        id={`ev-txt-${i}`}
                        rows={3}
                        value={draftText[evKey] || ""}
                        onChange={(e) => setDraftText((p) => ({ ...p, [evKey]: e.target.value }))}
                        placeholder="Provide factual rebuttal or supporting logs..."
                        className="w-full rounded border border-slate-400 bg-white p-2 font-mono text-xs"
                      />
                      <button
                        type="button"
                        disabled={busyKey === evKey}
                        onClick={() =>
                          void handleTextSubmit(
                            evKey,
                            `Submit Evidence M${i + 1}`,
                            "submitEvidence",
                            (cid, root) => [escrow.id, i, cid, root]
                          )
                        }
                        className="min-h-10 rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        Anchor &amp; Submit Evidence
                      </button>
                    </div>
                  )}

                  <div className="grid gap-3 md:grid-cols-2">
                    <TamperPanel
                      title={`Client Evidence (M${i + 1})`}
                      escrowId={escrow.id}
                      kind={RecordKind.EvidenceClient}
                      index={i}
                      cid={d.evidenceClientCid}
                      anchoredRootOnChain={anchors.evidenceClient[i].root}
                      anchoredAt={anchors.evidenceClient[i].timestamp}
                      contractAddress={contractAddr}
                    />
                    <TamperPanel
                      title={`Freelancer Evidence (M${i + 1})`}
                      escrowId={escrow.id}
                      kind={RecordKind.EvidenceFreelancer}
                      index={i}
                      cid={d.evidenceFreelancerCid}
                      anchoredRootOnChain={anchors.evidenceFreelancer[i].root}
                      anchoredAt={anchors.evidenceFreelancer[i].timestamp}
                      contractAddress={contractAddr}
                    />
                  </div>

                  <AIBriefPanel
                    escrowId={escrow.id}
                    milestoneIndex={i}
                    aiBriefAttached={d.aiBriefAttached}
                    onChainRecommendation={d.recommendation}
                    briefCid={d.briefCid}
                    briefRoot={anchors.aiBriefs[i].root}
                    actionLogRoot={anchors.aiActionLogs[i].root}
                    contractAddress={contractAddr}
                    canRequestAnalysis={act.canRequestAIAnalysis}
                    onAnalyzed={refresh}
                  />

                  <div className="grid gap-3 md:grid-cols-2">
                    <TamperPanel
                      title={`AI Advisory Brief (M${i + 1})`}
                      escrowId={escrow.id}
                      kind={RecordKind.AIBrief}
                      index={i}
                      cid={d.briefCid}
                      anchoredRootOnChain={anchors.aiBriefs[i].root}
                      anchoredAt={anchors.aiBriefs[i].timestamp}
                      contractAddress={contractAddr}
                    />
                    <TamperPanel
                      title={`AI Action Log NDJSON (M${i + 1})`}
                      escrowId={escrow.id}
                      kind={RecordKind.AIActionLog}
                      index={i}
                      cid={null}
                      anchoredRootOnChain={anchors.aiActionLogs[i].root}
                      anchoredAt={anchors.aiActionLogs[i].timestamp}
                      contractAddress={contractAddr}
                    />
                  </div>

                  <VotePanel
                    escrowId={escrow.id}
                    milestoneIndex={i}
                    arbitrators={escrow.arbitrators}
                    account={account}
                    round={d.round}
                    votes={d.votes}
                    votingOpensAt={d.votingOpensAt}
                    votingDeadline={d.votingDeadline}
                    outcomeExecuted={d.outcomeExecuted}
                    finalOutcome={d.finalOutcome}
                    canVote={act.canVote}
                    onVote={(outcome) =>
                      runTx(`vote-${i}`, () =>
                        sendContractTx({
                          functionName: "castVote",
                          args: [escrow.id, i, outcome],
                          label: `Cast Vote (${OUTCOME_LABELS[outcome]})`,
                        }).then(() => {})
                      )
                    }
                  />
                </div>
              )}
            </div>
          );
        })}
      </section>

      <ProofList proofs={proofs} />
    </div>
  );
}

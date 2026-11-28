"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { fetchAgentHealth, prepareRecord, type AgentHealth } from "@/lib/agent";
import {
  getEscrowFull,
  getPendingWithdrawal,
  type EscrowBundle,
} from "@/lib/chain";
import {
  formatApproxUsd,
  formatAvax,
  FUJI_CHAIN_ID,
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
  const [health, setHealth] = useState<AgentHealth | null>(null);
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

  useEffect(() => {
    fetchAgentHealth().then(setHealth).catch(() => setHealth(null));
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

  if (loading) {
    return (
      <div className="neo-ink-card p-6 font-mono text-xs uppercase text-[var(--muted-on-dark)]">
        Loading escrow #{escrowId.toString()} from Avalanche Fuji...
      </div>
    );
  }
  if (error || !bundle) {
    return (
      <div role="alert" className="border-2 border-[var(--red)] bg-[var(--danger-bg)] p-4 font-mono text-xs text-[var(--danger-text)]">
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
  const activeDisputeIdx = disputes.findIndex(
    (d, i) => milestones[i].status === 3 || d.opener !== "0x0000000000000000000000000000000000000000"
  );
  const summaryDispute = activeDisputeIdx >= 0 ? disputes[activeDisputeIdx] : null;
  const summaryVotesCast = summaryDispute
    ? summaryDispute.votes.filter((v) => v !== 0).length
    : 0;

  return (
    <div className="space-y-6">
      {/* Cream Paper Focal Header Block */}
      <section className="neo-paper-card p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-wider">
              <span className="bg-[var(--ink)] px-2 py-0.5 text-[var(--paper)]">
                {ESCROW_STATUS_LABELS[escrow.status]}
              </span>
              <span className="bg-[var(--gold)] px-2 py-0.5 text-[var(--ink)]">
                ROLE: {role}
              </span>
              <span className="border-2 border-[var(--ink)] px-2 py-0.5 text-[var(--ink)]">
                {health ? `AI SENTINEL: ${health.groqMode}` : `FUJI · ${FUJI_CHAIN_ID}`}
              </span>
            </div>

            <h1 className="font-display text-5xl leading-none text-[var(--ink)]">
              ESCROW <em className="not-italic text-[var(--gold-paper)]">#{escrow.id.toString()}</em>
            </h1>

            <div className="neo-title-rule" aria-hidden="true" />

            <div className="grid gap-1 pt-1 text-xs text-[var(--muted-on-paper)]">
              <p className="break-all">
                <strong className="font-mono uppercase text-[var(--ink)]">Client:</strong>{" "}
                <Link href={`/profile/${escrow.client}`} className="font-mono text-[var(--ink)] underline hover:text-[var(--gold-paper)]">
                  {escrow.client}
                </Link>
              </p>
              <p className="break-all">
                <strong className="font-mono uppercase text-[var(--ink)]">Freelancer:</strong>{" "}
                <Link href={`/profile/${escrow.freelancer}`} className="font-mono text-[var(--ink)] underline hover:text-[var(--gold-paper)]">
                  {escrow.freelancer}
                </Link>
              </p>
              <p className="font-mono text-[11px]">
                <strong className="uppercase text-[var(--ink)]">Tribunal (2-of-3):</strong>{" "}
                {escrow.arbitrators.map((a) => shortAddr(a)).join(" · ")}
              </p>
            </div>

            {summaryDispute && (
              <div className="inline-flex flex-wrap items-center gap-2 border-2 border-[var(--ink)] bg-[var(--ink)] px-3 py-1.5 font-mono text-[11px] text-[var(--paper)]">
                <span className="text-[var(--gold)]">◆</span>
                <span className="font-bold">TRIBUNAL M#{activeDisputeIdx + 1}:</span>
                <span>{summaryVotesCast}/3 VOTES</span>
                <span>·</span>
                <span>ROUND {summaryDispute.round || 1}</span>
                {summaryDispute.outcomeExecuted && (
                  <span className="bg-[var(--verified)] px-1.5 py-0.5 font-bold text-[var(--ink)]">
                    {OUTCOME_LABELS[summaryDispute.finalOutcome]}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="min-w-[230px] border-2 border-[var(--ink)] bg-[var(--ink)] p-4 text-right text-xs text-[var(--paper)] shadow-[5px_5px_0_#e5a91a]">
            <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--gold)]">
              TOTAL ESCROW LOCK
            </p>
            <p className="font-display mt-1 text-4xl leading-none text-[var(--paper)]">
              {formatAvax(escrow.totalAmount)}
            </p>
            <p className="mt-1 font-mono text-[11px] text-[var(--muted-on-dark)]">
              {formatApproxUsd(escrow.totalAmount)}
            </p>
            <p className="mt-2.5 border-t border-[var(--border-ink)] pt-2 font-mono text-[11px] text-[var(--muted-on-dark)]">
              Paid: <span className="text-[var(--paper)]">{formatAvax(escrow.paidToFreelancer)}</span> · Vault:{" "}
              <span className="text-[var(--paper)]">{formatAvax(contractBalance)}</span>
            </p>
          </div>
        </div>

        {/* Escrow-level role-aware actions */}
        <div className="mt-5 flex flex-wrap gap-2.5">
          {actions.canAccept && (
            <button
              type="button"
              disabled={busyKey === "accept"}
              onClick={() =>
                void runTx("accept", () =>
                  sendContractTx({ functionName: "acceptContract", args: [escrow.id], label: "Accept Escrow" }).then(() => {})
                )
              }
              className="neo-btn-gold min-h-10 px-4 py-2 text-xs"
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
              className="neo-btn-verified min-h-10 px-4 py-2 text-xs"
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
              className="neo-btn-ink min-h-10 px-4 py-2 text-xs"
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
              className="neo-btn-warning min-h-10 px-4 py-2 text-xs"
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
              className="neo-btn-gold min-h-10 px-4 py-2 text-xs"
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
      <section className="space-y-5">
        <div>
          <p className="neo-eyebrow">◆ ORDERED DELIVERABLES</p>
          <h2 className="font-display mt-1 text-3xl leading-none text-[var(--paper)]">
            Milestone Timeline
          </h2>
        </div>

        {milestones.map((m, i) => {
          const act = actions.milestoneActions[i];
          const d = disputes[i];
          const reviewDeadline = m.submittedAt + windows.reviewWindow;
          const delivKey = `deliv-${i}`;
          const disputeKey = `dispute-${i}`;
          const evKey = `ev-${i}`;

          return (
            <div key={i} className="neo-ink-card space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-ink)] pb-3">
                <div>
                  <h3 className="font-display text-2xl leading-none text-[var(--paper)]">
                    <span className="text-[var(--gold)]">0{i + 1} ◆</span> Milestone #{i + 1} —{" "}
                    {formatAvax(m.amount)}{" "}
                    <span className="font-mono text-xs text-[var(--muted-on-dark)]">
                      ({formatApproxUsd(m.amount)})
                    </span>
                  </h3>
                  <p className="mt-1 font-mono text-xs text-[var(--muted-on-dark)]">
                    Deadline: {new Date(m.deadline * 1000).toLocaleString()} ({countdownLabel(m.deadline, nowSec)})
                  </p>
                </div>
                <span className="border-2 border-[var(--paper)] bg-[var(--ink)] px-3 py-1 font-mono text-xs font-bold uppercase text-[var(--paper)]">
                  {MILESTONE_STATUS_LABELS[m.status]}
                </span>
              </div>

              {m.status === 1 && (
                <p className="border-l-4 border-[var(--paper)] bg-[var(--ink)] px-3 py-2 font-mono text-xs text-[var(--muted-on-dark)]">
                  Submitted {new Date(m.submittedAt * 1000).toLocaleString()} · Review window remaining:{" "}
                  <strong className="text-[var(--paper)]">{countdownLabel(reviewDeadline, nowSec)}</strong>
                </p>
              )}

              {/* Freelancer submit deliverable */}
              {act.canSubmit && (
                <div className="space-y-2 border-2 border-[var(--border-bright)] bg-[var(--ink)] p-3.5">
                  <label htmlFor={`deliv-txt-${i}`} className="block font-mono text-xs font-bold uppercase text-[var(--paper)]">
                    Submit Milestone #{i + 1} Deliverable (anchored as line-level Merkle root)
                  </label>
                  <textarea
                    id={`deliv-txt-${i}`}
                    rows={4}
                    value={draftText[delivKey] || ""}
                    onChange={(e) => setDraftText((p) => ({ ...p, [delivKey]: e.target.value }))}
                    placeholder="Paste deliverable manifest, repo commit URLs, verification notes..."
                    className="neo-input w-full p-2.5 font-mono text-xs"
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
                    className="neo-btn-gold min-h-10 px-4 py-2 text-xs"
                  >
                    Prepare Root &amp; Submit Milestone #{i + 1}
                  </button>
                </div>
              )}

              {/* Client approve / Freelancer timeout claim / Fallback */}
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
                    className="neo-btn-verified min-h-10 px-4 py-2 text-xs"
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
                    className="neo-btn-warning min-h-10 px-4 py-2 text-xs"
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
                    className="neo-btn-paper min-h-10 px-4 py-2 text-xs"
                  >
                    Execute 50/50 Fallback (Voting Expired)
                  </button>
                )}
              </div>

              {act.canOpenDispute && (
                <div className="space-y-2 border-2 border-[var(--red)] bg-[var(--danger-bg)] p-3.5">
                  <label htmlFor={`disp-txt-${i}`} className="block font-mono text-xs font-bold uppercase text-white">
                    Open Dispute &amp; Anchor Opening Evidence
                  </label>
                  <textarea
                    id={`disp-txt-${i}`}
                    rows={3}
                    value={draftText[disputeKey] || ""}
                    onChange={(e) => setDraftText((p) => ({ ...p, [disputeKey]: e.target.value }))}
                    placeholder="Describe the dispute and cite specific deliverable or spec lines..."
                    className="neo-input w-full p-2.5 font-mono text-xs"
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
                    className="neo-btn-red min-h-10 px-4 py-2 text-xs"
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
                <div className="space-y-4 border-t-2 border-[var(--red)] pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-[var(--muted-on-dark)]">
                    <span>
                      Dispute opened by <code className="text-[var(--paper)]">{shortAddr(d.opener)}</code>
                    </span>
                    <span>
                      Evidence deadline: {new Date(d.evidenceDeadline * 1000).toLocaleString()} (
                      {countdownLabel(d.evidenceDeadline, nowSec)})
                    </span>
                  </div>

                  {act.canSubmitEvidence && (
                    <div className="space-y-2 border-2 border-[var(--border-bright)] bg-[var(--ink)] p-3.5">
                      <label htmlFor={`ev-txt-${i}`} className="block font-mono text-xs font-bold uppercase text-[var(--paper)]">
                        Submit Counter-Evidence ({role})
                      </label>
                      <textarea
                        id={`ev-txt-${i}`}
                        rows={3}
                        value={draftText[evKey] || ""}
                        onChange={(e) => setDraftText((p) => ({ ...p, [evKey]: e.target.value }))}
                        placeholder="Provide factual rebuttal or supporting logs..."
                        className="neo-input w-full p-2.5 font-mono text-xs"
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
                        className="neo-btn-gold min-h-10 px-4 py-2 text-xs"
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

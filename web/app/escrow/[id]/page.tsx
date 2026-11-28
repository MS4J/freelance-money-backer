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
  CONTRACT_ADDRESS,
  formatApproxUsd,
  formatAssistantLabel,
  formatAvax,
  formatBpsPercent,
  shortAddr,
} from "@/lib/config";
import { deliveryRecordIndex, RecordKind } from "@/lib/merkle";
import {
  detectRole,
  ESCROW_STATUS_LABELS,
  getAvailableActions,
  getEscrowNextAutoEvent,
  getMilestoneNextAutoEvent,
  MILESTONE_STATUS,
  MILESTONE_STATUS_LABELS,
  OUTCOME_LABELS,
  previewReleaseFees,
  previewSettlementFees,
  ZERO_ADDRESS,
} from "@/lib/validation";
import { AIBriefPanel } from "@/components/AIBriefPanel";
import { ExplorerButton } from "@/components/ExplorerButton";
import { ProofList } from "@/components/ProofList";
import { TamperPanel } from "@/components/TamperPanel";
import { VotePanel } from "@/components/VotePanel";
import { useWallet } from "@/components/WalletProvider";
import { useToasts } from "@/components/ToastProvider";

function countdownLabel(targetSec: number, nowSec: number): string {
  const diff = targetSec - nowSec;
  if (diff <= 0) return "Ready now";
  const d = Math.floor(diff / 86400);
  const h = Math.floor((diff % 86400) / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  return `${m}m ${s}s`;
}

const WHAT_HAPPENS_IF: Array<{ q: string; a: string }> = [
  {
    q: "Freelancer never accepts",
    a: "Anyone can expire the contract after the accept window (7 days). No funds are locked yet.",
  },
  {
    q: "Client never funds after acceptance",
    a: "Anyone can expire the contract after the funding window (7 days), closing it cleanly.",
  },
  {
    q: "Both sides want to cancel mid-project",
    a: "Either party requests mutual cancellation and the other confirms; all unstarted milestones refund to the client with 0% fee.",
  },
  {
    q: "Freelancer backs out voluntarily",
    a: "The freelancer can resign while no milestone is submitted or disputed; remaining pending milestones refund immediately to the client.",
  },
  {
    q: "Freelancer misses a deadline",
    a: "After deadline + grace period, the client can claim a refund for pending milestones (or extend the deadline instead).",
  },
  {
    q: "Client disappears after work is submitted",
    a: "After the 7-day review window, anyone can click 'Release payment now' to pay the freelancer automatically.",
  },
  {
    q: "Client wants small fixes instead of a dispute",
    a: "Client can request up to 2 free fixes per milestone with fingerprinted feedback; freelancer resubmits or disputes if unfair.",
  },
  {
    q: "Parties agree on a partial split",
    a: "Either side can propose any 0–100% split; accepting settles immediately with 0% arbitration fee (0.5% platform fee on the freelancer share).",
  },
  {
    q: "One side refuses to submit dispute evidence",
    a: "Once the 2-day evidence window ends, voting opens anyway and the AI notes which party submitted nothing.",
  },
  {
    q: "Arbitrators split 1-1-1 or never vote",
    a: "A 3-way tie resets for one re-vote round; a second tie or voting timeout triggers a 50/50 split callable by anyone.",
  },
  {
    q: "A wallet rejects direct AVAX transfers",
    a: "Funds are credited to pendingWithdrawals so the recipient can pull them safely anytime via Claim withdrawal.",
  },
];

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
  const [openDrawer, setOpenDrawer] = useState<Record<string, boolean>>({});
  const [settlePct, setSettlePct] = useState<Record<number, number>>({
    0: 50,
    1: 50,
    2: 50,
  });
  const [extendDate, setExtendDate] = useState<Record<number, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);

  useEffect(() => {
    const t = setInterval(
      () => setNowSec(Math.floor(Date.now() / 1000)),
      1000
    );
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

  function copyAddr(addr: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(addr);
      pushToast({ tone: "info", title: "Copied address", detail: shortAddr(addr) });
    }
  }

  function toggleDrawer(key: string) {
    setOpenDrawer((prev) => ({ ...prev, [key]: !prev[key] }));
  }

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
      pushToast({
        tone: "warning",
        title: "Text required",
        detail: `Enter ${label} details before submitting.`,
      });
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
      setOpenDrawer((p) => ({ ...p, [key]: false }));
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
      <div
        role="alert"
        className="border-2 border-[var(--red)] bg-[var(--danger-bg)] p-4 font-mono text-xs text-[var(--danger-text)]"
      >
        {error ?? "Escrow not found."}
      </div>
    );
  }

  const {
    escrow,
    terms,
    milestones,
    settlements,
    disputes,
    anchors,
    windows,
    contractBalance,
    proofs,
  } = bundle;
  const role = detectRole(
    account,
    escrow.client,
    escrow.freelancer,
    escrow.arbitrators
  );
  const actions = getAvailableActions({
    role,
    account,
    escrowStatus: escrow.status,
    createdAt: escrow.createdAt,
    acceptedAt: escrow.acceptedAt,
    mutualCancelProposer: escrow.mutualCancelProposer,
    milestones,
    settlements,
    disputes,
    arbitrators: escrow.arbitrators,
    windows,
    maxRevisions: terms.maxRevisions,
    nowSec,
    pendingWithdrawalWei: pendingWithdrawal,
    isWrongNetwork,
  });

  const escrowAuto = getEscrowNextAutoEvent({
    escrowStatus: escrow.status,
    createdAt: escrow.createdAt,
    acceptedAt: escrow.acceptedAt,
    acceptWindow: terms.acceptWindow,
    fundingWindow: terms.fundingWindow,
    nowSec,
  });

  const hasAnyDispute = milestones.some(
    (m, i) =>
      m.status === MILESTONE_STATUS.Disputed ||
      disputes[i].opener.toLowerCase() !== ZERO_ADDRESS
  );
  const mutualPending =
    escrow.mutualCancelProposer.toLowerCase() !== ZERO_ADDRESS;

  return (
    <div className="space-y-6">
      {/* Header Focal Card */}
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
              <span className="border-2 border-[var(--ink)] px-2 py-0.5 normal-case text-[var(--ink)]">
                {formatAssistantLabel(health)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <h1 className="font-display text-5xl leading-none text-[var(--ink)]">
                ESCROW{" "}
                <em className="not-italic text-[var(--gold-paper)]">
                  #{escrow.id.toString()}
                </em>
              </h1>
              <ExplorerButton
                kind="contract"
                value={CONTRACT_ADDRESS}
                label="View escrow contract on Explorer"
              />
            </div>

            <div className="neo-title-rule" aria-hidden="true" />

            {/* Parties listed once with Copy + ExplorerButton */}
            <div className="grid gap-1.5 pt-1 text-xs text-[var(--muted-on-paper)]">
              <div className="flex flex-wrap items-center gap-1.5">
                <strong className="font-mono uppercase text-[var(--ink)]">
                  Client:
                </strong>
                <Link
                  href={`/profile/${escrow.client}`}
                  className="font-mono text-[var(--ink)] underline hover:text-[var(--gold-paper)]"
                >
                  {shortAddr(escrow.client)}
                </Link>
                <button
                  type="button"
                  onClick={() => copyAddr(escrow.client)}
                  className="border border-[var(--ink)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ink)] hover:bg-[var(--ink)] hover:text-[var(--paper)]"
                >
                  Copy
                </button>
                <ExplorerButton
                  kind="address"
                  value={escrow.client}
                  variant="icon"
                  label="View client wallet on Explorer"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <strong className="font-mono uppercase text-[var(--ink)]">
                  Freelancer:
                </strong>
                <Link
                  href={`/profile/${escrow.freelancer}`}
                  className="font-mono text-[var(--ink)] underline hover:text-[var(--gold-paper)]"
                >
                  {shortAddr(escrow.freelancer)}
                </Link>
                <button
                  type="button"
                  onClick={() => copyAddr(escrow.freelancer)}
                  className="border border-[var(--ink)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ink)] hover:bg-[var(--ink)] hover:text-[var(--paper)]"
                >
                  Copy
                </button>
                <ExplorerButton
                  kind="address"
                  value={escrow.freelancer}
                  variant="icon"
                  label="View freelancer wallet on Explorer"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                <strong className="uppercase text-[var(--ink)]">
                  Arbitrators (2-of-3):
                </strong>
                {escrow.arbitrators.map((arb, idx) => (
                  <span
                    key={arb}
                    className="inline-flex items-center gap-1 border border-[var(--ink)]/30 bg-[var(--paper-stone)] px-1.5 py-0.5 text-[var(--ink)]"
                  >
                    <span>
                      #{idx + 1} {shortAddr(arb)}
                    </span>
                    <ExplorerButton
                      kind="address"
                      value={arb}
                      variant="icon"
                      label={`View arbitrator ${idx + 1} on Explorer`}
                    />
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Escrow Totals & Snapshotted Fee Box */}
          <div className="min-w-[240px] border-2 border-[var(--ink)] bg-[var(--ink)] p-4 text-right text-xs text-[var(--paper)] shadow-[5px_5px_0_#e5a91a]">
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
              Paid:{" "}
              <span className="text-[var(--paper)]">
                {formatAvax(escrow.paidToFreelancer)}
              </span>{" "}
              · Vault:{" "}
              <span className="text-[var(--paper)]">
                {formatAvax(contractBalance)}
              </span>
            </p>
            <p className="mt-1 font-mono text-[10px] text-[var(--muted-on-dark)]">
              Fees: {formatBpsPercent(terms.platformFeeBps)} platform ·{" "}
              {formatBpsPercent(terms.arbitratorFeeBps)} dispute
            </p>
          </div>
        </div>

        {/* Next Automatic Escrow Event */}
        {escrowAuto && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-2 border-[var(--ink)] bg-[var(--paper-stone)] px-3.5 py-2 font-mono text-xs text-[var(--ink)]">
            <span>
              <strong>Next automatic event:</strong> {escrowAuto.label} (
              {countdownLabel(escrowAuto.targetTs, nowSec)})
            </span>
            {actions.canExpire && (
              <button
                type="button"
                disabled={busyKey === "expire"}
                onClick={() =>
                  void runTx("expire", () =>
                    sendContractTx({
                      functionName: "expireContract",
                      args: [escrow.id],
                      label: "Expire Contract",
                    }).then(() => {})
                  )
                }
                className="neo-btn-warning px-3 py-1.5 text-xs"
              >
                Expire this contract
              </button>
            )}
          </div>
        )}

        {/* Mutual Cancellation Notice */}
        {mutualPending && escrow.status === 3 && (
          <div className="mt-3 border-2 border-[var(--ink)] bg-[var(--warning)]/25 px-3.5 py-2 font-mono text-xs text-[var(--ink)]">
            Mutual cancellation requested by{" "}
            <strong>{shortAddr(escrow.mutualCancelProposer)}</strong>. Waiting for
            the other party to confirm.
          </div>
        )}

        {/* Escrow-Level Actions */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {actions.canAccept && (
            <button
              type="button"
              disabled={busyKey === "accept"}
              onClick={() =>
                void runTx("accept", () =>
                  sendContractTx({
                    functionName: "acceptContract",
                    args: [escrow.id],
                    label: "Accept Contract",
                  }).then(() => {})
                )
              }
              className="neo-btn-gold min-h-10 px-4 py-2 text-xs"
            >
              Accept contract &amp; arbitrators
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
                    label: `Lock ${formatAvax(escrow.totalAmount)}`,
                  }).then(() => {})
                )
              }
              className="neo-btn-verified min-h-10 px-4 py-2 text-xs"
            >
              Lock {formatAvax(escrow.totalAmount)}
            </button>
          )}
          {actions.canCancel && (
            <button
              type="button"
              disabled={busyKey === "cancel"}
              onClick={() =>
                void runTx("cancel", () =>
                  sendContractTx({
                    functionName: "cancelContract",
                    args: [escrow.id],
                    label: "Cancel Contract",
                  }).then(() => {})
                )
              }
              className="neo-btn-ink min-h-10 px-4 py-2 text-xs"
            >
              Cancel contract
            </button>
          )}
          {actions.canRequestMutualCancel && (
            <button
              type="button"
              disabled={busyKey === "mreq"}
              onClick={() =>
                void runTx("mreq", () =>
                  sendContractTx({
                    functionName: "requestMutualCancel",
                    args: [escrow.id],
                    label: "Request Mutual Cancel",
                  }).then(() => {})
                )
              }
              className="neo-btn-ink min-h-10 px-3.5 py-2 text-xs"
            >
              Request mutual cancel
            </button>
          )}
          {actions.canConfirmMutualCancel && (
            <button
              type="button"
              disabled={busyKey === "mconf"}
              onClick={() =>
                void runTx("mconf", () =>
                  sendContractTx({
                    functionName: "confirmMutualCancel",
                    args: [escrow.id],
                    label: "Confirm Mutual Cancel",
                  }).then(() => {})
                )
              }
              className="neo-btn-warning min-h-10 px-3.5 py-2 text-xs"
            >
              Confirm mutual cancel &amp; refund
            </button>
          )}
          {actions.canResign && (
            <button
              type="button"
              disabled={busyKey === "resign"}
              onClick={() =>
                void runTx("resign", () =>
                  sendContractTx({
                    functionName: "resign",
                    args: [escrow.id],
                    label: "Resign From Contract",
                  }).then(() => {})
                )
              }
              className="neo-btn-red min-h-10 px-3.5 py-2 text-xs"
            >
              Resign &amp; refund remaining
            </button>
          )}
          {actions.canClaimMissedDeadline && (
            <button
              type="button"
              disabled={busyKey === "missed"}
              onClick={() =>
                void runTx("missed", () =>
                  sendContractTx({
                    functionName: "claimMissedDeadline",
                    args: [escrow.id],
                    label: "Claim Missed-Deadline Refund",
                  }).then(() => {})
                )
              }
              className="neo-btn-warning min-h-10 px-4 py-2 text-xs"
            >
              Claim missed-deadline refund
            </button>
          )}
          {actions.canWithdraw && (
            <button
              type="button"
              disabled={busyKey === "withdraw"}
              onClick={() =>
                void runTx("withdraw", () =>
                  sendContractTx({
                    functionName: "withdraw",
                    args: [],
                    label: `Withdraw ${formatAvax(pendingWithdrawal)}`,
                  }).then(() => {})
                )
              }
              className="neo-btn-gold min-h-10 px-4 py-2 text-xs"
            >
              Claim pending withdrawal ({formatAvax(pendingWithdrawal)})
            </button>
          )}
        </div>
      </section>

      {/* Single Page-Level Advisory Banner when any milestone is disputed */}
      {hasAnyDispute && (
        <div
          role="note"
          className="border-2 border-[var(--gold)] bg-[var(--ink-surface)] px-4 py-2.5 font-mono text-xs text-[var(--paper)]"
        >
          <strong className="text-[var(--gold)]">◆ ADVISORY ONLY.</strong>{" "}
          Human arbitrators decide. The AI assistant summarizes verified records
          and never votes or moves funds.
        </div>
      )}

      {/* Contract Specification Fingerprint */}
      <TamperPanel
        title="Contract Specification"
        escrowId={escrow.id}
        kind={RecordKind.Spec}
        index={0}
        cid={escrow.specCid}
        anchoredRootOnChain={anchors.spec.root}
        anchoredAt={anchors.spec.timestamp}
        contractAddress={CONTRACT_ADDRESS}
      />

      {/* 3-Milestone Timeline */}
      <section className="space-y-5">
        <div>
          <p className="neo-eyebrow">◆ MILESTONES</p>
          <h2 className="font-display mt-1 text-3xl leading-none text-[var(--paper)]">
            Milestone Timeline
          </h2>
        </div>

        {milestones.map((m, i) => {
          const act = actions.milestoneActions[i];
          const d = disputes[i];
          const settle = settlements[i];
          const nextAuto = getMilestoneNextAutoEvent({
            escrowStatus: escrow.status,
            milestone: m,
            dispute: d,
            windows,
            nowSec,
          });
          const releaseFee = previewReleaseFees(m.amount, terms.platformFeeBps);
          const sliderPct = settlePct[i] ?? 50;
          const sliderPreview = previewSettlementFees(
            m.amount,
            sliderPct * 100,
            terms.platformFeeBps
          );

          const delivKey = `deliv-${i}`;
          const resubKey = `resub-${i}`;
          const revKey = `rev-${i}`;
          const disputeKey = `dispute-${i}`;
          const settleKey = `settle-${i}`;
          const extKey = `ext-${i}`;
          const evKey = `ev-${i}`;
          const isDisputeVisible =
            m.status === MILESTONE_STATUS.Disputed ||
            d.opener.toLowerCase() !== ZERO_ADDRESS;

          return (
            <div key={i} className="neo-ink-card space-y-4 p-5">
              {/* Milestone Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-ink)] pb-3">
                <div>
                  <h3 className="font-display text-2xl leading-none text-[var(--paper)]">
                    <span className="text-[var(--gold)]">0{i + 1} ◆</span>{" "}
                    Milestone #{i + 1} — {formatAvax(m.amount)}{" "}
                    <span className="font-mono text-xs text-[var(--muted-on-dark)]">
                      ({formatApproxUsd(m.amount)})
                    </span>
                  </h3>
                  <p className="mt-1 font-mono text-xs text-[var(--muted-on-dark)]">
                    Deadline: {new Date(m.deadline * 1000).toLocaleString()}
                    {m.revisionCount > 0 && (
                      <>
                        {" · "}Fixes used: {m.revisionCount}/{terms.maxRevisions}
                      </>
                    )}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {m.payoutTxHash && (
                    <ExplorerButton
                      kind="tx"
                      value={m.payoutTxHash}
                      label="Payout tx"
                    />
                  )}
                  <span className="border-2 border-[var(--paper)] bg-[var(--ink)] px-3 py-1 font-mono text-xs font-bold uppercase text-[var(--paper)]">
                    {MILESTONE_STATUS_LABELS[m.status]}
                  </span>
                </div>
              </div>

              {/* Next Automatic Event & Permissionless Trigger */}
              {nextAuto && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-l-4 border-[var(--gold)] bg-[var(--ink)] px-3 py-2 font-mono text-xs text-[var(--muted-on-dark)]">
                  <span>
                    <strong className="text-[var(--paper)]">
                      Next automatic event:
                    </strong>{" "}
                    {nextAuto.label} —{" "}
                    <strong className="text-[var(--gold)]">
                      {countdownLabel(nextAuto.targetTs, nowSec)}
                    </strong>
                  </span>
                  {act.canReleaseReviewTimeout && (
                    <button
                      type="button"
                      disabled={busyKey === `timeout-${i}`}
                      onClick={() =>
                        void runTx(`timeout-${i}`, () =>
                          sendContractTx({
                            functionName: "releaseAfterReviewTimeout",
                            args: [escrow.id, i],
                            label: `Release Payment M${i + 1}`,
                          }).then(() => {})
                        )
                      }
                      className="neo-btn-verified px-3 py-1.5 text-xs"
                    >
                      {role === "freelancer"
                        ? "Claim payment"
                        : "Release payment now"}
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
                            label: `Finish Dispute 50/50 M${i + 1}`,
                          }).then(() => {})
                        )
                      }
                      className="neo-btn-paper px-3 py-1.5 text-xs"
                    >
                      Finish dispute with 50/50 split
                    </button>
                  )}
                </div>
              )}

              {/* Active Settlement Proposal Banner */}
              {settle?.active && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-[var(--gold)] bg-[var(--ink)] p-3 font-mono text-xs">
                  <div className="text-[var(--paper)]">
                    <p className="font-bold text-[var(--gold)]">
                      ◆ Split Settlement Proposed ({(settle.freelancerBps / 100).toFixed(0)}% Freelancer /{" "}
                      {(100 - settle.freelancerBps / 100).toFixed(0)}% Client)
                    </p>
                    <p className="mt-0.5 text-[var(--muted-on-dark)]">
                      Proposed by {shortAddr(settle.proposer)} · 0% arbitration
                      fee · {formatBpsPercent(terms.platformFeeBps)} platform fee
                      on freelancer share.
                    </p>
                  </div>
                  {act.canAcceptSettlement && (
                    <button
                      type="button"
                      disabled={busyKey === `accept-s-${i}`}
                      onClick={() =>
                        void runTx(`accept-s-${i}`, () =>
                          sendContractTx({
                            functionName: "acceptSettlement",
                            args: [escrow.id, i, settle.freelancerBps],
                            label: `Accept Settlement M${i + 1}`,
                          }).then(() => {})
                        )
                      }
                      className="neo-btn-verified min-h-10 px-4 py-2 text-xs"
                    >
                      Accept settlement
                    </button>
                  )}
                </div>
              )}

              {/* Plain-Word Action Buttons Row */}
              <div className="flex flex-wrap items-center gap-2">
                {act.canApprove && (
                  <button
                    type="button"
                    disabled={busyKey === `app-${i}`}
                    onClick={() =>
                      void runTx(`app-${i}`, () =>
                        sendContractTx({
                          functionName: "approveMilestone",
                          args: [escrow.id, i],
                          label: `Release Milestone ${i + 1}`,
                        }).then(() => {})
                      )
                    }
                    className="neo-btn-verified min-h-10 px-4 py-2 text-xs"
                  >
                    I&apos;m satisfied: release payment
                  </button>
                )}

                {act.canRequestRevision && (
                  <button
                    type="button"
                    onClick={() => toggleDrawer(revKey)}
                    className="neo-btn-gold min-h-10 px-4 py-2 text-xs"
                  >
                    Request a fix ({terms.maxRevisions - m.revisionCount} left)
                  </button>
                )}

                {act.canOpenDispute && (
                  <button
                    type="button"
                    onClick={() => toggleDrawer(disputeKey)}
                    className="neo-btn-red min-h-10 px-4 py-2 text-xs"
                  >
                    Open a dispute
                  </button>
                )}

                {act.canProposeSettlement && (
                  <button
                    type="button"
                    onClick={() => toggleDrawer(settleKey)}
                    className="neo-btn-ink min-h-10 px-3.5 py-2 text-xs"
                  >
                    Propose a split
                  </button>
                )}

                {act.canExtendDeadline && (
                  <button
                    type="button"
                    onClick={() => toggleDrawer(extKey)}
                    className="neo-btn-ink min-h-10 px-3.5 py-2 text-xs"
                  >
                    Extend deadline
                  </button>
                )}
              </div>

              {act.canApprove && (
                <p className="font-mono text-[11px] text-[var(--muted-on-dark)]">
                  Payout preview: Freelancer receives{" "}
                  <strong className="text-[var(--paper)]">
                    {formatAvax(releaseFee.freelancerNet)}
                  </strong>{" "}
                  · Platform fee ({formatBpsPercent(terms.platformFeeBps)}):{" "}
                  {formatAvax(releaseFee.platformFee)}.
                </p>
              )}

              {/* Freelancer Submit Work */}
              {act.canSubmit && (
                <div className="space-y-2 border-2 border-[var(--border-bright)] bg-[var(--ink)] p-3.5">
                  <label
                    htmlFor={`deliv-txt-${i}`}
                    className="block font-mono text-xs font-bold uppercase text-[var(--paper)]"
                  >
                    Submit work for Milestone #{i + 1}
                  </label>
                  <textarea
                    id={`deliv-txt-${i}`}
                    rows={4}
                    value={draftText[delivKey] || ""}
                    onChange={(e) =>
                      setDraftText((p) => ({ ...p, [delivKey]: e.target.value }))
                    }
                    placeholder="Paste proof of delivery, commit links, and test notes..."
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
                    Submit work
                  </button>
                </div>
              )}

              {/* Freelancer Resubmit After Fix Request */}
              {act.canResubmit && (
                <div className="space-y-2 border-2 border-[var(--gold)] bg-[var(--ink)] p-3.5">
                  <label
                    htmlFor={`resub-txt-${i}`}
                    className="block font-mono text-xs font-bold uppercase text-[var(--gold)]"
                  >
                    Resubmit fixed work (Fix #{m.revisionCount} of{" "}
                    {terms.maxRevisions})
                  </label>
                  <textarea
                    id={`resub-txt-${i}`}
                    rows={4}
                    value={draftText[resubKey] || ""}
                    onChange={(e) =>
                      setDraftText((p) => ({ ...p, [resubKey]: e.target.value }))
                    }
                    placeholder="Describe fixes made and link updated deliverable..."
                    className="neo-input w-full p-2.5 font-mono text-xs"
                  />
                  <button
                    type="button"
                    disabled={busyKey === resubKey}
                    onClick={() =>
                      void handleTextSubmit(
                        resubKey,
                        `Resubmit Milestone ${i + 1}`,
                        "submitMilestone",
                        (cid, root) => [escrow.id, i, cid, root]
                      )
                    }
                    className="neo-btn-gold min-h-10 px-4 py-2 text-xs"
                  >
                    Resubmit
                  </button>
                </div>
              )}

              {/* Client Request a Fix Drawer */}
              {act.canRequestRevision && openDrawer[revKey] && (
                <div className="space-y-2 border-2 border-[var(--gold)] bg-[var(--ink)] p-3.5">
                  <label
                    htmlFor={`rev-txt-${i}`}
                    className="block font-mono text-xs font-bold uppercase text-[var(--gold)]"
                  >
                    Request a fix (free — no dispute fee)
                  </label>
                  <textarea
                    id={`rev-txt-${i}`}
                    rows={3}
                    value={draftText[revKey] || ""}
                    onChange={(e) =>
                      setDraftText((p) => ({ ...p, [revKey]: e.target.value }))
                    }
                    placeholder="List the exact fixes needed against the contract spec..."
                    className="neo-input w-full p-2.5 font-mono text-xs"
                  />
                  <button
                    type="button"
                    disabled={busyKey === revKey}
                    onClick={() =>
                      void handleTextSubmit(
                        revKey,
                        `Request Fix M${i + 1}`,
                        "requestRevision",
                        (cid, root) => [escrow.id, i, cid, root]
                      )
                    }
                    className="neo-btn-gold min-h-10 px-4 py-2 text-xs"
                  >
                    Send fix request
                  </button>
                </div>
              )}

              {/* Extend Deadline Drawer */}
              {act.canExtendDeadline && openDrawer[extKey] && (
                <div className="flex flex-wrap items-end gap-3 border-2 border-[var(--border-bright)] bg-[var(--ink)] p-3.5">
                  <div>
                    <label
                      htmlFor={`ext-dt-${i}`}
                      className="block font-mono text-[11px] uppercase text-[var(--muted-on-dark)]"
                    >
                      New later deadline
                    </label>
                    <input
                      id={`ext-dt-${i}`}
                      type="datetime-local"
                      value={extendDate[i] || ""}
                      onChange={(e) =>
                        setExtendDate((p) => ({ ...p, [i]: e.target.value }))
                      }
                      className="neo-input mt-1 min-h-10 px-2.5 py-1.5 text-sm"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={busyKey === extKey || !extendDate[i]}
                    onClick={() => {
                      const ts = BigInt(
                        Math.floor(Date.parse(extendDate[i]) / 1000)
                      );
                      void runTx(extKey, () =>
                        sendContractTx({
                          functionName: "extendDeadline",
                          args: [escrow.id, i, ts],
                          label: `Extend Milestone ${i + 1} Deadline`,
                        }).then(() => {
                          setOpenDrawer((p) => ({ ...p, [extKey]: false }));
                        })
                      );
                    }}
                    className="neo-btn-paper min-h-10 px-4 py-2 text-xs disabled:opacity-50"
                  >
                    Save new deadline
                  </button>
                </div>
              )}

              {/* Propose Compromise Settlement Drawer */}
              {act.canProposeSettlement && openDrawer[settleKey] && (
                <div className="space-y-3 border-2 border-[var(--gold)] bg-[var(--ink)] p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
                    <label
                      htmlFor={`settle-slider-${i}`}
                      className="font-bold uppercase text-[var(--gold)]"
                    >
                      Split Settlement: {sliderPct}% Freelancer /{" "}
                      {100 - sliderPct}% Client
                    </label>
                    <span className="text-[var(--muted-on-dark)]">
                      0% arbitration fee
                    </span>
                  </div>
                  <input
                    id={`settle-slider-${i}`}
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={sliderPct}
                    onChange={(e) =>
                      setSettlePct((p) => ({ ...p, [i]: Number(e.target.value) }))
                    }
                    className="w-full accent-[var(--gold)]"
                  />
                  <p className="font-mono text-[11px] text-[var(--muted-on-dark)]">
                    Freelancer net:{" "}
                    <strong className="text-[var(--paper)]">
                      {formatAvax(sliderPreview.freelancerNet)}
                    </strong>{" "}
                    · Client refund:{" "}
                    <strong className="text-[var(--paper)]">
                      {formatAvax(sliderPreview.clientRefund)}
                    </strong>{" "}
                    · Platform fee ({formatBpsPercent(terms.platformFeeBps)}):{" "}
                    {formatAvax(sliderPreview.platformFee)}
                  </p>
                  <button
                    type="button"
                    disabled={busyKey === settleKey}
                    onClick={() =>
                      void runTx(settleKey, () =>
                        sendContractTx({
                          functionName: "proposeSettlement",
                          args: [escrow.id, i, sliderPct * 100],
                          label: `Propose ${sliderPct}% Split M${i + 1}`,
                        }).then(() => {
                          setOpenDrawer((p) => ({ ...p, [settleKey]: false }));
                        })
                      )
                    }
                    className="neo-btn-gold min-h-10 px-4 py-2 text-xs"
                  >
                    Send settlement proposal
                  </button>
                </div>
              )}

              {/* Open Dispute Drawer */}
              {act.canOpenDispute && openDrawer[disputeKey] && (
                <div className="space-y-2 border-2 border-[var(--red)] bg-[var(--danger-bg)] p-3.5">
                  <label
                    htmlFor={`disp-txt-${i}`}
                    className="block font-mono text-xs font-bold uppercase text-white"
                  >
                    Open a dispute &amp; submit your evidence
                  </label>
                  <p className="font-mono text-[11px] text-[var(--danger-text)]">
                    If ruled by arbitrators, a{" "}
                    {formatBpsPercent(terms.arbitratorFeeBps)} arbitration fee
                    applies (avoidable via a split settlement).
                  </p>
                  <textarea
                    id={`disp-txt-${i}`}
                    rows={3}
                    value={draftText[disputeKey] || ""}
                    onChange={(e) =>
                      setDraftText((p) => ({
                        ...p,
                        [disputeKey]: e.target.value,
                      }))
                    }
                    placeholder="Explain what is missing or disputed and cite specific lines..."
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
                    Confirm &amp; open dispute
                  </button>
                </div>
              )}

              {/* Latest Deliverable Fingerprint */}
              {m.status >= MILESTONE_STATUS.Submitted && (
                <TamperPanel
                  title={
                    m.status === MILESTONE_STATUS.RevisionRequested
                      ? `Milestone #${i + 1} Delivery (Rev #${Math.max(0, m.revisionCount - 1)})`
                      : m.revisionCount > 0
                      ? `Milestone #${i + 1} Delivery (Fix #${m.revisionCount})`
                      : `Milestone #${i + 1} Delivery`
                  }
                  escrowId={escrow.id}
                  kind={RecordKind.Delivery}
                  index={deliveryRecordIndex(
                    i,
                    m.status === MILESTONE_STATUS.RevisionRequested
                      ? Math.max(0, m.revisionCount - 1)
                      : m.revisionCount
                  )}
                  cid={m.deliverableCid}
                  anchoredRootOnChain={anchors.deliveries[i].root}
                  anchoredAt={anchors.deliveries[i].timestamp}
                  contractAddress={CONTRACT_ADDRESS}
                />
              )}

              {/* Latest Fix Request Fingerprint */}
              {m.revisionCount > 0 && (
                <TamperPanel
                  title={`Milestone #${i + 1} Fix Request #${m.revisionCount}`}
                  escrowId={escrow.id}
                  kind={RecordKind.RevisionRequest}
                  index={deliveryRecordIndex(i, m.revisionCount)}
                  cid={m.revisionReasonCid}
                  anchoredRootOnChain={anchors.revisionRequests[i].root}
                  anchoredAt={anchors.revisionRequests[i].timestamp}
                  contractAddress={CONTRACT_ADDRESS}
                />
              )}

              {/* Dispute Section */}
              {isDisputeVisible && (
                <div className="space-y-4 border-t-2 border-[var(--red)] pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-[var(--muted-on-dark)]">
                    <span className="inline-flex items-center gap-1.5">
                      Dispute opened by{" "}
                      <code className="text-[var(--paper)]">
                        {shortAddr(d.opener)}
                      </code>
                      <ExplorerButton
                        kind="address"
                        value={d.opener}
                        variant="icon"
                        label="View dispute opener on Explorer"
                      />
                    </span>
                    <span>
                      Evidence deadline:{" "}
                      {new Date(d.evidenceDeadline * 1000).toLocaleString()} (
                      {countdownLabel(d.evidenceDeadline, nowSec)})
                    </span>
                  </div>

                  {act.canSubmitEvidence && (
                    <div className="space-y-2 border-2 border-[var(--border-bright)] bg-[var(--ink)] p-3.5">
                      <label
                        htmlFor={`ev-txt-${i}`}
                        className="block font-mono text-xs font-bold uppercase text-[var(--paper)]"
                      >
                        Submit your evidence ({role})
                      </label>
                      <textarea
                        id={`ev-txt-${i}`}
                        rows={3}
                        value={draftText[evKey] || ""}
                        onChange={(e) =>
                          setDraftText((p) => ({ ...p, [evKey]: e.target.value }))
                        }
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
                        Submit evidence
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
                      contractAddress={CONTRACT_ADDRESS}
                    />
                    <TamperPanel
                      title={`Freelancer Evidence (M${i + 1})`}
                      escrowId={escrow.id}
                      kind={RecordKind.EvidenceFreelancer}
                      index={i}
                      cid={d.evidenceFreelancerCid}
                      anchoredRootOnChain={anchors.evidenceFreelancer[i].root}
                      anchoredAt={anchors.evidenceFreelancer[i].timestamp}
                      contractAddress={CONTRACT_ADDRESS}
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
                    briefTxHash={d.briefTxHash}
                    actionLogTxHash={d.actionLogTxHash}
                    contractAddress={CONTRACT_ADDRESS}
                    canRequestAnalysis={act.canRequestAIAnalysis}
                    hideAdvisoryBanner={true}
                    onAnalyzed={refresh}
                  />

                  <div className="grid gap-3 md:grid-cols-2">
                    <TamperPanel
                      title={`AI Evidence Brief (M${i + 1})`}
                      escrowId={escrow.id}
                      kind={RecordKind.AIBrief}
                      index={i}
                      cid={d.briefCid}
                      anchoredRootOnChain={anchors.aiBriefs[i].root}
                      anchoredAt={anchors.aiBriefs[i].timestamp}
                      contractAddress={CONTRACT_ADDRESS}
                      anchorTxHash={d.briefTxHash}
                    />
                    <TamperPanel
                      title={`AI Action Log (M${i + 1})`}
                      escrowId={escrow.id}
                      kind={RecordKind.AIActionLog}
                      index={i}
                      cid={null}
                      anchoredRootOnChain={anchors.aiActionLogs[i].root}
                      anchoredAt={anchors.aiActionLogs[i].timestamp}
                      contractAddress={CONTRACT_ADDRESS}
                      anchorTxHash={d.actionLogTxHash}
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
                    arbitratorFeeBps={terms.arbitratorFeeBps}
                    platformFeeBps={terms.platformFeeBps}
                    resolvedTxHash={d.resolvedTxHash}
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

      {/* Single Transaction Timeline */}
      <ProofList proofs={proofs} />

      {/* Collapsed "What happens if..." Reference Accordion */}
      <details className="neo-ink-card p-5">
        <summary className="cursor-pointer font-display text-2xl text-[var(--paper)] hover:text-[var(--gold)]">
          What happens if... (Rules &amp; Protections)
        </summary>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {WHAT_HAPPENS_IF.map((item) => (
            <div
              key={item.q}
              className="border border-[var(--border-ink)] bg-[var(--ink)] p-3 text-xs"
            >
              <p className="font-mono font-bold text-[var(--gold)]">{item.q}</p>
              <p className="mt-1 leading-relaxed text-[var(--muted-on-dark)]">
                {item.a}
              </p>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

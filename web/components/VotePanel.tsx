"use client";

import React, { useState } from "react";
import { OUTCOME_LABELS } from "@/lib/validation";
import { shortAddr } from "@/lib/config";

interface VotePanelProps {
  escrowId: bigint;
  milestoneIndex: number;
  arbitrators: string[];
  account?: string;
  round: number;
  votes: number[];
  votingOpensAt: number;
  votingDeadline: number;
  outcomeExecuted: boolean;
  finalOutcome: number;
  canVote: boolean;
  onVote: (outcome: 1 | 2 | 3) => Promise<void>;
}

export function VotePanel({
  milestoneIndex,
  arbitrators,
  account,
  round,
  votes,
  votingOpensAt,
  votingDeadline,
  outcomeExecuted,
  finalOutcome,
  canVote,
  onVote,
}: VotePanelProps) {
  const [submitting, setSubmitting] = useState(false);
  const nowSec = Math.floor(Date.now() / 1000);
  const myIdx = account
    ? arbitrators.findIndex((a) => a.toLowerCase() === account.toLowerCase())
    : -1;
  const myVote = myIdx >= 0 ? votes[myIdx] : 0;
  const votesCast = votes.filter((v) => v !== 0).length;

  async function cast(outcome: 1 | 2 | 3) {
    setSubmitting(true);
    try {
      await onVote(outcome);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="neo-ink-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="neo-eyebrow">◆ 2-OF-3 HUMAN TRIBUNAL // BINDING</p>
          <h3 className="font-display mt-1 text-2xl leading-none text-[var(--paper)]">
            Human Arbitration Panel — Milestone #{milestoneIndex + 1}
          </h3>
        </div>
        <span className="border-2 border-[var(--paper)] bg-[var(--ink)] px-2.5 py-1 font-mono text-xs font-bold uppercase text-[var(--paper)]">
          {votesCast}/3 VOTES · ROUND {round || 1} OF 2
        </span>
      </div>

      <p className="mt-2 text-xs text-[var(--muted-on-dark)]">
        2-of-3 matching votes settle immediately. If all 3 arbitrators vote differently in Round 1,
        votes clear for one re-vote round; a second 3-way split or missed deadline splits 50/50.
      </p>

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        {arbitrators.map((arb, idx) => {
          const v = votes[idx] ?? 0;
          const voted = v !== 0;
          return (
            <div
              key={arb}
              className={`border-2 p-3 text-xs ${
                voted
                  ? "border-[var(--verified)] bg-[var(--verified-bg)]"
                  : "border-[var(--border-bright)] bg-[var(--ink)]"
              }`}
            >
              <p className="font-mono text-[11px] text-[var(--muted-on-dark)]">
                <span className="text-[var(--gold)]">0{idx + 1} ◆</span> {shortAddr(arb)}
                {idx === myIdx ? " (YOU)" : ""}
              </p>
              <p className="font-display mt-1.5 text-xl leading-none text-[var(--paper)]">
                {OUTCOME_LABELS[v]}
              </p>
            </div>
          );
        })}
      </div>

      <div className="mt-3 font-mono text-[11px] text-[var(--muted-on-dark)]">
        Opens: {new Date(votingOpensAt * 1000).toLocaleString()} · Deadline:{" "}
        {new Date(votingDeadline * 1000).toLocaleString()} (
        <span className="text-[var(--paper)]">
          {nowSec < votingOpensAt
            ? "not open yet"
            : nowSec <= votingDeadline
            ? "open now"
            : "deadline passed"}
        </span>
        )
      </div>

      {outcomeExecuted ? (
        <p className="mt-3 border-l-4 border-[var(--verified)] bg-[var(--verified-bg)] p-2.5 font-mono text-xs font-bold uppercase text-[var(--verified-text)]">
          ✓ RULING EXECUTED: {OUTCOME_LABELS[finalOutcome]}
        </p>
      ) : myIdx >= 0 ? (
        <div className="mt-3">
          {myVote !== 0 ? (
            <p className="font-mono text-xs text-[var(--paper)]">
              You voted <strong>{OUTCOME_LABELS[myVote]}</strong> in Round {round}.
            </p>
          ) : canVote ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void cast(1)}
                className="neo-btn-verified min-h-10 px-3.5 py-2 text-xs disabled:opacity-60"
              >
                Vote Release (100% Freelancer)
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void cast(2)}
                className="neo-btn-red min-h-10 px-3.5 py-2 text-xs disabled:opacity-60"
              >
                Vote Refund (100% Client)
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void cast(3)}
                className="neo-btn-warning min-h-10 px-3.5 py-2 text-xs disabled:opacity-60"
              >
                Vote Split (50/50)
              </button>
            </div>
          ) : (
            <p className="font-mono text-xs text-[var(--muted-on-dark)]">
              Voting is currently closed (check voting window or network).
            </p>
          )}
        </div>
      ) : null}
    </section>
  );
}

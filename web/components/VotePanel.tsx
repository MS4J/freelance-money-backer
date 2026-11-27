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

  async function cast(outcome: 1 | 2 | 3) {
    setSubmitting(true);
    try {
      await onVote(outcome);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-bold text-slate-900">
          Human Arbitration Panel (Milestone #{milestoneIndex + 1})
        </h3>
        <span className="rounded bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-800">
          Round {round || 1} of 2
        </span>
      </div>

      <p className="mt-1 text-xs text-slate-600">
        2-of-3 matching votes settle immediately. If all 3 arbitrators vote differently in Round 1,
        votes clear for one re-vote round; a second 3-way split or missed deadline splits 50/50.
      </p>

      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        {arbitrators.map((arb, idx) => (
          <div key={arb} className="rounded-md border border-slate-200 p-2.5 text-xs">
            <p className="font-mono text-slate-700">
              Arbitrator {idx + 1}: {shortAddr(arb)}
              {idx === myIdx ? " (You)" : ""}
            </p>
            <p className="mt-1 font-semibold text-slate-900">
              Vote: {OUTCOME_LABELS[votes[idx] ?? 0]}
            </p>
          </div>
        ))}
      </div>

      <div className="mt-3 text-xs text-slate-600">
        Voting opens: {new Date(votingOpensAt * 1000).toLocaleString()} · Voting deadline:{" "}
        {new Date(votingDeadline * 1000).toLocaleString()} (
        {nowSec < votingOpensAt
          ? "not open yet"
          : nowSec <= votingDeadline
          ? "open now"
          : "deadline passed"}
        )
      </div>

      {outcomeExecuted ? (
        <p className="mt-3 rounded-md bg-emerald-50 p-2.5 text-xs font-semibold text-emerald-900">
          Ruling executed: {OUTCOME_LABELS[finalOutcome]}
        </p>
      ) : myIdx >= 0 ? (
        <div className="mt-3">
          {myVote !== 0 ? (
            <p className="text-xs font-medium text-slate-700">
              You voted <strong>{OUTCOME_LABELS[myVote]}</strong> in Round {round}.
            </p>
          ) : canVote ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void cast(1)}
                className="min-h-10 rounded-md bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                Vote Release (100% Freelancer)
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void cast(2)}
                className="min-h-10 rounded-md bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                Vote Refund (100% Client)
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void cast(3)}
                className="min-h-10 rounded-md bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
              >
                Vote Split (50/50)
              </button>
            </div>
          ) : (
            <p className="text-xs text-slate-600">
              Voting is currently closed (check voting window or network).
            </p>
          )}
        </div>
      ) : null}
    </section>
  );
}

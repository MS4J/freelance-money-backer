"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { getArbitratorEscrows, type EscrowBundle } from "@/lib/chain";
import { CONTRACT_ADDRESS, formatAvax, shortAddr } from "@/lib/config";
import {
  MILESTONE_STATUS,
  MILESTONE_STATUS_LABELS,
  OUTCOME_LABELS,
} from "@/lib/validation";
import { useWallet } from "@/components/WalletProvider";

export default function ArbitrateInboxPage() {
  const { account, connect } = useWallet();
  const [bundles, setBundles] = useState<EscrowBundle[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!account || !CONTRACT_ADDRESS) {
      setBundles([]);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    getArbitratorEscrows(account)
      .then((res) => {
        if (active) setBundles(res.reverse());
      })
      .catch((err) => {
        if (active)
          setError(
            err instanceof Error ? err.message : "Failed to load inbox."
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [account]);

  const disputeRows = bundles.flatMap((b) =>
    b.milestones
      .map((m, i) => ({ bundle: b, m, d: b.disputes[i], i }))
      .filter((x) => x.m.status === MILESTONE_STATUS.Disputed || x.d.outcomeExecuted)
  );

  return (
    <div className="space-y-6">
      <div>
        <p className="neo-eyebrow">04 ◆ 2-OF-3 ARBITRATION DOCKET</p>
        <h1 className="font-display mt-2 text-5xl leading-none text-[var(--paper)]">
          ARBITRATOR <em className="not-italic text-[var(--gold)]">INBOX</em>
        </h1>
        <div className="neo-title-rule mt-3" aria-hidden="true" />
      </div>

      {!account && (
        <div className="neo-ink-card flex flex-wrap items-center justify-between gap-3 p-5 text-sm text-[var(--muted-on-dark)]">
          <span>Connect an arbitrator wallet to view assigned disputes.</span>
          <button
            type="button"
            onClick={() => connect()}
            className="neo-btn-gold px-4 py-2 text-xs"
          >
            Connect MetaMask
          </button>
        </div>
      )}

      {loading && (
        <p className="font-mono text-xs uppercase text-[var(--muted-on-dark)]">
          Scanning assigned disputes on Avalanche Fuji...
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="border-2 border-[var(--red)] bg-[var(--danger-bg)] p-3 font-mono text-xs text-[var(--danger-text)]"
        >
          {error}
        </p>
      )}

      {account && !loading && disputeRows.length === 0 && !error && (
        <div className="neo-ink-card flex flex-wrap items-center justify-between gap-3 p-5 text-sm text-[var(--muted-on-dark)]">
          <span>
            No disputes assigned to{" "}
            <code className="font-mono text-[var(--paper)]">
              {shortAddr(account)}
            </code>
            .
          </span>
          <Link href="/escrows" className="neo-btn-paper px-4 py-2 text-xs">
            Browse Escrows ↗
          </Link>
        </div>
      )}

      <div className="space-y-3">
        {disputeRows.map(({ bundle, m, d, i }) => {
          const myIdx = account
            ? bundle.escrow.arbitrators.findIndex(
                (a) => a.toLowerCase() === account.toLowerCase()
              )
            : -1;
          const myVote = myIdx >= 0 ? d.votes[myIdx] : 0;
          return (
            <Link
              key={`${bundle.escrow.id.toString()}-${i}`}
              href={`/escrow/${bundle.escrow.id.toString()}`}
              className="neo-ink-card block p-4 transition-transform hover:translate-x-1 hover:border-[var(--gold)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-display text-2xl leading-none text-[var(--paper)]">
                  Escrow #{bundle.escrow.id.toString()} · Milestone #{i + 1} (
                  {formatAvax(m.amount)})
                </p>
                <span className="border-2 border-[var(--paper)] bg-[var(--ink)] px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase text-[var(--paper)]">
                  {MILESTONE_STATUS_LABELS[m.status]} · ROUND {d.round}
                </span>
              </div>
              <div className="mt-2.5 flex flex-wrap gap-4 font-mono text-xs text-[var(--muted-on-dark)]">
                <span>
                  Your vote:{" "}
                  <strong className="text-[var(--paper)]">
                    {OUTCOME_LABELS[myVote]}
                  </strong>
                </span>
                <span>
                  Opens: {new Date(d.votingOpensAt * 1000).toLocaleString()}
                </span>
                <span>
                  Deadline: {new Date(d.votingDeadline * 1000).toLocaleString()}
                </span>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

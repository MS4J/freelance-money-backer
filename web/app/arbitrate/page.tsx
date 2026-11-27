"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { getArbitratorEscrows, type EscrowBundle } from "@/lib/chain";
import { CONTRACT_ADDRESS, formatAvax, shortAddr } from "@/lib/config";
import { MILESTONE_STATUS_LABELS, OUTCOME_LABELS } from "@/lib/validation";
import { useWallet } from "@/components/WalletProvider";

export default function ArbitrateInboxPage() {
  const { account } = useWallet();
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
        if (active) setError(err instanceof Error ? err.message : "Failed to load inbox.");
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
      .filter((x) => x.m.status === 3 || x.d.outcomeExecuted)
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Arbitrator Inbox</h1>
        <p className="text-sm text-slate-600">
          Disputes across escrows where your connected wallet is one of the 3 designated human arbitrators.
        </p>
      </div>

      {!account && (
        <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-700">
          Connect an arbitrator wallet with Core Wallet to see assigned disputes.
        </div>
      )}

      {loading && <p className="text-sm text-slate-600">Scanning EscrowCreated logs on Fuji...</p>}
      {error && (
        <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-900">
          {error}
        </p>
      )}

      {account && !loading && disputeRows.length === 0 && !error && (
        <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-700">
          No active or settled disputes assigned to {shortAddr(account)}.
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
              className="block rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-blue-400"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-base font-bold text-slate-900">
                  Escrow #{bundle.escrow.id.toString()} · Milestone #{i + 1} ({formatAvax(m.amount)})
                </p>
                <span className="rounded bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-800">
                  {MILESTONE_STATUS_LABELS[m.status]} · Round {d.round}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-600">
                <span>Your vote: <strong>{OUTCOME_LABELS[myVote]}</strong></span>
                <span>Voting opens: {new Date(d.votingOpensAt * 1000).toLocaleString()}</span>
                <span>Voting deadline: {new Date(d.votingDeadline * 1000).toLocaleString()}</span>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

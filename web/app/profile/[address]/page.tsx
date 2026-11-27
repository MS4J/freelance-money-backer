"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { isAddress, type Address } from "viem";
import {
  getEscrowSummary,
  getProfileStats,
  getUserEscrowIds,
  type EscrowView,
  type ProfileStatsView,
} from "@/lib/chain";
import { explorerAddressUrl, formatApproxUsd, formatAvax } from "@/lib/config";
import { ESCROW_STATUS_LABELS } from "@/lib/validation";

export default function ProfilePage() {
  const params = useParams<{ address: string }>();
  const addr = params.address || "";
  const [stats, setStats] = useState<ProfileStatsView | null>(null);
  const [escrows, setEscrows] = useState<EscrowView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAddress(addr)) {
      setError("Invalid wallet address.");
      setLoading(false);
      return;
    }
    let active = true;
    const valid = addr as Address;
    Promise.all([
      getProfileStats(valid),
      getUserEscrowIds(valid).then((ids) => Promise.all(ids.map((id) => getEscrowSummary(id)))),
    ])
      .then(([s, list]) => {
        if (!active) return;
        setStats(s);
        setEscrows(list.reverse());
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load profile.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [addr]);

  if (loading) return <p className="text-sm text-slate-600">Loading on-chain reputation...</p>;
  if (error || !stats) {
    return (
      <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900">
        {error ?? "Unavailable."}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h1 className="text-2xl font-bold text-slate-900">On-Chain Reputation Profile</h1>
        <p className="mt-1 font-mono text-xs text-slate-700 break-all">
          {addr}{" "}
          <a href={explorerAddressUrl(addr)} target="_blank" rel="noreferrer" className="ml-2 text-blue-700 underline">
            Explorer
          </a>
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-3 md:grid-cols-6">
          {[
            { label: "Completed Contracts", value: String(stats.completedContracts) },
            { label: "Milestones Paid", value: String(stats.milestonesPaid) },
            { label: "Disputes Opened", value: String(stats.disputesOpened) },
            { label: "Disputes Won", value: String(stats.disputesWon) },
            { label: "Disputes Lost", value: String(stats.disputesLost) },
            { label: "Total Earned", value: `${formatAvax(stats.totalEarned)} (${formatApproxUsd(stats.totalEarned)})` },
          ].map((c) => (
            <div key={c.label} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[11px] font-semibold uppercase text-slate-600">{c.label}</p>
              <p className="mt-1 text-base font-bold text-slate-900 tabular-nums">{c.value}</p>
            </div>
          ))}
        </div>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold text-slate-900">Escrow History ({escrows.length})</h2>
        {escrows.length === 0 ? (
          <p className="mt-2 text-xs text-slate-600">No escrows recorded for this address.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-200 text-sm">
            {escrows.map((e) => (
              <li key={e.id.toString()} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <Link href={`/escrow/${e.id.toString()}`} className="font-semibold text-blue-700 underline">
                  Escrow #{e.id.toString()}
                </Link>
                <span className="text-xs text-slate-700">
                  {formatAvax(e.totalAmount)} · {ESCROW_STATUS_LABELS[e.status]}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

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
import { formatApproxUsd, formatAvax } from "@/lib/config";
import { ESCROW_STATUS_LABELS } from "@/lib/validation";
import { ExplorerButton } from "@/components/ExplorerButton";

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
      getUserEscrowIds(valid).then((ids) =>
        Promise.all(ids.map((id) => getEscrowSummary(id)))
      ),
    ])
      .then(([s, list]) => {
        if (!active) return;
        setStats(s);
        setEscrows(list.reverse());
      })
      .catch((err) => {
        if (active)
          setError(
            err instanceof Error ? err.message : "Failed to load profile."
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [addr]);

  if (loading) {
    return (
      <div className="neo-ink-card p-6 font-mono text-xs uppercase text-[var(--muted-on-dark)]">
        Loading on-chain reputation...
      </div>
    );
  }
  if (error || !stats) {
    return (
      <div
        role="alert"
        className="border-2 border-[var(--red)] bg-[var(--danger-bg)] p-4 font-mono text-xs text-[var(--danger-text)]"
      >
        {error ?? "Unavailable."}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="neo-paper-card p-6">
        <p className="neo-eyebrow">06 ◆ ON-CHAIN REPUTATION</p>
        <h1 className="font-display mt-2 text-5xl leading-none text-[var(--ink)]">
          REPUTATION <em className="not-italic text-[var(--gold-paper)]">DOSSIER</em>
        </h1>
        <div className="neo-title-rule my-3" aria-hidden="true" />

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-[var(--muted-on-paper)]">
          <span className="break-all text-[var(--ink)]">{addr}</span>
          <ExplorerButton
            kind="address"
            value={addr}
            label="View wallet on Explorer"
          />
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2 md:grid-cols-5">
          {[
            { label: "Completed", value: String(stats.completedContracts) },
            { label: "Milestones Paid", value: String(stats.milestonesPaid) },
            {
              label: "Total Earned",
              value: `${formatAvax(stats.totalEarned)}`,
              sub: formatApproxUsd(stats.totalEarned),
            },
            { label: "Disputes Opened", value: String(stats.disputesOpened) },
            { label: "Disputes Won", value: String(stats.disputesWon) },
            { label: "Disputes Lost", value: String(stats.disputesLost) },
            { label: "Settlements", value: String(stats.settlements) },
            { label: "Fix Requests", value: String(stats.revisionsRequested) },
            { label: "Missed Deadlines", value: String(stats.missedDeadlines) },
            {
              label: "Contracts Abandoned",
              value: String(stats.contractsAbandoned),
            },
          ].map((c) => (
            <div
              key={c.label}
              className="border-2 border-[var(--ink)] bg-[var(--ink)] p-3 text-[var(--paper)]"
            >
              <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--gold)]">
                ◆ {c.label}
              </p>
              <p className="font-display mt-1 text-2xl leading-tight tabular-nums text-[var(--paper)]">
                {c.value}
              </p>
              {c.sub && (
                <p className="font-mono text-[10px] text-[var(--muted-on-dark)]">
                  {c.sub}
                </p>
              )}
            </div>
          ))}
        </div>
      </div>

      <section className="neo-ink-card p-5">
        <p className="neo-eyebrow">◆ RECORDED CONTRACTS</p>
        <h2 className="font-display mt-1 text-2xl text-[var(--paper)]">
          Escrow History ({escrows.length})
        </h2>
        {escrows.length === 0 ? (
          <p className="mt-3 font-mono text-xs text-[var(--muted-on-dark)]">
            No escrows recorded for this address.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-[var(--border-ink)] text-sm">
            {escrows.map((e) => (
              <li
                key={e.id.toString()}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5"
              >
                <Link
                  href={`/escrow/${e.id.toString()}`}
                  className="font-display text-xl text-[var(--paper)] hover:text-[var(--gold)]"
                >
                  Escrow #{e.id.toString()} ↗
                </Link>
                <span className="font-mono text-xs text-[var(--muted-on-dark)]">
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

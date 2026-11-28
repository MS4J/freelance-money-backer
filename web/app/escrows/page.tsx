"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getEscrowSummary, getUserEscrowIds, type EscrowView } from "@/lib/chain";
import { CONTRACT_ADDRESS, formatApproxUsd, formatAvax, shortAddr } from "@/lib/config";
import { detectRole, ESCROW_STATUS_LABELS } from "@/lib/validation";
import { useWallet } from "@/components/WalletProvider";

export default function EscrowsPage() {
  const router = useRouter();
  const { account } = useWallet();
  const [escrows, setEscrows] = useState<EscrowView[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lookupId, setLookupId] = useState("");

  useEffect(() => {
    if (!account || !CONTRACT_ADDRESS) {
      setEscrows([]);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    getUserEscrowIds(account)
      .then((ids) => Promise.all(ids.map((id) => getEscrowSummary(id))))
      .then((list) => {
        if (active) setEscrows(list.reverse());
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load escrows.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [account]);

  function handleLookup(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = lookupId.trim();
    if (/^\d+$/.test(cleaned) && Number(cleaned) >= 1) {
      router.push(`/escrow/${cleaned}`);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="neo-eyebrow">02 ◆ CONTRACT LEDGER</p>
          <h1 className="font-display mt-2 text-5xl leading-none text-[var(--paper)]">
            MY <em className="not-italic text-[var(--gold)]">ESCROWS</em>
          </h1>
          <div className="neo-title-rule mt-3" aria-hidden="true" />
          <p className="mt-3 text-sm text-[var(--muted-on-dark)]">
            Contracts where your connected wallet is client or freelancer, or open any escrow ID read-only.
          </p>
        </div>
        <Link href="/new" className="neo-btn-gold inline-flex min-h-10 items-center px-4 py-2 text-xs">
          + New Escrow
        </Link>
      </div>

      <form onSubmit={handleLookup} className="neo-ink-card flex flex-wrap items-end gap-3 p-4">
        <div>
          <label htmlFor="lookup-escrow-id" className="block font-mono text-[11px] uppercase tracking-wider text-[var(--muted-on-dark)]">
            Open any Escrow ID (read-only)
          </label>
          <input
            id="lookup-escrow-id"
            name="escrowId"
            type="text"
            inputMode="numeric"
            pattern="\d+"
            value={lookupId}
            onChange={(e) => setLookupId(e.target.value)}
            placeholder="e.g. 3 or 4"
            className="neo-input mt-1.5 min-h-10 px-3 py-1.5 font-mono text-sm"
          />
        </div>
        <button type="submit" className="neo-btn-paper min-h-10 px-4 py-1.5 text-xs">
          Inspect Escrow ↗
        </button>
      </form>

      {!CONTRACT_ADDRESS && (
        <div className="border-2 border-[var(--warning)] bg-[var(--warning-bg)] p-4 font-mono text-xs text-[var(--warning-text)]">
          Contract address is not configured yet (`NEXT_PUBLIC_CONTRACT_ADDRESS`).
        </div>
      )}

      {!account && (
        <div className="neo-ink-card p-6 text-sm text-[var(--muted-on-dark)]">
          Connect MetaMask to list your escrows automatically, or enter an Escrow ID above to inspect read-only.
        </div>
      )}

      {loading && <p className="font-mono text-xs uppercase text-[var(--muted-on-dark)]">Loading escrows from Fuji...</p>}
      {error && (
        <p role="alert" className="border-2 border-[var(--red)] bg-[var(--danger-bg)] p-3 font-mono text-xs text-[var(--danger-text)]">
          {error}
        </p>
      )}

      {account && !loading && escrows.length === 0 && !error && CONTRACT_ADDRESS && (
        <div className="neo-ink-card p-6 text-sm text-[var(--muted-on-dark)]">
          No escrows found for <code className="font-mono text-[var(--paper)]">{shortAddr(account)}</code>.{" "}
          <Link href="/new" className="font-bold text-[var(--gold)] underline">
            Create your first escrow ↗
          </Link>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {escrows.map((e) => {
          const role = detectRole(account, e.client, e.freelancer, e.arbitrators);
          const statusLabel = ESCROW_STATUS_LABELS[e.status] ?? "Unknown";
          return (
            <Link
              key={e.id.toString()}
              href={`/escrow/${e.id.toString()}`}
              className="neo-ink-card block p-4 transition-transform hover:translate-x-1 hover:border-[var(--gold)]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-display text-2xl leading-none text-[var(--paper)]">
                  Escrow #{e.id.toString()}
                </span>
                <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase">
                  <span className="bg-[var(--gold)] px-2 py-0.5 font-bold text-[var(--ink)]">
                    {role}
                  </span>
                  <span className="border border-[var(--paper)] px-2 py-0.5 font-bold text-[var(--paper)]">
                    {statusLabel}
                  </span>
                </div>
              </div>
              <div className="mt-3 space-y-1 text-xs text-[var(--muted-on-dark)]">
                <p>
                  Total:{" "}
                  <strong className="font-mono text-[var(--paper)]">
                    {formatAvax(e.totalAmount)}
                  </strong>{" "}
                  ({formatApproxUsd(e.totalAmount)})
                </p>
                <p className="font-mono text-[11px]">
                  Client: {shortAddr(e.client)} · Freelancer: {shortAddr(e.freelancer)}
                </p>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

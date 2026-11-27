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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">My Escrows</h1>
          <p className="text-sm text-slate-600">
            Contracts where your connected wallet is client or freelancer, or open any escrow ID read-only.
          </p>
        </div>
        <Link
          href="/new"
          className="min-h-10 inline-flex items-center rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
        >
          + New Escrow
        </Link>
      </div>

      <form onSubmit={handleLookup} className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-4">
        <div>
          <label htmlFor="lookup-escrow-id" className="block text-xs font-semibold text-slate-700">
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
            placeholder="e.g. 1"
            className="mt-1 min-h-10 rounded-md border border-slate-400 px-3 py-1.5 text-sm"
          />
        </div>
        <button
          type="submit"
          className="min-h-10 rounded-md border border-slate-300 bg-slate-900 px-4 py-1.5 text-sm font-semibold text-white hover:bg-slate-800"
        >
          Inspect Escrow
        </button>
      </form>

      {!CONTRACT_ADDRESS && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          Contract address is not configured yet (`NEXT_PUBLIC_CONTRACT_ADDRESS`).
        </div>
      )}

      {!account && (
        <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-700">
          Connect Core Wallet to list your escrows automatically, or enter an Escrow ID above to inspect read-only.
        </div>
      )}

      {loading && <p className="text-sm text-slate-600">Loading escrows from Fuji...</p>}
      {error && (
        <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-900">
          {error}
        </p>
      )}

      {account && !loading && escrows.length === 0 && !error && CONTRACT_ADDRESS && (
        <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-700">
          No escrows found for {shortAddr(account)}.{" "}
          <Link href="/new" className="font-semibold text-blue-700 underline">
            Create your first escrow
          </Link>
          .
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
              className="block rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-blue-400"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-base font-bold text-slate-900">
                  Escrow #{e.id.toString()}
                </span>
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="rounded bg-blue-50 px-2 py-0.5 font-semibold text-blue-900 capitalize">
                    Role: {role}
                  </span>
                  <span className="rounded bg-slate-100 px-2 py-0.5 font-semibold text-slate-800">
                    {statusLabel}
                  </span>
                </div>
              </div>
              <div className="mt-2 space-y-1 text-xs text-slate-600">
                <p>Total: <strong className="text-slate-900">{formatAvax(e.totalAmount)}</strong> ({formatApproxUsd(e.totalAmount)})</p>
                <p className="font-mono">Client: {shortAddr(e.client)} · Freelancer: {shortAddr(e.freelancer)}</p>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

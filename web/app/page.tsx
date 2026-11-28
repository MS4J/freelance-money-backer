"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { fetchAgentHealth, type AgentHealth } from "@/lib/agent";
import { getContractFees, type ContractFeesView } from "@/lib/chain";
import {
  APP_NAME,
  CONTRACT_ADDRESS,
  formatAssistantLabel,
  formatBpsPercent,
  FUJI_CHAIN_ID,
} from "@/lib/config";
import { ExplorerButton } from "@/components/ExplorerButton";

export default function HomePage() {
  const [health, setHealth] = useState<AgentHealth | null>(null);
  const [fees, setFees] = useState<ContractFeesView | null>(null);

  useEffect(() => {
    fetchAgentHealth().then(setHealth).catch(() => setHealth(null));
    getContractFees().then(setFees).catch(() => setFees(null));
  }, []);

  const feeChipText = fees
    ? `Fee ${formatBpsPercent(fees.platformFeeBps)} (under 1%) vs 10–20% on typical platforms`
    : "Fee under 1% vs 10–20% on typical platforms";

  return (
    <div className="space-y-4">
      {/* Compact Top Status Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-ink)] pb-2.5 font-mono text-[11px] text-[var(--muted-on-dark)]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="uppercase tracking-[0.1em] text-[var(--paper)]">
            ◆ AVALANCHE FUJI ({FUJI_CHAIN_ID})
          </span>
          <span className="border border-[var(--border-bright)] bg-[var(--ink-surface)] px-2 py-0.5 text-[var(--paper)]">
            {formatAssistantLabel(health)}
          </span>
          {health?.storage === "local" && (
            <span className="border border-[var(--warning)] bg-[var(--warning-bg)] px-2 py-0.5 text-[var(--warning-text)]">
              Local file storage
            </span>
          )}
        </div>
        <span className="uppercase tracking-[0.1em]">NON-CUSTODIAL AVAX</span>
      </div>

      {/* One-Screen Focal Hero Card */}
      <section className="neo-paper-card p-6 md:p-8">
        <p className="neo-eyebrow">{APP_NAME.toUpperCase()}</p>

        <h1 className="font-display mt-2 text-4xl leading-[0.95] text-[var(--ink)] sm:text-5xl md:text-6xl">
          Pay for work done.{" "}
          <em className="not-italic text-[var(--gold-paper)]">
            Get paid for work delivered.
          </em>
        </h1>

        <div className="neo-title-rule my-4" aria-hidden="true" />

        <p className="max-w-2xl text-sm leading-relaxed text-[var(--muted-on-paper)] md:text-base">
          Freelance Money Backer holds the client&apos;s money in a smart contract
          and releases it milestone by milestone. No platform holds your funds.
        </p>

        {/* 3 Numbered Steps */}
        <ol className="mt-5 grid gap-3 sm:grid-cols-3">
          <li className="border-2 border-[var(--ink)] bg-[var(--paper-stone)] p-3.5">
            <p className="font-mono text-xs font-bold uppercase text-[var(--gold-paper)]">
              1. Lock
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[var(--ink)]">
              The client funds the contract.
            </p>
          </li>
          <li className="border-2 border-[var(--ink)] bg-[var(--paper-stone)] p-3.5">
            <p className="font-mono text-xs font-bold uppercase text-[var(--gold-paper)]">
              2. Deliver
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[var(--ink)]">
              The freelancer submits proof; files are fingerprinted on-chain.
            </p>
          </li>
          <li className="border-2 border-[var(--ink)] bg-[var(--paper-stone)] p-3.5">
            <p className="font-mono text-xs font-bold uppercase text-[var(--gold-paper)]">
              3. Get paid
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[var(--ink)]">
              Client approves, or payment auto-releases after 7 days.
            </p>
          </li>
        </ol>

        {/* Arbitration Line */}
        <p className="mt-4 border-l-4 border-[var(--gold)] bg-[var(--ink)] px-3.5 py-2.5 text-xs font-medium text-[var(--paper)]">
          Disagreement? Three human arbitrators decide. An AI assistant
          summarizes the evidence but never votes.
        </p>

        {/* Proof Strip (3 Concise Chips) */}
        <div className="mt-4 flex flex-wrap gap-2 font-mono text-[11px]">
          <span className="border-2 border-[var(--ink)] bg-[var(--paper)] px-2.5 py-1 font-bold text-[var(--ink)]">
            Settles in about 1–2 seconds on Avalanche
          </span>
          <span className="border-2 border-[var(--ink)] bg-[var(--paper)] px-2.5 py-1 font-bold text-[var(--ink)]">
            {feeChipText}
          </span>
          <span className="border-2 border-[var(--ink)] bg-[var(--paper)] px-2.5 py-1 font-bold text-[var(--ink)]">
            Tamper-proof records, verifiable by anyone
          </span>
        </div>

        {/* Action Buttons */}
        <div className="mt-5 flex flex-wrap items-center gap-2.5">
          <Link
            href="/new"
            className="neo-btn-gold inline-flex min-h-11 items-center px-5 py-2.5 text-xs"
          >
            Create an escrow ↗
          </Link>
          <Link
            href="/verify"
            className="neo-btn-ink inline-flex min-h-11 items-center px-5 py-2.5 text-xs"
          >
            Verify a record
          </Link>
          <ExplorerButton
            kind="contract"
            value={CONTRACT_ADDRESS}
            label="View contract on Explorer"
          />
        </div>

        {/* Compact Contract Address & Showcase Footer */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t-2 border-[var(--ink)]/20 pt-3 font-mono text-[11px] text-[var(--muted-on-paper)]">
          <span className="break-all">
            <strong className="text-[var(--ink)]">Contract:</strong>{" "}
            <code className="text-[var(--ink)]">{CONTRACT_ADDRESS}</code>
          </span>
          <Link
            href="/escrows"
            className="font-bold text-[var(--gold-paper)] underline hover:text-[var(--ink)]"
          >
            Open an existing escrow ↗
          </Link>
        </div>
      </section>
    </div>
  );
}

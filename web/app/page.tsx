"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { fetchAgentHealth, type AgentHealth } from "@/lib/agent";
import { CONTRACT_ADDRESS, explorerAddressUrl, FUJI_CHAIN_ID } from "@/lib/config";
import { useWallet } from "@/components/WalletProvider";

export default function HomePage() {
  const { account, connect, isConnecting } = useWallet();
  const [health, setHealth] = useState<AgentHealth | null>(null);

  useEffect(() => {
    fetchAgentHealth().then(setHealth).catch(() => setHealth(null));
  }, []);

  return (
    <div className="space-y-8">
      {/* Top Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-ink)] pb-3 font-mono text-[11px] uppercase tracking-[0.1em] text-[var(--muted-on-dark)]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[var(--paper)]">◆ AVALANCHE FUJI // {FUJI_CHAIN_ID}</span>
          {health ? (
            <span className="border border-[var(--verified)] bg-[var(--verified-bg)] px-2 py-0.5 text-[var(--verified-text)]">
              AI AGENT: {health.groqMode} ({health.groqModel ?? "groq"})
            </span>
          ) : (
            <span className="border border-[var(--border-bright)] px-2 py-0.5 text-[var(--muted-on-dark)]">
              AI AGENT OFFLINE · BROWSER /VERIFY LIVE
            </span>
          )}
          {health?.storage === "local" && (
            <span className="border border-[var(--warning)] bg-[var(--warning-bg)] px-2 py-0.5 text-[var(--warning-text)]">
              STORED LOCALLY, NOT ON IPFS
            </span>
          )}
        </div>
        <span>NATIVE AVAX ESCROW</span>
      </div>

      {/* Signature Tilted Paper-Cream Hero Dossier Card */}
      <section className="neo-paper-card p-6 md:p-10 md:-rotate-[0.6deg]">
        <p className="neo-eyebrow">WELCOME TO THE AUDIT TERMINAL</p>

        <h1 className="font-display mt-3 text-5xl leading-[0.9] text-[var(--ink)] sm:text-6xl md:text-7xl">
          MILESTONE{" "}
          <em className="not-italic text-[var(--gold-paper)]">ESCROW</em>
        </h1>

        <div className="neo-title-rule my-5" aria-hidden="true" />

        <p className="max-w-2xl text-sm leading-relaxed text-[var(--muted-on-paper)] md:text-base">
          Lock native AVAX across 3 ordered milestones on Avalanche Fuji, anchor write-once
          line-level Merkle roots for every spec and deliverable, and settle disputes through a{" "}
          <strong className="text-[var(--ink)]">2-of-3 human tribunal</strong>. The Groq AI agent
          is strictly advisory — it can never move funds or cast votes.
        </p>

        <p className="mt-6 font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-[var(--ink)]">
          MAKE YOUR MOVE
        </p>

        <div className="mt-3 space-y-2.5">
          {!account && (
            <button
              type="button"
              onClick={() => connect()}
              disabled={isConnecting}
              className="neo-action-bar text-left disabled:opacity-60"
            >
              <span className="font-mono text-xs text-[var(--muted-on-dark)]">00</span>
              <span className="neo-diamond text-xs text-[var(--gold)]" aria-hidden="true">◆</span>
              <span>{isConnecting ? "Connecting MetaMask..." : "Connect MetaMask Signer"}</span>
              <span className="font-mono text-base">↗</span>
            </button>
          )}

          <Link href="/new" className="neo-action-bar">
            <span className="font-mono text-xs text-[var(--muted-on-dark)]">01</span>
            <span className="neo-diamond text-xs text-[var(--gold)]" aria-hidden="true">◆</span>
            <span>Commit New Escrow</span>
            <span className="font-mono text-base">↗</span>
          </Link>

          <Link href="/escrow/4" className="neo-action-bar">
            <span className="font-mono text-xs text-[var(--muted-on-dark)]">02</span>
            <span className="neo-diamond text-xs text-[var(--gold)]" aria-hidden="true">◆</span>
            <span>Inspect Escrow #4 · Live Dispute &amp; Groq AI</span>
            <span className="font-mono text-base">↗</span>
          </Link>

          <Link href="/escrow/3" className="neo-action-bar">
            <span className="font-mono text-xs text-[var(--muted-on-dark)]">03</span>
            <span className="neo-diamond text-xs text-[var(--gold)]" aria-hidden="true">◆</span>
            <span>Inspect Escrow #3 · Completed Happy Path</span>
            <span className="font-mono text-base">↗</span>
          </Link>

          <Link href="/verify" className="neo-action-bar">
            <span className="font-mono text-xs text-[var(--muted-on-dark)]">04</span>
            <span className="neo-diamond text-xs text-[var(--gold)]" aria-hidden="true">◆</span>
            <span>Verify Merkle Record (No Agent Needed)</span>
            <span className="font-mono text-base">↗</span>
          </Link>
        </div>

        {/* Contract Address Footer inside Paper Card */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t-2 border-[var(--ink)]/20 pt-4 font-mono text-[11px] text-[var(--muted-on-paper)]">
          <div className="break-all">
            <span className="font-bold text-[var(--ink)]">CONTRACT: </span>
            {CONTRACT_ADDRESS ? (
              <>
                <code className="text-[var(--ink)]">{CONTRACT_ADDRESS}</code>{" "}
                <a
                  href={explorerAddressUrl(CONTRACT_ADDRESS)}
                  target="_blank"
                  rel="noreferrer"
                  className="ml-1 font-bold text-[var(--gold-paper)] underline"
                >
                  SNOWTRACE ↗
                </a>
              </>
            ) : (
              <span>Not deployed yet — set NEXT_PUBLIC_CONTRACT_ADDRESS</span>
            )}
          </div>
          <span className="uppercase tracking-[0.12em]">FUJI · 43113</span>
        </div>
      </section>

      {/* 3 Dark Ink Architecture Blocks */}
      <section className="grid gap-4 md:grid-cols-3">
        <div className="neo-ink-card p-5">
          <p className="neo-eyebrow">01 ◆ SETTLEMENT</p>
          <h2 className="font-display mt-2 text-2xl leading-tight text-[var(--paper)]">
            3-Milestone Escrow
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-[var(--muted-on-dark)]">
            Client funds exact AVAX after freelancer acceptance. Approved milestones pay
            immediately; review-timeout and missed-deadline protections prevent ghosting.
          </p>
        </div>

        <div className="neo-ink-card p-5">
          <p className="neo-eyebrow">02 ◆ TAMPER PROOFING</p>
          <h2 className="font-display mt-2 text-2xl leading-tight text-[var(--paper)]">
            Line-Level Merkle
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-[var(--muted-on-dark)]">
            Every record is hashed line-by-line into a write-once 32-byte root on-chain. Any edited,
            added, removed, or reordered line is flagged by exact 1-based line number.
          </p>
        </div>

        <div className="neo-ink-card p-5">
          <p className="neo-eyebrow">03 ◆ GOVERNANCE</p>
          <h2 className="font-display mt-2 text-2xl leading-tight text-[var(--paper)]">
            2-of-3 Human Tribunal
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-[var(--muted-on-dark)]">
            AI analyzes only tamper-verified records and publishes a strictly advisory brief. Three
            human arbitrators settle by 2-of-3 vote, with 1 re-vote round and 50/50 fallback.
          </p>
        </div>
      </section>
    </div>
  );
}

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
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full bg-blue-50 px-3 py-1 font-semibold text-blue-900">
            Avalanche Fuji Testnet · chainId {FUJI_CHAIN_ID}
          </span>
          {health ? (
            <>
              <span className="rounded-full bg-emerald-50 px-3 py-1 font-semibold text-emerald-900">
                AI Agent: {health.groqMode} ({health.groqModel ?? "groq"})
              </span>
              {health.storage === "local" && (
                <span className="rounded-full bg-amber-50 px-3 py-1 font-semibold text-amber-900">
                  Stored locally, not on IPFS
                </span>
              )}
            </>
          ) : (
            <span className="rounded-full bg-slate-100 px-3 py-1 font-medium text-slate-700">
              AI Agent offline (browser-only Fuji verification still works)
            </span>
          )}
        </div>

        <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-slate-900">
          Milestone-Based Freelance Escrow with Verifiable Evidence
        </h1>
        <p className="mt-3 max-w-3xl text-base text-slate-700">
          A client and a freelancer lock native AVAX across 3 ordered milestones, anchor line-level
          Merkle roots for every spec, deliverable, and claim on-chain, and resolve disputes through
          a 2-of-3 human arbitrator panel. The Groq AI agent only advises — it can never move funds.
        </p>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          {!account && (
            <button
              type="button"
              onClick={() => connect()}
              disabled={isConnecting}
              className="min-h-11 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
            >
              {isConnecting ? "Connecting..." : "Connect MetaMask"}
            </button>
          )}
          <Link
            href="/escrows"
            className="min-h-11 inline-flex items-center rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
          >
            My Escrows
          </Link>
          <Link
            href="/new"
            className="min-h-11 inline-flex items-center rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
          >
            Create Escrow
          </Link>
          <Link
            href="/verify"
            className="min-h-11 inline-flex items-center rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
          >
            Verify Record (No Agent)
          </Link>
        </div>

        <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
          <span className="font-semibold">Contract address: </span>
          {CONTRACT_ADDRESS ? (
            <>
              <code className="font-mono">{CONTRACT_ADDRESS}</code>{" "}
              <a
                href={explorerAddressUrl(CONTRACT_ADDRESS)}
                target="_blank"
                rel="noreferrer"
                className="ml-2 font-semibold text-blue-700 underline"
              >
                View on Fuji Explorer
              </a>
            </>
          ) : (
            <span className="font-medium text-amber-800">
              Not deployed yet — set NEXT_PUBLIC_CONTRACT_ADDRESS or run `npm run sync-shared` after deploying Phase 1.
            </span>
          )}
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-bold text-slate-900">1. Ordered 3-Milestone Escrow</h2>
          <p className="mt-1 text-xs text-slate-600">
            Client creates &amp; funds exact AVAX after freelancer acceptance. Approved milestones pay
            immediately; review-timeout and missed-deadline protections prevent ghosting.
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-bold text-slate-900">2. Line-Level Merkle Proofs</h2>
          <p className="mt-1 text-xs text-slate-600">
            Every record is hashed line-by-line into a write-once 32-byte root on-chain. Any edited,
            added, removed, or reordered line is flagged by exact 1-based line number.
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-bold text-slate-900">3. 2-of-3 Human Arbitration</h2>
          <p className="mt-1 text-xs text-slate-600">
            AI analyzes only tamper-verified documents and outputs a strictly advisory brief. Three
            human arbitrators settle by 2-of-3 vote, with one re-vote round and 50/50 fallback.
          </p>
        </div>
      </section>
    </div>
  );
}

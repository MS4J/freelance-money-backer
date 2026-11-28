"use client";

import React from "react";
import type { ProofItem } from "@/lib/chain";
import { shortHash } from "@/lib/config";
import { ExplorerButton } from "./ExplorerButton";

export function ProofList({ proofs }: { proofs: ProofItem[] }) {
  return (
    <section className="neo-ink-card p-5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="neo-eyebrow">◆ ON-CHAIN TIMELINE</p>
          <h3 className="font-display mt-1 text-2xl leading-none text-[var(--paper)]">
            Transaction History &amp; Proofs
          </h3>
        </div>
        <span className="border border-[var(--border-bright)] bg-[var(--ink)] px-2.5 py-1 font-mono text-[11px] uppercase text-[var(--muted-on-dark)]">
          {proofs.length} EVENT{proofs.length === 1 ? "" : "S"}
        </span>
      </div>
      {proofs.length === 0 ? (
        <p className="mt-3 font-mono text-xs text-[var(--muted-on-dark)]">
          No on-chain transactions recorded yet.
        </p>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="proof-table-cap"
          className="table-wrapper mt-3 border-2 border-[var(--border-ink)] bg-[var(--ink)]"
        >
          <table className="responsive-table text-left text-xs">
            <caption id="proof-table-cap" className="sr-only">
              On-chain transaction proofs
            </caption>
            <thead className="bg-[var(--paper)] font-mono uppercase text-[var(--ink)]">
              <tr>
                <th scope="col" className="px-3 py-2">Event</th>
                <th scope="col" className="px-3 py-2">Detail</th>
                <th scope="col" className="px-3 py-2">Block</th>
                <th scope="col" className="px-3 py-2">Explorer</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-ink)]">
              {proofs.map((p, idx) => (
                <tr key={`${p.txHash}-${idx}`}>
                  <td
                    data-label="Event"
                    className="px-3 py-2 font-mono font-bold text-[var(--paper)]"
                  >
                    {p.kind}
                  </td>
                  <td
                    data-label="Detail"
                    className="px-3 py-2 text-[var(--muted-on-dark)]"
                  >
                    {p.detail}
                  </td>
                  <td
                    data-label="Block"
                    className="px-3 py-2 font-mono tabular-nums"
                  >
                    <ExplorerButton
                      kind="block"
                      value={p.blockNumber.toString()}
                      label={`#${p.blockNumber.toString()}`}
                    />
                  </td>
                  <td data-label="Explorer" className="px-3 py-2 font-mono">
                    <ExplorerButton
                      kind="tx"
                      value={p.txHash}
                      label={shortHash(p.txHash)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

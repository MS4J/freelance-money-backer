"use client";

import React from "react";
import type { ProofItem } from "@/lib/chain";
import { explorerTxUrl, shortHash } from "@/lib/config";

export function ProofList({ proofs }: { proofs: ProofItem[] }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <h3 className="text-base font-bold text-slate-900">On-Chain Transaction Proofs</h3>
      {proofs.length === 0 ? (
        <p className="mt-2 text-xs text-slate-600">No transaction events recorded yet.</p>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="proof-table-cap"
          className="table-wrapper mt-2 rounded-md border border-slate-200"
        >
          <table className="responsive-table text-left text-xs">
            <caption id="proof-table-cap" className="sr-only">
              On-chain transaction proofs
            </caption>
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                <th scope="col" className="px-3 py-2">Event</th>
                <th scope="col" className="px-3 py-2">Detail</th>
                <th scope="col" className="px-3 py-2">Block</th>
                <th scope="col" className="px-3 py-2">Transaction</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {proofs.map((p, idx) => (
                <tr key={`${p.txHash}-${idx}`}>
                  <td data-label="Event" className="px-3 py-2 font-semibold text-slate-900">
                    {p.kind}
                  </td>
                  <td data-label="Detail" className="px-3 py-2 text-slate-700">
                    {p.detail}
                  </td>
                  <td data-label="Block" className="px-3 py-2 tabular-nums text-slate-600">
                    #{p.blockNumber.toString()}
                  </td>
                  <td data-label="Transaction" className="px-3 py-2 font-mono">
                    <a
                      href={explorerTxUrl(p.txHash)}
                      target="_blank"
                      rel="noreferrer"
                      className="text-blue-700 underline"
                    >
                      {shortHash(p.txHash)}
                    </a>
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

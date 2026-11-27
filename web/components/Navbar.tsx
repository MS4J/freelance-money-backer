"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ACTIVE_CHAIN_ID, LOCAL_CHAIN_ID, shortAddr } from "@/lib/config";
import { useWallet } from "./WalletProvider";

export function Navbar() {
  const pathname = usePathname();
  const {
    account,
    chainId,
    isWrongNetwork,
    isConnecting,
    connect,
    disconnect,
    switchToFuji,
  } = useWallet();

  const navItems = [
    { href: "/", label: "Overview" },
    { href: "/escrows", label: "My Escrows" },
    { href: "/new", label: "New Escrow" },
    { href: "/arbitrate", label: "Arbitrate" },
    { href: "/verify", label: "Verify Record" },
    ...(account ? [{ href: `/profile/${account}`, label: "Profile" }] : []),
  ];

  return (
    <header className="border-b border-slate-200 bg-white">
      <a href="#main-content" className="skip-link visually-hidden">
        Skip to main content
      </a>
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex items-center gap-3">
          <Link href="/" className="text-lg font-bold tracking-tight text-slate-900">
            MilestoneEscrow
          </Link>
          <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-900">
            {ACTIVE_CHAIN_ID === LOCAL_CHAIN_ID
              ? `Localhost (${ACTIVE_CHAIN_ID})`
              : `Fuji Testnet (${ACTIVE_CHAIN_ID})`}
          </span>
        </div>

        <nav aria-label="Primary" className="flex flex-wrap items-center gap-1.5">
          {navItems.map((item) => {
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                  active
                    ? "bg-slate-900 text-white"
                    : "text-slate-700 hover:bg-slate-100"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-2">
          {account ? (
            <>
              <span className="rounded-md bg-slate-100 px-2.5 py-1.5 font-mono text-xs text-slate-800">
                {shortAddr(account)}
              </span>
              {isWrongNetwork && (
                <button
                  type="button"
                  onClick={() => switchToFuji()}
                  className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                >
                  Switch to Fuji
                </button>
              )}
              <button
                type="button"
                onClick={disconnect}
                className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Disconnect
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => connect()}
              disabled={isConnecting}
              className="min-h-10 rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {isConnecting ? "Connecting..." : "Connect Core Wallet"}
            </button>
          )}
        </div>
      </div>

      {isWrongNetwork && (
        <div
          role="alert"
          className="border-t border-red-300 bg-red-50 px-4 py-2 text-center text-sm font-medium text-red-900"
        >
          Wrong network detected (chainId {chainId}). Write actions are blocked until you switch to{" "}
          {ACTIVE_CHAIN_ID === LOCAL_CHAIN_ID
            ? "Hardhat Localhost (31337)"
            : "Avalanche Fuji (43113)"}
          .{" "}
          <button
            type="button"
            onClick={() => switchToFuji()}
            className="ml-2 underline font-semibold"
          >
            Switch network now
          </button>
        </div>
      )}
    </header>
  );
}

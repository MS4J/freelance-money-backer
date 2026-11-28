"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { APP_NAME, APP_SHORT_NAME, FUJI_CHAIN_ID, shortAddr } from "@/lib/config";
import { ExplorerButton } from "./ExplorerButton";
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
    { num: "01", href: "/", label: "Overview" },
    { num: "02", href: "/escrows", label: "My Escrows" },
    { num: "03", href: "/new", label: "New Escrow" },
    { num: "04", href: "/arbitrate", label: "Arbitrate" },
    { num: "05", href: "/verify", label: "Verify" },
    ...(account ? [{ num: "06", href: `/profile/${account}`, label: "Profile" }] : []),
  ];

  return (
    <aside className="neo-rail border-b-2 border-[var(--ink)] lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:justify-between lg:overflow-y-auto lg:border-b-0 lg:border-r-2">
      <a href="#main-content" className="skip-link visually-hidden">
        Skip to main content
      </a>

      <div className="relative z-10 flex flex-col gap-5 p-5 lg:p-7">
        {/* Brand Block */}
        <div className="flex items-center justify-between gap-3 lg:flex-col lg:items-start">
          <Link href="/" className="flex items-center gap-3" title={APP_NAME}>
            <span
              aria-hidden="true"
              className="flex h-12 w-12 -rotate-3 items-center justify-center border-2 border-[var(--ink)] bg-[var(--paper)] font-mono text-xs font-bold text-[var(--ink)] shadow-[4px_4px_0_#131313]"
            >
              FMB
            </span>
            <div>
              <span className="font-display block text-2xl leading-none text-[var(--ink)]">
                {APP_SHORT_NAME}
              </span>
              <span className="mt-1 block font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--ink)]/85">
                {APP_NAME}
              </span>
            </div>
          </Link>

          {/* Compact Mobile Wallet Button */}
          <div className="lg:hidden">
            {account ? (
              <button
                type="button"
                onClick={disconnect}
                className="neo-btn-ink px-2.5 py-1.5 text-[11px]"
              >
                {shortAddr(account)} · Exit
              </button>
            ) : (
              <button
                type="button"
                onClick={() => connect()}
                disabled={isConnecting}
                className="neo-btn-ink px-3 py-1.5 text-[11px] disabled:opacity-60"
              >
                {isConnecting ? "..." : "Connect"}
              </button>
            )}
          </div>
        </div>

        {/* Navigation Menu */}
        <div className="space-y-2">
          <p className="hidden font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-[var(--ink)]/85 lg:block">
            SELECT A FILE
          </p>
          <nav
            aria-label="Primary"
            className="flex flex-wrap gap-1.5 lg:flex-col lg:gap-2.5"
          >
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
                  data-active={active ? "true" : "false"}
                  className="neo-rail-btn"
                >
                  <span className="font-mono text-[11px] opacity-80">{item.num}</span>
                  <span
                    aria-hidden="true"
                    className={`text-xs ${active ? "text-[var(--gold-paper)]" : "text-[var(--gold)]"}`}
                  >
                    ◆
                  </span>
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>
      </div>

      {/* Desktop Bottom Wallet & Network Block */}
      <div className="relative z-10 hidden border-t-2 border-[var(--ink)] bg-[var(--ink)] p-5 text-[var(--paper)] lg:block">
        <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted-on-dark)]">
          SIGNER TERMINAL // FUJI {FUJI_CHAIN_ID}
        </p>

        {account ? (
          <div className="mt-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2 border border-[var(--border-bright)] bg-[var(--ink-surface)] px-2.5 py-2 font-mono text-xs text-[var(--paper)]">
              <span>{shortAddr(account)}</span>
              <ExplorerButton
                kind="address"
                value={account}
                variant="icon"
                label="View connected wallet on Explorer"
              />
            </div>
            {isWrongNetwork && (
              <button
                type="button"
                onClick={() => switchToFuji()}
                className="neo-btn-red w-full px-3 py-2 text-xs"
              >
                Switch to Fuji ({FUJI_CHAIN_ID})
              </button>
            )}
            <button
              type="button"
              onClick={disconnect}
              className="neo-btn-paper w-full px-3 py-2 text-xs"
            >
              Disconnect Wallet
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => connect()}
            disabled={isConnecting}
            className="neo-btn-paper mt-3 w-full px-3 py-2.5 text-xs disabled:opacity-60"
          >
            {isConnecting ? "Connecting..." : "Connect MetaMask"}
          </button>
        )}
      </div>

      {/* Wrong network banner */}
      {isWrongNetwork && (
        <div
          role="alert"
          className="relative z-10 border-t-2 border-[var(--ink)] bg-[var(--ink)] px-4 py-2.5 text-center font-mono text-xs text-[var(--danger-text)]"
        >
          WRONG NETWORK (chainId {chainId}) — SWITCH TO FUJI ({FUJI_CHAIN_ID}).{" "}
          <button
            type="button"
            onClick={() => switchToFuji()}
            className="ml-2 font-bold text-[var(--paper)] underline"
          >
            SWITCH NOW
          </button>
        </div>
      )}
    </aside>
  );
}

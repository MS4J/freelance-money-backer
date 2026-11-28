"use client";

import React from "react";
import { buildExplorerUrl, EXPLORER_BASE, type ExplorerKind } from "@/lib/config";

export interface ExplorerButtonProps {
  kind: ExplorerKind;
  value: string;
  label?: string;
  variant?: "button" | "icon";
  className?: string;
  /** Optional override for tests. Defaults to NEXT_PUBLIC_EXPLORER_BASE. */
  explorerBase?: string;
}

let warnedMissingExplorerBase = false;

export function resetExplorerWarningForTests() {
  warnedMissingExplorerBase = false;
}

export function ExplorerButton({
  kind,
  value,
  label,
  variant = "button",
  className = "",
  explorerBase,
}: ExplorerButtonProps) {
  const base = explorerBase !== undefined ? explorerBase : EXPLORER_BASE;
  if (!base || !base.trim()) {
    if (!warnedMissingExplorerBase) {
      warnedMissingExplorerBase = true;
      console.warn(
        "ExplorerButton hidden: NEXT_PUBLIC_EXPLORER_BASE is not configured."
      );
    }
    return null;
  }

  const href = buildExplorerUrl(kind, value, base);
  if (!href) return null;

  const defaultLabel =
    kind === "contract"
      ? "View contract on Explorer"
      : kind === "tx"
      ? "View tx on Explorer"
      : kind === "block"
      ? `Block #${value}`
      : "View on Explorer";

  const text = label || defaultLabel;

  if (variant === "icon") {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={text}
        aria-label={text}
        className={`inline-flex items-center justify-center border border-current/40 px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none transition-colors hover:border-[var(--gold)] hover:text-[var(--gold)] ${className}`}
      >
        ↗
      </a>
    );
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex items-center gap-1 border-2 border-[var(--ink)] bg-[var(--paper)] px-2.5 py-1 font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--ink)] shadow-[3px_3px_0_#000] transition-colors hover:bg-[var(--gold)] ${className}`}
    >
      <span>{text}</span>
      <span aria-hidden="true">↗</span>
    </a>
  );
}

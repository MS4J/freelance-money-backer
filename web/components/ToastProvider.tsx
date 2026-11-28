"use client";

import React, { createContext, useCallback, useContext, useState } from "react";
import { explorerTxUrl } from "@/lib/config";

export interface ToastItem {
  id: string;
  tone: "info" | "success" | "error" | "warning";
  title: string;
  detail?: string;
  txHash?: string;
}

interface ToastContextValue {
  toasts: ToastItem[];
  pushToast: (toast: Omit<ToastItem, "id">) => string;
  updateToast: (id: string, patch: Partial<Omit<ToastItem, "id">>) => void;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const announce = useCallback((text: string) => {
    const nav = typeof navigator !== "undefined" ? (navigator as any) : null;
    if (nav && typeof nav.ariaNotify === "function") {
      try {
        nav.ariaNotify(text);
      } catch {
        // fallback live region handles announcement
      }
    }
  }, []);

  const pushToast = useCallback(
    (toast: Omit<ToastItem, "id">) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setToasts((prev) => [...prev, { ...toast, id }]);
      announce(`${toast.title}${toast.detail ? ". " + toast.detail : ""}`);
      return id;
    },
    [announce]
  );

  const updateToast = useCallback(
    (id: string, patch: Partial<Omit<ToastItem, "id">>) => {
      setToasts((prev) =>
        prev.map((t) => (t.id === id ? { ...t, ...patch } : t))
      );
      if (patch.title) {
        announce(`${patch.title}${patch.detail ? ". " + patch.detail : ""}`);
      }
    },
    [announce]
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toneStyle: Record<ToastItem["tone"], string> = {
    info: "border-[var(--paper)] bg-[var(--ink)] text-[var(--paper)] shadow-[5px_5px_0_#f1eee5]",
    success: "border-[var(--verified)] bg-[var(--ink)] text-[var(--verified-text)] shadow-[5px_5px_0_#1db974]",
    error: "border-[var(--red)] bg-[var(--ink)] text-[var(--danger-text)] shadow-[5px_5px_0_#ef233c]",
    warning: "border-[var(--warning)] bg-[var(--ink)] text-[var(--warning-text)] shadow-[5px_5px_0_#eab308]",
  };

  return (
    <ToastContext.Provider value={{ toasts, pushToast, updateToast, dismissToast }}>
      {children}
      <div
        role="region"
        aria-label="Notifications"
        className="fixed bottom-4 right-4 z-50 flex max-w-sm flex-col gap-3"
      >
        <p className="visually-hidden" aria-live="polite">
          {toasts.length > 0
            ? `${toasts[toasts.length - 1].title} ${toasts[toasts.length - 1].detail ?? ""}`
            : ""}
        </p>
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`border-2 p-3.5 ${toneStyle[t.tone]}`}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-mono text-xs font-bold uppercase tracking-wider">{t.title}</p>
                {t.detail && <p className="mt-1 text-xs opacity-90">{t.detail}</p>}
                {t.txHash && (
                  <a
                    href={explorerTxUrl(t.txHash)}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1.5 inline-block font-mono text-xs font-bold underline"
                  >
                    View transaction ↗
                  </a>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                className="border border-current px-2 py-0.5 font-mono text-[10px] font-bold uppercase hover:bg-white/10"
                aria-label={`Close notification: ${t.title}`}
              >
                X
              </button>
            </div>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToasts(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToasts must be used inside ToastProvider");
  return ctx;
}

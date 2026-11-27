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
    info: "border-blue-300 bg-blue-50 text-blue-950",
    success: "border-emerald-300 bg-emerald-50 text-emerald-950",
    error: "border-red-400 bg-red-50 text-red-950",
    warning: "border-amber-300 bg-amber-50 text-amber-950",
  };

  return (
    <ToastContext.Provider value={{ toasts, pushToast, updateToast, dismissToast }}>
      {children}
      <div
        role="region"
        aria-label="Notifications"
        className="fixed bottom-4 right-4 z-50 flex max-w-sm flex-col gap-2"
      >
        <p className="visually-hidden" aria-live="polite">
          {toasts.length > 0
            ? `${toasts[toasts.length - 1].title} ${toasts[toasts.length - 1].detail ?? ""}`
            : ""}
        </p>
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`rounded-lg border p-3 shadow-lg ${toneStyle[t.tone]}`}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold">{t.title}</p>
                {t.detail && <p className="mt-0.5 text-xs opacity-90">{t.detail}</p>}
                {t.txHash && (
                  <a
                    href={explorerTxUrl(t.txHash)}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 inline-block text-xs font-medium underline"
                  >
                    View transaction on explorer
                  </a>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                className="min-h-7 min-w-7 rounded px-2 py-1 text-xs font-semibold hover:bg-black/10"
                aria-label={`Close notification: ${t.title}`}
              >
                Close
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

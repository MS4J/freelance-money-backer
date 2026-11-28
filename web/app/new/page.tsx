"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { parseEther, type Address } from "viem";
import { prepareRecord } from "@/lib/agent";
import {
  ESCROW_ABI,
  getContractFees,
  publicClient,
  requireContractAddress,
  type ContractFeesView,
} from "@/lib/chain";
import {
  APP_NAME,
  formatApproxUsd,
  formatAvax,
  formatBpsPercent,
} from "@/lib/config";
import {
  previewReleaseFees,
  validateNewEscrowForm,
  type ValidationErrors,
} from "@/lib/validation";
import { useWallet } from "@/components/WalletProvider";
import { useToasts } from "@/components/ToastProvider";

function defaultDateInput(daysAhead: number): string {
  const d = new Date(Date.now() + daysAhead * 86400 * 1000);
  return d.toISOString().slice(0, 16);
}

export default function NewEscrowPage() {
  const router = useRouter();
  const { account, isWrongNetwork, sendContractTx } = useWallet();
  const { pushToast } = useToasts();
  const formRef = useRef<HTMLFormElement>(null);

  const [fees, setFees] = useState<ContractFeesView | null>(null);
  const [freelancer, setFreelancer] = useState("");
  const [arb1, setArb1] = useState("");
  const [arb2, setArb2] = useState("");
  const [arb3, setArb3] = useState("");
  const [titles, setTitles] = useState<[string, string, string]>([
    "Milestone 1: Architecture & Setup",
    "Milestone 2: Core Implementation",
    "Milestone 3: Final Delivery & Docs",
  ]);
  const [amounts, setAmounts] = useState<[string, string, string]>([
    "0.01",
    "0.02",
    "0.02",
  ]);
  const [deadlines, setDeadlines] = useState<[string, string, string]>([
    defaultDateInput(7),
    defaultDateInput(14),
    defaultDateInput(21),
  ]);
  const [specText, setSpecText] = useState("");
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submittedAttempt, setSubmittedAttempt] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    getContractFees().then(setFees).catch(() => setFees(null));
  }, []);

  const errors: ValidationErrors = useMemo(
    () =>
      validateNewEscrowForm({
        clientAddress: account ?? "",
        freelancerAddress: freelancer,
        arbitrators: [arb1, arb2, arb3],
        amountsAvax: amounts,
        deadlinesIso: deadlines,
        specText,
      }),
    [account, freelancer, arb1, arb2, arb3, amounts, deadlines, specText]
  );

  const totalApproxWei = useMemo(() => {
    try {
      return amounts.reduce((acc, a) => acc + parseEther(a || "0"), 0n);
    } catch {
      return 0n;
    }
  }, [amounts]);

  const platformFeeBps = fees?.platformFeeBps ?? 50;
  const arbitratorFeeBps = fees?.arbitratorFeeBps ?? 200;
  const maxRevisions = fees?.maxRevisions ?? 2;
  const releasePreview = useMemo(
    () => previewReleaseFees(totalApproxWei, platformFeeBps),
    [totalApproxWei, platformFeeBps]
  );

  const showError = (key: keyof ValidationErrors) =>
    Boolean(errors[key] && (submittedAttempt || touched[key]));

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1024 * 1024) {
      pushToast({
        tone: "error",
        title: "File too large",
        detail: "Spec file must be <= 1 MB.",
      });
      return;
    }
    const text = await file.text();
    setSpecText(text);
    setTouched((prev) => ({ ...prev, spec: true }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmittedAttempt(true);
    setSubmitError(null);

    if (!account) {
      pushToast({
        tone: "warning",
        title: "Connect MetaMask",
        detail: "Connect the client wallet first.",
      });
      return;
    }
    if (isWrongNetwork) {
      pushToast({
        tone: "error",
        title: "Wrong network",
        detail: "Switch to Avalanche Fuji (43113).",
      });
      return;
    }

    if (Object.keys(errors).length > 0) {
      const firstInvalid =
        formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      firstInvalid?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const specBody =
        `# ${APP_NAME} Specification\n` +
        `Milestones: 1) ${titles[0]} (${amounts[0]} AVAX) | 2) ${titles[1]} (${amounts[1]} AVAX) | 3) ${titles[2]} (${amounts[2]} AVAX)\n` +
        `---\n` +
        specText;

      const prepared = await prepareRecord(specBody, "escrow-spec");
      const weiAmounts: [bigint, bigint, bigint] = [
        parseEther(amounts[0]),
        parseEther(amounts[1]),
        parseEther(amounts[2]),
      ];
      const unixDeadlines: [bigint, bigint, bigint] = [
        BigInt(Math.floor(Date.parse(deadlines[0]) / 1000)),
        BigInt(Math.floor(Date.parse(deadlines[1]) / 1000)),
        BigInt(Math.floor(Date.parse(deadlines[2]) / 1000)),
      ];

      const beforeCount = (await publicClient.readContract({
        address: requireContractAddress(),
        abi: ESCROW_ABI,
        functionName: "escrowCount",
      })) as bigint;

      await sendContractTx({
        functionName: "createContract",
        args: [
          freelancer.trim() as Address,
          [
            arb1.trim() as Address,
            arb2.trim() as Address,
            arb3.trim() as Address,
          ],
          prepared.root,
          prepared.cid,
          weiAmounts,
          unixDeadlines,
        ],
        label: "Create Escrow",
      });

      const afterCount = (await publicClient.readContract({
        address: requireContractAddress(),
        abi: ESCROW_ABI,
        functionName: "escrowCount",
      })) as bigint;
      const targetId = afterCount > beforeCount ? afterCount : beforeCount + 1n;
      router.push(`/escrow/${targetId.toString()}`);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Failed to create escrow."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="neo-eyebrow">03 ◆ CLIENT CONTRACT BUILDER</p>
        <h1 className="font-display mt-2 text-5xl leading-none text-[var(--paper)]">
          CREATE <em className="not-italic text-[var(--gold)]">ESCROW</em>
        </h1>
        <div className="neo-title-rule mt-3" aria-hidden="true" />
        <p className="mt-3 max-w-2xl text-sm text-[var(--muted-on-dark)]">
          Your spec is fingerprinted on-chain; the freelancer agrees to these terms and arbitrators on Accept.
        </p>
      </div>

      {/* Upfront Transparent Fee Preview */}
      <div className="border-2 border-[var(--gold)] bg-[var(--ink-surface)] p-4 font-mono text-xs text-[var(--paper)]">
        <p className="font-bold uppercase text-[var(--gold)]">
          ◆ Fee Preview (Snapshotted into this contract)
        </p>
        <p className="mt-1 text-[var(--muted-on-dark)]">
          Platform fee{" "}
          <strong className="text-[var(--paper)]">
            {formatBpsPercent(platformFeeBps)}
          </strong>{" "}
          of each freelancer payout · Arbitration fee{" "}
          <strong className="text-[var(--paper)]">
            {formatBpsPercent(arbitratorFeeBps)}
          </strong>{" "}
          only if a dispute is ruled (0% on normal approval or settlement) · Up to{" "}
          <strong className="text-[var(--paper)]">{maxRevisions}</strong> free fix requests per milestone.
        </p>
      </div>

      <form
        ref={formRef}
        onSubmit={handleSubmit}
        noValidate
        className="neo-ink-card space-y-6 p-6"
      >
        <fieldset className="space-y-4">
          <legend className="font-display text-2xl text-[var(--paper)]">
            01 ◆ Parties &amp; Arbitrators
          </legend>

          <div>
            <label
              htmlFor="freelancer-addr"
              className="block font-mono text-xs uppercase text-[var(--paper)]"
            >
              Freelancer Wallet Address <span aria-hidden="true">*</span>
            </label>
            <input
              id="freelancer-addr"
              name="freelancer"
              type="text"
              required
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              value={freelancer}
              onChange={(e) => setFreelancer(e.target.value)}
              onBlur={() => setTouched((p) => ({ ...p, freelancer: true }))}
              aria-invalid={showError("freelancer")}
              aria-describedby={
                showError("freelancer") ? "freelancer-err" : undefined
              }
              placeholder="0x..."
              className="neo-input mt-1.5 min-h-11 w-full px-3 py-2 font-mono text-sm"
            />
            {showError("freelancer") && (
              <p
                id="freelancer-err"
                role="alert"
                className="mt-1 font-mono text-xs text-[var(--red)]"
              >
                {errors.freelancer}
              </p>
            )}
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            {[
              { id: "arb-1", label: "Arbitrator 1", val: arb1, set: setArb1 },
              { id: "arb-2", label: "Arbitrator 2", val: arb2, set: setArb2 },
              { id: "arb-3", label: "Arbitrator 3", val: arb3, set: setArb3 },
            ].map((item) => (
              <div key={item.id}>
                <label
                  htmlFor={item.id}
                  className="block font-mono text-[11px] uppercase text-[var(--muted-on-dark)]"
                >
                  {item.label} <span aria-hidden="true">*</span>
                </label>
                <input
                  id={item.id}
                  name={item.id}
                  type="text"
                  required
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={item.val}
                  onChange={(e) => item.set(e.target.value)}
                  onBlur={() =>
                    setTouched((p) => ({ ...p, arbitrators: true }))
                  }
                  aria-invalid={showError("arbitrators")}
                  aria-describedby="arb-help"
                  placeholder="0x..."
                  className="neo-input mt-1 min-h-11 w-full px-2.5 py-2 font-mono text-xs"
                />
              </div>
            ))}
          </div>
          <p id="arb-help" className="font-mono text-xs text-[var(--muted-on-dark)]">
            3 distinct wallets, none equal to the client or freelancer.
          </p>
          {showError("arbitrators") && (
            <p role="alert" className="font-mono text-xs text-[var(--red)]">
              {errors.arbitrators}
            </p>
          )}
        </fieldset>

        <fieldset className="space-y-4 border-t-2 border-[var(--border-ink)] pt-5">
          <legend className="font-display text-2xl text-[var(--paper)]">
            02 ◆ 3 Milestones
          </legend>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono uppercase text-[var(--muted-on-dark)]">
              Testnet presets:
            </span>
            {[
              {
                label: "0.01 AVAX",
                vals: ["0.002", "0.004", "0.004"] as [string, string, string],
              },
              {
                label: "0.05 AVAX",
                vals: ["0.01", "0.02", "0.02"] as [string, string, string],
              },
              {
                label: "0.1 AVAX",
                vals: ["0.02", "0.04", "0.04"] as [string, string, string],
              },
            ].map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => setAmounts(p.vals)}
                className="neo-btn-ink px-2.5 py-1 text-[10px]"
              >
                {p.label}
              </button>
            ))}
          </div>

          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="neo-ink-card-elevated grid gap-3 p-3.5 md:grid-cols-3"
            >
              <div>
                <label
                  htmlFor={`m-title-${i}`}
                  className="block font-mono text-[11px] uppercase text-[var(--muted-on-dark)]"
                >
                  Milestone {i + 1} Label
                </label>
                <input
                  id={`m-title-${i}`}
                  name={`title-${i}`}
                  type="text"
                  value={titles[i]}
                  onChange={(e) => {
                    const next = [...titles] as [string, string, string];
                    next[i] = e.target.value;
                    setTitles(next);
                  }}
                  className="neo-input mt-1 min-h-10 w-full px-2.5 py-1.5 text-sm"
                />
              </div>
              <div>
                <label
                  htmlFor={`m-amt-${i}`}
                  className="block font-mono text-[11px] uppercase text-[var(--muted-on-dark)]"
                >
                  Amount (AVAX) <span aria-hidden="true">*</span>
                </label>
                <input
                  id={`m-amt-${i}`}
                  name={`amount-${i}`}
                  type="text"
                  inputMode="decimal"
                  required
                  value={amounts[i]}
                  onChange={(e) => {
                    const next = [...amounts] as [string, string, string];
                    next[i] = e.target.value;
                    setAmounts(next);
                  }}
                  onBlur={() => setTouched((p) => ({ ...p, amounts: true }))}
                  aria-invalid={showError("amounts")}
                  className="neo-input mt-1 min-h-10 w-full px-2.5 py-1.5 font-mono text-sm"
                />
              </div>
              <div>
                <label
                  htmlFor={`m-dl-${i}`}
                  className="block font-mono text-[11px] uppercase text-[var(--muted-on-dark)]"
                >
                  Deadline <span aria-hidden="true">*</span>
                </label>
                <input
                  id={`m-dl-${i}`}
                  name={`deadline-${i}`}
                  type="datetime-local"
                  required
                  value={deadlines[i]}
                  onChange={(e) => {
                    const next = [...deadlines] as [string, string, string];
                    next[i] = e.target.value;
                    setDeadlines(next);
                  }}
                  onBlur={() => setTouched((p) => ({ ...p, deadlines: true }))}
                  aria-invalid={showError("deadlines")}
                  className="neo-input mt-1 min-h-10 w-full px-2.5 py-1.5 text-sm"
                />
              </div>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-[var(--muted-on-dark)]">
            <span>
              Total deposit:{" "}
              <strong className="text-[var(--paper)]">
                {formatAvax(totalApproxWei)}
              </strong>{" "}
              ({formatApproxUsd(totalApproxWei)})
            </span>
            <span>
              Normal payout: Freelancer{" "}
              <strong className="text-[var(--paper)]">
                {formatAvax(releasePreview.freelancerNet)}
              </strong>{" "}
              · Fee {formatAvax(releasePreview.platformFee)}
            </span>
          </div>
          {showError("amounts") && (
            <p role="alert" className="font-mono text-xs text-[var(--red)]">
              {errors.amounts}
            </p>
          )}
          {showError("deadlines") && (
            <p role="alert" className="font-mono text-xs text-[var(--red)]">
              {errors.deadlines}
            </p>
          )}
        </fieldset>

        <fieldset className="space-y-3 border-t-2 border-[var(--border-ink)] pt-5">
          <legend className="font-display text-2xl text-[var(--paper)]">
            03 ◆ Specification Document
          </legend>
          <div>
            <label
              htmlFor="spec-file"
              className="block font-mono text-[11px] uppercase text-[var(--muted-on-dark)]"
            >
              Upload UTF-8 spec (.md / .txt, max 1 MB) or paste below
            </label>
            <input
              id="spec-file"
              name="specFile"
              type="file"
              accept=".txt,.md,.json,.jsonl,text/plain,text/markdown"
              onChange={(e) => void handleFileUpload(e)}
              className="mt-1.5 block font-mono text-xs text-[var(--muted-on-dark)]"
            />
          </div>
          <div>
            <label
              htmlFor="spec-text"
              className="block font-mono text-xs uppercase text-[var(--paper)]"
            >
              Acceptance Criteria &amp; Scope <span aria-hidden="true">*</span>
            </label>
            <textarea
              id="spec-text"
              name="specText"
              rows={6}
              required
              value={specText}
              onChange={(e) => setSpecText(e.target.value)}
              onBlur={() => setTouched((p) => ({ ...p, spec: true }))}
              aria-invalid={showError("spec")}
              aria-describedby={showError("spec") ? "spec-err" : undefined}
              placeholder="- Criterion 1: Responsive dashboard deployed&#10;- Criterion 2: Unit tests passing"
              className="neo-input mt-1.5 w-full p-3 font-mono text-sm"
            />
            {showError("spec") && (
              <p
                id="spec-err"
                role="alert"
                className="mt-1 font-mono text-xs text-[var(--red)]"
              >
                {errors.spec}
              </p>
            )}
          </div>
        </fieldset>

        {submitError && (
          <p
            role="alert"
            className="border-2 border-[var(--red)] bg-[var(--danger-bg)] p-3 font-mono text-xs text-[var(--danger-text)]"
          >
            {submitError}
          </p>
        )}

        <div className="flex items-center justify-end gap-3">
          <button
            type="submit"
            disabled={submitting || isWrongNetwork}
            className="neo-btn-gold min-h-11 px-6 py-2.5 text-xs disabled:opacity-60"
          >
            {submitting ? "Creating Escrow..." : "Create Escrow ↗"}
          </button>
        </div>
      </form>
    </div>
  );
}

import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  ExplorerButton,
  resetExplorerWarningForTests,
} from "../components/ExplorerButton";
import { formatAssistantLabel, formatModelName } from "../lib/config";

const SAMPLE_TX =
  "0x95b709a1776297651f9bddc3a79518911b70f35dc99be44c5bb3a7a92884322d";
const SAMPLE_ADDR = "0x1F89e34895fE620936aA5B2a46A833978A205b49";

describe("ExplorerButton", () => {
  afterEach(() => {
    resetExplorerWarningForTests();
    vi.restoreAllMocks();
  });

  it("renders valid tx, address, contract, and block URLs with rel=noopener noreferrer", () => {
    render(
      <div>
        <ExplorerButton kind="contract" value={SAMPLE_ADDR} label="View escrow contract on Explorer" />
        <ExplorerButton kind="address" value={SAMPLE_ADDR} variant="icon" label="View client on Explorer" />
        <ExplorerButton kind="tx" value={SAMPLE_TX} label="View payout tx on Explorer" />
        <ExplorerButton kind="block" value="61736810" label="View block on Explorer" />
      </div>
    );

    const contractLink = screen.getByRole("link", { name: /View escrow contract on Explorer/i });
    expect(contractLink).toHaveAttribute(
      "href",
      `https://testnet.snowtrace.io/address/${SAMPLE_ADDR}`
    );
    expect(contractLink).toHaveAttribute("target", "_blank");
    expect(contractLink).toHaveAttribute("rel", "noopener noreferrer");

    const addrLink = screen.getByRole("link", { name: /View client on Explorer/i });
    expect(addrLink).toHaveAttribute(
      "href",
      `https://testnet.snowtrace.io/address/${SAMPLE_ADDR}`
    );

    const txLink = screen.getByRole("link", { name: /View payout tx on Explorer/i });
    expect(txLink).toHaveAttribute(
      "href",
      `https://testnet.snowtrace.io/tx/${SAMPLE_TX}`
    );

    const blockLink = screen.getByRole("link", { name: /View block on Explorer/i });
    expect(blockLink).toHaveAttribute(
      "href",
      "https://testnet.snowtrace.io/block/61736810"
    );
  });

  it("hides and logs one warning when NEXT_PUBLIC_EXPLORER_BASE is missing", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { container } = render(
      <div>
        <ExplorerButton kind="tx" value={SAMPLE_TX} explorerBase="" />
        <ExplorerButton kind="address" value={SAMPLE_ADDR} explorerBase="" />
      </div>
    );
    expect(container.querySelectorAll("a").length).toBe(0);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});

describe("AI model label helpers", () => {
  it("maps known Llama model ids and falls back to raw id", () => {
    expect(formatModelName("llama-3.3-70b-versatile")).toBe("Llama 3.3 70B");
    expect(formatModelName("llama-3.1-8b-instant")).toBe("Llama 3.1 8B");
    expect(formatModelName("custom-model-x")).toBe("custom-model-x");
  });

  it("formats live and mock assistant labels accurately", () => {
    expect(
      formatAssistantLabel({
        groqMode: "live",
        provider: "Groq",
        model: "llama-3.3-70b-versatile",
      })
    ).toBe("AI assistant: Llama 3.3 70B on Groq");
    expect(
      formatAssistantLabel({
        groqMode: "mock",
        provider: "Groq",
        model: "mock",
      })
    ).toBe("AI assistant: demo/mock mode");
  });
});

import React from "react";
import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { TamperPanel } from "../components/TamperPanel";
import {
  anchoredRoot,
  buildManifest,
  leafHash,
  RecordKind,
  ZERO32,
} from "../lib/merkle";
import { toBytes } from "viem";

const SAMPLE = "Line 1: API built\nLine 2: Tests green\nLine 3: Docs complete";
const MANIFEST = buildManifest(SAMPLE);

describe("TamperPanel", () => {
  it("renders GREEN when current text matches on-chain anchored fingerprint and shows ExplorerButton", async () => {
    render(
      <TamperPanel
        title="Spec"
        escrowId={1n}
        kind={RecordKind.Spec}
        index={0}
        cid="local:abc"
        anchoredRootOnChain={MANIFEST.root}
        anchoredAt={1700000000}
        contractAddress="0x1111111111111111111111111111111111111111"
        pollIntervalMs={0}
        loaders={{
          loadText: async () => SAMPLE,
          verifyOnChain: async (_id, root) =>
            root.toLowerCase() === MANIFEST.root.toLowerCase(),
        }}
      />
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Verified: matches on-chain fingerprint/i)
      ).toBeInTheDocument();
    });
    const explorerLink = screen.getByRole("link", {
      name: /View on Explorer/i,
    });
    expect(explorerLink).toHaveAttribute(
      "href",
      "https://testnet.snowtrace.io/address/0x1111111111111111111111111111111111111111"
    );
  });

  it("renders RED with exact line number when tampered and manifest is valid", async () => {
    const altered = SAMPLE.replace("Line 2: Tests green", "Line 2: Tests FAKE");
    render(
      <TamperPanel
        title="Deliverable"
        escrowId={1n}
        kind={RecordKind.Delivery}
        index={0}
        cid="local:abc"
        anchoredRootOnChain={MANIFEST.root}
        anchoredAt={1700000000}
        contractAddress="0x1111111111111111111111111111111111111111"
        pollIntervalMs={0}
        loaders={{
          loadText: async () => altered,
          loadManifest: async () => MANIFEST,
          verifyOnChain: async (_id, root) =>
            root.toLowerCase() === MANIFEST.root.toLowerCase(),
        }}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/Line 2 tampered/i)).toBeInTheDocument();
      expect(screen.getByText(/L2: Line 2: Tests FAKE/i)).toBeInTheDocument();
    });
  });

  it("renders RED 'Manifest not trustworthy' if manifest root mismatches on-chain root", async () => {
    const forgedManifest = {
      ...MANIFEST,
      leaves: [...MANIFEST.leaves],
    };
    forgedManifest.leaves[0] = leafHash(0, toBytes("forged"));

    render(
      <TamperPanel
        title="Deliverable"
        escrowId={1n}
        kind={RecordKind.Delivery}
        index={0}
        cid="local:abc"
        anchoredRootOnChain={MANIFEST.root}
        anchoredAt={1700000000}
        contractAddress="0x1111111111111111111111111111111111111111"
        pollIntervalMs={0}
        loaders={{
          loadText: async () => SAMPLE + "\nextra",
          loadManifest: async () => forgedManifest,
          verifyOnChain: async (_id, root) =>
            root.toLowerCase() === anchoredRoot(SAMPLE).toLowerCase(),
        }}
      />
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Manifest not trustworthy/i)
      ).toBeInTheDocument();
    });
  });

  it("renders GREY when record is not fingerprinted on-chain yet", async () => {
    render(
      <TamperPanel
        title="Client Evidence"
        escrowId={1n}
        kind={RecordKind.EvidenceClient}
        index={0}
        cid={null}
        anchoredRootOnChain={ZERO32}
        anchoredAt={0}
        contractAddress="0x1111111111111111111111111111111111111111"
        pollIntervalMs={0}
      />
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Not fingerprinted on-chain yet/i)
      ).toBeInTheDocument();
    });
  });
});

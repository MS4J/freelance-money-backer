"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  createWalletClient,
  custom,
  type Address,
  type Hex,
} from "viem";
import {
  ACTIVE_CHAIN_ID,
  FUJI_RPC_URL,
  EXPLORER_BASE,
  fujiChain,
} from "@/lib/config";
import {
  decodeContractError,
  ESCROW_ABI,
  publicClient,
  requireContractAddress,
} from "@/lib/chain";
import { useToasts } from "./ToastProvider";

interface Eip1193Provider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: any[]) => void) => void;
  removeListener?: (event: string, listener: (...args: any[]) => void) => void;
  isCoreWallet?: boolean;
  isAvalanche?: boolean;
}

interface Eip6963ProviderDetail {
  info: { uuid: string; name: string; rdns: string; icon?: string };
  provider: Eip1193Provider;
}

interface WalletContextValue {
  account?: Address;
  chainId?: number;
  providerName: string;
  isConnecting: boolean;
  isWrongNetwork: boolean;
  hasProvider: boolean;
  connect: () => Promise<void>;
  disconnect: () => void;
  switchToFuji: () => Promise<void>;
  sendContractTx: (args: {
    functionName: string;
    args?: unknown[];
    value?: bigint;
    label: string;
  }) => Promise<Hex>;
}

const WalletContext = createContext<WalletContextValue | null>(null);

function pickPreferredProvider(
  discovered: Eip6963ProviderDetail[]
): { provider: Eip1193Provider; name: string } | null {
  const core6963 = discovered.find(
    (d) =>
      d.info.rdns.toLowerCase().includes("avax") ||
      d.info.name.toLowerCase().includes("core")
  );
  if (core6963) return { provider: core6963.provider, name: core6963.info.name };

  if (typeof window !== "undefined") {
    const win = window as any;
    if (win.avalanche) return { provider: win.avalanche, name: "Core Wallet" };
    if (discovered.length > 0) {
      return { provider: discovered[0].provider, name: discovered[0].info.name };
    }
    if (win.ethereum) {
      const name = win.ethereum.isCoreWallet ? "Core Wallet" : "Browser Wallet";
      return { provider: win.ethereum, name };
    }
  }
  return null;
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const { pushToast, updateToast } = useToasts();
  const [discovered, setDiscovered] = useState<Eip6963ProviderDetail[]>([]);
  const [account, setAccount] = useState<Address | undefined>(undefined);
  const [chainId, setChainId] = useState<number | undefined>(undefined);
  const [isConnecting, setIsConnecting] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onAnnounce = (event: Event) => {
      const detail = (event as CustomEvent<Eip6963ProviderDetail>).detail;
      if (!detail?.provider) return;
      setDiscovered((prev) =>
        prev.some((x) => x.info.uuid === detail.info.uuid) ? prev : [...prev, detail]
      );
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    return () => {
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
    };
  }, []);

  const selected = useMemo(() => pickPreferredProvider(discovered), [discovered]);

  useEffect(() => {
    const prov = selected?.provider;
    if (!prov) return;

    let mounted = true;
    (async () => {
      try {
        const [accs, cidHex] = await Promise.all([
          prov.request({ method: "eth_accounts" }) as Promise<string[]>,
          prov.request({ method: "eth_chainId" }) as Promise<string>,
        ]);
        if (!mounted) return;
        if (accs?.[0]) setAccount(accs[0] as Address);
        if (cidHex) setChainId(parseInt(cidHex, 16));
      } catch {
        // silent initial probe
      }
    })();

    const onAccounts = (accs: string[]) => {
      setAccount(accs?.[0] ? (accs[0] as Address) : undefined);
    };
    const onChain = (cidHex: string) => {
      setChainId(parseInt(cidHex, 16));
    };

    prov.on?.("accountsChanged", onAccounts);
    prov.on?.("chainChanged", onChain);
    return () => {
      mounted = false;
      prov.removeListener?.("accountsChanged", onAccounts);
      prov.removeListener?.("chainChanged", onChain);
    };
  }, [selected]);

  const switchToFuji = useCallback(async () => {
    const prov = selected?.provider;
    if (!prov) return;
    const hexChain = `0x${ACTIVE_CHAIN_ID.toString(16)}`;
    try {
      await prov.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: hexChain }],
      });
      setChainId(ACTIVE_CHAIN_ID);
    } catch (err: any) {
      if (err?.code === 4902 || String(err?.message || "").includes("Unrecognized chain")) {
        await prov.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: hexChain,
              chainName: fujiChain.name,
              nativeCurrency: { name: "Avalanche", symbol: "AVAX", decimals: 18 },
              rpcUrls: [FUJI_RPC_URL],
              blockExplorerUrls: [EXPLORER_BASE],
            },
          ],
        });
        setChainId(ACTIVE_CHAIN_ID);
      } else {
        throw err;
      }
    }
  }, [selected]);

  const connect = useCallback(async () => {
    const prov = selected?.provider;
    if (!prov) {
      pushToast({
        tone: "warning",
        title: "Core Wallet not detected",
        detail: "Install Core Wallet (or an EIP-6963 wallet) to sign transactions.",
      });
      return;
    }
    setIsConnecting(true);
    try {
      const accs = (await prov.request({
        method: "eth_requestAccounts",
      })) as string[];
      const cidHex = (await prov.request({
        method: "eth_chainId",
      })) as string;
      const cid = parseInt(cidHex, 16);
      setAccount(accs?.[0] ? (accs[0] as Address) : undefined);
      setChainId(cid);
      if (cid !== ACTIVE_CHAIN_ID) {
        await switchToFuji();
      }
    } catch (err) {
      pushToast({
        tone: "error",
        title: "Wallet connection failed",
        detail: decodeContractError(err),
      });
    } finally {
      setIsConnecting(false);
    }
  }, [selected, pushToast, switchToFuji]);

  const disconnect = useCallback(() => {
    setAccount(undefined);
  }, []);

  const isWrongNetwork = Boolean(
    account && chainId !== undefined && chainId !== ACTIVE_CHAIN_ID
  );

  const sendContractTx = useCallback(
    async (params: {
      functionName: string;
      args?: unknown[];
      value?: bigint;
      label: string;
    }): Promise<Hex> => {
      if (!selected?.provider || !account) {
        throw new Error("Connect Core Wallet before submitting transactions.");
      }
      if (isWrongNetwork) {
        throw new Error(`Wrong network: switch your wallet to ${fujiChain.name} (${ACTIVE_CHAIN_ID}).`);
      }
      const address = requireContractAddress();
      const walletClient = createWalletClient({
        account,
        chain: fujiChain,
        transport: custom(selected.provider),
      });

      const toastId = pushToast({
        tone: "info",
        title: `${params.label} — awaiting signature`,
        detail: "Confirm the transaction in Core Wallet.",
      });

      try {
        const { request } = await publicClient.simulateContract({
          address,
          abi: ESCROW_ABI,
          functionName: params.functionName,
          args: params.args ?? [],
          value: params.value,
          account,
        });
        const hash = await walletClient.writeContract(request as any);
        updateToast(toastId, {
          tone: "info",
          title: `${params.label} — pending confirmation`,
          detail: "Waiting for Fuji block confirmation...",
          txHash: hash,
        });
        const receipt = await publicClient.waitForTransactionReceipt({ hash });
        if (receipt.status !== "success") {
          throw new Error("Transaction reverted on-chain.");
        }
        updateToast(toastId, {
          tone: "success",
          title: `${params.label} — confirmed`,
          detail: `Confirmed in block #${receipt.blockNumber}.`,
          txHash: hash,
        });
        return hash;
      } catch (err) {
        const msg = decodeContractError(err);
        updateToast(toastId, {
          tone: "error",
          title: `${params.label} — failed`,
          detail: msg,
        });
        throw new Error(msg);
      }
    },
    [selected, account, isWrongNetwork, pushToast, updateToast]
  );

  return (
    <WalletContext.Provider
      value={{
        account,
        chainId,
        providerName: selected?.name ?? "None",
        isConnecting,
        isWrongNetwork,
        hasProvider: Boolean(selected),
        connect,
        disconnect,
        switchToFuji,
        sendContractTx,
      }}
    >
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used inside WalletProvider");
  return ctx;
}

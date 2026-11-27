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
  FUJI_CHAIN_ID,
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

export interface Eip1193Provider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: any[]) => void) => void;
  removeListener?: (event: string, listener: (...args: any[]) => void) => void;
  isMetaMask?: boolean;
  isCoreWallet?: boolean;
  isAvalanche?: boolean;
}

export interface Eip6963ProviderDetail {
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

/** Discover EIP-6963 providers preferring MetaMask; fall back to other EIP-6963 wallets, then window.ethereum. */
export function pickPreferredProvider(
  discovered: Eip6963ProviderDetail[],
  fallbackEthereum?: Eip1193Provider | null
): { provider: Eip1193Provider; name: string } | null {
  const mm6963 = discovered.find(
    (d) =>
      d.info.rdns.toLowerCase() === "io.metamask" ||
      d.info.rdns.toLowerCase().includes("metamask") ||
      d.info.name.toLowerCase().includes("metamask")
  );
  if (mm6963) return { provider: mm6963.provider, name: mm6963.info.name };

  if (discovered.length > 0) {
    return { provider: discovered[0].provider, name: discovered[0].info.name };
  }

  const eth =
    fallbackEthereum !== undefined
      ? fallbackEthereum
      : typeof window !== "undefined"
      ? ((window as any).ethereum as Eip1193Provider | undefined)
      : undefined;

  if (eth) {
    const name = eth.isMetaMask ? "MetaMask" : "Browser Wallet";
    return { provider: eth, name };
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
    const hexChain = "0xa869";
    try {
      await prov.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: hexChain }],
      });
      setChainId(FUJI_CHAIN_ID);
    } catch (err: any) {
      if (err?.code === 4902 || String(err?.message || "").includes("Unrecognized chain")) {
        await prov.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: hexChain,
              chainName: "Avalanche Fuji C-Chain",
              nativeCurrency: { name: "Avalanche", symbol: "AVAX", decimals: 18 },
              rpcUrls: [FUJI_RPC_URL],
              blockExplorerUrls: [EXPLORER_BASE],
            },
          ],
        });
        setChainId(FUJI_CHAIN_ID);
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
        title: "MetaMask not detected",
        detail: "Install MetaMask (or an EIP-6963 wallet) to sign Avalanche Fuji transactions.",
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
      if (cid !== FUJI_CHAIN_ID) {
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
    account && chainId !== undefined && chainId !== FUJI_CHAIN_ID
  );

  const sendContractTx = useCallback(
    async (params: {
      functionName: string;
      args?: unknown[];
      value?: bigint;
      label: string;
    }): Promise<Hex> => {
      if (!selected?.provider || !account) {
        throw new Error("Connect MetaMask before submitting transactions.");
      }
      if (isWrongNetwork) {
        throw new Error("Wrong network: switch MetaMask to Avalanche Fuji C-Chain (43113).");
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
        detail: "Confirm the transaction in MetaMask.",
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

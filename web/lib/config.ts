import { defineChain, formatEther, type Address } from "viem";

export const FUJI_CHAIN_ID = 43113;
export const LOCAL_CHAIN_ID = 31337;

const rawChainId = Number(process.env.NEXT_PUBLIC_CHAIN_ID || FUJI_CHAIN_ID);
if (rawChainId !== FUJI_CHAIN_ID && rawChainId !== LOCAL_CHAIN_ID) {
  throw new Error(
    `Unsupported chainId ${rawChainId}: testnet (43113) or local Hardhat (31337) only.`
  );
}
export const ACTIVE_CHAIN_ID = rawChainId;

export const FUJI_RPC_URL =
  process.env.NEXT_PUBLIC_FUJI_RPC_URL ||
  (ACTIVE_CHAIN_ID === LOCAL_CHAIN_ID
    ? "http://127.0.0.1:8545"
    : "https://api.avax-test.network/ext/bc/C/rpc");

export const EXPLORER_BASE = (
  process.env.NEXT_PUBLIC_EXPLORER_BASE || "https://testnet.snowtrace.io"
).replace(/\/+$/, "");

export const fujiChain = defineChain({
  id: ACTIVE_CHAIN_ID,
  name:
    ACTIVE_CHAIN_ID === LOCAL_CHAIN_ID
      ? "Hardhat Localhost"
      : "Avalanche Fuji C-Chain",
  nativeCurrency: { name: "Avalanche", symbol: "AVAX", decimals: 18 },
  rpcUrls: {
    default: {
      http: [FUJI_RPC_URL],
    },
  },
  blockExplorers: {
    default: {
      name: "Snowtrace Testnet",
      url: EXPLORER_BASE,
    },
  },
  testnet: true,
});

export const CONTRACT_ADDRESS = (
  process.env.NEXT_PUBLIC_CONTRACT_ADDRESS || ""
).trim() as Address | "";

export const AGENT_URL = (
  process.env.NEXT_PUBLIC_AGENT_URL || "http://localhost:8000"
).replace(/\/+$/, "");

export const DEPLOY_BLOCK = BigInt(
  process.env.NEXT_PUBLIC_DEPLOY_BLOCK || "0"
);

export const IPFS_GATEWAY = (
  process.env.NEXT_PUBLIC_IPFS_GATEWAY || "https://gateway.pinata.cloud/ipfs"
).replace(/\/+$/, "");

export const AVAX_USD_APPROX = Number(
  process.env.NEXT_PUBLIC_AVAX_USD_APPROX || "25"
);

export function explorerAddressUrl(address: string): string {
  return `${EXPLORER_BASE}/address/${address}`;
}

export function explorerTxUrl(txHash: string): string {
  return `${EXPLORER_BASE}/tx/${txHash}`;
}

export function formatAvax(wei: bigint): string {
  const num = Number(formatEther(wei));
  if (!Number.isFinite(num)) return `${formatEther(wei)} AVAX`;
  return `${num.toFixed(4).replace(/\.?0+$/, "") || "0"} AVAX`;
}

export function formatApproxUsd(wei: bigint): string {
  if (!Number.isFinite(AVAX_USD_APPROX) || AVAX_USD_APPROX <= 0) return "";
  const usd = Number(formatEther(wei)) * AVAX_USD_APPROX;
  return `~$${usd.toFixed(2)} USD (testnet stand-in)`;
}

export function shortAddr(addr: string): string {
  if (!addr || addr.length < 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function shortHash(hash: string): string {
  if (!hash || hash.length < 18) return hash;
  return `${hash.slice(0, 10)}…${hash.slice(-6)}`;
}

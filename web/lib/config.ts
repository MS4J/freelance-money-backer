import { defineChain, formatEther, type Address } from "viem";

export const FUJI_CHAIN_ID = 43113;

const DEFAULT_FUJI_RPCS = [
  "https://avalanche-fuji-c-chain-rpc.publicnode.com",
  "https://avalanche-fuji-c-chain.publicnode.com",
  "https://avalanche-fuji.drpc.org",
  "https://api.avax-test.network/ext/bc/C/rpc",
];

const envRpc = (process.env.NEXT_PUBLIC_FUJI_RPC_URL || "").trim();
const isLegacyAvaxRpc = envRpc === "https://api.avax-test.network/ext/bc/C/rpc";

export const FUJI_RPC_URLS: string[] = Array.from(
  new Set(
    envRpc && !isLegacyAvaxRpc
      ? [envRpc, ...DEFAULT_FUJI_RPCS]
      : [...DEFAULT_FUJI_RPCS]
  )
);

export const FUJI_RPC_URL = FUJI_RPC_URLS[0];

export const EXPLORER_BASE = (
  process.env.NEXT_PUBLIC_EXPLORER_BASE || "https://testnet.snowtrace.io"
).replace(/\/+$/, "");

export const fujiChain = defineChain({
  id: FUJI_CHAIN_ID,
  name: "Avalanche Fuji C-Chain",
  nativeCurrency: { name: "Avalanche", symbol: "AVAX", decimals: 18 },
  rpcUrls: {
    default: {
      http: FUJI_RPC_URLS,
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

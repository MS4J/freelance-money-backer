import { defineChain, formatEther, type Address } from "viem";

export const APP_NAME = "Freelance Money Backer";
export const APP_SHORT_NAME = "FM Backer";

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
  process.env.NEXT_PUBLIC_EXPLORER_BASE ?? "https://testnet.snowtrace.io"
)
  .trim()
  .replace(/\/+$/, "");

export const EXPLORER_TX_PATH = (
  process.env.NEXT_PUBLIC_EXPLORER_TX_PATH || "/tx/{hash}"
).trim();

export const EXPLORER_ADDRESS_PATH = (
  process.env.NEXT_PUBLIC_EXPLORER_ADDRESS_PATH || "/address/{address}"
).trim();

export const EXPLORER_BLOCK_PATH = (
  process.env.NEXT_PUBLIC_EXPLORER_BLOCK_PATH || "/block/{block}"
).trim();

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
      url: EXPLORER_BASE || "https://testnet.snowtrace.io",
    },
  },
  testnet: true,
});

export const DEFAULT_V2_CONTRACT_ADDRESS =
  "0x51458d645b20C0e2AE427CE5F30371C86Cf301AC" as Address;
export const DEFAULT_V2_DEPLOY_BLOCK = 61755958n;

const SUPERSEDED_V1_ADDRESSES = new Set([
  "0x1f89e34895fe620936aa5b2a46a833978a205b49",
  "0x6305730e8f2f2d3116465b08f5f38d5ec841cb0f",
]);

const rawEnvContract = (process.env.NEXT_PUBLIC_CONTRACT_ADDRESS || "").trim();
const isSupersededV1 =
  rawEnvContract.length > 0 &&
  SUPERSEDED_V1_ADDRESSES.has(rawEnvContract.toLowerCase());

export const CONTRACT_ADDRESS = (
  !rawEnvContract || isSupersededV1
    ? DEFAULT_V2_CONTRACT_ADDRESS
    : rawEnvContract
) as Address;

export const DEFAULT_CLOUD_AGENT_URL =
  "https://freelance-money-backer-agent.vercel.app";

const rawEnvAgent = (process.env.NEXT_PUBLIC_AGENT_URL || "").trim();
const isLocalhostAgent = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i.test(
  rawEnvAgent
);

export const AGENT_URL = (
  !rawEnvAgent || (process.env.NODE_ENV === "production" && isLocalhostAgent)
    ? DEFAULT_CLOUD_AGENT_URL
    : rawEnvAgent
).replace(/\/+$/, "");

const rawDeployBlock = (process.env.NEXT_PUBLIC_DEPLOY_BLOCK || "").trim();
export const DEPLOY_BLOCK =
  !rawEnvContract || isSupersededV1 || !rawDeployBlock
    ? DEFAULT_V2_DEPLOY_BLOCK
    : BigInt(rawDeployBlock);

export const IPFS_GATEWAY = (
  process.env.NEXT_PUBLIC_IPFS_GATEWAY || "https://gateway.pinata.cloud/ipfs"
).replace(/\/+$/, "");

export const AVAX_USD_APPROX = Number(
  process.env.NEXT_PUBLIC_AVAX_USD_APPROX || "25"
);

export type ExplorerKind = "tx" | "address" | "contract" | "block";

export function buildExplorerUrl(
  kind: ExplorerKind,
  value: string,
  baseOverride?: string
): string | null {
  const base = (baseOverride !== undefined ? baseOverride : EXPLORER_BASE)
    .trim()
    .replace(/\/+$/, "");
  const cleanVal = value.trim();
  if (!base || !cleanVal) return null;

  if (kind === "tx") {
    return `${base}${EXPLORER_TX_PATH.replace("{hash}", encodeURIComponent(cleanVal))}`;
  }
  if (kind === "block") {
    return `${base}${EXPLORER_BLOCK_PATH.replace("{block}", encodeURIComponent(cleanVal))}`;
  }
  return `${base}${EXPLORER_ADDRESS_PATH.replace("{address}", encodeURIComponent(cleanVal))}`;
}

export function explorerAddressUrl(address: string): string {
  return buildExplorerUrl("address", address) ?? "";
}

export function explorerTxUrl(txHash: string): string {
  return buildExplorerUrl("tx", txHash) ?? "";
}

const KNOWN_MODEL_NAMES: Record<string, string> = {
  "llama-3.3-70b-versatile": "Llama 3.3 70B",
  "llama-3.1-8b-instant": "Llama 3.1 8B",
  "llama-3.1-70b-versatile": "Llama 3.1 70B",
  "llama-3.2-90b-vision-preview": "Llama 3.2 90B",
  "llama3-70b-8192": "Llama 3 70B",
  "llama3-8b-8192": "Llama 3 8B",
  "meta-llama/llama-4-scout-17b-16e-instruct": "Llama 4 Scout 17B",
  "meta-llama/llama-4-maverick-17b-128e-instruct": "Llama 4 Maverick 17B",
  "qwen/qwen3.8-27b": "Qwen 3.8 27B",
  "allam-2-7b": "ALLaM 2 7B",
};

export function formatModelName(id: string | undefined | null): string {
  const clean = (id || "").trim();
  if (!clean) return "Unknown model";
  return KNOWN_MODEL_NAMES[clean] ?? KNOWN_MODEL_NAMES[clean.toLowerCase()] ?? clean;
}

export function formatAssistantLabel(health: {
  groqMode?: "live" | "mock";
  provider?: string;
  model?: string;
  groqModel?: string;
} | null): string {
  if (!health) return "AI assistant: offline";
  if (health.groqMode === "mock") return "AI assistant: demo/mock mode";
  const modelId = health.model || health.groqModel || "";
  const provider = health.provider || "Groq";
  return `AI assistant: ${formatModelName(modelId)} on ${provider}`;
}

export function formatAvax(wei: bigint): string {
  const num = Number(formatEther(wei));
  if (!Number.isFinite(num)) return `${formatEther(wei)} AVAX`;
  return `${num.toFixed(4).replace(/\.?0+$/, "") || "0"} AVAX`;
}

export function formatBpsPercent(bps: number): string {
  const pct = bps / 100;
  return `${pct % 1 === 0 ? pct.toFixed(0) : pct.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")}%`;
}

export function formatApproxUsd(wei: bigint): string {
  if (!Number.isFinite(AVAX_USD_APPROX) || AVAX_USD_APPROX <= 0) return "";
  const usd = Number(formatEther(wei)) * AVAX_USD_APPROX;
  return `~$${usd.toFixed(2)}`;
}

export function shortAddr(addr: string): string {
  if (!addr || addr.length < 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function shortHash(hash: string): string {
  if (!hash || hash.length < 18) return hash;
  return `${hash.slice(0, 10)}…${hash.slice(-6)}`;
}

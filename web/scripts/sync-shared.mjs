import { copyFileSync, existsSync, readFileSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const webDir = join(__dirname, "..");
const sharedDir = join(webDir, "..", "shared");

const abiSrc = join(sharedDir, "FreelanceEscrow.abi.json");
const abiDst = join(webDir, "lib", "abi.json");
copyFileSync(abiSrc, abiDst);
console.log(`Copied ABI to ${abiDst}`);

const deployPath = join(sharedDir, "deployment.json");
if (existsSync(deployPath)) {
  const dep = JSON.parse(readFileSync(deployPath, "utf8"));
  const envLocalPath = join(webDir, ".env.local");
  const existing = new Map();
  if (existsSync(envLocalPath)) {
    for (const line of readFileSync(envLocalPath, "utf8").split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (m) existing.set(m[1], m[2]);
    }
  }
  const updates = {
    NEXT_PUBLIC_CONTRACT_ADDRESS: dep.address || existing.get("NEXT_PUBLIC_CONTRACT_ADDRESS") || "",
    NEXT_PUBLIC_FUJI_RPC_URL:
      existing.get("NEXT_PUBLIC_FUJI_RPC_URL") || "https://avalanche-fuji-c-chain-rpc.publicnode.com",
    NEXT_PUBLIC_EXPLORER_BASE:
      dep.explorerBase || existing.get("NEXT_PUBLIC_EXPLORER_BASE") || "https://testnet.snowtrace.io",
    NEXT_PUBLIC_EXPLORER_TX_PATH: existing.get("NEXT_PUBLIC_EXPLORER_TX_PATH") || "/tx/{hash}",
    NEXT_PUBLIC_EXPLORER_ADDRESS_PATH: existing.get("NEXT_PUBLIC_EXPLORER_ADDRESS_PATH") || "/address/{address}",
    NEXT_PUBLIC_AGENT_URL: existing.get("NEXT_PUBLIC_AGENT_URL") || "http://localhost:8000",
    NEXT_PUBLIC_DEPLOY_BLOCK:
      dep.deployBlock !== null && dep.deployBlock !== undefined
        ? String(dep.deployBlock)
        : existing.get("NEXT_PUBLIC_DEPLOY_BLOCK") || "0",
    NEXT_PUBLIC_IPFS_GATEWAY:
      existing.get("NEXT_PUBLIC_IPFS_GATEWAY") || "https://gateway.pinata.cloud/ipfs",
    NEXT_PUBLIC_AVAX_USD_APPROX: existing.get("NEXT_PUBLIC_AVAX_USD_APPROX") || "25",
  };
  const out = Object.entries(updates)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  writeFileSync(envLocalPath, out + "\n");
  console.log(`Synced ${envLocalPath}`);
}

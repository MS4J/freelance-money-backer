/**
 * Generates 6 test-only wallets (client, freelancer, arbitrator1-3, agent).
 * - Writes private keys ONLY into git-ignored .env.test at repo root (refuses to overwrite).
 * - Copies AGENT_PRIVATE_KEY into agent/.env and AI_AGENT_ADDRESS into contracts/.env without printing keys.
 * - Prints public addresses ONLY.
 */
import { existsSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { ethers } from "ethers";

const ROOT = join(__dirname, "..", "..");
const ENV_TEST_PATH = join(ROOT, ".env.test");
const AGENT_ENV_PATH = join(ROOT, "agent", ".env");
const CONTRACTS_ENV_PATH = join(ROOT, "contracts", ".env");

function upsertEnvVar(filePath: string, key: string, value: string): void {
  const existing = existsSync(filePath) ? readFileSync(filePath, "utf8") : "";
  const lines = existing.split(/\r?\n/);
  let found = false;
  const updated = lines.map((line) => {
    if (new RegExp(`^\\s*${key}=`).test(line)) {
      found = true;
      return `${key}=${value}`;
    }
    return line;
  });
  if (!found) {
    if (updated.length > 0 && updated[updated.length - 1] !== "") updated.push("");
    updated.push(`${key}=${value}`);
  }
  writeFileSync(filePath, updated.join("\n").replace(/\n+$/, "\n"), "utf8");
}

function main() {
  if (existsSync(ENV_TEST_PATH)) {
    throw new Error(
      `Refusing to overwrite existing ${ENV_TEST_PATH}. Remove it manually only if you intend to regenerate test wallets.`
    );
  }

  const wallets = {
    client: ethers.Wallet.createRandom(),
    freelancer: ethers.Wallet.createRandom(),
    arbitrator1: ethers.Wallet.createRandom(),
    arbitrator2: ethers.Wallet.createRandom(),
    arbitrator3: ethers.Wallet.createRandom(),
    agent: ethers.Wallet.createRandom(),
  };

  const envTestBody = [
    "# Auto-generated TEST-ONLY wallets for Avalanche Fuji (chainId 43113). NEVER commit or use on mainnet.",
    "E2E_RPC_URL=https://api.avax-test.network/ext/bc/C/rpc",
    "AGENT_URL=http://127.0.0.1:8000",
    "EXPLORER_BASE_URL=https://testnet.snowtrace.io",
    "DEPLOYMENT_PATH=shared/deployment.json",
    "TESTING_DEPLOYMENT_PATH=shared/deployment.testing.json",
    "ABI_PATH=shared/FreelanceEscrow.abi.json",
    "LOCAL_STORAGE_DIR=agent/.local_store",
    `CLIENT_PRIVATE_KEY=${wallets.client.privateKey}`,
    `FREELANCER_PRIVATE_KEY=${wallets.freelancer.privateKey}`,
    `ARBITRATOR1_PRIVATE_KEY=${wallets.arbitrator1.privateKey}`,
    `ARBITRATOR2_PRIVATE_KEY=${wallets.arbitrator2.privateKey}`,
    `ARBITRATOR3_PRIVATE_KEY=${wallets.arbitrator3.privateKey}`,
    `AGENT_PRIVATE_KEY=${wallets.agent.privateKey}`,
    "",
  ].join("\n");

  writeFileSync(ENV_TEST_PATH, envTestBody, "utf8");
  upsertEnvVar(AGENT_ENV_PATH, "AGENT_PRIVATE_KEY", wallets.agent.privateKey);
  upsertEnvVar(CONTRACTS_ENV_PATH, "AI_AGENT_ADDRESS", wallets.agent.address);

  console.log("Generated 6 TEST-ONLY Fuji wallets (private keys written to .env.test & agent/.env; never printed):");
  console.log(`  client:      ${wallets.client.address}`);
  console.log(`  freelancer:  ${wallets.freelancer.address}`);
  console.log(`  arbitrator1: ${wallets.arbitrator1.address}`);
  console.log(`  arbitrator2: ${wallets.arbitrator2.address}`);
  console.log(`  arbitrator3: ${wallets.arbitrator3.address}`);
  console.log(`  agent:       ${wallets.agent.address} (written to contracts/.env as AI_AGENT_ADDRESS)`);
}

main();

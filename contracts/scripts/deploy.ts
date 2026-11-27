import { ethers, network } from "hardhat";
import { writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { exportAbi } from "./export-abi";

const FAUCET_MSG =
  "Fund the deployer address with test AVAX from the Fuji faucet " +
  "https://build.avax.network/console/primary-network/faucet, then re-run.";

function envWindow(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`${name} must be a positive integer (seconds), got "${raw}"`);
  }
  return n;
}

async function main() {
  if (network.name !== "fuji") {
    throw new Error(`Refusing to deploy to "${network.name}". Avalanche Fuji (chainId 43113) ONLY.`);
  }

  // Hard network guard: call eth_chainId directly on the configured RPC.
  const chainHex = (await ethers.provider.send("eth_chainId", [])) as string;
  const chainId = parseInt(chainHex, 16);
  if (chainId !== 43113) {
    throw new Error(`ABORT: eth_chainId returned ${chainId} (${chainHex}); expected 43113 (Avalanche Fuji).`);
  }

  const signers = await ethers.getSigners();
  if (signers.length === 0) throw new Error(`DEPLOYER_PRIVATE_KEY is missing or invalid. ${FAUCET_MSG}`);
  const deployer = signers[0];
  const balance = await ethers.provider.getBalance(deployer.address);
  if (balance === 0n) {
    throw new Error(`Deployer ${deployer.address} has zero Fuji balance. ${FAUCET_MSG}`);
  }

  const aiAgentRaw = process.env.AI_AGENT_ADDRESS?.trim();
  if (!aiAgentRaw || !ethers.isAddress(aiAgentRaw)) {
    throw new Error("AI_AGENT_ADDRESS is missing or invalid in contracts/.env.");
  }
  const aiAgent = ethers.getAddress(aiAgentRaw);
  if (aiAgent === ethers.ZeroAddress) throw new Error("AI_AGENT_ADDRESS cannot be zero address.");

  const explorerBase = (process.env.EXPLORER_BASE_URL || "").trim().replace(/\/+$/, "");
  if (!explorerBase) {
    throw new Error("EXPLORER_BASE_URL is required in contracts/.env (e.g. https://testnet.snowtrace.io).");
  }

  const isTestingProfile = (process.env.DEPLOY_PROFILE || "").trim().toLowerCase() === "testing";
  const DAY = 86400;
  const windows = isTestingProfile
    ? {
        review: envWindow("TEST_REVIEW_WINDOW_SECONDS", 300),
        evidence: envWindow("TEST_EVIDENCE_WINDOW_SECONDS", 120),
        voting: envWindow("TEST_VOTING_WINDOW_SECONDS", 600),
        grace: envWindow("TEST_GRACE_PERIOD_SECONDS", 300),
      }
    : {
        review: envWindow("REVIEW_WINDOW_SECONDS", 7 * DAY),
        evidence: envWindow("EVIDENCE_WINDOW_SECONDS", 2 * DAY),
        voting: envWindow("VOTING_WINDOW_SECONDS", 3 * DAY),
        grace: envWindow("GRACE_PERIOD_SECONDS", 3 * DAY),
      };

  console.log(`Profile:  ${isTestingProfile ? "testing (deployment.testing.json)" : "main (deployment.json)"}`);
  console.log(`Network:  avalanche-fuji (eth_chainId=${chainId})`);
  console.log(`Deployer: ${deployer.address} (${ethers.formatEther(balance)} AVAX)`);
  console.log(`AI agent: ${aiAgent}`);
  console.log(`Windows:  ${JSON.stringify(windows)}`);

  // Re-verify chainId immediately before broadcasting transaction.
  const preSendChain = parseInt((await ethers.provider.send("eth_chainId", [])) as string, 16);
  if (preSendChain !== 43113) {
    throw new Error(`ABORT pre-send: eth_chainId=${preSendChain}, expected 43113.`);
  }

  const factory = await ethers.getContractFactory("FreelanceEscrow");
  const contract = await factory.deploy(aiAgent, windows.review, windows.evidence, windows.voting, windows.grace);
  const tx = contract.deploymentTransaction()!;
  console.log(`Deploy tx: ${tx.hash} — waiting for 2 confirmations...`);
  const receipt = await tx.wait(2);
  const address = await contract.getAddress();

  const deployment = {
    chainId: 43113,
    network: "avalanche-fuji",
    address,
    deployTxHash: tx.hash,
    deployBlock: receipt!.blockNumber,
    aiAgent,
    windows,
    explorerBase,
  };

  const shared = join(__dirname, "..", "..", "shared");
  mkdirSync(shared, { recursive: true });
  const targetFile = isTestingProfile ? "deployment.testing.json" : "deployment.json";
  writeFileSync(join(shared, targetFile), JSON.stringify(deployment, null, 2) + "\n");
  console.log(`Wrote shared/${targetFile}`);

  exportAbi();

  console.log(`\nContract: ${address}`);
  console.log(`Explorer (contract):  ${explorerBase}/address/${address}`);
  console.log(`Explorer (deploy tx): ${explorerBase}/tx/${tx.hash}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});

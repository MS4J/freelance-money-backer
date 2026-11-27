import { ethers, network } from "hardhat";
import { writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { exportAbi } from "./export-abi";

const FAUCET_MSG =
  "Fund the deployer wallet with test AVAX from the official Avalanche Fuji faucet (via Core Wallet), " +
  "then put its private key in contracts/.env as DEPLOYER_PRIVATE_KEY. This script never calls a faucet.";

function envWindow(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer (seconds), got "${raw}"`);
  return n;
}

async function main() {
  if (network.name !== "fuji" && network.name !== "hardhat") {
    throw new Error(`Refusing to deploy to "${network.name}". Testnet (fuji) or local hardhat only.`);
  }
  const { chainId } = await ethers.provider.getNetwork();
  if (network.name === "fuji" && chainId !== 43113n) throw new Error(`Expected chainId 43113, got ${chainId}`);

  const signers = await ethers.getSigners();
  if (signers.length === 0) throw new Error(`DEPLOYER_PRIVATE_KEY is missing or invalid. ${FAUCET_MSG}`);
  const deployer = signers[0];
  const balance = await ethers.provider.getBalance(deployer.address);
  if (balance === 0n) throw new Error(`Deployer ${deployer.address} has zero balance. ${FAUCET_MSG}`);

  const aiAgentRaw = process.env.AI_AGENT_ADDRESS?.trim();
  if (!aiAgentRaw || !ethers.isAddress(aiAgentRaw)) {
    throw new Error("AI_AGENT_ADDRESS is missing or invalid (mixed-case addresses must have a valid EIP-55 checksum).");
  }
  const aiAgent = ethers.getAddress(aiAgentRaw);

  const DAY = 86400;
  const windows = {
    review: envWindow("REVIEW_WINDOW_SECONDS", 7 * DAY),
    evidence: envWindow("EVIDENCE_WINDOW_SECONDS", 2 * DAY),
    voting: envWindow("VOTING_WINDOW_SECONDS", 3 * DAY),
    grace: envWindow("GRACE_PERIOD_SECONDS", 3 * DAY),
  };

  console.log(`Network:  ${network.name} (chainId ${chainId})`);
  console.log(`Deployer: ${deployer.address} (${ethers.formatEther(balance)} AVAX)`);
  console.log(`AI agent: ${aiAgent}`);
  console.log(`Windows:  ${JSON.stringify(windows)}`);

  const factory = await ethers.getContractFactory("FreelanceEscrow");
  const contract = await factory.deploy(aiAgent, windows.review, windows.evidence, windows.voting, windows.grace);
  const tx = contract.deploymentTransaction()!;
  console.log(`Deploy tx: ${tx.hash} — waiting for confirmations...`);
  const receipt = await tx.wait(network.name === "fuji" ? 2 : 1);
  const address = await contract.getAddress();

  const explorerBase = (process.env.EXPLORER_BASE_URL || "").replace(/\/+$/, "");
  const deployment = {
    chainId: Number(chainId),
    address,
    deployTxHash: tx.hash,
    deployBlock: receipt!.blockNumber,
    aiAgent,
    windows,
    explorerBase,
  };

  if (network.name === "fuji") {
    const shared = join(__dirname, "..", "..", "shared");
    mkdirSync(shared, { recursive: true });
    writeFileSync(join(shared, "deployment.json"), JSON.stringify(deployment, null, 2) + "\n");
    console.log("Wrote shared/deployment.json");
  } else {
    console.log("Local hardhat deploy: shared/deployment.json NOT written.");
  }
  exportAbi();

  console.log(`\nContract: ${address}`);
  if (explorerBase) {
    console.log(`Explorer (contract): ${explorerBase}/address/${address}`);
    console.log(`Explorer (deploy tx): ${explorerBase}/tx/${tx.hash}`);
  } else {
    console.log("Set EXPLORER_BASE_URL in .env to print explorer links.");
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});

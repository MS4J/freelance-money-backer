/**
 * Proof-of-deployment smoke check on Avalanche Fuji (read-only; spends 0 AVAX).
 * Verifies eth_chainId == 43113, deploy receipt status + contractAddress, non-empty bytecode,
 * and on-chain aiAgent / windows / escrowCount matching deployment JSON.
 */
import { readFileSync } from "fs";
import { join } from "path";
import { ethers } from "hardhat";

async function main() {
  const chainHex = (await ethers.provider.send("eth_chainId", [])) as string;
  const chainId = parseInt(chainHex, 16);
  if (chainId !== 43113) {
    throw new Error(`ABORT: eth_chainId returned ${chainId} (${chainHex}); expected 43113 (Avalanche Fuji).`);
  }

  const fileName = process.env.SMOKE_DEPLOYMENT_FILE || "deployment.json";
  const depPath = join(__dirname, "..", "..", "shared", fileName);
  const dep = JSON.parse(readFileSync(depPath, "utf8"));
  if (!dep.address || !dep.deployTxHash) {
    throw new Error(`${fileName} does not contain a deployed address and deployTxHash.`);
  }

  const receipt = await ethers.provider.getTransactionReceipt(dep.deployTxHash);
  if (!receipt) throw new Error(`Receipt not found for ${dep.deployTxHash}`);
  if (receipt.status !== 1) throw new Error(`Deploy tx status is ${receipt.status}, expected 1.`);
  if ((receipt.contractAddress || "").toLowerCase() !== dep.address.toLowerCase()) {
    throw new Error(`Receipt contractAddress ${receipt.contractAddress} != ${dep.address}`);
  }

  const code = await ethers.provider.getCode(dep.address);
  if (!code || code === "0x") throw new Error(`No bytecode at ${dep.address}`);

  const escrow = await ethers.getContractAt("FreelanceEscrow", dep.address);
  const [aiAgent, review, evidence, voting, grace, count] = await Promise.all([
    escrow.aiAgent(),
    escrow.reviewWindow(),
    escrow.evidenceWindow(),
    escrow.votingWindow(),
    escrow.gracePeriod(),
    escrow.escrowCount(),
  ]);

  if (aiAgent.toLowerCase() !== dep.aiAgent.toLowerCase()) {
    throw new Error(`aiAgent mismatch: on-chain ${aiAgent} != deployment ${dep.aiAgent}`);
  }
  if (
    Number(review) !== dep.windows.review ||
    Number(evidence) !== dep.windows.evidence ||
    Number(voting) !== dep.windows.voting ||
    Number(grace) !== dep.windows.grace
  ) {
    throw new Error(`Windows mismatch between contract and ${fileName}`);
  }

  const explorer = (dep.explorerBase || "https://testnet.snowtrace.io").replace(/\/+$/, "");
  console.log(`SMOKE PROOF PASSED (${fileName})`);
  console.log(`  eth_chainId:     ${chainId}`);
  console.log(`  receipt.status:  ${receipt.status} (block #${receipt.blockNumber})`);
  console.log(`  bytecode length: ${(code.length - 2) / 2} bytes`);
  console.log(`  aiAgent():       ${aiAgent}`);
  console.log(`  windows:         review=${review}s, evidence=${evidence}s, voting=${voting}s, grace=${grace}s`);
  console.log(`  escrowCount():   ${count}`);
  console.log(`  Contract link:   ${explorer}/address/${dep.address}`);
  console.log(`  Deploy tx link:  ${explorer}/tx/${dep.deployTxHash}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});

import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { join } from "path";

/** Writes shared/FreelanceEscrow.abi.json (ABI array only) from the Hardhat artifact. */
export function exportAbi(): string {
  const artifact = join(__dirname, "..", "artifacts", "contracts", "FreelanceEscrow.sol", "FreelanceEscrow.json");
  const { abi } = JSON.parse(readFileSync(artifact, "utf8"));
  const shared = join(__dirname, "..", "..", "shared");
  mkdirSync(shared, { recursive: true });
  const out = join(shared, "FreelanceEscrow.abi.json");
  writeFileSync(out, JSON.stringify(abi, null, 2) + "\n");
  console.log(`Wrote ABI (${abi.length} entries) to shared/FreelanceEscrow.abi.json`);
  return out;
}

if (require.main === module) {
  exportAbi();
}

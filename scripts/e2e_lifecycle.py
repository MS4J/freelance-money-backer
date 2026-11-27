"""End-to-end integration test against Avalanche Fuji (or local Hardhat node + running agent).

Covers all 4 required scenarios:
  1. Happy path (create -> accept -> deposit -> submit/approve M0..M2 -> Completed & reputation)
  2. Dispute path (M1 disputed -> both evidences -> /analyze -> 2-of-3 Release -> 3rd voter locked out)
  3. Tamper path (direct disk edit on working copy -> /verify + locate_tamper pinpoint exact line)
  4. Tie + fallback path (3 different votes -> round 2 -> wait past votingDeadline -> executeFallback 50/50)
"""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path
from typing import Any

import httpx
from dotenv import load_dotenv
from eth_account import Account
from web3 import Web3
from web3.exceptions import ContractLogicError, Web3RPCError

ROOT_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT_DIR / "agent"))

from app.merkle import locate_tamper  # noqa: E402


def _req_env(name: str) -> str:
    val = os.getenv(name, "").strip()
    if not val:
        raise RuntimeError(f"Missing required env var {name} in .env.test")
    return val


def _b32(hex_str: str) -> bytes:
    s = hex_str[2:] if hex_str.startswith(("0x", "0X")) else hex_str
    return bytes.fromhex(s)


def main() -> int:
    env_test = ROOT_DIR / ".env.test"
    if env_test.exists():
        load_dotenv(env_test, override=False)

    rpc_url = _req_env("E2E_RPC_URL")
    agent_url = os.getenv("AGENT_URL", "http://127.0.0.1:8000").rstrip("/")
    explorer_base = os.getenv("EXPLORER_BASE_URL", "https://testnet.snowtrace.io").rstrip("/")
    dep_path = Path(os.getenv("DEPLOYMENT_PATH", str(ROOT_DIR / "shared" / "deployment.json")))
    abi_path = Path(os.getenv("ABI_PATH", str(ROOT_DIR / "shared" / "FreelanceEscrow.abi.json")))
    local_store_dir = Path(os.getenv("LOCAL_STORAGE_DIR", str(ROOT_DIR / "agent" / ".local_store")))
    if not dep_path.is_absolute():
        dep_path = (ROOT_DIR / dep_path).resolve()
    if not abi_path.is_absolute():
        abi_path = (ROOT_DIR / abi_path).resolve()
    if not local_store_dir.is_absolute():
        local_store_dir = (ROOT_DIR / local_store_dir).resolve()

    dep = json.loads(dep_path.read_text(encoding="utf-8"))
    abi = json.loads(abi_path.read_text(encoding="utf-8"))
    contract_addr = Web3.to_checksum_address(dep["address"])
    chain_id = int(dep["chainId"])
    if chain_id not in (43113, 31337):
        raise RuntimeError(f"Refusing non-testnet chainId {chain_id}")

    w3 = Web3(Web3.HTTPProvider(rpc_url, request_kwargs={"timeout": 30}))
    contract = w3.eth.contract(address=contract_addr, abi=abi)

    client_acc = Account.from_key(_req_env("CLIENT_PRIVATE_KEY"))
    fl_acc = Account.from_key(_req_env("FREELANCER_PRIVATE_KEY"))
    arb_accs = [
        Account.from_key(_req_env("ARBITRATOR1_PRIVATE_KEY")),
        Account.from_key(_req_env("ARBITRATOR2_PRIVATE_KEY")),
        Account.from_key(_req_env("ARBITRATOR3_PRIVATE_KEY")),
    ]
    tx_links: list[tuple[str, str]] = []

    def send_tx(account: Any, fn_call: Any, label: str, value: int = 0) -> Any:
        nonce = w3.eth.get_transaction_count(account.address, "pending")
        est = fn_call.estimate_gas({"from": account.address, "value": value})
        tx = fn_call.build_transaction(
            {
                "from": account.address,
                "value": value,
                "nonce": nonce,
                "chainId": chain_id,
                "gas": int(est * 1.25) + 15000,
                "gasPrice": int(w3.eth.gas_price * 1.05),
            }
        )
        signed = account.sign_transaction(tx)
        raw = getattr(signed, "raw_transaction", None) or signed.rawTransaction
        h = w3.eth.send_raw_transaction(raw)
        receipt = w3.eth.wait_for_transaction_receipt(h, timeout=120)
        assert int(receipt["status"]) == 1, f"{label} reverted"
        hx = "0x" + h.hex() if not h.hex().startswith("0x") else h.hex()
        tx_links.append((label, f"{explorer_base}/tx/{hx}"))
        print(f"  [tx] {label}: {explorer_base}/tx/{hx}")
        return receipt

    def prepare(http: httpx.Client, text: str, label: str) -> dict[str, Any]:
        r = http.post(f"{agent_url}/records/prepare", json={"text": text, "label": label})
        r.raise_for_status()
        return r.json()

    with httpx.Client(timeout=60.0) as http:
        health = http.get(f"{agent_url}/health")
        health.raise_for_status()
        hjson = health.json()
        assert hjson["ok"] and hjson["agentIsAuthorized"], f"Agent unhealthy: {hjson}"
        print(f"Agent health OK: {hjson}")

        amounts = [Web3.to_wei(0.002, "ether"), Web3.to_wei(0.004, "ether"), Web3.to_wei(0.004, "ether")]
        total = sum(amounts)
        arbs = [a.address for a in arb_accs]

        # ------------------------------------------------------------------
        # Scenario 1: Happy path (create -> accept -> deposit -> M0..M2 approve)
        # ------------------------------------------------------------------
        print("\n=== Scenario 1: Happy Path ===")
        now = int(w3.eth.get_block("latest")["timestamp"])
        deadlines = [now + 600, now + 1200, now + 1800]
        spec = prepare(http, "# Happy Spec\nLine 2: Build API\nLine 3: Write tests", "happy-spec")
        fl_stats_before = contract.functions.getProfileStats(fl_acc.address).call()

        send_tx(
            client_acc,
            contract.functions.createContract(
                fl_acc.address, arbs, _b32(spec["root"]), spec["cid"], amounts, deadlines
            ),
            "S1 createContract",
        )
        e1_id = contract.functions.escrowCount().call()
        send_tx(fl_acc, contract.functions.acceptContract(e1_id), "S1 acceptContract")
        send_tx(client_acc, contract.functions.depositFunds(e1_id), "S1 depositFunds", value=total)

        for m_idx in range(3):
            deliv = prepare(http, f"Milestone {m_idx} delivered\nAll checks passed", f"s1-m{m_idx}")
            send_tx(
                fl_acc,
                contract.functions.submitMilestone(e1_id, m_idx, deliv["cid"], _b32(deliv["root"])),
                f"S1 submitMilestone({m_idx})",
            )
            bal_before = w3.eth.get_balance(fl_acc.address)
            send_tx(client_acc, contract.functions.approveMilestone(e1_id, m_idx), f"S1 approveMilestone({m_idx})")
            bal_after = w3.eth.get_balance(fl_acc.address)
            assert bal_after - bal_before == amounts[m_idx], "Freelancer payout mismatch"

        esc1 = contract.functions.getEscrow(e1_id).call()
        assert esc1[3] == 4, f"Expected Completed (4), got {esc1[3]}"
        fl_stats_after = contract.functions.getProfileStats(fl_acc.address).call()
        assert fl_stats_after[0] == fl_stats_before[0] + 1
        assert fl_stats_after[1] == fl_stats_before[1] + 3
        assert fl_stats_after[5] == fl_stats_before[5] + total
        print("Scenario 1 PASSED.")

        # ------------------------------------------------------------------
        # Scenario 2: Dispute path (M1 disputed -> both evidences -> analyze -> 2-of-3 Release)
        # ------------------------------------------------------------------
        print("\n=== Scenario 2: Dispute + AI Brief + 2-of-3 Release ===")
        now = int(w3.eth.get_block("latest")["timestamp"])
        spec2 = prepare(http, "# Dispute Spec\nLine 2: Deliver dashboard\nLine 3: Pass tests", "disp-spec")
        send_tx(
            client_acc,
            contract.functions.createContract(
                fl_acc.address, arbs, _b32(spec2["root"]), spec2["cid"], amounts, [now + 600, now + 1200, now + 1800]
            ),
            "S2 createContract",
        )
        e2_id = contract.functions.escrowCount().call()
        send_tx(fl_acc, contract.functions.acceptContract(e2_id), "S2 acceptContract")
        send_tx(client_acc, contract.functions.depositFunds(e2_id), "S2 depositFunds", value=total)

        d0 = prepare(http, "M0 done", "s2-m0")
        send_tx(fl_acc, contract.functions.submitMilestone(e2_id, 0, d0["cid"], _b32(d0["root"])), "S2 submit M0")
        send_tx(client_acc, contract.functions.approveMilestone(e2_id, 0), "S2 approve M0")

        d1 = prepare(http, "Dashboard deployed\nTests passing", "s2-m1")
        send_tx(fl_acc, contract.functions.submitMilestone(e2_id, 1, d1["cid"], _b32(d1["root"])), "S2 submit M1")
        ev_c = prepare(http, "Client claim line 1\nButton missing", "s2-ev-client")
        send_tx(client_acc, contract.functions.openDispute(e2_id, 1, ev_c["cid"], _b32(ev_c["root"])), "S2 openDispute M1")
        ev_f = prepare(http, "Freelancer rebuttal\nButton is in header", "s2-ev-fl")
        send_tx(fl_acc, contract.functions.submitEvidence(e2_id, 1, ev_f["cid"], _b32(ev_f["root"])), "S2 submitEvidence M1")

        an_resp = http.post(f"{agent_url}/disputes/{e2_id}/1/analyze")
        an_resp.raise_for_status()
        an = an_resp.json()
        tx_links.append(("S2 attachAIBrief", f"{explorer_base}/tx/{an['attachTxHash']}"))
        tx_links.append(("S2 anchorRoot(actionLog)", f"{explorer_base}/tx/{an['anchorTxHash']}"))
        brief_rec_id = contract.functions.recordId(e2_id, 4, 1).call()
        log_rec_id = contract.functions.recordId(e2_id, 5, 1).call()
        assert contract.functions.verifyRoot(brief_rec_id, _b32(an["briefRoot"])).call()
        assert contract.functions.verifyRoot(log_rec_id, _b32(an["actionLogRoot"])).call()

        fl_before = w3.eth.get_balance(fl_acc.address)
        send_tx(arb_accs[0], contract.functions.castVote(e2_id, 1, 1), "S2 arb1 Release")
        send_tx(arb_accs[1], contract.functions.castVote(e2_id, 1, 1), "S2 arb2 Release")
        assert w3.eth.get_balance(fl_acc.address) - fl_before == amounts[1]

        # 3rd arbitrator must be locked out after ruling executed.
        locked_out = False
        try:
            contract.functions.castVote(e2_id, 1, 2).estimate_gas({"from": arb_accs[2].address})
        except (ContractLogicError, Web3RPCError, ValueError):
            locked_out = True
        assert locked_out, "Third arbitrator should be locked out after ruling"
        print("Scenario 2 PASSED.")

        # ------------------------------------------------------------------
        # Scenario 3: Tamper path (direct disk mutation -> /verify + locate_tamper)
        # ------------------------------------------------------------------
        print("\n=== Scenario 3: Tamper Detection (Exact Line) ===")
        if not d1["cid"].startswith("local:"):
            raise RuntimeError("Scenario 3 requires local storage mode to mutate working copy directly.")
        digest = d1["cid"].split(":")[1]
        working_file = local_store_dir / "working" / digest
        manifest_file = local_store_dir / "manifests" / f"{digest}.json"
        working_file.write_bytes(b"Dashboard deployed\nTAMPERED TEST STATUS\n")

        v_resp = http.post(f"{agent_url}/verify", json={"escrowId": e2_id, "kind": 1, "index": 1})
        v_resp.raise_for_status()
        vj = v_resp.json()
        assert vj["verified"] is False and vj["line"] == 2, f"Unexpected /verify result: {vj}"

        # Independent direct verification without /verify
        on_chain_root = "0x" + contract.functions.getAnchor(contract.functions.recordId(e2_id, 1, 1).call()).call()[0].hex()
        man = json.loads(manifest_file.read_text(encoding="utf-8"))
        direct_loc = locate_tamper(working_file.read_bytes(), man, on_chain_root)
        assert direct_loc["status"] == "tampered" and direct_loc["firstDifferingLine"] == 2
        print("Scenario 3 PASSED (both /verify and direct Merkle report line 2 tampered).")

        # ------------------------------------------------------------------
        # Scenario 4: Tie + Fallback path (3 different votes -> round 2 -> executeFallback 50/50)
        # ------------------------------------------------------------------
        print("\n=== Scenario 4: Tie -> Re-Vote -> Fallback 50/50 ===")
        now = int(w3.eth.get_block("latest")["timestamp"])
        s4 = prepare(http, "# Tie Spec\nDeliverable check", "tie-spec")
        send_tx(
            client_acc,
            contract.functions.createContract(
                fl_acc.address, arbs, _b32(s4["root"]), s4["cid"], amounts, [now + 600, now + 1200, now + 1800]
            ),
            "S4 createContract",
        )
        e4_id = contract.functions.escrowCount().call()
        send_tx(fl_acc, contract.functions.acceptContract(e4_id), "S4 acceptContract")
        send_tx(client_acc, contract.functions.depositFunds(e4_id), "S4 depositFunds", value=total)

        d4 = prepare(http, "Tie deliverable", "s4-m0")
        send_tx(fl_acc, contract.functions.submitMilestone(e4_id, 0, d4["cid"], _b32(d4["root"])), "S4 submit M0")
        ev4c = prepare(http, "Client dispute", "s4-evc")
        send_tx(client_acc, contract.functions.openDispute(e4_id, 0, ev4c["cid"], _b32(ev4c["root"])), "S4 openDispute M0")
        ev4f = prepare(http, "Freelancer evidence", "s4-evf")
        send_tx(fl_acc, contract.functions.submitEvidence(e4_id, 0, ev4f["cid"], _b32(ev4f["root"])), "S4 submitEvidence M0")

        # 3 different votes -> Round 2
        send_tx(arb_accs[0], contract.functions.castVote(e4_id, 0, 1), "S4 R1 arb1 Release")
        send_tx(arb_accs[1], contract.functions.castVote(e4_id, 0, 2), "S4 R1 arb2 Refund")
        send_tx(arb_accs[2], contract.functions.castVote(e4_id, 0, 3), "S4 R1 arb3 Split")
        disp4 = contract.functions.getDispute(e4_id, 0).call()
        assert disp4[1] == 2, f"Expected round 2 after 3-way split, got {disp4[1]}"

        # Wait past votingDeadline (uses evm_increaseTime on local hardhat, or real sleep on Fuji testing profile)
        voting_deadline = int(disp4[3])
        latest_ts = int(w3.eth.get_block("latest")["timestamp"])
        wait_sec = max(0, voting_deadline - latest_ts + 2)
        if chain_id == 31337 and wait_sec > 0:
            w3.provider.make_request("evm_increaseTime", [wait_sec])  # type: ignore[arg-type]
            w3.provider.make_request("evm_mine", [])  # type: ignore[arg-type]
        elif wait_sec > 0:
            print(f"  Waiting {wait_sec}s for Fuji votingDeadline...")
            time.sleep(wait_sec)

        fl_before4 = w3.eth.get_balance(fl_acc.address)
        cl_before4 = w3.eth.get_balance(client_acc.address)
        send_tx(arb_accs[0], contract.functions.executeFallback(e4_id, 0), "S4 executeFallback")
        assert w3.eth.get_balance(fl_acc.address) - fl_before4 == amounts[0] // 2
        assert w3.eth.get_balance(client_acc.address) - cl_before4 == amounts[0] - (amounts[0] // 2)
        print("Scenario 4 PASSED.")

    print(f"\nAll 4 E2E scenarios PASSED ({len(tx_links)} transactions).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

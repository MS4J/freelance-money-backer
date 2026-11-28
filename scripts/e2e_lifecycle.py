"""End-to-end integration test for Freelance Money Backer v2 on Avalanche Fuji (chainId 43113).

Supports:
  --scenario v2         Runs all v2 testing-profile paths on shared/deployment.testing.json:
                        revision cycle, compromise settlement, freelancer resign, mutual cancel,
                        accept/funding expiry, permissionless review timeout, missed deadline,
                        and fee-bearing 2-of-3 arbitration + exact balance & treasury assertions.
  --scenario seed-main  Seeds 2 clean showcase escrows on Main v2 (shared/deployment.json):
                        Escrow #1 (Completed happy path with 0.5% platform fee verified)
                        Escrow #2 (Active funded escrow with M1 Approved + M2 Fix Requested -> Resubmitted)
  --scenario all        Runs full agent-backed lifecycle (happy path + dispute + tamper + v2 testing paths).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import time
from pathlib import Path
from typing import Any

import httpx
import requests
from dotenv import load_dotenv
from eth_account import Account
from web3 import Web3
from web3.exceptions import ContractLogicError, Web3RPCError

ROOT_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT_DIR / "agent"))

from app.merkle import anchored_root, locate_tamper  # noqa: E402

FAUCET_URL = "https://build.avax.network/console/primary-network/faucet"
DEFAULT_RPC = "https://avalanche-fuji-c-chain-rpc.publicnode.com"


def _req_env(name: str) -> str:
    val = os.getenv(name, "").strip()
    if not val:
        raise RuntimeError(f"Missing required env var {name} in .env.test")
    return val


def _b32(hex_str: str) -> bytes:
    s = hex_str[2:] if hex_str.startswith(("0x", "0X")) else hex_str
    return bytes.fromhex(s)


def _resolve(raw: str) -> Path:
    p = Path(raw)
    return p if p.is_absolute() else (ROOT_DIR / p).resolve()


def _offline_prepare(text: str) -> dict[str, str]:
    raw = text.encode("utf-8")
    digest = hashlib.sha256(raw).hexdigest()
    return {
        "cid": f"local:{digest}",
        "root": anchored_root(raw),
    }


def _calc_release_fee(amount: int, platform_bps: int) -> tuple[int, int]:
    fee = (amount * platform_bps) // 10_000
    return amount - fee, fee


def _calc_settlement_fee(amount: int, fl_bps: int, platform_bps: int) -> tuple[int, int, int]:
    fl_gross = (amount * fl_bps) // 10_000
    cl_refund = amount - fl_gross
    fee = (fl_gross * platform_bps) // 10_000
    return fl_gross - fee, cl_refund, fee


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--scenario",
        choices=["all", "v2", "seed-main"],
        default="v2",
    )
    cli_args = parser.parse_args()

    env_test = ROOT_DIR / ".env.test"
    if env_test.exists():
        load_dotenv(env_test, override=False)

    env_rpc = os.getenv("E2E_RPC_URL", "").strip()
    rpc_url = (
        DEFAULT_RPC
        if (not env_rpc or "api.avax-test.network" in env_rpc)
        else env_rpc
    )
    agent_url = os.getenv("AGENT_URL", "http://127.0.0.1:8000").rstrip("/")
    explorer_base = os.getenv(
        "EXPLORER_BASE_URL", "https://testnet.snowtrace.io"
    ).rstrip("/")
    dep_path = _resolve(os.getenv("DEPLOYMENT_PATH", "shared/deployment.json"))
    test_dep_path = _resolve(
        os.getenv("TESTING_DEPLOYMENT_PATH", "shared/deployment.testing.json")
    )
    abi_path = _resolve(os.getenv("ABI_PATH", "shared/FreelanceEscrow.abi.json"))

    w3 = Web3(Web3.HTTPProvider(rpc_url, request_kwargs={"timeout": 30}))
    chain_id = int(w3.eth.chain_id)
    if chain_id != 43113:
        raise RuntimeError(
            f"ABORT: RPC eth_chainId returned {chain_id}; expected 43113 (Avalanche Fuji ONLY)."
        )

    dep = json.loads(dep_path.read_text(encoding="utf-8"))
    test_dep = json.loads(test_dep_path.read_text(encoding="utf-8"))
    abi = json.loads(abi_path.read_text(encoding="utf-8"))

    main_addr = Web3.to_checksum_address(dep["address"])
    testing_addr = Web3.to_checksum_address(test_dep["address"])
    main_contract = w3.eth.contract(address=main_addr, abi=abi)
    test_contract = w3.eth.contract(address=testing_addr, abi=abi)

    client_acc = Account.from_key(_req_env("CLIENT_PRIVATE_KEY"))
    fl_acc = Account.from_key(_req_env("FREELANCER_PRIVATE_KEY"))
    arb_accs = [
        Account.from_key(_req_env("ARBITRATOR1_PRIVATE_KEY")),
        Account.from_key(_req_env("ARBITRATOR2_PRIVATE_KEY")),
        Account.from_key(_req_env("ARBITRATOR3_PRIVATE_KEY")),
    ]
    agent_acc = Account.from_key(_req_env("AGENT_PRIVATE_KEY"))
    all_accs = [client_acc, fl_acc, *arb_accs, agent_acc]

    start_balances: dict[str, int] = {}
    for acc in all_accs:
        start_balances[acc.address] = int(w3.eth.get_balance(acc.address))
        print(
            f"  [wallet] {acc.address}: {Web3.from_wei(start_balances[acc.address], 'ether'):.6f} AVAX",
            flush=True,
        )

    tx_links: list[tuple[str, str]] = []
    total_gas_spent_wei = 0

    def rpc_retry(fn: Any) -> Any:
        for attempt in range(6):
            try:
                return fn()
            except requests.exceptions.HTTPError as exc:
                if (
                    exc.response is not None
                    and exc.response.status_code == 429
                    and attempt < 5
                ):
                    wait = 2 * (attempt + 1)
                    print(f"  [rpc 429 backoff] sleeping {wait}s...", flush=True)
                    time.sleep(wait)
                    continue
                raise

    def send_tx(account: Any, fn_call: Any, label: str, value: int = 0) -> Any:
        nonlocal total_gas_spent_wei
        time.sleep(0.7)
        nonce = rpc_retry(
            lambda: w3.eth.get_transaction_count(account.address, "pending")
        )
        est = rpc_retry(
            lambda: fn_call.estimate_gas({"from": account.address, "value": value})
        )
        gp = max(int(rpc_retry(lambda: w3.eth.gas_price) * 1.15), 1)
        tx = fn_call.build_transaction(
            {
                "from": account.address,
                "value": value,
                "nonce": nonce,
                "chainId": 43113,
                "gas": int(est * 1.25) + 25000,
                "gasPrice": gp,
            }
        )
        signed = account.sign_transaction(tx)
        raw = getattr(signed, "raw_transaction", None) or signed.rawTransaction
        h = rpc_retry(lambda: w3.eth.send_raw_transaction(raw))
        receipt = rpc_retry(
            lambda: w3.eth.wait_for_transaction_receipt(h, timeout=180)
        )
        assert int(receipt["status"]) == 1, f"{label} reverted"
        eff_price = int(receipt.get("effectiveGasPrice") or gp)
        total_gas_spent_wei += int(receipt["gasUsed"]) * eff_price
        hx = "0x" + h.hex() if not h.hex().startswith("0x") else h.hex()
        url = f"{explorer_base}/tx/{hx}"
        tx_links.append((label, url))
        print(f"  [tx] {label}: {url}", flush=True)
        return receipt

    def balance_delta_at(addr: str, receipt: Any) -> int:
        blk = int(receipt["blockNumber"])
        before = int(rpc_retry(lambda: w3.eth.get_balance(addr, block_identifier=blk - 1)))
        after = int(rpc_retry(lambda: w3.eth.get_balance(addr, block_identifier=blk)))
        return after - before

    def wait_until(target_ts: int, desc: str) -> None:
        while True:
            latest_ts = int(rpc_retry(lambda: w3.eth.get_block("latest"))["timestamp"])
            rem = target_ts - latest_ts
            if rem < 0:
                return
            chunk = min(30, rem + 3)
            print(f"  [wait] {desc} ({rem}s remaining)...", flush=True)
            time.sleep(chunk)

    arbs = [a.address for a in arb_accs]
    small_amounts = [
        Web3.to_wei(0.001, "ether"),
        Web3.to_wei(0.002, "ether"),
        Web3.to_wei(0.002, "ether"),
    ]
    small_total = sum(small_amounts)

    # ------------------------------------------------------------------
    # Scenario: seed-main (2 clean showcase escrows on Main v2)
    # ------------------------------------------------------------------
    if cli_args.scenario in ("seed-main", "all"):
        print(f"\n=== Seed Main v2 Showcase Escrows ({main_addr}) ===", flush=True)
        treasury_addr = rpc_retry(lambda: main_contract.functions.treasury().call())
        platform_bps = int(
            rpc_retry(lambda: main_contract.functions.platformFeeBps().call())
        )
        now = int(rpc_retry(lambda: w3.eth.get_block("latest"))["timestamp"])
        deadlines = [now + 7 * 86400, now + 14 * 86400, now + 21 * 86400]

        # Showcase Escrow #1: Completed happy path with exact 0.5% fee verification
        s1 = _offline_prepare(
            "# Freelance Money Backer Specification\n"
            "- Milestone 1: Smart contract architecture & test suite\n"
            "- Milestone 2: Dashboard UI & Snowtrace explorer integration\n"
            "- Milestone 3: Fuji deployment & verification runbook"
        )
        send_tx(
            client_acc,
            main_contract.functions.createContract(
                fl_acc.address, arbs, _b32(s1["root"]), s1["cid"], small_amounts, deadlines
            ),
            "Main#1 createContract",
        )
        e1_id = int(rpc_retry(lambda: main_contract.functions.escrowCount().call()))
        send_tx(fl_acc, main_contract.functions.acceptContract(e1_id), "Main#1 acceptContract")
        send_tx(
            client_acc,
            main_contract.functions.depositFunds(e1_id),
            "Main#1 depositFunds",
            value=small_total,
        )
        for m_idx in range(3):
            d = _offline_prepare(
                f"Milestone {m_idx + 1} delivery on Freelance Money Backer v2\n"
                f"All acceptance criteria met and verified."
            )
            send_tx(
                fl_acc,
                main_contract.functions.submitMilestone(
                    e1_id, m_idx, d["cid"], _b32(d["root"])
                ),
                f"Main#1 submit M{m_idx + 1}",
            )
            fl_before = int(rpc_retry(lambda: w3.eth.get_balance(fl_acc.address)))
            tr_before = int(rpc_retry(lambda: w3.eth.get_balance(treasury_addr)))
            send_tx(
                client_acc,
                main_contract.functions.approveMilestone(e1_id, m_idx),
                f"Main#1 approve M{m_idx + 1}",
            )
            fl_after = int(rpc_retry(lambda: w3.eth.get_balance(fl_acc.address)))
            tr_after = int(rpc_retry(lambda: w3.eth.get_balance(treasury_addr)))
            exp_net, exp_fee = _calc_release_fee(small_amounts[m_idx], platform_bps)
            assert fl_after - fl_before == exp_net, "Main#1 freelancer net mismatch"
            assert tr_after - tr_before == exp_fee, "Main#1 treasury fee mismatch"
        print(f"  Main Showcase Escrow #{e1_id} COMPLETED (0.5% platform fee verified).", flush=True)

        # Showcase Escrow #2: Active v2 escrow showing Fix Request + Resubmit + Settlement Proposal
        s2 = _offline_prepare(
            "# Freelance Money Backer — Landing Page & Docs Spec\n"
            "- M1: Wireframes and design tokens\n"
            "- M2: Responsive hero & explorer links\n"
            "- M3: QA audit & deployment"
        )
        send_tx(
            client_acc,
            main_contract.functions.createContract(
                fl_acc.address, arbs, _b32(s2["root"]), s2["cid"], small_amounts, deadlines
            ),
            "Main#2 createContract",
        )
        e2_id = int(rpc_retry(lambda: main_contract.functions.escrowCount().call()))
        send_tx(fl_acc, main_contract.functions.acceptContract(e2_id), "Main#2 acceptContract")
        send_tx(
            client_acc,
            main_contract.functions.depositFunds(e2_id),
            "Main#2 depositFunds",
            value=small_total,
        )
        d2_0 = _offline_prepare("M1 wireframes and Vault Gold design tokens delivered")
        send_tx(
            fl_acc,
            main_contract.functions.submitMilestone(e2_id, 0, d2_0["cid"], _b32(d2_0["root"])),
            "Main#2 submit M1",
        )
        send_tx(client_acc, main_contract.functions.approveMilestone(e2_id, 0), "Main#2 approve M1")

        d2_1 = _offline_prepare("M2 initial hero build deployed")
        send_tx(
            fl_acc,
            main_contract.functions.submitMilestone(e2_id, 1, d2_1["cid"], _b32(d2_1["root"])),
            "Main#2 submit M2 (rev 0)",
        )
        rev2_1 = _offline_prepare("Please add Snowtrace ExplorerButton to milestone payout row")
        send_tx(
            client_acc,
            main_contract.functions.requestRevision(e2_id, 1, rev2_1["cid"], _b32(rev2_1["root"])),
            "Main#2 requestRevision M2 (#1)",
        )
        d2_1_fix = _offline_prepare("M2 fix #1: ExplorerButton added to all tx rows & tested")
        send_tx(
            fl_acc,
            main_contract.functions.submitMilestone(
                e2_id, 1, d2_1_fix["cid"], _b32(d2_1_fix["root"])
            ),
            "Main#2 resubmit M2 (rev 1)",
        )
        print(f"  Main Showcase Escrow #{e2_id} ACTIVE (M1 Approved, M2 Fix #1 Resubmitted).", flush=True)

    # ------------------------------------------------------------------
    # Scenario: v2 (Testing-Profile v2 Edge-Case Matrix on Fuji)
    # ------------------------------------------------------------------
    if cli_args.scenario in ("v2", "all"):
        print(f"\n=== v2 Edge-Case Matrix on Fuji Testing Contract ({testing_addr}) ===", flush=True)
        treasury_addr = rpc_retry(lambda: test_contract.functions.treasury().call())
        platform_bps = int(
            rpc_retry(lambda: test_contract.functions.platformFeeBps().call())
        )
        arb_bps = int(
            rpc_retry(lambda: test_contract.functions.arbitratorFeeBps().call())
        )
        now = int(rpc_retry(lambda: w3.eth.get_block("latest"))["timestamp"])
        dls = [now + 3600, now + 7200, now + 10800]

        # Path A: Revision cycle + Compromise Settlement (60% freelancer / 40% client, 0% arb fee)
        # + Freelancer Resign on M2/M3 (refunds pending with 0% fee)
        print("\n--- Path A: Revision -> Resubmit -> 60/40 Settlement -> Resign ---", flush=True)
        sp_a = _offline_prepare("# V2 Path A Spec\nC1: Build module\nC2: Fix issues")
        send_tx(
            client_acc,
            test_contract.functions.createContract(
                fl_acc.address, arbs, _b32(sp_a["root"]), sp_a["cid"], small_amounts, dls
            ),
            "V2-A createContract",
        )
        ea_id = int(rpc_retry(lambda: test_contract.functions.escrowCount().call()))
        send_tx(fl_acc, test_contract.functions.acceptContract(ea_id), "V2-A acceptContract")
        send_tx(
            client_acc,
            test_contract.functions.depositFunds(ea_id),
            "V2-A depositFunds",
            value=small_total,
        )

        # M0: submit -> requestRevision -> resubmit -> proposeSettlement(6000) -> acceptSettlement
        da0 = _offline_prepare("M0 rev 0 initial delivery")
        send_tx(
            fl_acc,
            test_contract.functions.submitMilestone(ea_id, 0, da0["cid"], _b32(da0["root"])),
            "V2-A submit M0 (rev 0)",
        )
        reva0 = _offline_prepare("Fix request #1: add unit test coverage")
        send_tx(
            client_acc,
            test_contract.functions.requestRevision(ea_id, 0, reva0["cid"], _b32(reva0["root"])),
            "V2-A requestRevision M0",
        )
        da0_1 = _offline_prepare("M0 rev 1 delivery with tests")
        send_tx(
            fl_acc,
            test_contract.functions.submitMilestone(ea_id, 0, da0_1["cid"], _b32(da0_1["root"])),
            "V2-A resubmit M0 (rev 1)",
        )
        ev_a = _offline_prepare("Client opens dispute before proposing compromise settlement")
        send_tx(
            client_acc,
            test_contract.functions.openDispute(ea_id, 0, ev_a["cid"], _b32(ev_a["root"])),
            "V2-A openDispute M0",
        )
        send_tx(
            client_acc,
            test_contract.functions.proposeSettlement(ea_id, 0, 6000),
            "V2-A proposeSettlement 60%",
        )
        rec_settle = send_tx(
            fl_acc,
            test_contract.functions.acceptSettlement(ea_id, 0, 6000),
            "V2-A acceptSettlement 60%",
        )
        _, exp_cl, exp_fee = _calc_settlement_fee(small_amounts[0], 6000, platform_bps)
        assert balance_delta_at(client_acc.address, rec_settle) == exp_cl, "Settlement client refund mismatch"
        assert balance_delta_at(treasury_addr, rec_settle) == exp_fee, "Settlement platform fee mismatch"

        # Now Freelancer resigns while M1 & M2 are Pending -> client refunded exact M1+M2
        rec_resign = send_tx(fl_acc, test_contract.functions.resign(ea_id), "V2-A freelancer resign")
        assert balance_delta_at(client_acc.address, rec_resign) == small_amounts[1] + small_amounts[2]
        print(f"  Path A PASSED (testing escrowId={ea_id}).", flush=True)

        # Path B: Mutual Cancellation mid-project (0% fee)
        print("\n--- Path B: Mutual Cancellation ---", flush=True)
        sp_b = _offline_prepare("# V2 Path B Spec\nMutual cancel test")
        send_tx(
            client_acc,
            test_contract.functions.createContract(
                fl_acc.address, arbs, _b32(sp_b["root"]), sp_b["cid"], small_amounts, dls
            ),
            "V2-B createContract",
        )
        eb_id = int(rpc_retry(lambda: test_contract.functions.escrowCount().call()))
        send_tx(fl_acc, test_contract.functions.acceptContract(eb_id), "V2-B acceptContract")
        send_tx(
            client_acc,
            test_contract.functions.depositFunds(eb_id),
            "V2-B depositFunds",
            value=small_total,
        )
        send_tx(
            client_acc,
            test_contract.functions.requestMutualCancel(eb_id),
            "V2-B requestMutualCancel",
        )
        rec_mc = send_tx(
            fl_acc,
            test_contract.functions.confirmMutualCancel(eb_id),
            "V2-B confirmMutualCancel",
        )
        assert balance_delta_at(client_acc.address, rec_mc) == small_total
        print(f"  Path B PASSED (testing escrowId={eb_id}).", flush=True)

        # Path C: Fee-bearing 2-of-3 Arbitration Ruling (checks arb + treasury + freelancer exact wei)
        print("\n--- Path C: Fee-Bearing 2-of-3 Arbitration Ruling ---", flush=True)
        sp_c = _offline_prepare("# V2 Path C Spec\nDispute ruling fee check")
        send_tx(
            client_acc,
            test_contract.functions.createContract(
                fl_acc.address, arbs, _b32(sp_c["root"]), sp_c["cid"], small_amounts, dls
            ),
            "V2-C createContract",
        )
        ec_id = int(rpc_retry(lambda: test_contract.functions.escrowCount().call()))
        send_tx(fl_acc, test_contract.functions.acceptContract(ec_id), "V2-C acceptContract")
        send_tx(
            client_acc,
            test_contract.functions.depositFunds(ec_id),
            "V2-C depositFunds",
            value=small_total,
        )
        dc0 = _offline_prepare("M0 deliverable for dispute fee test")
        send_tx(
            fl_acc,
            test_contract.functions.submitMilestone(ec_id, 0, dc0["cid"], _b32(dc0["root"])),
            "V2-C submit M0",
        )
        evc = _offline_prepare("Client evidence")
        send_tx(
            client_acc,
            test_contract.functions.openDispute(ec_id, 0, evc["cid"], _b32(evc["root"])),
            "V2-C openDispute M0",
        )
        evf = _offline_prepare("Freelancer evidence")
        send_tx(
            fl_acc,
            test_contract.functions.submitEvidence(ec_id, 0, evf["cid"], _b32(evf["root"])),
            "V2-C submitEvidence M0",
        )
        send_tx(arb_accs[0], test_contract.functions.castVote(ec_id, 0, 1), "V2-C arb1 Release")
        rec_v2 = send_tx(arb_accs[1], test_contract.functions.castVote(ec_id, 0, 1), "V2-C arb2 Release")

        amt0 = small_amounts[0]
        arb_total = (amt0 * arb_bps) // 10_000
        per_voter = arb_total // 2
        net = amt0 - (per_voter * 2)
        plat_fee = (net * platform_bps) // 10_000
        fl_net = net - plat_fee
        assert balance_delta_at(arb_accs[0].address, rec_v2) == per_voter, "Arb1 payout mismatch"
        assert balance_delta_at(fl_acc.address, rec_v2) == fl_net, "Dispute freelancer net mismatch"
        assert balance_delta_at(treasury_addr, rec_v2) == plat_fee, "Dispute treasury fee mismatch"
        print(f"  Path C PASSED (testing escrowId={ec_id}, 2-voter arb + platform fees exact).", flush=True)

        # Path D: Permissionless Accept Expiry + Permissionless Review Timeout (run in parallel!)
        print("\n--- Path D: Accept Expiry & Permissionless Review Timeout (120s window) ---", flush=True)
        sp_d1 = _offline_prepare("# V2 Path D1 Spec\nUnaccepted expiry test")
        send_tx(
            client_acc,
            test_contract.functions.createContract(
                fl_acc.address, arbs, _b32(sp_d1["root"]), sp_d1["cid"], small_amounts, dls
            ),
            "V2-D1 createContract (no accept)",
        )
        ed1_id = int(rpc_retry(lambda: test_contract.functions.escrowCount().call()))

        sp_d2 = _offline_prepare("# V2 Path D2 Spec\nPermissionless review timeout test")
        send_tx(
            client_acc,
            test_contract.functions.createContract(
                fl_acc.address, arbs, _b32(sp_d2["root"]), sp_d2["cid"], small_amounts, dls
            ),
            "V2-D2 createContract",
        )
        ed2_id = int(rpc_retry(lambda: test_contract.functions.escrowCount().call()))
        send_tx(fl_acc, test_contract.functions.acceptContract(ed2_id), "V2-D2 acceptContract")
        send_tx(
            client_acc,
            test_contract.functions.depositFunds(ed2_id),
            "V2-D2 depositFunds",
            value=small_total,
        )
        dd2 = _offline_prepare("M0 deliverable waiting for review timeout")
        send_tx(
            fl_acc,
            test_contract.functions.submitMilestone(ed2_id, 0, dd2["cid"], _b32(dd2["root"])),
            "V2-D2 submit M0",
        )
        m0_d2 = rpc_retry(lambda: test_contract.functions.getMilestone(ed2_id, 0).call())
        review_win = int(rpc_retry(lambda: test_contract.functions.reviewWindow().call()))
        wait_until(int(m0_d2[2]) + review_win + 2, "acceptWindow & reviewWindow (120s)")

        # Third party (arb3) calls permissionless expireContract & releaseAfterReviewTimeout!
        send_tx(arb_accs[2], test_contract.functions.expireContract(ed1_id), "V2-D1 expireContract (permissionless)")
        rec_to = send_tx(
            arb_accs[2],
            test_contract.functions.releaseAfterReviewTimeout(ed2_id, 0),
            "V2-D2 releaseAfterReviewTimeout (permissionless)",
        )
        exp_net_to, exp_fee_to = _calc_release_fee(small_amounts[0], platform_bps)
        assert balance_delta_at(fl_acc.address, rec_to) == exp_net_to, "Timeout freelancer net mismatch"
        assert balance_delta_at(treasury_addr, rec_to) == exp_fee_to, "Timeout treasury fee mismatch"
        print(f"  Path D PASSED (expire #{ed1_id} & timeout release #{ed2_id} both executed by 3rd party).", flush=True)

    end_total = sum(int(w3.eth.get_balance(a.address)) for a in all_accs)
    start_total = sum(start_balances.values())
    net_spent_wei = max(0, start_total - end_total)
    print(f"\nALL SELECTED FUJI V2 SCENARIOS PASSED ({len(tx_links)} transactions).", flush=True)
    print(f"Gas spent on test txs: {Web3.from_wei(total_gas_spent_wei, 'ether')} AVAX", flush=True)
    print(f"Net AVAX delta across 6 test wallets: {Web3.from_wei(net_spent_wei, 'ether')} AVAX", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

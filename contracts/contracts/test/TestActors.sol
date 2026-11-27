// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @dev TEST ONLY. Never deploy. Acts as a party and forwards arbitrary calls to the escrow.
abstract contract ForwardingActor {
    address public immutable target;

    constructor(address target_) {
        target = target_;
    }

    function exec(bytes calldata data) external payable returns (bytes memory ret) {
        bool ok;
        (ok, ret) = target.call{value: msg.value}(data);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
    }
}

/// @dev TEST ONLY. Tries to re-enter the escrow when it receives a payout.
contract MaliciousReceiver is ForwardingActor {
    bytes public reentryData;
    bool public reentryAttempted;
    bool public reentrySucceeded;

    constructor(address target_) ForwardingActor(target_) {}

    function setReentryData(bytes calldata data) external {
        reentryData = data;
    }

    receive() external payable {
        if (!reentryAttempted && reentryData.length > 0) {
            reentryAttempted = true;
            (bool ok,) = target.call(reentryData);
            reentrySucceeded = ok;
        }
    }
}

/// @dev TEST ONLY. Reverts on receive until told to accept payments.
contract RevertingReceiver is ForwardingActor {
    error PaymentRejected();

    bool public acceptPayments;

    constructor(address target_) ForwardingActor(target_) {}

    function setAccept(bool a) external {
        acceptPayments = a;
    }

    receive() external payable {
        if (!acceptPayments) revert PaymentRejected();
    }
}

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * D14.2 — ERC-7710-shaped local SpendingPolicyDelegationManager.
 *
 * Contract-enforced multi-use spending caveats for autonomous x402-shaped
 * payments on a local anvil chain. NOT the MetaMask Delegation Framework.
 * LOCAL_ANVIL_ONLY / NO_PUBLIC_DEPLOY.
 *
 * Payload mapping (x402 exact/EVM erc7710):
 *   delegationManager  → this contract
 *   delegator          → policy.owner
 *   permissionContext  → policyId + caveats (+ synthetic/local proof)
 */

interface IERC20Minimal {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

contract SpendingPolicyDelegationManager {
    struct Policy {
        address owner;
        address delegate;
        address asset;
        address allowedPayTo;
        uint128 maxPerPayment;
        uint128 aggregateCeiling;
        uint128 spent;
        uint64 expiresAt;
        bool active;
    }

    bytes32 public constant REDEEM_TYPEHASH = keccak256(
        "Redeem(bytes32 policyId,address payTo,uint256 amount,bytes32 nonce,uint256 chainId,address verifyingContract)"
    );

    bytes32 private constant EIP712_DOMAIN_TYPEHASH = keccak256(
        "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
    );

    string public constant NAME = "AgentHireSpendingPolicy";
    string public constant VERSION = "1";

    mapping(bytes32 => Policy) public policies;
    mapping(bytes32 => mapping(bytes32 => bool)) public usedNonces;

    uint256 private _policyCounter;

    event PolicyCreated(
        bytes32 indexed policyId,
        address indexed owner,
        address indexed delegate,
        address asset,
        address allowedPayTo,
        uint128 maxPerPayment,
        uint128 aggregateCeiling,
        uint64 expiresAt
    );
    event PolicyRevoked(bytes32 indexed policyId, address indexed owner);
    event Redeemed(
        bytes32 indexed policyId,
        address indexed payTo,
        uint256 amount,
        uint128 spentAfter,
        bytes32 nonce
    );

    error PolicyInactive();
    error PolicyExpired();
    error DelegateNotAuthorized();
    error PayToNotAllowed();
    error AssetMismatch();
    error AmountInvalid();
    error PerPaymentExceeded();
    error AggregateCeilingExceeded();
    error NonceAlreadyUsed();
    error InvalidSignature();
    error NotOwner();
    error TransferFailed();
    error ZeroAddress();

    function DOMAIN_SEPARATOR() public view returns (bytes32) {
        return keccak256(
            abi.encode(
                EIP712_DOMAIN_TYPEHASH,
                keccak256(bytes(NAME)),
                keccak256(bytes(VERSION)),
                block.chainid,
                address(this)
            )
        );
    }

    /**
     * Owner creates a bounded spending policy and approves this manager for `asset`.
     * Tokens remain in the owner wallet; redeem pulls via transferFrom.
     */
    function createPolicy(
        address delegate,
        address asset,
        address allowedPayTo,
        uint128 maxPerPayment,
        uint128 aggregateCeiling,
        uint64 expiresAt
    ) external returns (bytes32 policyId) {
        if (delegate == address(0) || asset == address(0) || allowedPayTo == address(0)) {
            revert ZeroAddress();
        }
        if (maxPerPayment == 0 || aggregateCeiling == 0) revert AmountInvalid();
        if (maxPerPayment > aggregateCeiling) revert AmountInvalid();
        if (expiresAt <= block.timestamp) revert PolicyExpired();

        unchecked {
            _policyCounter += 1;
        }
        policyId = keccak256(
            abi.encode(
                msg.sender,
                delegate,
                asset,
                allowedPayTo,
                maxPerPayment,
                aggregateCeiling,
                expiresAt,
                _policyCounter,
                block.chainid
            )
        );

        policies[policyId] = Policy({
            owner: msg.sender,
            delegate: delegate,
            asset: asset,
            allowedPayTo: allowedPayTo,
            maxPerPayment: maxPerPayment,
            aggregateCeiling: aggregateCeiling,
            spent: 0,
            expiresAt: expiresAt,
            active: true
        });

        emit PolicyCreated(
            policyId,
            msg.sender,
            delegate,
            asset,
            allowedPayTo,
            maxPerPayment,
            aggregateCeiling,
            expiresAt
        );
    }

    function revokePolicy(bytes32 policyId) external {
        Policy storage p = policies[policyId];
        if (p.owner != msg.sender) revert NotOwner();
        if (!p.active) revert PolicyInactive();
        p.active = false;
        emit PolicyRevoked(policyId, msg.sender);
    }

    /**
     * Constrained delegate redeems a payment under the policy.
     * Signature must be EIP-712 Redeem from policy.delegate.
     * Anyone may submit the tx (facilitator-shaped); authorization is the sig + caveats.
     */
    function redeem(
        bytes32 policyId,
        address payTo,
        uint256 amount,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external returns (uint128 spentAfter) {
        Policy storage p = policies[policyId];
        if (!p.active) revert PolicyInactive();
        if (block.timestamp > p.expiresAt) revert PolicyExpired();
        if (payTo != p.allowedPayTo) revert PayToNotAllowed();
        if (amount == 0) revert AmountInvalid();
        if (amount > p.maxPerPayment) revert PerPaymentExceeded();
        if (uint256(p.spent) + amount > uint256(p.aggregateCeiling)) {
            revert AggregateCeilingExceeded();
        }
        if (usedNonces[policyId][nonce]) revert NonceAlreadyUsed();

        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                DOMAIN_SEPARATOR(),
                keccak256(
                    abi.encode(
                        REDEEM_TYPEHASH,
                        policyId,
                        payTo,
                        amount,
                        nonce,
                        block.chainid,
                        address(this)
                    )
                )
            )
        );

        address recovered = ecrecover(digest, v, r, s);
        if (recovered == address(0) || recovered != p.delegate) {
            revert InvalidSignature();
        }

        usedNonces[policyId][nonce] = true;
        p.spent = uint128(uint256(p.spent) + amount);
        spentAfter = p.spent;

        bool ok = IERC20Minimal(p.asset).transferFrom(p.owner, payTo, amount);
        if (!ok) revert TransferFailed();

        emit Redeemed(policyId, payTo, amount, spentAfter, nonce);
    }

    function remainingSpend(bytes32 policyId) external view returns (uint256) {
        Policy storage p = policies[policyId];
        if (!p.active) return 0;
        if (block.timestamp > p.expiresAt) return 0;
        return uint256(p.aggregateCeiling) - uint256(p.spent);
    }
}

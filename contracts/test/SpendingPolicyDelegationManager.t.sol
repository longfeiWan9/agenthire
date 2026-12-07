// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import {MockERC20} from "../src/MockERC20.sol";
import {SpendingPolicyDelegationManager} from "../src/SpendingPolicyDelegationManager.sol";

contract SpendingPolicyDelegationManagerTest is Test {
    MockERC20 internal token;
    SpendingPolicyDelegationManager internal manager;

    uint256 internal ownerPk = 0xA11CE;
    uint256 internal delegatePk = 0xB0B;
    uint256 internal outsiderPk = 0xBAD;

    address internal owner;
    address internal delegate;
    address internal outsider;
    address internal payTo = address(0x0000000000000000000000000000000000000070);
    address internal otherPayTo = address(0x0000000000000000000000000000000000000071);

    bytes32 internal constant REDEEM_TYPEHASH = keccak256(
        "Redeem(bytes32 policyId,address payTo,uint256 amount,bytes32 nonce,uint256 chainId,address verifyingContract)"
    );

    function setUp() public {
        owner = vm.addr(ownerPk);
        delegate = vm.addr(delegatePk);
        outsider = vm.addr(outsiderPk);

        token = new MockERC20("Local USDC", "USDC", 6);
        manager = new SpendingPolicyDelegationManager();

        token.mint(owner, 1_000_000_000); // 1000 USDC
        vm.prank(owner);
        token.approve(address(manager), type(uint256).max);
    }

    function _createDefault() internal returns (bytes32 policyId) {
        vm.prank(owner);
        policyId = manager.createPolicy(
            delegate,
            address(token),
            payTo,
            2_000, // 0.002 max per payment
            3_000, // 0.003 aggregate (0.001 + 0.002 then exhaust)
            uint64(block.timestamp + 1 days)
        );
    }

    function _signRedeem(
        bytes32 policyId,
        address to,
        uint256 amount,
        bytes32 nonce,
        uint256 pk
    ) internal view returns (uint8 v, bytes32 r, bytes32 s) {
        bytes32 structHash = keccak256(
            abi.encode(
                REDEEM_TYPEHASH,
                policyId,
                to,
                amount,
                nonce,
                block.chainid,
                address(manager)
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", manager.DOMAIN_SEPARATOR(), structHash));
        (v, r, s) = vm.sign(pk, digest);
    }

    function test_twoPaymentsThenExhaust() public {
        bytes32 policyId = _createDefault();

        (uint8 v1, bytes32 r1, bytes32 s1) = _signRedeem(policyId, payTo, 1_000, bytes32(uint256(1)), delegatePk);
        manager.redeem(policyId, payTo, 1_000, bytes32(uint256(1)), v1, r1, s1);
        assertEq(token.balanceOf(payTo), 1_000);
        assertEq(manager.remainingSpend(policyId), 2_000);

        (uint8 v2, bytes32 r2, bytes32 s2) = _signRedeem(policyId, payTo, 2_000, bytes32(uint256(2)), delegatePk);
        manager.redeem(policyId, payTo, 2_000, bytes32(uint256(2)), v2, r2, s2);
        assertEq(token.balanceOf(payTo), 3_000);
        assertEq(manager.remainingSpend(policyId), 0);

        (uint8 v3, bytes32 r3, bytes32 s3) = _signRedeem(policyId, payTo, 1_000, bytes32(uint256(3)), delegatePk);
        vm.expectRevert(SpendingPolicyDelegationManager.AggregateCeilingExceeded.selector);
        manager.redeem(policyId, payTo, 1_000, bytes32(uint256(3)), v3, r3, s3);
        assertEq(token.balanceOf(payTo), 3_000);
    }

    function test_perPaymentCeiling() public {
        bytes32 policyId = _createDefault();
        (uint8 v, bytes32 r, bytes32 s) = _signRedeem(policyId, payTo, 2_001, bytes32(uint256(1)), delegatePk);
        vm.expectRevert(SpendingPolicyDelegationManager.PerPaymentExceeded.selector);
        manager.redeem(policyId, payTo, 2_001, bytes32(uint256(1)), v, r, s);
        assertEq(token.balanceOf(payTo), 0);
    }

    function test_wrongPayTo() public {
        bytes32 policyId = _createDefault();
        (uint8 v, bytes32 r, bytes32 s) = _signRedeem(policyId, otherPayTo, 1_000, bytes32(uint256(1)), delegatePk);
        vm.expectRevert(SpendingPolicyDelegationManager.PayToNotAllowed.selector);
        manager.redeem(policyId, otherPayTo, 1_000, bytes32(uint256(1)), v, r, s);
    }

    function test_unauthorizedDelegateSig() public {
        bytes32 policyId = _createDefault();
        (uint8 v, bytes32 r, bytes32 s) = _signRedeem(policyId, payTo, 1_000, bytes32(uint256(1)), outsiderPk);
        vm.expectRevert(SpendingPolicyDelegationManager.InvalidSignature.selector);
        manager.redeem(policyId, payTo, 1_000, bytes32(uint256(1)), v, r, s);
        assertEq(token.balanceOf(payTo), 0);
    }

    function test_replayNonce() public {
        bytes32 policyId = _createDefault();
        (uint8 v, bytes32 r, bytes32 s) = _signRedeem(policyId, payTo, 1_000, bytes32(uint256(9)), delegatePk);
        manager.redeem(policyId, payTo, 1_000, bytes32(uint256(9)), v, r, s);
        vm.expectRevert(SpendingPolicyDelegationManager.NonceAlreadyUsed.selector);
        manager.redeem(policyId, payTo, 1_000, bytes32(uint256(9)), v, r, s);
        assertEq(token.balanceOf(payTo), 1_000);
    }

    function test_expiry() public {
        vm.prank(owner);
        bytes32 policyId = manager.createPolicy(
            delegate,
            address(token),
            payTo,
            1_000,
            3_000,
            uint64(block.timestamp + 10)
        );
        vm.warp(block.timestamp + 11);
        (uint8 v, bytes32 r, bytes32 s) = _signRedeem(policyId, payTo, 1_000, bytes32(uint256(1)), delegatePk);
        vm.expectRevert(SpendingPolicyDelegationManager.PolicyExpired.selector);
        manager.redeem(policyId, payTo, 1_000, bytes32(uint256(1)), v, r, s);
    }

    function test_revoke() public {
        bytes32 policyId = _createDefault();
        vm.prank(owner);
        manager.revokePolicy(policyId);
        (uint8 v, bytes32 r, bytes32 s) = _signRedeem(policyId, payTo, 1_000, bytes32(uint256(1)), delegatePk);
        vm.expectRevert(SpendingPolicyDelegationManager.PolicyInactive.selector);
        manager.redeem(policyId, payTo, 1_000, bytes32(uint256(1)), v, r, s);
        assertEq(token.balanceOf(payTo), 0);
    }

    function test_directOwnerTransferIsOutOfBand() public {
        // Owner can still ERC-20 transfer directly — that is NOT the AgentHire
        // payment path and does not update policy.spent.
        bytes32 policyId = _createDefault();
        vm.prank(owner);
        token.transfer(payTo, 5_000);
        assertEq(token.balanceOf(payTo), 5_000);
        assertEq(manager.remainingSpend(policyId), 3_000);
    }

    function test_concurrentNoncesIndependent() public {
        bytes32 policyId = _createDefault();
        (uint8 v1, bytes32 r1, bytes32 s1) = _signRedeem(policyId, payTo, 1_000, bytes32(uint256(1)), delegatePk);
        (uint8 v2, bytes32 r2, bytes32 s2) = _signRedeem(policyId, payTo, 1_000, bytes32(uint256(2)), delegatePk);
        manager.redeem(policyId, payTo, 1_000, bytes32(uint256(1)), v1, r1, s1);
        manager.redeem(policyId, payTo, 1_000, bytes32(uint256(2)), v2, r2, s2);
        assertEq(token.balanceOf(payTo), 2_000);
        assertEq(manager.remainingSpend(policyId), 1_000);
    }
}

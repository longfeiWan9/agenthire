/**
 * D15.3-D4A — Fixed Base Sepolia Gate 2 identities.
 * READ_ONLY / OFFLINE_IMPLEMENTATION. No signature, write, or funding.
 */

export const GATE2_CHAIN_ID = 84532 as const;
export const GATE2_NETWORK = "eip155:84532" as const;
export const GATE2_NETWORK_LABEL = "Base Sepolia" as const;
export const GATE2_FRAMEWORK_VERSION = "1.3.0" as const;

/** Owner EOA — controls Hybrid SA; must NOT become the ERC-7710 delegator. */
export const GATE2_OWNER_EOA =
  "0xBb1631204c8725aB33c5abA778394a12232Ee3F8" as const;

/** Hybrid smart account — intended ERC-7710 delegator for Gate 2. */
export const GATE2_HYBRID_SA =
  "0xE1589261A29c20Cf4F087Bfa6077b1fffE4d374D" as const;

export const GATE2_HYBRID_IMPL =
  "0x48dBe696A4D990079e039489bA2053B36E8FFEC4" as const;

export const GATE2_DELEGATION_MANAGER =
  "0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3" as const;

export const GATE2_SIMPLE_FACTORY =
  "0x69Aa2f9fe1572F1B640E1bbc512f5c3a734fc77c" as const;

/** Base Sepolia USDC (6 decimals). */
export const GATE2_USDC =
  "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as const;

export const GATE2_USDC_DECIMALS = 6 as const;

/** EIP-1967 implementation slot. */
export const GATE2_IMPLEMENTATION_SLOT =
  "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc" as const;

export const GATE2_EIP7702_PREFIX = "0xef0100" as const;

export const GATE2_ARCHITECTURE = {
  ownerEoa: {
    role: "controller",
    address: GATE2_OWNER_EOA,
    mayBecomeAutonomousDelegator: false,
    mayReceiveEip7702DuringGate2: false,
    note: "Controls the Hybrid SA. Does not itself become the ERC-7710 spending delegator.",
  },
  hybridSa: {
    role: "erc7710-delegator",
    address: GATE2_HYBRID_SA,
    implementation: GATE2_HYBRID_IMPL,
    note: "Delegator of the future ERC-7710 permission; bounded USDC spending originates here.",
  },
  sessionDelegate: {
    role: "constrained-redeemer-actor",
    note: "Eventual autonomous actor allowed to redeem under caveats; no unrestricted authority; cannot rely on owner EOA private key.",
  },
  signatureValidation: {
    expected: "HybridDeleGator ERC-1271 / owner-EOA signer path via SDK signDelegation",
    caution:
      "An EOA signature alone does not prove a Hybrid delegation is valid unless the typed-data delegator is the Hybrid SA and Hybrid.isValidSignature accepts the owner signature for that hash.",
  },
  metamaskEip7702: {
    authorized: false,
    note: "No MetaMask EIP-7702 upgrade authorized for Gate 2.",
  },
} as const;

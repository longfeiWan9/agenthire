/**
 * D15.3-D4A — Read-only Base Sepolia rechecks for Gate 2 identities.
 * No public writes. Does not claim global absence of historical delegations.
 */

import {
  type Address,
  type Hex,
  createPublicClient,
  getAddress,
  http,
  slice,
} from "viem";
import { baseSepolia } from "viem/chains";
import {
  GATE2_DELEGATION_MANAGER,
  GATE2_EIP7702_PREFIX,
  GATE2_HYBRID_IMPL,
  GATE2_HYBRID_SA,
  GATE2_IMPLEMENTATION_SLOT,
  GATE2_OWNER_EOA,
} from "./gate2-identities.ts";

export const GATE2_CHAIN_RECHECK_VERSION =
  "d153d4a-gate2-chain-recheck@1" as const;

const OWNER_ABI = [
  {
    type: "function",
    name: "owner",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "address" }],
  },
] as const;

const DISABLED_ABI = [
  {
    type: "function",
    name: "disabledDelegations",
    stateMutability: "view",
    inputs: [{ name: "delegationHash", type: "bytes32" }],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

/** Known D3B one-shot deploy permission hash (from D3E). */
export const KNOWN_D3B_DELEGATION_HASH =
  "0x0e8e69721063ab13f1410a32ad31f2b62e403039ed1a690a423bbe07589c043f" as Hex;

export type Gate2ChainRecheck = {
  readonly version: typeof GATE2_CHAIN_RECHECK_VERSION;
  readonly capturedAtIso: string;
  readonly rpcUrl: string;
  readonly owner: {
    readonly address: typeof GATE2_OWNER_EOA;
    readonly code: Hex;
    readonly codeEmpty: boolean;
    readonly eip7702Prefix: boolean;
  };
  readonly hybrid: {
    readonly address: typeof GATE2_HYBRID_SA;
    readonly codeEmpty: boolean;
    readonly codeLengthBytes: number;
    readonly implementationSlot: Hex;
    readonly implementationDecoded: Address | null;
    readonly implementationMatchesExpected: boolean | null;
    readonly ownerResult: Address | null;
    readonly ownerMatchesExpected: boolean | null;
  };
  readonly delegationManager: {
    readonly address: typeof GATE2_DELEGATION_MANAGER;
    readonly codeEmpty: boolean;
    readonly knownD3bDisabled: boolean | null;
    readonly knownD3bHash: typeof KNOWN_D3B_DELEGATION_HASH;
  };
  readonly residualAuthority: {
    readonly eip7702: "VERIFIED_CLEARED" | "STILL_PRESENT" | "UNKNOWN";
    readonly knownD3bPermission: string;
    readonly globalOtherErc7710: "UNKNOWN";
    readonly unknowns: readonly string[];
    readonly operationalMitigations: readonly string[];
  };
  readonly publicWrites: 0;
};

function decodeImplementation(slot: Hex): Address | null {
  if (!slot || slot === "0x" || /^0x0+$/.test(slot)) return null;
  try {
    return getAddress(slice(slot, 12));
  } catch {
    return null;
  }
}

export async function runGate2ChainRecheck(input?: {
  readonly rpcUrl?: string;
}): Promise<Gate2ChainRecheck> {
  const rpcUrl =
    input?.rpcUrl ??
    process.env.BASE_SEPOLIA_RPC_URL ??
    process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC_URL ??
    "https://sepolia.base.org";

  const client = createPublicClient({
    chain: baseSepolia,
    transport: http(rpcUrl),
  });

  const [ownerCode, hybridCode, implSlot, dmCode] = await Promise.all([
    client.getCode({ address: GATE2_OWNER_EOA }),
    client.getCode({ address: GATE2_HYBRID_SA }),
    client.getStorageAt({
      address: GATE2_HYBRID_SA,
      slot: GATE2_IMPLEMENTATION_SLOT,
    }),
    client.getCode({ address: GATE2_DELEGATION_MANAGER }),
  ]);

  const ownerCodeHex = (ownerCode ?? "0x") as Hex;
  const hybridCodeHex = (hybridCode ?? "0x") as Hex;
  const dmCodeHex = (dmCode ?? "0x") as Hex;
  const impl = decodeImplementation((implSlot ?? "0x") as Hex);

  let ownerResult: Address | null = null;
  try {
    ownerResult = getAddress(
      (await client.readContract({
        address: GATE2_HYBRID_SA,
        abi: OWNER_ABI,
        functionName: "owner",
      })) as Address,
    );
  } catch {
    ownerResult = null;
  }

  let knownD3bDisabled: boolean | null = null;
  try {
    knownD3bDisabled = (await client.readContract({
      address: GATE2_DELEGATION_MANAGER,
      abi: DISABLED_ABI,
      functionName: "disabledDelegations",
      args: [KNOWN_D3B_DELEGATION_HASH],
    })) as boolean;
  } catch {
    knownD3bDisabled = null;
  }

  const eip7702 =
    ownerCodeHex.toLowerCase().startsWith(GATE2_EIP7702_PREFIX)
      ? ("STILL_PRESENT" as const)
      : ownerCodeHex === "0x" || ownerCodeHex === "0x0"
        ? ("VERIFIED_CLEARED" as const)
        : ("UNKNOWN" as const);

  return {
    version: GATE2_CHAIN_RECHECK_VERSION,
    capturedAtIso: new Date().toISOString(),
    rpcUrl,
    owner: {
      address: GATE2_OWNER_EOA,
      code: ownerCodeHex,
      codeEmpty: ownerCodeHex === "0x" || ownerCodeHex === "0x0",
      eip7702Prefix: ownerCodeHex
        .toLowerCase()
        .startsWith(GATE2_EIP7702_PREFIX),
    },
    hybrid: {
      address: GATE2_HYBRID_SA,
      codeEmpty: hybridCodeHex === "0x" || hybridCodeHex === "0x0",
      codeLengthBytes: Math.max(0, (hybridCodeHex.length - 2) / 2),
      implementationSlot: (implSlot ?? "0x") as Hex,
      implementationDecoded: impl,
      implementationMatchesExpected: impl
        ? getAddress(impl).toLowerCase() ===
          GATE2_HYBRID_IMPL.toLowerCase()
        : null,
      ownerResult,
      ownerMatchesExpected: ownerResult
        ? ownerResult.toLowerCase() === GATE2_OWNER_EOA.toLowerCase()
        : null,
    },
    delegationManager: {
      address: GATE2_DELEGATION_MANAGER,
      codeEmpty: dmCodeHex === "0x" || dmCodeHex === "0x0",
      knownD3bDisabled,
      knownD3bHash: KNOWN_D3B_DELEGATION_HASH,
    },
    residualAuthority: {
      eip7702,
      knownD3bPermission:
        "D3B ExactExecution deploy permission: previously assessed LIKELY_CONSUMED_AND_EXPIRED; disabledDelegations read recorded when available. Empty owner code does NOT revoke that hash.",
      globalOtherErc7710: "UNKNOWN",
      unknowns: [
        "Cannot prove global absence of other off-chain ERC-7710 signatures from a few eth_calls",
        "LimitedCalls / period storage layouts may revert on partial reads",
        "No complete on-chain index of all delegations from this Hybrid/owner",
      ],
      operationalMitigations: [
        "Gate 2 must create NEW Hybrid-bound permissions with explicit preview — never reuse D3B material",
        "Keep financial gates closed until Gate 2B is separately authorized",
        "Prefer PO MetaMask Activity export if broader residual audit is required",
        "Revocation path (later): Hybrid UserOp → disableDelegation for known hashes",
      ],
    },
    publicWrites: 0,
  };
}

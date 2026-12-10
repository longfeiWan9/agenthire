/**
 * D15.3-D4D-G — Client for the localhost constrained signer HTTP service.
 * Token is supplied by the caller (env/file the PO controls). Never logged.
 */

import { getAddress, type Hex } from "viem";
import type { SignerHttpArmedStatus } from "./eip3009-signer-http-service.ts";
import type {
  ConstrainedEip3009Signer,
  SignAuthorizationInput,
} from "./eip3009-session-signer.ts";
import { EIP3009_SESSION_SIGNER_VERSION } from "./eip3009-session-signer.ts";

export type SignerHttpClient = {
  readonly baseUrl: string;
  readonly status: () => Promise<SignerHttpArmedStatus>;
  readonly disable: (reason: string) => Promise<{ ok: boolean }>;
  readonly asConstrainedSigner: () => ConstrainedEip3009Signer;
};

export function createSignerHttpClient(input: {
  readonly baseUrl: string;
  readonly serviceToken: string;
}): SignerHttpClient {
  const baseUrl = input.baseUrl.replace(/\/$/, "");
  const serviceToken = input.serviceToken;

  async function status(): Promise<SignerHttpArmedStatus> {
    const res = await fetch(`${baseUrl}/status`);
    if (!res.ok) {
      throw new Error(`signer_status_http_${res.status}`);
    }
    return (await res.json()) as SignerHttpArmedStatus;
  }

  async function disable(reason: string): Promise<{ ok: boolean }> {
    const res = await fetch(`${baseUrl}/disable`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${serviceToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ reason }),
    });
    const body = (await res.json()) as { ok?: boolean };
    return { ok: body.ok === true };
  }

  function asConstrainedSigner(): ConstrainedEip3009Signer {
    return {
      interfaceVersion: EIP3009_SESSION_SIGNER_VERSION,
      exposedMethods: ["signTransferWithAuthorization"],
      async signTransferWithAuthorization(req: SignAuthorizationInput) {
        const res = await fetch(`${baseUrl}/sign-transfer-with-authorization`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${serviceToken}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            attemptId: req.attemptId,
            from: getAddress(req.from),
            validAfterUnix: req.validAfterUnix,
            quote: {
              chainId: req.quote.chainId,
              token: getAddress(req.quote.token),
              recipient: getAddress(req.quote.recipient),
              amount: req.quote.amount.toString(),
              validBeforeUnix: req.quote.validBeforeUnix,
              nonce: req.quote.nonce,
            },
          }),
        });
        const body = (await res.json()) as
          | {
              ok: true;
              signature: Hex;
              authorization: {
                from: `0x${string}`;
                to: `0x${string}`;
                value: string;
                validAfter: string;
                validBefore: string;
                nonce: `0x${string}`;
              };
            }
          | { ok: false; reason: string };
        if (!body.ok) {
          return { ok: false, reason: body.reason ?? `http_${res.status}` };
        }
        return body;
      },
    };
  }

  return { baseUrl, status, disable, asConstrainedSigner };
}

/**
 * D12.3-B2-Fix — human-readable unpaid / verify-failure copy for the live UI.
 * Wallet signature returned ≠ payment submitted.
 */

export function formatLiveAuthorizeFailure(
  technical: string,
  opts: {
    readonly walletSignatureReturned: boolean;
    readonly paidRequests?: number;
  },
): string {
  const paid = opts.paidRequests ?? 0;
  if (/INVALID_SIGNATURE|SIGNATURE_REJECTED|verifyTypedData/i.test(technical)) {
    return [
      "Payment authorization could not be verified. No payment request was submitted.",
      opts.walletSignatureReturned
        ? "Wallet returned a signature, but server cryptographic verification failed."
        : null,
      `Technical: ${technical}`,
    ]
      .filter(Boolean)
      .join(" ");
  }
  if (paid === 0) {
    return [
      "Live hire did not complete. No payment request was submitted.",
      `Technical: ${technical}`,
    ].join(" ");
  }
  return technical;
}

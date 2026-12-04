/**
 * Shared Manual approval payment-mode surface (D13.7).
 * Autonomous / spending-budget UI is design-preview only and never active.
 */
export function PaymentModeBanner(props?: {
  readonly compact?: boolean;
  readonly className?: string;
}) {
  const className = ["payment-mode-banner", props?.className]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={className}
      data-testid="payment-mode-banner"
      data-mode="manual"
      data-compact={props?.compact ? "true" : "false"}
    >
      <div className="payment-mode-banner-main">
        <span className="payment-mode-icon" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
            <path
              d="M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6l7-3z"
              fill="currentColor"
              opacity="0.15"
            />
            <path
              d="M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6l7-3z"
              stroke="currentColor"
              strokeWidth="1.6"
              fill="none"
            />
            <path
              d="M9.2 12.1l1.8 1.8 3.8-3.8"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <div className="payment-mode-copy">
          <strong>Manual approval</strong>
          <p>Each paid hire requires your wallet confirmation.</p>
        </div>
      </div>
      <details className="payment-mode-details">
        <summary
          className="payment-mode-prefs"
          data-testid="payment-mode-prefs"
          title="Payment preferences"
        >
          <span className="sr-only">Payment preferences</span>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            />
            <path
              d="M19.4 13a7.8 7.8 0 0 0 .1-2l2-1.5-2-3.5-2.4 1a7.7 7.7 0 0 0-1.7-1L15 3h-6l-.4 2.9a7.7 7.7 0 0 0-1.7 1L4.5 6.5l-2 3.5 2 1.5a7.8 7.8 0 0 0 .1 2l-2 1.5 2 3.5 2.4-1a7.7 7.7 0 0 0 1.7 1L9 21h6l.4-2.9a7.7 7.7 0 0 0 1.7-1l2.4 1 2-3.5-2-1.5z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
          </svg>
        </summary>
        <div
          className="payment-mode-prefs-panel"
          data-testid="payment-mode-prefs-panel"
          role="region"
          aria-label="Payment mode preferences"
        >
          <p>
            <strong>Manual (current):</strong> you confirm every paid hire in
            your wallet before authorization.
          </p>
          <p>
            <strong>Autonomous (planned):</strong> optional contract-enforced
            spending permissions are reserved for a later release. Not active
            today — no budget is armed.
          </p>
        </div>
      </details>
    </div>
  );
}

/**
 * Lightweight browser event so Hire payment-choice and payment-review
 * stay in sync after a mode switch (no shared React tree required).
 */

export const AGENTHIRE_PAYMENT_MODE_CHANGED = "agenthire:payment-mode-changed";

export function notifyPaymentModeChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(AGENTHIRE_PAYMENT_MODE_CHANGED));
}

/**
 * Lightweight browser event so Hire payment-choice and payment-review
 * stay in sync after a mode switch (no shared React tree required).
 *
 * Domain tsconfig is Node-only (`lib: ES2022`, `types: node`) and includes
 * `src/ui/**`, so this helper must not reference DOM globals like `window`
 * directly. Runtime still uses the browser `window` via `globalThis`.
 */

export const AGENTHIRE_PAYMENT_MODE_CHANGED = "agenthire:payment-mode-changed";

/** Fired after Payment Policies session create/fund/activate/disable. */
export const AGENTHIRE_MVP_SESSION_CHANGED = "agenthire:mvp-session-changed";

type BrowserDispatchTarget = {
  dispatchEvent: (event: { type: string }) => boolean;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
};

type EventCtor = new (type: string) => { type: string };

function dispatchBrowserEvent(type: string): void {
  const g = globalThis as typeof globalThis & {
    window?: BrowserDispatchTarget;
    Event?: EventCtor;
  };
  const win = g.window;
  const EventCtor = g.Event;
  if (!win || typeof win.dispatchEvent !== "function" || !EventCtor) return;
  win.dispatchEvent(new EventCtor(type));
}

export function notifyPaymentModeChanged(): void {
  dispatchBrowserEvent(AGENTHIRE_PAYMENT_MODE_CHANGED);
}

export function notifyMvpSessionChanged(): void {
  dispatchBrowserEvent(AGENTHIRE_MVP_SESSION_CHANGED);
  // Keep payment-choice listeners that only watch mode-changed in sync.
  dispatchBrowserEvent(AGENTHIRE_PAYMENT_MODE_CHANGED);
}

/**
 * Lightweight browser event so Hire payment-choice and payment-review
 * stay in sync after a mode switch (no shared React tree required).
 *
 * Domain tsconfig is Node-only (`lib: ES2022`, `types: node`) and includes
 * `src/ui/**`, so this helper must not reference DOM globals like `window`
 * directly. Runtime still uses the browser `window` via `globalThis`.
 */

export const AGENTHIRE_PAYMENT_MODE_CHANGED = "agenthire:payment-mode-changed";

type BrowserDispatchTarget = {
  dispatchEvent: (event: { type: string }) => boolean;
};

type EventCtor = new (type: string) => { type: string };

export function notifyPaymentModeChanged(): void {
  const g = globalThis as typeof globalThis & {
    window?: BrowserDispatchTarget;
    Event?: EventCtor;
  };
  const win = g.window;
  const EventCtor = g.Event;
  if (!win || typeof win.dispatchEvent !== "function" || !EventCtor) return;
  win.dispatchEvent(new EventCtor(AGENTHIRE_PAYMENT_MODE_CHANGED));
}

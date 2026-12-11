import type { ReactNode } from "react";

/**
 * Shared product icon container — same visual treatment as How It Works
 * (`.hiw-icon-box`). Prefer this over inventing a parallel Discover icon box.
 */
export function ProductIconBox(props: {
  readonly children: ReactNode;
  readonly label: string;
}) {
  return (
    <span className="hiw-icon-box" aria-hidden="true" title={props.label}>
      {props.children}
    </span>
  );
}

/** Stroke icons aligned with How It Works (22×22, ~1.8 stroke). */
export function DataResearchIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <path
        d="M5 19V10.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M10 19V6.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M15 19v-8"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M20 19V8"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M4.5 19.5h16"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function DevelopmentIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <path
        d="M9 7.5L4.5 12 9 16.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M15 7.5L19.5 12 15 16.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function BlockchainIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <rect
        x="4"
        y="4"
        width="7"
        height="7"
        rx="1.4"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <rect
        x="13"
        y="4"
        width="7"
        height="7"
        rx="1.4"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <rect
        x="4"
        y="13"
        width="7"
        height="7"
        rx="1.4"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <rect
        x="13"
        y="13"
        width="7"
        height="7"
        rx="1.4"
        stroke="currentColor"
        strokeWidth="1.8"
      />
    </svg>
  );
}

export function UtilitiesIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <path
        d="M14.5 5.2a3.6 3.6 0 00-4.9 4.9L4.2 15.5a1.7 1.7 0 002.4 2.4l5.4-5.4a3.6 3.6 0 004.9-4.9l-2.1 2.1a1.1 1.1 0 11-1.56-1.56l2.16-2.14z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function AllCategoriesIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
      <circle cx="6.5" cy="12" r="1.55" fill="currentColor" />
      <circle cx="12" cy="12" r="1.55" fill="currentColor" />
      <circle cx="17.5" cy="12" r="1.55" fill="currentColor" />
    </svg>
  );
}

type IconProps = { readonly size?: number; readonly className?: string };

const common = (size: number) => ({
  width: size,
  height: size,
  "aria-hidden": true as const,
  focusable: false as const,
});

export function BaseIcon({ size = 18, className }: IconProps) {
  return (
    <svg {...common(size)} viewBox="0 0 24 24" className={className}>
      <circle cx="12" cy="12" r="12" fill="#0052FF" />
      <path
        d="M12.02 19.6c4.2 0 7.6-3.4 7.6-7.6s-3.4-7.6-7.6-7.6c-3.97 0-7.23 3.04-7.57 6.92h10.03v1.36H4.45c.34 3.88 3.6 6.92 7.57 6.92z"
        fill="#fff"
      />
    </svg>
  );
}

export function EthIcon({ size = 20, className }: IconProps) {
  return (
    <svg {...common(size)} viewBox="0 0 24 24" className={className}>
      <circle cx="12" cy="12" r="12" fill="#EEF2FF" />
      <path d="M12 3.5 6.8 12.1 12 15.2l5.2-3.1z" fill="#627EEA" />
      <path d="M12 16.2 6.8 13.1 12 20.5l5.2-7.4z" fill="#8FA3F0" />
    </svg>
  );
}

export function UsdcIcon({ size = 20, className }: IconProps) {
  return (
    <svg {...common(size)} viewBox="0 0 24 24" className={className}>
      <circle cx="12" cy="12" r="12" fill="#2775CA" />
      <path
        d="M12.9 17.2v1.1h-1.5v-1.1c-1.6-.2-2.6-1.1-2.7-2.4h1.5c.1.7.7 1.1 1.7 1.1 1 0 1.6-.4 1.6-1 0-.6-.4-.9-1.8-1.2-1.8-.4-2.9-.9-2.9-2.3 0-1.1.9-2 2.4-2.2V6.1h1.5v1.1c1.4.2 2.4 1 2.5 2.2h-1.5c-.1-.6-.6-1-1.5-1-.9 0-1.4.4-1.4.9 0 .5.4.8 1.8 1.1 1.9.4 2.9 1 2.9 2.4 0 1.2-1 2.1-2.6 2.4z"
        fill="#fff"
      />
    </svg>
  );
}

export function WalletIcon({ size = 20, className }: IconProps) {
  return (
    <svg {...common(size)} viewBox="0 0 24 24" className={className} fill="none">
      <path
        d="M4 8.5A2.5 2.5 0 0 1 6.5 6H18a2 2 0 0 1 2 2v1.5M4 8.5V16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2.5M4 8.5c0 1 .8 1.5 1.8 1.5H20m0 0v3.5m0-3.5h-3.2a1.75 1.75 0 0 0 0 3.5H20"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CopyIcon({ size = 16, className }: IconProps) {
  return (
    <svg {...common(size)} viewBox="0 0 24 24" className={className} fill="none">
      <rect x="9" y="9" width="11" height="11" rx="2.2" stroke="currentColor" strokeWidth="1.8" />
      <path
        d="M5 15V6.2A2.2 2.2 0 0 1 7.2 4H15"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function CheckIcon({ size = 14, className }: IconProps) {
  return (
    <svg {...common(size)} viewBox="0 0 24 24" className={className} fill="none">
      <path
        d="m5 12.5 4.2 4.2L19 7"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ChevronDownIcon({ size = 14, className }: IconProps) {
  return (
    <svg {...common(size)} viewBox="0 0 24 24" className={className} fill="none">
      <path
        d="m6 9 6 6 6-6"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ChevronRightIcon({ size = 16, className }: IconProps) {
  return (
    <svg {...common(size)} viewBox="0 0 24 24" className={className} fill="none">
      <path
        d="m9 6 6 6-6 6"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function LogoutIcon({ size = 16, className }: IconProps) {
  return (
    <svg {...common(size)} viewBox="0 0 24 24" className={className} fill="none">
      <path
        d="M9 4.5H6.5A2.5 2.5 0 0 0 4 7v10a2.5 2.5 0 0 0 2.5 2.5H9M15.5 8l4 4-4 4M19.5 12H9.5"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

"use client";

import type { ReactNode } from "react";
import { WalletSessionProvider } from "./WalletSessionProvider.tsx";

export function AppProviders(props: { readonly children: ReactNode }) {
  return <WalletSessionProvider>{props.children}</WalletSessionProvider>;
}

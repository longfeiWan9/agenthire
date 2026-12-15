import type { NextConfig } from "next";
import { execSync } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = dirname(fileURLToPath(import.meta.url));

/**
 * Build identity for the opt-in wallet diagnostics panel (?walletDiag=1).
 * Inlined at build time; never rendered in the normal UI.
 */
function gitOutput(command: string): string {
  try {
    return execSync(command, { cwd: projectRoot, stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return "";
  }
}
const buildCommit = gitOutput("git rev-parse --short=12 HEAD") || "unknown";
const buildDirty = gitOutput(
  "git status --porcelain -- src components app tests next.config.ts package.json",
)
  ? "dirty"
  : "clean";

/**
 * D5.6 offline marketplace UI.
 * Local data only — no remote image/font optimization hosts.
 *
 * distDir: keep `next build` / `next start` off the live `next dev` cache.
 * Set NEXT_DIST_DIR=.next-prod for production builds so a build never
 * overwrites the running `.next` and invalidates Server Action IDs mid-session.
 */
const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  env: {
    NEXT_PUBLIC_AGENTHIRE_BUILD_COMMIT: buildCommit,
    NEXT_PUBLIC_AGENTHIRE_BUILD_DIRTY: buildDirty,
    NEXT_PUBLIC_AGENTHIRE_BUILD_TIME: new Date().toISOString(),
  },
  distDir: process.env.NEXT_DIST_DIR?.trim() || ".next",
  outputFileTracingRoot: projectRoot,
  images: {
    unoptimized: true,
    remotePatterns: [],
  },
  // Domain modules use NodeNext `.ts` import extensions.
  webpack: (config) => {
    config.resolve.extensionAlias = {
      ...(config.resolve.extensionAlias ?? {}),
      ".ts": [".ts", ".tsx", ".js"],
      ".tsx": [".tsx", ".ts", ".js"],
      ".js": [".js", ".ts", ".tsx"],
    };
    return config;
  },
};

export default nextConfig;

import type { NextConfig } from "next";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = dirname(fileURLToPath(import.meta.url));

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

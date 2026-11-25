import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Every page is static. Images are exported at 2x from the Paper file and served as they are.
  images: { unoptimized: true },
  poweredByHeader: false,
  reactStrictMode: true,
  // The dev server is reached through nginx at otterflo.localhost (docs/development.md).
  allowedDevOrigins: ["otterflo.localhost"],
  devIndicators: false,
};

export default nextConfig;

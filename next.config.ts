import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // It covers the navigation on a phone. Errors still show up without it.
  devIndicators: false,
  poweredByHeader: false,
  // Replaying hundreds of events takes one click, so no other site may put Relay in a frame.
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "same-origin" },
      ],
    },
  ],
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
};

export default nextConfig;

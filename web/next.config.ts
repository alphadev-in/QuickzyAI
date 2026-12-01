import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  async headers() {
    return [
      {
        source: "/api/:path*",
        headers: [
          { key: "Cache-Control", value: "no-store, max-age=0" },
        ],
      },
      {
        source: "/(admin|onboarding|signup)/:path*",
        headers: [
          { key: "Cache-Control", value: "no-store, max-age=0" },
        ],
      },
      {
        source: "/(locations|faq|privacy|terms)/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=60, s-maxage=3600, stale-while-revalidate=86400" },
        ],
      },
      {
        source: "/_next/static/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
    ];
  },
  // Old service URLs (in search results and old links) move to live location pages
  async redirects() {
    return [
      { source: "/services/pharmacy-delivery", destination: "/locations/city-of-london/pharmacy", permanent: true },
      { source: "/services/food-groceries", destination: "/locations/shoreditch/food", permanent: true },
      { source: "/services/parcel-courier", destination: "/locations/canary-wharf/parcel", permanent: true },
      { source: "/services/:path*", destination: "/locations", permanent: true },
    ];
  },
};

export default nextConfig;

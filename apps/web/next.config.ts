import { networkInterfaces } from 'node:os';
import path from 'node:path';
import type { NextConfig } from 'next';

// Read at build time and written into the routes manifest; the image sets it as a build argument.
const apiInternalUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

// The machine's own IPv4 addresses: `next dev` serves its dev resources only to origins listed here,
// so opening the dev server from another device on the network needs them.
const ownAddresses = Object.values(networkInterfaces()).flatMap((addresses) =>
  (addresses ?? [])
    .filter((address) => address.family === 'IPv4' && !address.internal)
    .map((address) => address.address),
);

const nextConfig: NextConfig = {
  allowedDevOrigins: ownAddresses,
  output: 'standalone',
  // The repository root, so the trace picks up the workspace packages and the pnpm store.
  outputFileTracingRoot: path.resolve(__dirname, '../..'),
  experimental: {
    // Next drops a proxied connection silent for longer than this, and replaces 0 with its
    // 30 s default, so the live event stream needs the largest delay a Node socket timer accepts.
    proxyTimeout: 2147483647,
    // Next cuts a body forwarded by the `/api` rewrite at this size (10 MB by default), so a conversation file
    // upload needs it above the largest file limit plus the multipart overhead: an admin limit above 25 MB
    // needs this raised too.
    proxyClientMaxBodySize: '30mb',
  },
  async rewrites() {
    return [
      { source: '/api/:path*', destination: `${apiInternalUrl}/api/:path*` },
    ];
  },
  // The workspace packages have no build: Next compiles their TypeScript source.
  transpilePackages: [
    '@overture-os/common',
    '@overture-os/contracts',
    '@overture-os/ui',
    '@overture-os/client',
  ],
  cacheComponents: true,
  partialPrefetching: true,
  // Baseline hardening for every route. A script CSP is not set here: the inline theme
  // and bootstrap scripts would need hashes first.
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            // `frame-src` takes only the shell of the MCP App frame, `SafeContentFrame`, on assistant-ui's domain
            // (chat-forms KD-5): a visualization frame cannot navigate itself anywhere else (design-inline-vis.md, KD-3).
            // `img-src` takes the app's own files, the API behind `/api` and pictures made in the page: a text or a diagram
            // a model wrote cannot make the browser request another address. `media-src` keeps sound and video to the same.
            key: 'Content-Security-Policy',
            value:
              "frame-ancestors 'none'; frame-src https://*.scf.auiusercontent.com; img-src 'self' data: blob:; media-src 'self' blob:",
          },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
    ];
  },
  turbopack: {
    resolveAlias: {
      '@openuidev/devtools': '../../packages/ui/src/no-openui-devtools.ts',
    },
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;

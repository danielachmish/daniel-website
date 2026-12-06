import type { NextConfig } from 'next';
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  { key: 'Content-Security-Policy', value: "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'" + (process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : '') + "; font-src 'self' data:; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'" },
];
const config: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ['pg', 'sharp', '@hebcal/core'],
  async headers() {
    return [
      { source: '/((?!b/[^/]+/embed).*)', headers: [...securityHeaders, { key: 'X-Frame-Options', value: 'SAMEORIGIN' }] },
      { source: '/b/:slug/embed', headers: securityHeaders.map((h) => h.key === 'Content-Security-Policy' ? { ...h, value: h.value.replace("frame-ancestors 'self'", 'frame-ancestors *') } : h) },
    ];
  },
};
export default config;

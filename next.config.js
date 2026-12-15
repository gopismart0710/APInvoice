/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  experimental: { serverActions: { bodySizeLimit: '30mb' }, instrumentationHook: true },
};

module.exports = nextConfig;

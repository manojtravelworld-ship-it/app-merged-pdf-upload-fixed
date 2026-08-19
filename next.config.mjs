/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  // A preview can use NEXT_DIST_DIR to avoid sharing webpack output with an
  // older dev process. Sharing one .next directory is what caused the app to
  // render as unstyled HTML after a stale server rewrote its chunks.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  typescript: { ignoreBuildErrors: false },
  eslint: { ignoreDuringBuilds: true },
  experimental: { workerThreads: false, cpus: 1 },
  // Keep the active preview separate from an older interrupted webpack cache.
  webpack: (config) => {
    // Konva ships a Node-targeted build path (used for server-side canvas
    // rendering, which this app never does) that references the optional
    // the optional Node canvas package. It is not required by the browser
    // teaching UI, so tell webpack not to try to bundle it if a transitive
    // dependency references it. This is
    // Konva's own documented fix for Next.js: https://konvajs.org/docs/react/Loading_images.html#nextjs
    config.externals = [...(config.externals || []), { canvas: "commonjs canvas" }];
    return config;
  },
};
export default nextConfig;

/** Static export: deploy to Vercel or any static host, or serve from the demo server at /ops. */
// `npm run build:ops` builds for the demo server (/ops); `npm run build` for its own domain.
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? (process.env.npm_lifecycle_event === 'build:ops' ? '/ops' : '');

export default {
  output: 'export',
  basePath,
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
};

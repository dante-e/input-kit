import { defineConfig, type Plugin } from 'vite';

const PROD_CSP =
  "default-src 'self'; connect-src 'none'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; style-src 'self'; script-src 'self'; worker-src 'self'";

function injectProductionCsp(): Plugin {
  return {
    name: 'inject-production-csp',
    apply: 'build',
    transformIndexHtml(html) {
      const meta = `    <meta http-equiv="Content-Security-Policy" content="${PROD_CSP}" />`;
      return html.replace('<!-- CSP_PLACEHOLDER -->', meta);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [injectProductionCsp()],
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    assetsInlineLimit: 0,
  },
  preview: {
    headers: {
      'Content-Security-Policy': PROD_CSP,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  },
});

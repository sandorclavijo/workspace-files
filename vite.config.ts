import { defineConfig } from 'vite';

/**
 * En desarrollo, Vite necesita su servidor y el WebSocket de HMR en
 * connect-src. El HTML compilado se queda con `connect-src 'self'`, de modo
 * que la app empaquetada no puede hablar con servicios locales o remotos.
 */
const devCsp = {
  name: 'file-workspace-dev-csp',
  apply: 'serve' as const,
  transformIndexHtml(html: string) {
    return html.replace(
      "connect-src 'self';",
      "connect-src 'self' http://127.0.0.1:5173 ws://127.0.0.1:5173;",
    );
  },
};

export default defineConfig({
  root: 'src',
  base: './',
  plugins: [devCsp],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
  },
});

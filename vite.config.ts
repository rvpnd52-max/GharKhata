import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import {build as esbuild} from 'esbuild';
import fs from 'fs';
import {createRequire} from 'module';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

const requireFromConfig = createRequire(import.meta.url);

async function prerenderLandingHtml(appVersion: string): Promise<string> {
  const result = await esbuild({
    stdin: {
      contents: `
        import React from 'react';
        import { renderToStaticMarkup } from 'react-dom/server';
        import { LandingView } from './src/components/LandingView.tsx';

        export function renderLanding(): string {
          return renderToStaticMarkup(
            React.createElement(LandingView, {
              onSignIn: async () => {},
              signingIn: false,
              authError: null,
            })
          );
        }
      `,
      resolveDir: import.meta.dirname,
      loader: 'tsx',
      sourcefile: 'prerender-entry.tsx',
    },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    packages: 'external',
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
    },
  });

  const code = result.outputFiles[0]?.text;
  if (!code) {
    throw new Error('[Prerender] esbuild returned empty output for LandingView.');
  }
  const mod: {exports: {renderLanding?: () => string}} = {exports: {}};
  const runner = new Function('require', 'module', 'exports', code);
  runner(requireFromConfig, mod, mod.exports);
  if (typeof mod.exports.renderLanding !== 'function') {
    throw new Error('[Prerender] Missing renderLanding export.');
  }
  return mod.exports.renderLanding();
}

const PROD_FIREBASE_PROJECT_ID = 'gharkhata-production-f8d3b';
const PROD_FIRESTORE_DATABASE_ID = '(default)';
const REQUIRED_PROD_FIREBASE_KEYS = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
] as const;

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const rawFirebaseEnv = (env.VITE_FIREBASE_ENV || '').trim().toLowerCase();
  const isProdFirebase = rawFirebaseEnv === 'production';

  if (rawFirebaseEnv !== '' && rawFirebaseEnv !== 'development' && rawFirebaseEnv !== 'production') {
    throw new Error(
      `Invalid VITE_FIREBASE_ENV="${rawFirebaseEnv}". Expected "development" or "production".`
    );
  }

  const pkgJsonPath = path.resolve(import.meta.dirname, 'package.json');
  const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as {version?: string};
  const appVersion = typeof pkgJson.version === 'string' ? pkgJson.version.trim() : '';
  if (!appVersion) {
    throw new Error('[App Version] Missing or empty "version" field in package.json.');
  }

  return {
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
    },
    plugins: [
      {
        name: 'firebase-env-isolation',
        resolveId(id: string) {
          if (id === 'virtual:firebase-dev-config') {
            return '\0virtual:firebase-dev-config';
          }
          return null;
        },
        load(id: string) {
          if (id !== '\0virtual:firebase-dev-config') {
            return null;
          }
          if (isProdFirebase) {
            // Production builds MUST NEVER bundle the development firebase-applet-config.json
            return 'export default null;';
          }
          const devCfgPath = path.resolve(import.meta.dirname, 'firebase-applet-config.json');
          if (!fs.existsSync(devCfgPath)) {
            return 'export default null;';
          }
          const devCfgJson = fs.readFileSync(devCfgPath, 'utf8');
          return `export default ${devCfgJson};`;
        },
        buildStart() {
          if (!isProdFirebase) return;
          const isPlaceholder = (v: string) =>
            !v || /^(REPLACE_WITH_|MY_|YOUR_|TODO|CHANGEME)/i.test(v) || /^<[^>]+>$/.test(v);
          const missing = REQUIRED_PROD_FIREBASE_KEYS.filter((k) =>
            isPlaceholder((env[k] || '').trim())
          );
          if (missing.length > 0) {
            throw new Error(
              `[Firebase Config] Cannot build production bundle. Missing or placeholder env vars: ${missing.join(', ')}`
            );
          }
          const projId = (env.VITE_FIREBASE_PROJECT_ID || '').trim();
          const dbId = (env.VITE_FIREBASE_DATABASE_ID || '').trim() || PROD_FIRESTORE_DATABASE_ID;
          const devCfgPath = path.resolve(import.meta.dirname, 'firebase-applet-config.json');
          if (fs.existsSync(devCfgPath)) {
            const devCfg = JSON.parse(fs.readFileSync(devCfgPath, 'utf8')) as {
              projectId?: string;
              firestoreDatabaseId?: string;
            };
            if (projId === devCfg.projectId) {
              throw new Error(
                '[Firebase Config] Production build cannot use the development Firebase projectId.'
              );
            }
            if (devCfg.firestoreDatabaseId && dbId === devCfg.firestoreDatabaseId) {
              throw new Error(
                '[Firebase Config] Production build cannot use the development Firestore databaseId.'
              );
            }
          }
          if (projId !== PROD_FIREBASE_PROJECT_ID) {
            throw new Error(
              `[Firebase Config] Expected production projectId "${PROD_FIREBASE_PROJECT_ID}", got "${projId}".`
            );
          }
          if (dbId !== PROD_FIRESTORE_DATABASE_ID) {
            throw new Error(
              `[Firebase Config] Expected production Firestore databaseId "${PROD_FIRESTORE_DATABASE_ID}", got "${dbId}".`
            );
          }
        },
      },
      react(),
      tailwindcss(),
      {
        name: 'prerender-homepage',
        apply: 'build',
        transformIndexHtml: {
          order: 'pre',
          async handler(html: string): Promise<string> {
            const target = '<div id="root"></div>';
            if (!html.includes(target)) {
              throw new Error('[Prerender] Could not find empty <div id="root"></div> placeholder in index.html.');
            }
            const markup = await prerenderLandingHtml(appVersion);
            if (!markup.includes('<h1') || !markup.includes('GharKhata')) {
              throw new Error('[Prerender] Prerendered homepage markup is missing expected heading/content.');
            }
            return html.replace(target, `<div id="root">${markup}</div>`);
          },
        },
      },
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'icon.svg', 'offline.html', 'privacy.html', 'terms.html', 'delete-account.html', 'google967fb313b7c566e2.html', 'ads.txt', 'sitemap.xml', 'robots.txt'],
        manifest: {
          id: '/',
          name: 'GharKhata',
          short_name: 'GharKhata',
          description: 'A modern shared household ledger for tracking daily family expenses, income, monthly budgets, savings goals, and bills.',
          theme_color: '#0F766E',
          background_color: '#F8FAF8',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          categories: ['finance', 'lifestyle'],
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [
            /^\/api\//,
            /^\/\.well-known\//,
            /^\/privacy\.html$/,
            /^\/terms\.html$/,
            /^\/delete-account\.html$/,
            /^\/google967fb313b7c566e2\.html$/,
            /^\/ads\.txt$/,
            /^\/sitemap\.xml$/,
            /^\/robots\.txt$/,
          ],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /\/src\/assets\/images\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gharkhata-images-cache',
                expiration: {
                  maxEntries: 25,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/(thumb|upload)\.wikimedia\.org\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'wikimedia-goal-images-cache',
                expiration: {
                  maxEntries: 40,
                  maxAgeSeconds: 60 * 60 * 24 * 14,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});

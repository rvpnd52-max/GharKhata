import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const rootDir = path.resolve(import.meta.dirname, '..');

function readPngSize(filePath: string): { valid: boolean; width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  const valid = buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  return {
    valid,
    width: valid ? buf.readUInt32BE(16) : 0,
    height: valid ? buf.readUInt32BE(20) : 0,
  };
}

describe('PWA Installability & Install Button', () => {
  it('provides valid PNG icons with required resolutions for Chromium, Android, and iOS', () => {
    const icon192 = readPngSize(path.join(rootDir, 'public/pwa-192x192.png'));
    const icon512 = readPngSize(path.join(rootDir, 'public/pwa-512x512.png'));
    const maskable512 = readPngSize(path.join(rootDir, 'public/pwa-maskable-512x512.png'));
    const apple180 = readPngSize(path.join(rootDir, 'public/apple-touch-icon.png'));

    assert.deepEqual(icon192, { valid: true, width: 192, height: 192 });
    assert.deepEqual(icon512, { valid: true, width: 512, height: 512 });
    assert.deepEqual(maskable512, { valid: true, width: 512, height: 512 });
    assert.deepEqual(apple180, { valid: true, width: 180, height: 180 });
  });

  it('captures beforeinstallprompt before React mounts and clears single-use prompt safely', () => {
    const mainTsx = fs.readFileSync(path.join(rootDir, 'src/main.tsx'), 'utf8');
    const hookSrc = fs.readFileSync(path.join(rootDir, 'src/hooks/usePWAInstall.ts'), 'utf8');

    assert.match(mainTsx, /initPWAInstallCapture\(\)/);
    assert.ok(
      mainTsx.indexOf('initPWAInstallCapture()') < mainTsx.indexOf('createRoot('),
      'initPWAInstallCapture must run before createRoot()'
    );
    assert.match(hookSrc, /deferredPrompt:\s*null/);
    assert.match(hookSrc, /try\s*\{\s*await promptEvent\.prompt\(\)/);
    assert.match(hookSrc, /matchMedia\('\(display-mode: standalone\)'\)/);
  });

  it('includes clipboard fallback and selectable URL in PWAInstallButton guide modal', () => {
    const btnSrc = fs.readFileSync(path.join(rootDir, 'src/components/PWAInstallButton.tsx'), 'utf8');
    const familySrc = fs.readFileSync(path.join(rootDir, 'src/components/FamilyView.tsx'), 'utf8');

    assert.match(btnSrc, /execCommand\('copy'\)/);
    assert.match(btnSrc, /id="pwa-install-url"/);
    assert.match(btnSrc, /key === 'Escape'/);
    assert.match(familySrc, /<PWAInstallButton\s*\/>/);
  });

  it('keeps VitePWA devOptions enabled with compliant manifest fields', () => {
    const viteCfg = fs.readFileSync(path.join(rootDir, 'vite.config.ts'), 'utf8');
    const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');

    assert.match(viteCfg, /id:\s*'\/'/);
    assert.match(viteCfg, /short_name:\s*'GharKhata'/);
    assert.match(viteCfg, /display:\s*'standalone'/);
    assert.match(viteCfg, /purpose:\s*'maskable'/);
    assert.match(viteCfg, /enabled:\s*true/);
    assert.match(html, /rel="apple-touch-icon"\s+href="\/apple-touch-icon\.png"/);
  });

  it('detects browsers and returns step-by-step manual instructions when beforeinstallprompt is unsupported', async () => {
    const { detectInstallBrowser } = await import('../src/hooks/usePWAInstall.ts');
    assert.equal(detectInstallBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1'), 'safari');
    assert.equal(detectInstallBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/120.0 Mobile/15E148 Safari/604.1'), 'chrome');
    assert.equal(detectInstallBrowser('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 SamsungBrowser/23.0 Chrome/115.0 Mobile Safari/537.36'), 'samsung');
    assert.equal(detectInstallBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Edg/120.0'), 'edge');
    assert.equal(detectInstallBrowser('Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0'), 'firefox');

    const btnSrc = fs.readFileSync(path.join(rootDir, 'src/components/PWAInstallButton.tsx'), 'utf8');
    assert.match(btnSrc, /Install GharKhata Manually/);
    assert.match(btnSrc, /Safari on iPhone \/ iPad/);
    assert.match(btnSrc, /Safari on macOS/);
    assert.match(btnSrc, /Add to Dock/);
    assert.match(btnSrc, /Firefox on Android/);
    assert.match(btnSrc, /Firefox on Desktop/);
    assert.match(btnSrc, /Samsung Internet on Android/);
    assert.match(btnSrc, /role="tablist"/);
  });

  it('enables Firestore multi-tab offline persistence with safe fallback and offline-safe writes', () => {
    const firebaseSrc = fs.readFileSync(path.join(rootDir, 'src/firebase.ts'), 'utf8');
    const firestoreSvc = fs.readFileSync(path.join(rootDir, 'src/services/firestore.ts'), 'utf8');
    const offlineBanner = fs.readFileSync(path.join(rootDir, 'src/components/OfflineIndicator.tsx'), 'utf8');

    assert.match(firebaseSrc, /initializeFirestore\(/);
    assert.match(firebaseSrc, /persistentLocalCache\(/);
    assert.match(firebaseSrc, /persistentMultipleTabManager\(/);
    assert.match(firebaseSrc, /getFirestore\(app,\s*resolvedFirebase\.databaseId\)/);
    assert.match(firebaseSrc, /export async function awaitOfflineSafe\(/);
    assert.match(firestoreSvc, /awaitOfflineSafe\(/);
    assert.match(offlineBanner, /changes save locally/);
    assert.match(offlineBanner, /Back online/);
  });

  it('caches local and Wikimedia goal images offline while preserving denylist and excluding /api/ cache', () => {
    const viteCfg = fs.readFileSync(path.join(rootDir, 'vite.config.ts'), 'utf8');

    assert.match(viteCfg, /gharkhata-images-cache/);
    assert.match(viteCfg, /wikimedia-goal-images-cache/);
    assert.match(viteCfg, /\^\\\/ads\\\.txt\$/);
    assert.match(viteCfg, /\^\\\/sitemap\\\.xml\$/);
    assert.match(viteCfg, /\^\\\/robots\\\.txt\$/);
    assert.match(viteCfg, /\^\\\/google967fb313b7c566e2\\\.html\$/);
    assert.match(viteCfg, /\^\\\/privacy\\\.html\$/);
    assert.match(viteCfg, /\^\\\/terms\\\.html\$/);
    assert.match(viteCfg, /\^\\\/delete-account\\\.html\$/);
    assert.match(viteCfg, /\^\\\/api\\\//);
    assert.doesNotMatch(viteCfg, /cacheName:\s*['"][^'"]*(?:api|firestore|auth)[^'"]*['"]/i);
  });
});

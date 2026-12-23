import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { formatAppVersionLabel } from '../src/utils/appVersion.ts';

const rootDir = path.resolve(import.meta.dirname, '..');

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

describe('Automatic App Version', () => {
  it('uses a valid semver version in package.json as the single source of truth', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')) as {
      version?: string;
    };
    assert.equal(typeof pkg.version, 'string');
    assert.match(pkg.version || '', /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/);
  });

  it('formats dynamic version labels accurately for any package.json version', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')) as {
      version: string;
    };
    assert.equal(formatAppVersionLabel(pkg.version), `App Version ${pkg.version}`);
    assert.equal(formatAppVersionLabel('1.2.3'), 'App Version 1.2.3');
    assert.equal(formatAppVersionLabel(' 2.0.0-beta.1 '), 'App Version 2.0.0-beta.1');
    assert.equal(formatAppVersionLabel('   '), 'App Version unavailable');
  });

  it('injects __APP_VERSION__ dynamically from package.json in vite.config.ts', () => {
    const viteCfg = fs.readFileSync(path.join(rootDir, 'vite.config.ts'), 'utf8');
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')) as {
      version: string;
    };
    assert.match(viteCfg, /package\.json/);
    assert.match(viteCfg, /__APP_VERSION__\s*:\s*JSON\.stringify\(appVersion\)/);
    assert.equal(
      viteCfg.includes(pkg.version),
      false,
      'vite.config.ts must not hardcode the version'
    );
  });

  it('renders App Version dynamically in Settings > About App and footers with no hardcoded version literals in src/', () => {
    const familyView = fs.readFileSync(path.join(rootDir, 'src/components/FamilyView.tsx'), 'utf8');
    const landingView = fs.readFileSync(path.join(rootDir, 'src/components/LandingView.tsx'), 'utf8');
    const appShell = fs.readFileSync(path.join(rootDir, 'src/App.tsx'), 'utf8');

    assert.match(familyView, /About App/);
    assert.match(familyView, /formatAppVersionLabel\(/);
    assert.match(landingView, /formatAppVersionLabel\(/);
    assert.match(appShell, /formatAppVersionLabel\(/);
    assert.match(appShell, /<footer[\s\S]*formatAppVersionLabel\(/);

    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')) as {
      version: string;
    };
    const escapedVersion = pkg.version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const hardcodedVersionRe = new RegExp(`\\b${escapedVersion}\\b`);
    const srcFiles = walkFiles(path.join(rootDir, 'src'));
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(
        /App Version\s+\d+\.\d+\.\d+/.test(content) || hardcodedVersionRe.test(content),
        false,
        `Found hardcoded version literal in ${path.relative(rootDir, file)}`
      );
    }
  });
});

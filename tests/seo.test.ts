import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const rootDir = path.resolve(import.meta.dirname, '..');

describe('SEO Metadata, Structured Data & Prerendered Homepage', () => {
  it('includes valid OpenGraph, Twitter Card, canonical, and AdSense tags in index.html', () => {
    const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');

    assert.match(html, /<link rel="canonical" href="https:\/\/gharkhataapp\.ai\.studio\/" \/>/);
    assert.match(html, /<meta property="og:url" content="https:\/\/gharkhataapp\.ai\.studio\/" \/>/);
    assert.match(html, /<meta property="og:type" content="website" \/>/);
    assert.match(html, /<meta property="og:site_name" content="GharKhata" \/>/);
    assert.match(html, /<meta property="og:title" content="GharKhata — Family Expense Tracker" \/>/);
    assert.match(
      html,
      /<meta property="og:image" content="https:\/\/gharkhataapp\.ai\.studio\/src\/assets\/images\/hero_family_home_1797673827239\.jpg" \/>/
    );
    assert.match(html, /<meta name="twitter:card" content="summary_large_image" \/>/);
    assert.match(html, /<meta name="twitter:title" content="GharKhata — Family Expense Tracker" \/>/);
    assert.match(html, /<meta name="twitter:image" content="https:\/\/gharkhataapp\.ai\.studio\/src\/assets\/images\/hero_family_home_1797673827239\.jpg" \/>/);
    assert.match(html, /ca-pub-2114551388816329/);
    assert.doesNotMatch(html, /name="robots"[^>]*noindex/i);
    assert.ok(
      fs.existsSync(path.join(rootDir, 'src/assets/images/hero_family_home_1797673827239.jpg')),
      'og:image asset must exist locally'
    );
  });

  it('embeds valid SoftwareApplication JSON-LD matching GharKhata plans and URL', () => {
    const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
    const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    assert.ok(match, 'JSON-LD script block must exist');

    const data = JSON.parse(match[1]) as {
      '@context': string;
      '@type': string;
      name: string;
      url: string;
      image: string;
      applicationCategory: string;
      softwareVersion: string;
      offers: Array<{ name: string; price: string; priceCurrency: string }>;
    };

    assert.equal(data['@context'], 'https://schema.org');
    assert.equal(data['@type'], 'SoftwareApplication');
    assert.equal(data.name, 'GharKhata');
    assert.equal(data.url, 'https://gharkhataapp.ai.studio/');
    assert.equal(
      data.image,
      'https://gharkhataapp.ai.studio/src/assets/images/hero_family_home_1797673827239.jpg'
    );
    assert.equal(data.applicationCategory, 'FinanceApplication');
    assert.equal(data.softwareVersion, '1.0.1');
    assert.deepEqual(
      data.offers.map((o) => ({ price: o.price, priceCurrency: o.priceCurrency })),
      [
        { price: '0', priceCurrency: 'INR' },
        { price: '499', priceCurrency: 'INR' },
        { price: '799', priceCurrency: 'INR' },
      ]
    );
  });

  it('configures build-time prerendering of LandingView and preserves sitemap, robots, and legal pages', () => {
    const viteCfg = fs.readFileSync(path.join(rootDir, 'vite.config.ts'), 'utf8');
    assert.match(viteCfg, /name:\s*'prerender-homepage'/);
    assert.match(viteCfg, /renderToStaticMarkup/);
    assert.match(viteCfg, /LandingView/);

    const sitemap = fs.readFileSync(path.join(rootDir, 'public/sitemap.xml'), 'utf8');
    const robots = fs.readFileSync(path.join(rootDir, 'public/robots.txt'), 'utf8');
    assert.match(sitemap, /https:\/\/gharkhataapp\.ai\.studio\/privacy\.html/);
    assert.match(sitemap, /https:\/\/gharkhataapp\.ai\.studio\/terms\.html/);
    assert.match(sitemap, /https:\/\/gharkhataapp\.ai\.studio\/delete-account\.html/);
    assert.match(robots, /Sitemap:\s*https:\/\/gharkhataapp\.ai\.studio\/sitemap\.xml/);
  });
});

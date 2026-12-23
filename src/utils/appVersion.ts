/**
 * Single frontend access point for the application version.
 * The value is injected at dev/build time from package.json via Vite's `define` config
 * so the version updates automatically whenever package.json changes.
 */
export const APP_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__.trim() : '';

export function formatAppVersionLabel(version: string = APP_VERSION): string {
  const trimmed = version.trim();
  return trimmed ? `App Version ${trimmed}` : 'App Version unavailable';
}

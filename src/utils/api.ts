/**
 * Resolves backend API URLs cleanly for both hosted Web/TWA builds
 * (relative `/api/...`) and packaged Android Capacitor/WebView builds
 * (`VITE_API_BASE_URL=https://your-live-domain.example`).
 */
export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const rawBase =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_API_BASE_URL as string | undefined)
      : undefined;
  const base = (rawBase || '').trim().replace(/\/+$/, '');
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

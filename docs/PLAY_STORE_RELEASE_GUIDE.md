# GharKhata — Google Play Store Release Guide

This checklist covers everything needed to take GharKhata from this web/PWA project to a live Google Play Store listing.

## Already Built & Ready in This Repo
- Installable PWA manifest (`/manifest.webmanifest`), service worker (`/sw.js`), offline fallback (`/offline.html`), and compliant icons (`192x192`, `512x512`, maskable `512x512`, `180x180` apple-touch-icon).
- Public standalone compliance pages (no sign-in required):
  - `/privacy.html` — Privacy Policy URL
  - `/terms.html` — Terms of Service & 7-day trial / annual auto-renewal disclosures
  - `/delete-account.html` — Account & Data Deletion URL (required for Google Play Data Safety)
- Configurable API base URL (`VITE_API_BASE_URL` via `src/utils/api.ts`) so packaged Capacitor/WebView builds can reach your live HTTPS backend.
- Hardened backend billing endpoints & 7-day free trial offer verification (see `docs/GOOGLE_PLAY_BILLING_CHECKLIST.md`).
- Printable Monthly PDF Report, WhatsApp sharing, SMS/UPI auto-fill, recurring bill auto-advance, and soft-lock plan badges.

## Step 1: Publish the Web App Over HTTPS
1. Publish this app so you have a permanent HTTPS domain (for example, `https://your-domain.example`).
2. Verify all three compliance URLs open directly in a signed-out browser tab:
   - `https://your-domain.example/privacy.html`
   - `https://your-domain.example/terms.html`
   - `https://your-domain.example/delete-account.html`

## Step 2: Generate the Android App Bundle (`.aab`) / APK
Choose one packaging method:
- **Option A — Trusted Web Activity (TWA, recommended for this web app):**
  1. Open `https://www.pwabuilder.com` and enter your published HTTPS URL.
  2. Choose **Android** → pick your unique package name (e.g., `com.yourcompany.gharkhata`).
  3. Download the signed `.aab` (for Google Play upload) and `.apk` (for phone testing).
- **Option B — Capacitor + Android Studio (for native Google Play Billing Library & native Google Sign-In):**
  1. Export this repository to your computer.
  2. Set `VITE_API_BASE_URL=https://your-domain.example` when running `npm run build`.
  3. Add Android with Capacitor, integrate `docs/android-billing-reference/PlayBillingManager.kt`, and use native Google Sign-In instead of `signInWithPopup`.

## Step 3: Remove the Browser Address Bar in TWA (`assetlinks.json`)
1. Upload the `.aab` to Google Play Console (Internal Testing track).
2. Copy the **App signing key certificate SHA-256 fingerprint** from Play Console → **Setup → App signing**.
3. Copy `docs/assetlinks.json.template` to `public/.well-known/assetlinks.json`, replace both placeholders with your real package name and SHA-256 fingerprint, rebuild, and redeploy.
4. Confirm `https://your-domain.example/.well-known/assetlinks.json` returns `200 OK` with `application/json`.

## Step 4: Google Play Console Requirements
- **App listing:** App name (`GharKhata`), short & full descriptions, 512x512 icon, feature graphic (1024x500), and phone screenshots.
- **Privacy Policy URL:** `https://your-domain.example/privacy.html`
- **Account Deletion URL (Data Safety):** `https://your-domain.example/delete-account.html`
- **Data Safety declarations:** Declare Google account name/email, user-entered financial info, optional uploaded receipt photos (ephemeral OCR processing), and Play purchase verification tokens. Note data is encrypted in transit and never sold.
- **Content Rating & Target Audience:** Complete the IARC questionnaire (household adults; not targeted at children under 13).
- **Subscriptions (optional, required before enabling paid plans):** Follow `docs/GOOGLE_PLAY_BILLING_CHECKLIST.md` to create `gharkhata_premium_annual` (₹499/year + 7-day trial) and `gharkhata_family_pro_annual` (₹799/year + 7-day trial).
- **Dedicated Production Firebase:** Before public launch, point the app to its own production Firebase project (separate from any shared preview project) so `/subscriptions/{userId}` entitlements persist durably via `firebase-admin`.

## Step 5: Test Before Submitting to Production
1. Install from the **Internal Testing** Play Store link on a real Android phone.
2. Verify Google Sign-In, household creation/join, adding an expense (manual, voice, SMS paste), recurring bill **Pay & Log**, **PDF & WhatsApp** report, and **Privacy / Terms / Delete Account** pages.
3. If subscriptions are enabled, test the 7-day trial and cancellation flow using a License Tester account.

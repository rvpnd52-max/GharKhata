# GharKhata Firebase Environment Configuration Guide

This guide explains how **Development** and **Production** Firebase configurations are kept strictly isolated in GharKhata without modifying the existing Development project or inventing any credentials.

---

## 1. Environment Matrix

| Setting | Development (AI Studio / Local) | Production (Firebase Hosting + Cloud Run) |
| --- | --- | --- |
| Selector (`VITE_FIREBASE_ENV` / `FIREBASE_ENV`) | unset or `development` | `production` |
| Config Source (Frontend) | `firebase-applet-config.json` (unchanged) | `VITE_FIREBASE_*` env vars (`.env.production` or CI/CD) |
| Dev Config Bundled in `dist/`? | Yes (development only) | **No** (`virtual:firebase-dev-config` resolves to `null`) |
| Project ID | `jittery-cascade-jlhpf` | `gharkhata-production-f8d3b` |
| Firestore Database ID | `ai-studio-df69d75e-d99a-433c-bbc7-5cb56c62be25` | `(default)` |
| Firestore Region | Existing AI Studio region | `asia-south1` |
| Backend Token Verification | Falls back to `firebase-applet-config.json` when unset | Requires `FIREBASE_PROJECT_ID=gharkhata-production-f8d3b` |

---

## 2. Where to Find the Production Web SDK Values

1. Open [Firebase Console](https://console.firebase.google.com/) and select **`gharkhata-production-f8d3b`**.
2. Click the gear icon → **Project settings** → **General** → scroll to **Your apps**.
3. Copy the public Web SDK values from your registered Web App:
   - `apiKey` → `VITE_FIREBASE_API_KEY`
   - `authDomain` → `VITE_FIREBASE_AUTH_DOMAIN`
   - `projectId` → `VITE_FIREBASE_PROJECT_ID` (must be `gharkhata-production-f8d3b`)
   - `storageBucket` → `VITE_FIREBASE_STORAGE_BUCKET`
   - `messagingSenderId` → `VITE_FIREBASE_MESSAGING_SENDER_ID`
   - `appId` → `VITE_FIREBASE_APP_ID`
   - `measurementId` → `VITE_FIREBASE_MEASUREMENT_ID` *(optional)*

> **Security note:** Firebase Web SDK config values identify your Firebase app (they are public client identifiers, not admin secrets). Keep **server-side secrets** (`GEMINI_API_KEY`, `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`, `GOOGLE_PLAY_RTDN_TOKEN`, payment secrets) strictly in **Google Cloud Secret Manager** — never in `VITE_*` variables or `.env.production`.

---

## 3. Production Environment File (`.env.prod`)

To keep AI Studio's default `npm run dev` and `npm run build` strictly on the **Development** Firebase project, the live Production Web SDK configuration is stored in **`.env.prod`** (automatically ignored by `.gitignore`) and loaded only by `npm run build:prod` (`vite build --mode prod`).

1. If setting up on another machine, copy the template:
   ```bash
   cp .env.production.example .env.prod
   ```
2. Open `.env.prod` and confirm the real public Web SDK values from `gharkhata-production-f8d3b` plus:
   ```env
   VITE_FIREBASE_ENV="production"
   VITE_FIREBASE_PROJECT_ID="gharkhata-production-f8d3b"
   VITE_FIREBASE_DATABASE_ID="(default)"
   ```
3. Never commit `.env.prod`.
4. **Firebase Analytics note:** `VITE_FIREBASE_MEASUREMENT_ID` is configured in `.env.prod`, while `getAnalytics(app)` is intentionally not activated yet so `/privacy.html` and Play Console Data Safety stay accurate. Enable Analytics only if you update those disclosures.

---

## 4. Build Validation & Safety Guards

The app enforces isolation in **three** layers:
1. **Vite Build-Time Plugin (`vite.config.ts`)**: When `VITE_FIREBASE_ENV=production`, `virtual:firebase-dev-config` returns `null` so `firebase-applet-config.json` is never bundled into `dist/`. Builds fail immediately if any required `VITE_FIREBASE_*` variable is missing or a placeholder, or if `projectId` / `databaseId` does not match `gharkhata-production-f8d3b` / `(default)`.
2. **Frontend Startup Validator (`src/utils/firebaseConfig.ts` + `src/firebase.ts`)**: Validates all required fields at startup, verifies `auth.app.options.projectId === db.app.options.projectId === 'gharkhata-production-f8d3b'`, and connects Firestore explicitly to `(default)`.
3. **Backend Guard (`server.ts`)**: In production (`NODE_ENV=production` or `FIREBASE_ENV=production`), the Express server never falls back to `firebase-applet-config.json`, rejects the development project ID, rejects any project ID other than `gharkhata-production-f8d3b`, and pauses protected routes with HTTP `503` if `FIREBASE_PROJECT_ID` is missing.

---

## 5. Build & Isolation Check Commands (Do Not Deploy Yet)

```bash
# Build production frontend using .env.prod
npm run build:prod

# Verify zero development project / database references exist in dist/
grep -rnE "jittery-cascade-jlhpf|ai-studio-df69d75e|routesaathi" dist/ || echo "CLEAN: no dev or RouteSaathi references in dist/"

# Verify production project ID IS present in dist/
grep -rn "gharkhata-production-f8d3b" dist/
```

---

## 6. Cloud Run Backend Variables (Reference)

When you are ready to deploy `gharkhata-api` (`asia-south1`):
- `NODE_ENV=production`
- `FIREBASE_ENV=production`
- `FIREBASE_PROJECT_ID=gharkhata-production-f8d3b`
- `APP_URL=https://gharkhata-production-f8d3b.web.app` (update if you add a custom domain later)
- `GEMINI_API_KEY` from Google Cloud Secret Manager

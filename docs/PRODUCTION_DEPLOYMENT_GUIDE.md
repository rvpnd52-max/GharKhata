# GharKhata Production Deployment Guide (Firebase Hosting + Cloud Run)

> **Status:** Prepared only — **nothing has been created, billed, modified, or deployed.**
> All project IDs, domains, package names, and secrets below are placeholders until you create your dedicated production resources.

**Target Architecture**
- **Frontend & PWA:** Firebase Hosting serving static `dist/` (including `manifest.webmanifest`, `sw.js`, `privacy.html`, `terms.html`, `delete-account.html`, `offline.html`, and `/.well-known/assetlinks.json`).
- **Backend API:** Google Cloud Run service **`gharkhata-api`** in region **`asia-south1` (Mumbai)**, built from the root `Dockerfile` (`node:22-alpine`, non-root `appuser`, listens on `0.0.0.0:${PORT:-8080}`).
- **Same-Origin Routing:** Firebase Hosting rewrites `/api/**` directly to Cloud Run `gharkhata-api` (`asia-south1`), keeping API calls relative (`/api/...`) with no CORS configuration required.
- **Database & Auth:** **Dedicated production Firebase project** (separate from the AI Studio development project `jittery-cascade-jlhpf` and completely separate from RouteSaathi).

---

## 1. Google Cloud Project Creation

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a **new dedicated project** for GharKhata production (for example, choose a unique ID such as `<PROD_PROJECT_ID>`).
2. Confirm you are **not** using the AI Studio development project (`jittery-cascade-jlhpf`) or the shared RouteSaathi Firebase project.
3. Open [Firebase Console](https://console.firebase.google.com/), select **Add project**, and link it to that same new Google Cloud project.
4. Enable **Google Sign-In** under **Authentication → Sign-in method**.
5. Create a **Firestore Database** in **`asia-south1` (Mumbai)** (Standard or Enterprise edition). Keep the database ID explicit when updating your production frontend config.
6. Register a **Web App** inside the production Firebase project and copy its public web config object (`apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`, and explicit `firestoreDatabaseId`) for your production build.

> **Important (Frontend Config Swap):** `src/firebase.ts` currently imports `../firebase-applet-config.json` (which points to the AI Studio development project `jittery-cascade-jlhpf`). **Before building `dist/` for production**, you must supply your dedicated production Firebase Web config (e.g., via CI/CD replacing the build-time config or refactoring `src/firebase.ts` to read `VITE_FIREBASE_*` env vars once your production project exists). Never deploy a `dist/` bundle pointing at the AI Studio dev project or RouteSaathi.

---

## 2. Billing Account Requirements

- Both **Cloud Run** and **Firebase Hosting → Cloud Run rewrites** require the Firebase project to be on the **Blaze (pay-as-you-go)** plan linked to a Google Cloud Billing account.
- **Do this immediately after linking billing:** Go to **Billing → Budgets & alerts** and create monthly budget alerts (for example at 50%, 90%, and 100% of your chosen monthly limit, with email notifications to your admin email).

---

## 3. Firebase Hosting Setup

This repository now includes:
- `firebase.json` — configured for `public: "dist"`, `cleanUrls: false` (keeps exact `/privacy.html`, `/terms.html`, `/delete-account.html`, `/offline.html` URLs), `ignore` preserving `**/.well-known/**`, security headers, immutable caching for hashed `/assets/**`, `no-cache` for `/sw.js`, `/workbox-*.js`, and `/index.html`, and `no-store, private` for `/api/**`.
- `.firebaserc.example` — template containing only the placeholder `REPLACE_WITH_DEDICATED_GHARKHATA_PROD_PROJECT_ID`.

Note: `firebase.json` intentionally omits a `"firestore"` block so `firebase deploy --only hosting` never accidentally modifies Firestore rules or indexes. Review and deploy `firestore.rules` explicitly only after validating against your dedicated production project.

---

## 4. Cloud Run API Setup

Service configuration:
- **Service name:** `gharkhata-api`
- **Region:** `asia-south1` (Mumbai)
- **Container build:** Root `Dockerfile` (multi-stage `node:22-alpine`, bundles `server.ts` + `server/billingSecurity.ts` via `esbuild` into `dist-server/server.mjs`, excludes `firebase-applet-config.json`, `.env*`, `src/`, `dist/`, and all keys).
- **Port & Binding:** Reads `process.env.PORT` (default `8080` in container, `3000` locally) and listens on `0.0.0.0`.
- **Graceful Shutdown:** Handles `SIGTERM` and `SIGINT` with a 9-second drain timeout (fits Cloud Run's 10-second shutdown window).
- **Access:** Must allow unauthenticated invocations (`--allow-unauthenticated`) so Firebase Hosting can proxy public routes (`/api/health`, `/api/billing/plans`, webhook endpoints) while protected routes enforce Firebase ID token verification inside `requireFirebaseAuth`.

> **Important Backend Persistence Limitation (Honest Status):**
> `server/billingSecurity.ts` currently uses `EphemeralBillingGuard` (in-memory `Map`/`Set` storage). Cloud Run is stateless and may restart or scale to zero/multiple instances. Until you wire a durable `firebase-admin` Firestore store into your dedicated production Firebase project:
> - Subscription verification state stored in memory will reset on instance restart or cold start.
> - Do **not** launch live paid Google Play subscriptions on an ephemeral in-memory store.
> - Likewise, full server-side account deletion (`users/{uid}` + Firebase Auth user deletion) requires `firebase-admin` in the dedicated production project, since `firestore.rules` locks client deletion of `users/{uid}` (`allow delete: if false`).

---

## 5. Required Google Cloud APIs

Enable these APIs on `<PROD_PROJECT_ID>` before deploying:

| API Service Name | Purpose |
| --- | --- |
| `run.googleapis.com` | Host the `gharkhata-api` Express backend |
| `cloudbuild.googleapis.com` | Build the production container image from `Dockerfile` |
| `artifactregistry.googleapis.com` | Store the built container images |
| `secretmanager.googleapis.com` | Store API keys and secrets securely at runtime |
| `firebasehosting.googleapis.com` | Serve the React/PWA frontend and rewrite `/api/**` |
| `firestore.googleapis.com` | Production Firestore database |
| `identitytoolkit.googleapis.com` | Firebase Authentication (Google Sign-In) |
| `androidpublisher.googleapis.com` | *(Optional, when enabling Play Billing)* Verify Google Play subscriptions |
| `pubsub.googleapis.com` | *(Optional, when enabling Play RTDN)* Receive subscription renewal webhooks |

---

## 6. Firebase Hosting and Cloud Run Connection

`firebase.json` connects Hosting to Cloud Run with:

```json
"rewrites": [
  {
    "source": "/api/**",
    "run": {
      "serviceId": "gharkhata-api",
      "region": "asia-south1"
    }
  },
  {
    "source": "**",
    "destination": "/index.html"
  }
]
```

How request priority works in Firebase Hosting:
1. Exact static files in `dist/` are served first (`privacy.html`, `terms.html`, `delete-account.html`, `offline.html`, `.well-known/assetlinks.json`, `manifest.webmanifest`, `sw.js`, icons, `/assets/**`).
2. `/api/**` requests are proxied to Cloud Run `gharkhata-api` in `asia-south1` with `Cache-Control: no-store, no-cache, must-revalidate, private`.
3. All other unmatched routes fall back to `/index.html` for the React SPA.

No `VITE_API_BASE_URL` is needed for hosted Web or PWABuilder TWA builds because both frontend and `/api/**` share the same origin.

---

## 7. Environment Variables and Secret Manager Setup

### Non-Secret Cloud Run Environment Variables (`--set-env-vars`)
| Variable | Value | Notes |
| --- | --- | --- |
| `NODE_ENV` | `production` | Enables production Express mode and disables Vite dev middleware |
| `FIREBASE_ENV` | `production` | **Required** in Cloud Run to explicitly select production Firebase & Gemini ADC mode |
| `FIREBASE_PROJECT_ID` | `gharkhata-production-f8d3b` | **Required** in Cloud Run (`firebase-applet-config.json` is excluded from the image) |
| `GOOGLE_GENAI_USE_ENTERPRISE` | `true` | **Required** for Production Gemini Enterprise ADC mode (`@google/genai`) |
| `GOOGLE_CLOUD_PROJECT` | `gharkhata-production-f8d3b` | **Required** GCP project for Gemini Enterprise ADC calls |
| `GOOGLE_CLOUD_LOCATION` | `global` | **Required** location for Gemini Enterprise Interactions API |
| `GEMINI_MODEL` | `gemini-helium` | Optional override (default `gemini-helium`; e.g., `gemini-3.5-flash-lite` is also supported) |
| `APP_URL` | `https://gharkhata-production-f8d3b.web.app` | Update later if you connect a custom domain |
| `PRICE_PREMIUM_INR_YEARLY` | `499` | Reference catalog only (Google Play overrides at checkout) |
| `PRICE_FAMILY_PRO_INR_YEARLY` | `799` | Reference catalog only (Google Play overrides at checkout) |
| `FAMILY_PRO_MAX_MEMBERS` | `8` | Max members cap for Family Pro |
| `GOOGLE_PLAY_PACKAGE_NAME` | *(omit until decided)* | Do not invent a package name |

### Production Gemini Authentication (Application Default Credentials)
Production Cloud Run (`gharkhata-api`) does **NOT** use `GEMINI_API_KEY`. It uses Google Cloud **Application Default Credentials (ADC)** via the dedicated runtime service account:
- `gharkhata-cloudrun@gharkhata-production-f8d3b.iam.gserviceaccount.com`
- `@google/genai` initializes with `enterprise: true`, `project: GOOGLE_CLOUD_PROJECT`, and `location: GOOGLE_CLOUD_LOCATION` (no API key).
- Ensure the Vertex AI / AI Platform API (`aiplatform.googleapis.com`) is enabled and the runtime service account has the required IAM role (e.g., `roles/aiplatform.user`) before deploying.
- **Do not** pass `GEMINI_API_KEY` to Cloud Run in production (if accidentally present, the backend ignores it and logs a warning).

### Sensitive Secrets in Secret Manager (`--set-secrets`)
Never commit secrets, put them in `firebase.json`, put them in `VITE_*` variables, or bake them into the Docker image.

| Secret Name | Mapped Env Var | Required? |
| --- | --- | --- |
| `GEMINI_API_KEY` *(existing secret)* | *(not mounted in prod)* | Keep untouched in Secret Manager — **do not delete** or create a duplicate `gharkhata-gemini-api-key` secret. Production uses ADC instead. |
| `gharkhata-play-service-account-json` | `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` | Optional — only when enabling Google Play Billing verification |
| `gharkhata-play-rtdn-token` | `GOOGLE_PLAY_RTDN_TOKEN` | Optional — only when enabling Play RTDN Pub/Sub webhook |
| `gharkhata-payment-provider-key` | `PAYMENT_PROVIDER_SECRET_KEY` | Optional — only if a web payment provider is added later |
| `gharkhata-payment-webhook-secret` | `PAYMENT_WEBHOOK_SECRET` | Optional — only if a web payment webhook is added later |

Grant the Cloud Run runtime service account `roles/secretmanager.secretAccessor` only on the specific secrets it needs.

---

## 8. Deployment Commands (DO NOT EXECUTE UNTIL APPROVED)

Replace `<PROD_PROJECT_ID>` with your newly created dedicated GharKhata production project ID.

```bash
# 1. Authenticate & target ONLY the dedicated production project
gcloud auth login
gcloud config set project gharkhata-production-f8d3b
gcloud config set run/region asia-south1

# 2. Enable required APIs (add androidpublisher.googleapis.com / pubsub.googleapis.com when ready)
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  aiplatform.googleapis.com \
  secretmanager.googleapis.com \
  firebasehosting.googleapis.com \
  firestore.googleapis.com \
  identitytoolkit.googleapis.com

# 3. Verify IAM role for the Cloud Run runtime service account (ADC for Gemini Enterprise)
# Note: Do NOT delete the existing GEMINI_API_KEY Secret Manager secret, and do NOT create
# a duplicate gharkhata-gemini-api-key secret or any service account JSON key.
gcloud projects add-iam-policy-binding gharkhata-production-f8d3b \
  --member="serviceAccount:gharkhata-cloudrun@gharkhata-production-f8d3b.iam.gserviceaccount.com" \
  --role="roles/aiplatform.user"

# 4. Deploy Cloud Run backend from root Dockerfile (builds via Cloud Build)
gcloud run deploy gharkhata-api \
  --source . \
  --region asia-south1 \
  --platform managed \
  --service-account gharkhata-cloudrun@gharkhata-production-f8d3b.iam.gserviceaccount.com \
  --allow-unauthenticated \
  --port 8080 \
  --min-instances 0 \
  --max-instances 5 \
  --memory 512Mi \
  --cpu 1 \
  --timeout 60 \
  --set-env-vars "NODE_ENV=production,FIREBASE_ENV=production,FIREBASE_PROJECT_ID=gharkhata-production-f8d3b,GOOGLE_GENAI_USE_ENTERPRISE=true,GOOGLE_CLOUD_PROJECT=gharkhata-production-f8d3b,GOOGLE_CLOUD_LOCATION=global,APP_URL=https://gharkhata-production-f8d3b.web.app,PRICE_PREMIUM_INR_YEARLY=499,PRICE_FAMILY_PRO_INR_YEARLY=799,FAMILY_PRO_MAX_MEMBERS=8"

# 5. Prepare local .firebaserc (copy template, replace placeholder; do NOT commit production secrets)
cp .firebaserc.example .firebaserc
# Edit .firebaserc -> "default": "gharkhata-production-f8d3b"

# 6. Build frontend using .env.prod for the DEDICATED PRODUCTION Firebase Web config
# (Verify dist/ contains gharkhata-production-f8d3b and does NOT contain jittery-cascade-jlhpf or RouteSaathi.)
npm run build:prod

# 7. Deploy Firebase Hosting ONLY (does NOT deploy Firestore rules or touch data)
firebase login
firebase use gharkhata-production-f8d3b
firebase deploy --only hosting

# 8. Deploy Firestore rules separately ONLY after reviewing them against production
# firebase deploy --only firestore:rules
```

---

## 9. Health Checks and Rollback Instructions

### Health & Verification Checks
```bash
# Check Cloud Run API health directly through Firebase Hosting rewrite
curl -i "https://gharkhata-production-f8d3b.web.app/api/health"
# Expect: HTTP 200, Cache-Control: no-store..., no X-Powered-By,
# {"ok":true,"environment":"production","firebaseConfigured":true,"geminiConfigured":true,"geminiAuthMode":"enterprise_adc",...}

# Confirm protected route rejects unauthenticated calls
curl -i -X POST "https://<PROD_PROJECT_ID>.web.app/api/ai/analyze" -H "Content-Type: application/json" -d '{}'
# Expect: HTTP 401

# Confirm standalone legal & PWA files are NOT intercepted by SPA fallback
for p in /privacy.html /terms.html /delete-account.html /manifest.webmanifest /sw.js; do
  echo "=== $p ==="
  curl -sS -o /dev/null -w "%{http_code} %{content_type}\n" "https://<PROD_PROJECT_ID>.web.app$p"
done

# Confirm /.well-known/assetlinks.json once added for Play Store TWA
curl -i "https://<PROD_PROJECT_ID>.web.app/.well-known/assetlinks.json"
```

### Rollback Cloud Run (`gharkhata-api`)
```bash
# List recent revisions
gcloud run revisions list --service gharkhata-api --region asia-south1

# Route 100% of traffic back to a previous healthy revision
gcloud run services update-traffic gharkhata-api \
  --region asia-south1 \
  --to-revisions <PREVIOUS_REVISION_NAME>=100
```

### Rollback Firebase Hosting
- Open **Firebase Console → Hosting → Release history**, choose the previous healthy release, and click **Rollback**.
- Or via CLI: `firebase hosting:clone <PROD_PROJECT_ID>:<PREVIOUS_VERSION_ID> <PROD_PROJECT_ID>:live`.

---

## 10. Custom Domain Connection Later

1. Purchase your domain from any registrar.
2. In **Firebase Console → Hosting → Add custom domain**, enter your domain (e.g., `app.<YOUR_DOMAIN>` or `<YOUR_DOMAIN>`).
3. Add the TXT verification record and A/CNAME DNS records shown by Firebase.
4. Wait for Firebase to provision the managed SSL certificate (usually 15 minutes to 24 hours).
5. Add the custom domain to **Firebase Console → Authentication → Settings → Authorized domains** so Google Sign-In works on it.
6. Update Cloud Run `APP_URL` env var to `https://<YOUR_DOMAIN>`.
7. If packaging via PWABuilder TWA, update `public/.well-known/assetlinks.json` and republish Hosting, and re-check Play Console Privacy Policy and Account Deletion URLs.

---

## 11. Estimated Cost Factors & Billing Warnings

| Component | Free Tier / Low-Traffic Behavior | Primary Cost Drivers |
| --- | --- | --- |
| **Firebase Hosting** | Generous free storage (10 GB) and transfer (360 MB/day on Spark; Blaze free allowance then per GB) | Bandwidth for large assets & heavy traffic |
| **Cloud Run (`asia-south1`)** | Scales to zero (`--min-instances 0`); generous monthly free request/CPU/memory tier | Active request duration, CPU/memory, and setting `--min-instances >= 1` (adds always-on cost) |
| **Artifact Registry & Cloud Build** | Free monthly build minutes & small storage allowance | Accumulating old container image layers (configure a cleanup policy to delete old images) |
| **Secret Manager** | Free tier covers a few active secret versions & low access volume | Number of active secret versions and access operations |
| **Firestore** | Daily free-tier reads/writes/storage quotas | Realtime listeners, large unfiltered queries, and document count |
| **Gemini API** | Pay-per-token when users invoke AI Budget Coach or Receipt OCR | Image OCR calls and long prompts; protect with authentication + rate limits |

**Billing Safety Warnings:**
- Always set **Google Cloud Budget Alerts** before deploying.
- Keep `--min-instances 0` and `--max-instances 5` while launching to avoid idle charges and unexpected traffic spikes.
- Add an **Artifact Registry cleanup policy** to avoid paying for stale Docker builds.
- Remember that `POST /api/ai/*` requires Firebase Auth (`requireFirebaseAuth`) to prevent anonymous abuse of your Gemini API key. Consider adding Cloud Run/Firebase App Check and per-user rate limiting before large public marketing campaigns.

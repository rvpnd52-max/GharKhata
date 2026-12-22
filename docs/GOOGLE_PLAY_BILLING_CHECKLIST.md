# GharKhata — Google Play Console & 7-Day Free Trial Setup Checklist

> **Status:** Codebase is prepared for **Android-only Google Play Billing** with a **7-day free trial** followed by auto-renewing annual billing. Live purchases and Play Console products are **NOT created or active yet**.

## 1. Confirmed Business Decisions
- **Platform:** Android only (Google Play Billing)
- **Plans:**
  - **Free:** ₹0 forever
  - **Premium:** **7-day free trial** for eligible new customers, then **₹499/year** auto-renewing
  - **Family Pro:** **7-day free trial** for eligible new customers, then **₹799/year** auto-renewing

## 2. Android Application Package Name (REQUIRED — Not Yet Confirmed)
- Choose and register your unique Android `applicationId` in Google Play Console (separate from RouteSaathi).
- Set that exact value in server environment variable `GOOGLE_PLAY_PACKAGE_NAME`.
- No package name has been invented or hardcoded.

## 3. Subscription Products, Annual Base Plans & 7-Day Free Trial Offers
Under **Play Console → Monetize → Products → Subscriptions**, create two subscriptions (names below are *proposed* catalog IDs — confirm or replace before launch):

### A. Proposed Product: `gharkhata_premium_annual`
- **Base Plan (proposed ID: `annual`)**: Auto-renewing, Billing period `1 year`, India price `₹499/year`
- **Offer (proposed ID: `free_trial_7d`)**:
  - Eligibility: **New customer acquisition** (*Never had this subscription*)
  - Phase 1: **Free trial**, Duration **7 days** (`P7D`)
  - Renewal: Automatically transitions to `₹499/year` annual base plan unless canceled
  - Offer tag (optional, helps backend verify): `free_trial` or `p7d`

### B. Proposed Product: `gharkhata_family_pro_annual`
- **Base Plan (proposed ID: `annual`)**: Auto-renewing, Billing period `1 year`, India price `₹799/year`
- **Offer (proposed ID: `free_trial_7d`)**:
  - Eligibility: **New customer acquisition** (*Never had this subscription*)
  - Phase 1: **Free trial**, Duration **7 days** (`P7D`)
  - Renewal: Automatically transitions to `₹799/year` annual base plan unless canceled
  - Offer tag (optional, helps backend verify): `free_trial` or `p7d`

Recommended base-plan protections on both:
- **Grace Period:** 7 days
- **Account Hold:** 30 days

## 4. Google Play Developer API Access
- Enable **Google Play Android Developer API** (`androidpublisher.googleapis.com`) in Google Cloud Console linked to Play Console.
- Create a dedicated Service Account (no Owner/Editor role).
- Grant **View financial data, orders, and cancellation survey responses** and **Manage orders and subscriptions** inside Play Console → **Users and permissions** for GharKhata only.
- Save the JSON key only in your server secret manager (`GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`). Never commit it to Git.

## 5. Pub/Sub & Real-Time Developer Notifications (RTDN)
- Create a Google Cloud Pub/Sub topic for GharKhata billing events.
- Grant `google-play-developer-notifications@system.gserviceaccount.com` the **Pub/Sub Publisher** role on that topic.
- Configure a Push Subscription pointing to:
  `POST https://<your-production-backend>/api/billing/play-rtdn-webhook`
- Send a strong random token in header `x-rtdn-token` or `Authorization: Bearer <token>` matching `GOOGLE_PLAY_RTDN_TOKEN`.
- Test via Play Console → **Monetization setup → Send test notification**.

## 6. App Signing, Internal Testing & License Testers
- Enroll in **Play App Signing**.
- Build your separate Android Kotlin wrapper using `docs/android-billing-reference/PlayBillingManager.kt` (`billing-ktx:7.1.1`).
- Upload the signed `.aab` bundle to the **Internal testing** track.
- Add test Gmail accounts under **Setup → License testing** to test the 7-day free trial, renewal, cancellation, grace period, and refund safely with zero real charges.

## 7. Firebase Isolation & Durable Entitlements
- Current shared Dev Firebase project: `jittery-cascade-jlhpf` (database: `ai-studio-df69d75e-d99a-433c-bbc7-5cb56c62be25`).
  - RouteSaathi is completely untouched.
  - Rules are **NOT deployed** automatically.
  - Backend currently uses `EphemeralBillingGuard` (in-memory) in preview mode.
- Before real production sales:
  1. Create a **separate user-owned Production Firebase/GCP project** for GharKhata.
  2. Connect a transactional `firebase-admin` implementation of `SubscriptionEntitlementStore` writing to `/subscriptions/{userId}`, `/billingTokens/{purchaseTokenHash}`, and `/billingEvents/{eventId}`.
  3. Review and explicitly deploy `firestore.rules`.

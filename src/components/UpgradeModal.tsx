import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Crown,
  Download,
  ExternalLink,
  FileJson,
  Info,
  Loader2,
  Minus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  BillingLifecycleStatus,
  BillingState,
  CurrencyCode,
  formatMoney,
  FREE_TRIAL_DAYS,
  getTrialDaysLeft,
  isBillingExpired,
  isPaidPlan,
  PLAN_COMPARISON_ROWS,
  PlanCatalogItem,
  PlayBillingOfferEligibility,
  RenewalStatus,
  SubscriptionPlan,
  VerificationSource,
} from '../types';
import { getAuthHeaders } from '../firebase';
import { apiUrl } from '../utils/api';

interface UpgradeModalProps {
  open: boolean;
  onClose: () => void;
  billing: BillingState;
  uid: string;
  householdId?: string;
  currency: CurrencyCode;
  onBillingUpdated?: (next: Partial<BillingState>) => void;
  onExportCsv: () => void;
  onExportJson: () => void;
}

interface PlansApiResponse {
  platform?: string;
  trialDays: number;
  trialPeriod?: string;
  familyProMaxMembers: number;
  pricingSource?: string;
  playConsoleProductsCreated?: boolean;
  playConsoleTrialConfigured?: boolean;
  googlePlayPackageName: string | null;
  googlePlayConfigured: boolean;
  webCheckoutConfigured: boolean;
  durableEntitlementStore?: boolean;
  entitlementStoreMode?: string;
  plans: PlanCatalogItem[];
}

interface StatusApiResponse {
  platform?: string;
  trialDays?: number;
  trialEligible?: boolean;
  hasUsedFreeTrial?: boolean;
  hasServerEntitlement: boolean;
  googlePlayConfigured: boolean;
  durableEntitlementStore: boolean;
  entitlementStoreMode: string;
  entitlement: null | {
    userId: string;
    householdId: string | null;
    productId: string | null;
    basePlanId?: string | null;
    offerId?: string | null;
    plan: SubscriptionPlan;
    status: BillingLifecycleStatus;
    isTrial?: boolean;
    hasUsedFreeTrial?: boolean;
    latestOrderId: string;
    startTimeMs: number | null;
    expiryTimeMs: number | null;
    renewalStatus: RenewalStatus;
    autoRenewEnabled: boolean;
    lastVerifiedAtMs: number;
    verificationSource: VerificationSource;
    isTestPurchase: boolean;
  };
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function formatDateLabel(ms?: number | null): string {
  if (!ms || !Number.isFinite(ms)) return '—';
  return new Date(ms).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function getStatusDisplay(billing: BillingState, serverStatus: StatusApiResponse['entitlement']): {
  label: string;
  tone: 'emerald' | 'amber' | 'rose' | 'slate';
} {
  const status = serverStatus?.status || billing.status;
  if (serverStatus?.isTrial && (status === 'active' || status === 'canceled_active')) {
    return { label: status === 'canceled_active' ? 'Trial Canceled' : '7-Day Free Trial', tone: 'emerald' };
  }
  if (status === 'grace_period') return { label: 'Grace Period', tone: 'amber' };
  if (status === 'on_hold') return { label: 'On Hold', tone: 'rose' };
  if (status === 'pending') return { label: 'Payment Pending', tone: 'amber' };
  if (status === 'revoked') return { label: 'Revoked / Refunded', tone: 'rose' };
  if (status === 'canceled_active') return { label: 'Canceled (Active until expiry)', tone: 'amber' };
  if (status === 'active' || isPaidPlan(serverStatus?.plan || billing.plan)) {
    return { label: 'Active', tone: 'emerald' };
  }
  if (isBillingExpired(billing)) return { label: billing.plan === 'canceled' ? 'Canceled' : 'Expired', tone: 'rose' };
  if (billing.plan === 'free') return { label: 'Free', tone: 'slate' };
  return { label: '7-Day Trial', tone: 'emerald' };
}

export const UpgradeModal: React.FC<UpgradeModalProps> = ({
  open,
  onClose,
  billing,
  uid,
  householdId,
  currency,
  onBillingUpdated,
  onExportCsv,
  onExportJson,
}) => {
  const [catalog, setCatalog] = useState<PlansApiResponse | null>(null);
  const [serverStatus, setServerStatus] = useState<StatusApiResponse['entitlement']>(null);
  const [serverTrialEligible, setServerTrialEligible] = useState<boolean | null>(null);
  const [playOffers, setPlayOffers] = useState<Record<string, PlayBillingOfferEligibility>>({});
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [busyPlan, setBusyPlan] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [showComparison, setShowComparison] = useState(true);
  const [legalDoc, setLegalDoc] = useState<'terms' | 'privacy' | null>(null);
  const [feedback, setFeedback] = useState<{
    kind: 'success' | 'info' | 'warning' | 'error';
    text: string;
  } | null>(null);

  const playBridge = typeof window !== 'undefined' ? window.GharKhataPlayBilling : undefined;
  const nativePlayAvailable = Boolean(
    playBridge && typeof playBridge.isAvailable === 'function' && playBridge.isAvailable()
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setFeedback(null);
    setLegalDoc(null);
    setLoadingPlans(true);

    (async () => {
      try {
        const [plansResp, statusResp] = await Promise.all([
          fetch(apiUrl('/api/billing/plans')),
          fetch(apiUrl('/api/billing/status'), { headers: await getAuthHeaders() }).catch(() => null),
        ]);
        if (!plansResp.ok) throw new Error('Unable to load subscription pricing.');
        const plansData = (await plansResp.json()) as PlansApiResponse;
        if (cancelled) return;
        setCatalog(plansData);

        if (statusResp && statusResp.ok) {
          const statusData = (await statusResp.json()) as StatusApiResponse;
          if (!cancelled) {
            setServerStatus(statusData.entitlement);
            setServerTrialEligible(
              typeof statusData.trialEligible === 'boolean' ? statusData.trialEligible : null
            );
            if (statusData.entitlement && onBillingUpdated) {
              onBillingUpdated({
                plan: statusData.entitlement.plan,
                status: statusData.entitlement.status,
                productId: statusData.entitlement.productId,
                basePlanId: statusData.entitlement.basePlanId,
                offerId: statusData.entitlement.offerId,
                isTrial: statusData.entitlement.isTrial,
                hasUsedFreeTrial: statusData.entitlement.hasUsedFreeTrial,
                trialEligible: statusData.trialEligible,
                startTimeMs: statusData.entitlement.startTimeMs,
                expiryTimeMs: statusData.entitlement.expiryTimeMs,
                renewalStatus: statusData.entitlement.renewalStatus,
                autoRenewEnabled: statusData.entitlement.autoRenewEnabled,
                lastVerifiedAtMs: statusData.entitlement.lastVerifiedAtMs,
                verificationSource: statusData.entitlement.verificationSource,
                householdId: statusData.entitlement.householdId,
              });
            }
          }
        }

        // Query real Google Play offer eligibility when inside Android native wrapper
        if (nativePlayAvailable && playBridge?.getOfferEligibility) {
          const offerMap: Record<string, PlayBillingOfferEligibility> = {};
          for (const p of plansData.plans) {
            if (!p.productId) continue;
            try {
              const info = await playBridge.getOfferEligibility(p.productId);
              if (info) offerMap[p.productId] = info;
            } catch {
              // Fall back cleanly to server-side eligibility disclosure
            }
          }
          if (!cancelled) setPlayOffers(offerMap);
        }
      } catch {
        if (!cancelled) {
          setFeedback({
            kind: 'error',
            text: 'Could not reach the billing server to load subscription plans. Please try again.',
          });
        }
      } finally {
        if (!cancelled) setLoadingPlans(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open) return null;

  const trialDays = catalog?.trialDays ?? FREE_TRIAL_DAYS;
  const effectivePlan = serverStatus?.plan || billing.plan;
  const expired = isBillingExpired(billing);
  const paid = isPaidPlan(effectivePlan);
  const daysLeft = getTrialDaysLeft(billing.trialEndsAtMs);
  const expiryMs =
    serverStatus?.expiryTimeMs ??
    billing.expiryTimeMs ??
    (billing.plan === 'trial' ? billing.trialEndsAtMs : null);
  const statusDisplay = getStatusDisplay(billing, serverStatus);

  const manageUrl = catalog?.googlePlayPackageName
    ? `https://play.google.com/store/account/subscriptions?package=${encodeURIComponent(
        catalog.googlePlayPackageName
      )}${serverStatus?.productId ? `&sku=${encodeURIComponent(serverStatus.productId)}` : ''}`
    : 'https://play.google.com/store/account/subscriptions';

  const getPlanTrialEligibility = (plan: PlanCatalogItem): boolean => {
    if (!plan.productId) return false;
    // Both Google Play device eligibility AND backend account eligibility must allow trial
    const playOffer = playOffers[plan.productId];
    if (playOffer && !playOffer.eligibleForFreeTrial) return false;
    if (serverTrialEligible === false || billing.hasUsedFreeTrial) return false;
    if (playOffer) return playOffer.eligibleForFreeTrial;
    return true;
  };

  const handleUpgrade = async (plan: PlanCatalogItem) => {
    if (plan.id !== 'premium' && plan.id !== 'family_pro') return;
    setBusyPlan(plan.id);
    setFeedback(null);

    try {
      // Real native Android Google Play Billing Library bridge path
      if (nativePlayAvailable && playBridge && plan.productId) {
        const accountHash = await sha256Hex(uid);
        const playOffer = playOffers[plan.productId];
        const canClaimTrial = getPlanTrialEligibility(plan);
        const chosenOfferId = canClaimTrial ? playOffer?.trialOfferId || undefined : undefined;

        const purchaseResult = await playBridge.purchaseSubscription(
          plan.productId,
          accountHash,
          chosenOfferId
        );

        if (purchaseResult.status === 'canceled') {
          setFeedback({ kind: 'info', text: 'Purchase canceled. No payment was charged.' });
          return;
        }
        if (purchaseResult.status === 'pending') {
          setFeedback({
            kind: 'warning',
            text: 'Payment is pending in Google Play. Your plan will activate automatically once Google confirms settlement.',
          });
          return;
        }
        if (!purchaseResult.ok || !purchaseResult.purchaseToken) {
          setFeedback({
            kind: 'error',
            text: purchaseResult.message || 'Google Play could not complete the purchase. Please try again.',
          });
          return;
        }

        const verifyResp = await fetch(apiUrl('/api/billing/verify-play-purchase'), {
          method: 'POST',
          headers: await getAuthHeaders(),
          body: JSON.stringify({
            packageName: purchaseResult.packageName || playBridge.getPackageName?.() || '',
            productId: purchaseResult.productId || plan.productId,
            purchaseToken: purchaseResult.purchaseToken,
            householdId: householdId || undefined,
          }),
        });
        const verifyData = await verifyResp.json();

        if (verifyResp.status === 202 || verifyData?.errorCode === 'PAYMENT_PENDING') {
          setFeedback({
            kind: 'warning',
            text: verifyData?.error || 'Payment is pending confirmation from Google Play.',
          });
          return;
        }
        if (!verifyResp.ok || !verifyData?.verified) {
          setFeedback({
            kind: 'error',
            text: verifyData?.error || 'Purchase verification failed on the server. No entitlement was granted.',
          });
          return;
        }

        const nextEntitlement: StatusApiResponse['entitlement'] = {
          userId: uid,
          householdId: verifyData.householdId || householdId || null,
          productId: verifyData.productId || plan.productId,
          basePlanId: verifyData.basePlanId || null,
          offerId: verifyData.offerId || null,
          plan: verifyData.mappedPlan,
          status: verifyData.status,
          isTrial: Boolean(verifyData.isTrial),
          hasUsedFreeTrial: Boolean(verifyData.hasUsedFreeTrial),
          latestOrderId: verifyData.latestOrderId || '',
          startTimeMs: verifyData.startTimeMs || null,
          expiryTimeMs: verifyData.expiryTimeMs || null,
          renewalStatus: verifyData.renewalStatus || 'unknown',
          autoRenewEnabled: Boolean(verifyData.autoRenewEnabled),
          lastVerifiedAtMs: verifyData.lastVerifiedAtMs || Date.now(),
          verificationSource: verifyData.verificationSource || 'google_play_api_v3',
          isTestPurchase: Boolean(verifyData.isTestPurchase),
        };
        setServerStatus(nextEntitlement);
        setServerTrialEligible(!nextEntitlement.hasUsedFreeTrial);
        onBillingUpdated?.({
          plan: nextEntitlement.plan,
          status: nextEntitlement.status,
          productId: nextEntitlement.productId,
          basePlanId: nextEntitlement.basePlanId,
          offerId: nextEntitlement.offerId,
          isTrial: nextEntitlement.isTrial,
          hasUsedFreeTrial: nextEntitlement.hasUsedFreeTrial,
          trialEligible: !nextEntitlement.hasUsedFreeTrial,
          startTimeMs: nextEntitlement.startTimeMs,
          expiryTimeMs: nextEntitlement.expiryTimeMs,
          renewalStatus: nextEntitlement.renewalStatus,
          autoRenewEnabled: nextEntitlement.autoRenewEnabled,
          lastVerifiedAtMs: nextEntitlement.lastVerifiedAtMs,
          verificationSource: nextEntitlement.verificationSource,
        });
        setFeedback({
          kind: 'success',
          text: nextEntitlement.isTrial
            ? `${plan.name} ${trialDays}-day free trial verified via Google Play. Post-trial annual billing applies unless canceled.`
            : verifyData.entitlementPersisted
            ? `${plan.name} verified and activated securely via Google Play.`
            : `${plan.name} verified with Google Play for this session. Durable database storage requires a dedicated user-owned Production Firebase backend.`,
        });
        return;
      }

      // Web preview path — Android-only Google Play Billing (never simulates a purchase or trial)
      const res = await fetch(apiUrl('/api/billing/create-checkout'), {
        method: 'POST',
        headers: await getAuthHeaders(),
        body: JSON.stringify({ planId: plan.id, uid }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'error', text: data?.error || 'Could not process subscription request.' });
        return;
      }
      setFeedback({
        kind: 'info',
        text:
          data?.message ||
          `Subscriptions (${trialDays}-day free trial for eligible new customers, then annual auto-renewing billing) are purchased exclusively via Google Play on Android. No payment was charged and no entitlement was granted.`,
      });
    } catch {
      setFeedback({
        kind: 'error',
        text: 'Network error while connecting to the billing server. Please try again.',
      });
    } finally {
      setBusyPlan(null);
    }
  };

  const handleRestorePurchases = async () => {
    setRestoring(true);
    setFeedback(null);
    try {
      if (nativePlayAvailable && playBridge) {
        const purchases = await playBridge.queryActiveSubscriptions();
        if (!purchases || purchases.length === 0) {
          setFeedback({
            kind: 'info',
            text: 'No active GharKhata subscriptions were found on this Google Play account.',
          });
          return;
        }
        const resp = await fetch(apiUrl('/api/billing/restore-purchases'), {
          method: 'POST',
          headers: await getAuthHeaders(),
          body: JSON.stringify({ purchases, householdId: householdId || undefined }),
        });
        const data = await resp.json();
        if (!resp.ok || !data?.restored) {
          setFeedback({
            kind: 'warning',
            text: data?.error || 'No eligible active subscription could be restored.',
          });
          return;
        }
        setServerStatus({
          userId: uid,
          householdId: householdId || null,
          productId: data.productId || null,
          basePlanId: data.basePlanId || null,
          offerId: data.offerId || null,
          plan: data.mappedPlan,
          status: data.status,
          isTrial: Boolean(data.isTrial),
          hasUsedFreeTrial: Boolean(data.hasUsedFreeTrial),
          latestOrderId: data.latestOrderId || '',
          startTimeMs: data.startTimeMs || null,
          expiryTimeMs: data.expiryTimeMs || null,
          renewalStatus: data.renewalStatus || 'unknown',
          autoRenewEnabled: Boolean(data.autoRenewEnabled),
          lastVerifiedAtMs: data.lastVerifiedAtMs || Date.now(),
          verificationSource: data.verificationSource || 'google_play_api_v3',
          isTestPurchase: false,
        });
        setServerTrialEligible(!data.hasUsedFreeTrial);
        onBillingUpdated?.({
          plan: data.mappedPlan,
          status: data.status,
          productId: data.productId,
          isTrial: Boolean(data.isTrial),
          hasUsedFreeTrial: Boolean(data.hasUsedFreeTrial),
          expiryTimeMs: data.expiryTimeMs,
          renewalStatus: data.renewalStatus,
          autoRenewEnabled: Boolean(data.autoRenewEnabled),
          lastVerifiedAtMs: data.lastVerifiedAtMs,
          verificationSource: data.verificationSource,
        });
        setFeedback({
          kind: 'success',
          text: `Subscription restored (${data.mappedPlan === 'family_pro' ? 'Family Pro' : 'Premium'}).`,
        });
        return;
      }

      const statusResp = await fetch(apiUrl('/api/billing/status'), { headers: await getAuthHeaders() });
      const statusData = (await statusResp.json()) as StatusApiResponse;
      if (statusResp.ok && statusData.hasServerEntitlement && statusData.entitlement) {
        setServerStatus(statusData.entitlement);
        setFeedback({ kind: 'success', text: 'Verified subscription status refreshed from server.' });
      } else {
        setFeedback({
          kind: 'info',
          text: 'No server-verified subscription found yet. To restore an Android purchase, open GharKhata on your Android device signed in with the purchasing Google Play account.',
        });
      }
    } catch {
      setFeedback({
        kind: 'error',
        text: 'Could not verify purchases right now. Please try again.',
      });
    } finally {
      setRestoring(false);
    }
  };

  const formatPlanPrice = (plan: PlanCatalogItem) => {
    const playOffer = plan.productId ? playOffers[plan.productId] : undefined;
    if (playOffer?.formattedRecurringPrice) return playOffer.formattedRecurringPrice;
    const raw = plan.prices[currency] ?? plan.prices.INR ?? plan.prices.USD ?? 0;
    if (raw === 0) return '₹0';
    return formatMoney(raw, currency);
  };

  const isCurrentTier = (planId: PlanCatalogItem['id']) => {
    if (planId === 'family_pro') return effectivePlan === 'family_pro' || effectivePlan === 'active';
    if (planId === 'premium') return effectivePlan === 'premium';
    return effectivePlan === 'free';
  };

  const toneClass =
    statusDisplay.tone === 'emerald'
      ? 'bg-[#E6F4F2] dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#5EEAD4] border-[#0F766E]/25'
      : statusDisplay.tone === 'amber'
      ? 'bg-[#FEF3C7] dark:bg-[#D97706]/15 text-[#92400E] dark:text-[#FCD34D] border-[#D97706]/30'
      : statusDisplay.tone === 'rose'
      ? 'bg-[#FEF2F2] dark:bg-[#DC2626]/15 text-[#B91C1C] dark:text-[#FCA5A5] border-[#DC2626]/25'
      : 'bg-[#F1F5F3] dark:bg-[#18202C] text-[#334155] dark:text-[#CBD5E1] border-[#E4EBE7] dark:border-[#232D3B]';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upgrade-modal-title"
    >
      <div className="fixed inset-0 bg-[#0F172A]/60 backdrop-blur-[3px]" onClick={onClose} />

      <div className="relative z-10 w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 p-6 pb-5 bg-[#0F172A] text-white rounded-t-2xl">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#0F766E] text-[#CCFBF1]">
              <Sparkles className="w-3 h-3" />
              Android Google Play · {trialDays}-Day Free Trial · Annual Billing
            </div>
            <h2
              id="upgrade-modal-title"
              className="mt-2.5 text-xl sm:text-2xl font-bold font-display text-white"
            >
              GharKhata Subscription Plans
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-[#CBD5E1]">
              {paid
                ? `Current tier: ${effectivePlan === 'family_pro' ? 'Family Pro' : 'Premium'}${
                    serverStatus?.isTrial ? ` (${trialDays}-day free trial)` : ''
                  }${expiryMs ? ` · ${serverStatus?.isTrial ? 'Trial ends' : 'Valid until'} ${formatDateLabel(expiryMs)}` : ''}.`
                : expired
                ? `Your trial ended on ${formatDateLabel(billing.trialEndsAtMs)}. Your family records stay safe and exportable.`
                : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} remaining in your trial (ends ${formatDateLabel(
                    billing.trialEndsAtMs
                  )}).`}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close subscription modal"
            className="p-1.5 rounded-lg text-[#94A3B8] hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-6">
          {/* Current Status Snapshot */}
          <div className="rounded-xl bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] p-4 grid sm:grid-cols-4 gap-3 text-xs">
            <div>
              <p className="text-[#64748B] dark:text-[#94A3B8]">Current Status</p>
              <span className={`mt-1 inline-flex items-center px-2 py-0.5 rounded-md border font-semibold ${toneClass}`}>
                {statusDisplay.label}
              </span>
            </div>
            <div>
              <p className="text-[#64748B] dark:text-[#94A3B8]">
                {serverStatus?.isTrial ? 'Trial Ends / First Charge' : 'Renewal / Expiry'}
              </p>
              <p className="mt-1 font-semibold font-mono text-[#0F172A] dark:text-[#F1F5F9]">
                {expiryMs ? formatDateLabel(expiryMs) : 'No expiry'}
              </p>
            </div>
            <div>
              <p className="text-[#64748B] dark:text-[#94A3B8]">Billing Platform</p>
              <p className="mt-1 font-medium text-[#0F172A] dark:text-[#F1F5F9] inline-flex items-center gap-1">
                <Smartphone className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#5EEAD4]" />
                {nativePlayAvailable ? 'Google Play (Android)' : 'Android Only (Web Preview)'}
              </p>
            </div>
            <div>
              <p className="text-[#64748B] dark:text-[#94A3B8]">Play Verification</p>
              <p className="mt-1 font-medium text-[#0F172A] dark:text-[#F1F5F9] inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#5EEAD4]" />
                {catalog?.googlePlayConfigured ? 'Play API Ready' : 'Awaiting Play Setup'}
              </p>
            </div>
          </div>

          {/* 3 Annual Plan Cards */}
          {loadingPlans ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-[#64748B]">
              <Loader2 className="w-4 h-4 animate-spin text-[#0F766E]" />
              Loading subscription plans...
            </div>
          ) : (
            <div className="grid md:grid-cols-3 gap-4">
              {(catalog?.plans || []).map((plan) => {
                const isHighlight = Boolean(plan.highlighted);
                const current = isCurrentTier(plan.id);
                const isSelectablePaid = plan.id === 'premium' || plan.id === 'family_pro';
                const busy = busyPlan === plan.id;
                const trialEligible = isSelectablePaid && getPlanTrialEligibility(plan);
                const postTrialPrice = formatPlanPrice(plan);

                return (
                  <div
                    key={plan.id}
                    className={`relative rounded-2xl p-5 border flex flex-col transition-all ${
                      isHighlight
                        ? 'bg-[#0F172A] text-white border-[#0F766E] ring-2 ring-[#0F766E]/40'
                        : 'bg-[#F8FAF8] dark:bg-[#0B0F14] text-[#0F172A] dark:text-[#F1F5F9] border-[#E4EBE7] dark:border-[#232D3B]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <span className="text-sm font-bold font-display">{plan.name}</span>
                      {isHighlight ? (
                        <span className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide rounded-full bg-[#0F766E] text-[#CCFBF1]">
                          Best for Family
                        </span>
                      ) : current ? (
                        <span className="px-2 py-0.5 text-[10px] font-semibold rounded-full bg-[#E6F4F2] dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#5EEAD4]">
                          Current
                        </span>
                      ) : null}
                    </div>

                    {/* Transparent 7-day trial + post-trial annual price (NEVER hidden) */}
                    {isSelectablePaid ? (
                      <div className="mb-2">
                        {trialEligible ? (
                          <p
                            className={`text-sm font-bold ${
                              isHighlight ? 'text-[#5EEAD4]' : 'text-[#0F766E] dark:text-[#5EEAD4]'
                            }`}
                          >
                            {trialDays} days free
                          </p>
                        ) : (
                          <p className={`text-[11px] font-medium ${isHighlight ? 'text-[#94A3B8]' : 'text-[#64748B]'}`}>
                            Annual auto-renewing plan
                          </p>
                        )}
                        <div className="flex items-baseline gap-1.5 mt-0.5">
                          <span className="text-3xl font-bold font-mono tabular-nums">
                            {trialEligible ? `Then ${postTrialPrice}` : postTrialPrice}
                          </span>
                          <span className={`text-xs ${isHighlight ? 'text-[#94A3B8]' : 'text-[#64748B]'}`}>
                            / year
                          </span>
                        </div>
                        <p className={`text-[10px] mt-1 ${isHighlight ? 'text-[#94A3B8]' : 'text-[#64748B]'}`}>
                          Auto-renews annually · Cancel anytime in Google Play
                        </p>
                      </div>
                    ) : (
                      <div className="mb-2">
                        <p className="text-[11px] font-medium text-[#64748B]">Always free</p>
                        <div className="flex items-baseline gap-1.5 mt-0.5">
                          <span className="text-3xl font-bold font-mono tabular-nums">₹0</span>
                          <span className="text-xs text-[#64748B]">forever</span>
                        </div>
                        <p className="text-[10px] mt-1 text-[#64748B]">No payment or trial required</p>
                      </div>
                    )}

                    <div
                      className={`inline-flex items-center gap-1.5 text-xs mb-4 ${
                        isHighlight ? 'text-[#5EEAD4]' : 'text-[#0F766E] dark:text-[#5EEAD4]'
                      }`}
                    >
                      <Users className="w-3.5 h-3.5" />
                      Up to {plan.maxMembers} members · {plan.maxHomes} {plan.maxHomes === 1 ? 'home' : 'homes'}
                    </div>

                    <ul className="space-y-2 mb-5 flex-1">
                      {plan.features.map((feat) => (
                        <li
                          key={feat}
                          className={`flex items-start gap-2 text-xs leading-relaxed ${
                            isHighlight ? 'text-[#E2E8F0]' : 'text-[#475569] dark:text-[#CBD5E1]'
                          }`}
                        >
                          <Check
                            className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                              isHighlight ? 'text-[#5EEAD4]' : 'text-[#0F766E] dark:text-[#5EEAD4]'
                            }`}
                          />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>

                    {isSelectablePaid ? (
                      <button
                        type="button"
                        disabled={busy || current}
                        onClick={() => handleUpgrade(plan)}
                        className={`w-full py-2.5 px-3 rounded-xl text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1.5 disabled:opacity-60 ${
                          isHighlight
                            ? 'bg-[#0F766E] hover:bg-[#14B8A6] text-white'
                            : 'bg-[#0F172A] hover:bg-[#1E293B] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E]'
                        }`}
                      >
                        {busy ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Verifying...
                          </>
                        ) : current ? (
                          <>
                            <Crown className="w-3.5 h-3.5" />
                            Active Plan
                          </>
                        ) : (
                          <>
                            <Crown className="w-3.5 h-3.5" />
                            {trialEligible
                              ? `Start ${trialDays}-Day Free Trial`
                              : `Subscribe to ${plan.name}`}
                          </>
                        )}
                      </button>
                    ) : (
                      <div className="w-full py-2.5 px-3 rounded-xl text-xs font-medium text-center border border-[#E4EBE7] dark:border-[#232D3B] text-[#64748B] dark:text-[#94A3B8]">
                        {current ? 'Current Plan' : 'Base Tier'}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Feedback banner */}
          {feedback && (
            <div
              role="status"
              className={`rounded-xl border p-3.5 flex items-start gap-2.5 ${
                feedback.kind === 'success'
                  ? 'bg-[#E6F4F2]/80 dark:bg-[#14B8A6]/10 border-[#0F766E]/30 text-[#0F172A] dark:text-[#E2E8F0]'
                  : feedback.kind === 'warning'
                  ? 'bg-[#FFFBEB] dark:bg-[#D97706]/10 border-[#F59E0B]/40 text-[#92400E] dark:text-[#FCD34D]'
                  : feedback.kind === 'error'
                  ? 'bg-[#FEF2F2] dark:bg-[#DC2626]/10 border-[#DC2626]/25 text-[#B91C1C] dark:text-[#FCA5A5]'
                  : 'bg-[#F8FAF8] dark:bg-[#0B0F14] border-[#E4EBE7] dark:border-[#232D3B] text-[#334155] dark:text-[#CBD5E1]'
              }`}
            >
              {feedback.kind === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-[#0F766E] dark:text-[#5EEAD4] shrink-0 mt-0.5" />
              ) : feedback.kind === 'warning' ? (
                <Clock className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
              ) : feedback.kind === 'error' ? (
                <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
              ) : (
                <Info className="w-4 h-4 text-[#0F766E] dark:text-[#5EEAD4] shrink-0 mt-0.5" />
              )}
              <p className="text-xs leading-relaxed">{feedback.text}</p>
            </div>
          )}

          {/* Action Row: Restore & Manage Subscription */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E4EBE7] dark:border-[#232D3B] px-4 py-3 bg-[#F8FAF8]/60 dark:bg-[#0B0F14]/60">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={restoring}
                onClick={handleRestorePurchases}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-[#E4EBE7] dark:border-[#232D3B] bg-white dark:bg-[#121821] hover:border-[#0F766E] text-[#0F172A] dark:text-[#F1F5F9] transition-colors disabled:opacity-60"
              >
                {restoring ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0F766E]" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#5EEAD4]" />
                )}
                Restore Purchases
              </button>

              {nativePlayAvailable && playBridge?.openManageSubscriptions ? (
                <button
                  type="button"
                  onClick={() => playBridge.openManageSubscriptions?.(serverStatus?.productId || undefined)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg text-[#0F766E] dark:text-[#5EEAD4] hover:underline"
                >
                  Manage Subscription
                  <ExternalLink className="w-3 h-3" />
                </button>
              ) : (
                <a
                  href={manageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg text-[#0F766E] dark:text-[#5EEAD4] hover:underline"
                >
                  Manage Subscription
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowComparison((v) => !v)}
              className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]"
            >
              {showComparison ? 'Hide comparison' : 'Compare all features'}
            </button>
          </div>

          {/* Feature Comparison Matrix */}
          {showComparison && (
            <div className="overflow-x-auto rounded-xl border border-[#E4EBE7] dark:border-[#232D3B]">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8FAF8] dark:bg-[#0B0F14] text-[#475569] dark:text-[#CBD5E1] border-b border-[#E4EBE7] dark:border-[#232D3B]">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">Feature</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Free</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Premium</th>
                    <th className="py-2.5 px-3 font-semibold text-center text-[#0F766E] dark:text-[#5EEAD4]">
                      Family Pro
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4EBE7] dark:divide-[#232D3B]">
                  {PLAN_COMPARISON_ROWS.map((row) => {
                    const renderCell = (val: string | boolean) => {
                      if (typeof val === 'string') {
                        return <span className="font-medium text-[#0F172A] dark:text-[#F1F5F9]">{val}</span>;
                      }
                      return val ? (
                        <Check className="w-4 h-4 mx-auto text-[#0F766E] dark:text-[#5EEAD4]" />
                      ) : (
                        <Minus className="w-4 h-4 mx-auto text-[#CBD5E1] dark:text-[#334155]" />
                      );
                    };
                    return (
                      <tr key={row.label} className="bg-white dark:bg-[#121821]">
                        <td className="py-2.5 px-4 text-[#334155] dark:text-[#CBD5E1]">{row.label}</td>
                        <td className="py-2.5 px-3 text-center">{renderCell(row.free)}</td>
                        <td className="py-2.5 px-3 text-center">{renderCell(row.premium)}</td>
                        <td className="py-2.5 px-3 text-center">{renderCell(row.family_pro)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Mandatory Google Play Auto-Renewal & Cancellation Disclosures */}
          <div className="rounded-xl bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] p-4 space-y-2 text-[11px] text-[#475569] dark:text-[#CBD5E1] leading-relaxed">
            <p className="font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
              Subscription Terms & Cancellation (Android Google Play)
            </p>
            <p>
              <strong>Free trial & renewal:</strong> Eligible new Google Play customers receive a{' '}
              <strong>{trialDays}-day free trial</strong>. Unless canceled before the trial ends, Google Play automatically charges the annual plan price (proposed catalog: <strong>₹499/year</strong> for Premium or <strong>₹799/year</strong> for Family Pro) and renews yearly. Final localized price and taxes are always shown by Google Play before you confirm.
            </p>
            <p>
              <strong>How to cancel:</strong> Open the <strong>Google Play Store</strong> app → tap your profile icon → <strong>Payments &amp; subscriptions → Subscriptions → GharKhata → Cancel subscription</strong> at least 24 hours before the renewal date to avoid the next charge. Your family records remain safe and exportable even after cancellation.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => setLegalDoc('terms')}
                className="font-semibold text-[#0F766E] dark:text-[#5EEAD4] hover:underline"
              >
                Terms of Service
              </button>
              <span>·</span>
              <button
                type="button"
                onClick={() => setLegalDoc('privacy')}
                className="font-semibold text-[#0F766E] dark:text-[#5EEAD4] hover:underline"
              >
                Privacy Policy
              </button>
              {serverStatus?.lastVerifiedAtMs ? (
                <>
                  <span>·</span>
                  <span>
                    Last verified: {formatDateLabel(serverStatus.lastVerifiedAtMs)} ({serverStatus.verificationSource})
                  </span>
                </>
              ) : null}
            </div>
          </div>

          {legalDoc && (
            <div className="rounded-xl border border-[#E4EBE7] dark:border-[#232D3B] bg-[#F8FAF8] dark:bg-[#0B0F14] p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                  {legalDoc === 'terms' ? 'Subscription Terms of Service' : 'Billing Privacy Policy'}
                </h3>
                <button
                  type="button"
                  onClick={() => setLegalDoc(null)}
                  className="text-xs text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]"
                >
                  Close
                </button>
              </div>
              <p className="text-xs text-[#475569] dark:text-[#CBD5E1] leading-relaxed">
                {legalDoc === 'terms'
                  ? `Annual GharKhata subscriptions are billed exclusively through Google Play on Android once configured in Play Console. Eligible new customers get a ${trialDays}-day free trial followed by automatic annual renewal (proposed ₹499/year Premium or ₹799/year Family Pro). Refunds, cancellations, grace periods, and account holds follow Google Play billing policies. Entitlements are activated only after server-side Google Play verification.`
                  : 'GharKhata never stores card numbers, UPI PINs, or payment passwords. When verifying a Google Play purchase or trial offer, the backend hashes the purchase token using SHA-256 to prevent duplicate claims and never logs raw tokens or service account credentials. Family transaction data stays private to your authorized household.'}
              </p>
            </div>
          )}

          {/* Always-accessible data export */}
          <div className="pt-4 border-t border-[#E4EBE7] dark:border-[#232D3B] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <span className="text-xs text-[#64748B] dark:text-[#94A3B8]">
              Your family records always belong to you. Export anytime:
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onExportCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E4EBE7] dark:border-[#232D3B] hover:border-[#0F766E] text-[#0F172A] dark:text-[#F1F5F9] transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#5EEAD4]" />
                Export CSV
              </button>
              <button
                type="button"
                onClick={onExportJson}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E4EBE7] dark:border-[#232D3B] hover:border-[#0F766E] text-[#0F172A] dark:text-[#F1F5F9] transition-colors"
              >
                <FileJson className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#5EEAD4]" />
                Export JSON
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

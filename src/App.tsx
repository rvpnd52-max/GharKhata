import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
} from 'firebase/firestore';
import {
  BarChart3,
  CalendarCheck,
  Home,
  Languages,
  LayoutDashboard,
  List,
  Lock,
  LogOut,
  Menu,
  Mic,
  Moon,
  PiggyBank,
  Plus,
  Receipt,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './firebase';
import { isPermissionDeniedError } from './utils/validation';
import { formatAppVersionLabel } from './utils/appVersion';
import {
  addBillItem,
  addGoal,
  addPrivateTransaction,
  addStaffMember,
  addTransaction,
  clearSampleHouseholdData,
  contributeToGoal,
  createHousehold,
  deleteAllPrivateTransactions,
  deleteBillItem,
  deleteBudget,
  deleteGoal,
  deletePrivateTransaction,
  deleteStaffMember,
  deleteTransaction,
  ensureUserProfile,
  joinHouseholdByCode,
  markBillPaidAndLog,
  markTrialExpired,
  regenerateInviteCode,
  removeHouseholdMember,
  saveMusterSheet,
  seedStarterHouseholdData,
  toggleBillStatus,
  updateHouseholdBudget,
  updateMemberRole,
  updatePrivateTransaction,
  updateTransaction,
  updateUserPrefs,
  upsertBudget,
} from './services/firestore';
import {
  AppView,
  AttendanceCode,
  BillItem,
  BillingState,
  BudgetItem,
  CurrencyCode,
  DomesticStaff,
  exportHouseholdJson,
  exportTransactionsCsv,
  FAMILY_PRO_MAX_MEMBERS,
  formatShortDate,
  FREE_TRIAL_DAYS,
  getCurrentMonthKey,
  getPlanEntitlements,
  getTodayStr,
  GoalTheme,
  Household,
  HouseholdMember,
  HouseholdRef,
  HouseholdRole,
  LanguageCode,
  MusterSheet,
  PaymentMode,
  SavingsGoal,
  TransactionItem,
  TransactionType,
  TransactionVisibility,
  UI_LABELS,
} from './types';
import { LandingView } from './components/LandingView';
import { OverviewView } from './components/OverviewView';
import { TransactionsView } from './components/TransactionsView';
import { BudgetsView } from './components/BudgetsView';
import { GoalsView } from './components/GoalsView';
import { StaffMusterView } from './components/StaffMusterView';
import { BillsWarrantiesView } from './components/BillsWarrantiesView';
import { FamilyView } from './components/FamilyView';
import { LiveTranslateView } from './components/LiveTranslateView';
import { TransactionModal } from './components/TransactionModal';
import { IOSInstallHintBanner, PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { TrialExpiryBanner, TrialStatusBadge } from './components/BillingBanner';
import { UpgradeModal } from './components/UpgradeModal';
import { MonthlyReportModal } from './components/MonthlyReportModal';
import { SoftLockBanner } from './components/SoftLockBanner';

const NAV_ITEMS: { id: AppView; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'overview', icon: LayoutDashboard },
  { id: 'transactions', icon: List },
  { id: 'budgets', icon: BarChart3 },
  { id: 'goals', icon: PiggyBank },
  { id: 'staff', icon: CalendarCheck },
  { id: 'bills', icon: Receipt },
  { id: 'translate', icon: Languages },
  { id: 'family', icon: Users },
];

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [currency, setCurrency] = useState<CurrencyCode>('INR');
  const [language, setLanguage] = useState<LanguageCode>('en');
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('gharkhata_theme') === 'dark';
    } catch {
      return false;
    }
  });

  const [householdRefs, setHouseholdRefs] = useState<HouseholdRef[]>([]);
  const [activeHouseholdId, setActiveHouseholdId] = useState<string | null>(null);
  const [household, setHousehold] = useState<Household | null>(null);
  const [loadingHomes, setLoadingHomes] = useState(false);

  const [members, setMembers] = useState<HouseholdMember[]>([]);
  const [transactions, setTransactions] = useState<TransactionItem[]>([]);
  const [privateTransactions, setPrivateTransactions] = useState<TransactionItem[]>([]);
  const [budgets, setBudgets] = useState<BudgetItem[]>([]);
  const [goals, setGoals] = useState<SavingsGoal[]>([]);
  const [staff, setStaff] = useState<DomesticStaff[]>([]);
  const [bills, setBills] = useState<BillItem[]>([]);
  const [musterByStaff, setMusterByStaff] = useState<Record<string, MusterSheet>>({});

  const [view, setView] = useState<AppView>('overview');
  const [monthKey, setMonthKey] = useState<string>(getCurrentMonthKey());
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [txModalOpen, setTxModalOpen] = useState(false);
  const [txEditing, setTxEditing] = useState<TransactionItem | null>(null);
  const [txAutoVoice, setTxAutoVoice] = useState(false);

  const [seeding, setSeeding] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [billing, setBilling] = useState<BillingState>({
    plan: 'trial',
    trialEndsAtMs: Date.now() + FREE_TRIAL_DAYS * 24 * 60 * 60 * 1000,
    subscriptionId: '',
  });
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);

  // Onboarding state when a user has 0 homes yet
  const [setupHomeName, setSetupHomeName] = useState('Main Home');
  const [setupHomeBudget, setSetupHomeBudget] = useState('50000');
  const [setupJoinCode, setSetupJoinCode] = useState('');
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupErr, setSetupErr] = useState<string | null>(null);
  const [profileReady, setProfileReady] = useState(false);
  const [profileSyncError, setProfileSyncError] = useState<'permission-denied' | 'generic' | null>(null);
  const [profileRetryNonce, setProfileRetryNonce] = useState(0);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 2800);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('gharkhata_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage failure
    }
  }, [darkMode]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Load user profile & household refs once signed in
  useEffect(() => {
    if (!authReady || !user) {
      setHouseholdRefs([]);
      setActiveHouseholdId(null);
      setHousehold(null);
      setProfileReady(false);
      setProfileSyncError(null);
      return;
    }
    let cancelled = false;
    setLoadingHomes(true);
    setProfileReady(false);
    setProfileSyncError(null);
    (async () => {
      try {
        const prefs = await ensureUserProfile(user);
        if (cancelled) return;
        setCurrency(prefs.currency);
        setLanguage(prefs.language);
        setBilling(prefs.billing);
        if (prefs.billing.plan === 'trial' && Date.now() >= prefs.billing.trialEndsAtMs) {
          markTrialExpired(user.uid);
        }

        const refsPath = `users/${user.uid}/householdRefs`;
        const snap = await getDocs(query(collection(db, refsPath), limit(20)));
        if (cancelled) return;
        const refs: HouseholdRef[] = snap.docs.map((d) => ({
          householdId: d.id,
          name: (d.data().name as string) || 'Home',
          role: (d.data().role as HouseholdRole) || 'member',
        }));
        setHouseholdRefs(refs);
        const preferred =
          refs.find((r) => r.householdId === prefs.activeHouseholdId)?.householdId ||
          refs[0]?.householdId ||
          null;
        setActiveHouseholdId(preferred);
        setProfileReady(true);
      } catch (err) {
        if (!cancelled) {
          setProfileSyncError(isPermissionDeniedError(err) ? 'permission-denied' : 'generic');
        }
      } finally {
        if (!cancelled) setLoadingHomes(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authReady, user, profileRetryNonce]);

  // Real-time listeners for the active household (bounded with limit)
  const uid = user?.uid;
  useEffect(() => {
    if (!authReady || !uid || !activeHouseholdId) {
      setHousehold(null);
      setMembers([]);
      setTransactions([]);
      setBudgets([]);
      setGoals([]);
      setStaff([]);
      setBills([]);
      return;
    }

    const base = `households/${activeHouseholdId}`;
    const unsubs: (() => void)[] = [];

    unsubs.push(
      onSnapshot(
        doc(db, base),
        (snap) => {
          if (snap.exists()) {
            const d = snap.data();
            setHousehold({
              id: snap.id,
              name: (d.name as string) || 'Home',
              currency: (d.currency as CurrencyCode) || 'INR',
              monthlyBudget: Number(d.monthlyBudget || 0),
              ownerId: (d.ownerId as string) || '',
              inviteCode: (d.inviteCode as string) || '',
              maxMembers: Number(d.maxMembers || FAMILY_PRO_MAX_MEMBERS),
              memberCount: typeof d.memberCount === 'number' ? d.memberCount : undefined,
            });
          }
        },
        (err) => handleFirestoreError(err, OperationType.GET, base)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/members`), limit(30)),
        (snap) => {
          setMembers(
            snap.docs.map((d) => ({
              uid: d.id,
              displayName: (d.data().displayName as string) || 'Member',
              role: (d.data().role as HouseholdRole) || 'member',
            }))
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `${base}/members`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/transactions`), orderBy('date', 'desc'), limit(200)),
        (snap) => {
          setTransactions(
            snap.docs.map((d) => {
              const data = d.data();
              return {
                id: d.id,
                type: (data.type as TransactionType) || 'expense',
                amount: Number(data.amount || 0),
                category: (data.category as string) || 'Other',
                note: (data.note as string) || '',
                paymentMode: (data.paymentMode as PaymentMode) || 'UPI',
                date: (data.date as string) || getTodayStr(),
                monthKey: (data.monthKey as string) || getCurrentMonthKey(),
                memberId: (data.memberId as string) || '',
                memberName: (data.memberName as string) || 'Member',
                receiptRef: (data.receiptRef as string) || undefined,
                visibility: 'shared' as TransactionVisibility,
                createdBy: (data.createdBy as string) || '',
              };
            })
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `${base}/transactions`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/budgets`), limit(50)),
        (snap) => {
          setBudgets(
            snap.docs.map((d) => ({
              id: d.id,
              category: (d.data().category as string) || d.id,
              limit: Number(d.data().limit || 0),
            }))
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `${base}/budgets`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/goals`), limit(30)),
        (snap) => {
          setGoals(
            snap.docs.map((d) => {
              const data = d.data();
              return {
                id: d.id,
                name: (data.name as string) || 'Goal',
                targetAmount: Number(data.targetAmount || 1),
                savedAmount: Number(data.savedAmount || 0),
                targetDate: (data.targetDate as string) || getTodayStr(),
                theme: (data.theme as GoalTheme) || 'travel',
              };
            })
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `${base}/goals`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/staff`), limit(30)),
        (snap) => {
          setStaff(
            snap.docs.map((d) => {
              const data = d.data();
              return {
                id: d.id,
                name: (data.name as string) || 'Helper',
                role: (data.role as string) || 'Helper',
                rateType: (data.rateType as 'monthly' | 'daily') || 'monthly',
                rate: Number(data.rate || 0),
                contactHint: (data.contactHint as string) || undefined,
              };
            })
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `${base}/staff`)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, `${base}/bills`), limit(60)),
        (snap) => {
          setBills(
            snap.docs.map((d) => {
              const data = d.data();
              return {
                id: d.id,
                title: (data.title as string) || 'Bill',
                kind: (data.kind as 'bill' | 'warranty') || 'bill',
                category: (data.category as string) || 'Bills & Utilities',
                amount: Number(data.amount || 0),
                dueDate: (data.dueDate as string) || getTodayStr(),
                cycle: (data.cycle as 'monthly' | 'quarterly' | 'yearly' | 'once') || 'monthly',
                status: (data.status as 'upcoming' | 'paid') || 'upcoming',
                vendor: (data.vendor as string) || undefined,
                lastPaidMonth: (data.lastPaidMonth as string) || undefined,
              };
            })
          );
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `${base}/bills`)
      )
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, uid, activeHouseholdId]);

  // Real-time listener for user-only private transactions (starts after profile sync succeeds)
  useEffect(() => {
    if (!authReady || !uid || !profileReady) {
      setPrivateTransactions([]);
      return;
    }
    const pPath = `users/${uid}/privateTransactions`;
    const unsub = onSnapshot(
      query(collection(db, pPath), orderBy('date', 'desc'), limit(100)),
      (snap) => {
        setPrivateTransactions(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              type: (data.type as TransactionType) || 'expense',
              amount: Number(data.amount || 0),
              category: (data.category as string) || 'Other',
              note: (data.note as string) || '',
              paymentMode: (data.paymentMode as PaymentMode) || 'UPI',
              date: (data.date as string) || getTodayStr(),
              monthKey: (data.monthKey as string) || getCurrentMonthKey(),
              memberId: (data.memberId as string) || uid,
              memberName: (data.memberName as string) || 'Me',
              receiptRef: (data.receiptRef as string) || undefined,
              visibility: 'private' as TransactionVisibility,
              createdBy: (data.createdBy as string) || uid,
            };
          })
        );
      },
      (err) => {
        if (isPermissionDeniedError(err)) {
          setProfileSyncError('permission-denied');
          return;
        }
        console.warn('Could not sync private transactions.');
      }
    );
    return unsub;
  }, [authReady, uid, profileReady]);

  // Fetch muster sheets for visible month on demand (quota-efficient)
  useEffect(() => {
    if (!authReady || !uid || !activeHouseholdId || view !== 'staff' || staff.length === 0) return;
    let cancelled = false;
    (async () => {
      const nextMap: Record<string, MusterSheet> = {};
      await Promise.all(
        staff.map(async (m) => {
          const path = `households/${activeHouseholdId}/staff/${m.id}/muster/${monthKey}`;
          try {
            const snap = await getDoc(doc(db, path));
            if (snap.exists()) {
              const d = snap.data();
              nextMap[m.id] = {
                monthKey,
                days: (d.days as Record<string, AttendanceCode>) || {},
                paid: Boolean(d.paid),
                paidAmount: Number(d.paidAmount || 0),
              };
            }
          } catch (err) {
            handleFirestoreError(err, OperationType.GET, path);
          }
        })
      );
      if (!cancelled) setMusterByStaff(nextMap);
    })();
    return () => {
      cancelled = true;
    };
  }, [authReady, uid, activeHouseholdId, view, monthKey, staff]);

  const labels = UI_LABELS[language];
  const entitlements = useMemo(() => getPlanEntitlements(billing.plan), [billing.plan]);
  const getLockedPlanLabel = useCallback(
    (tabId: AppView): 'Premium' | 'Family Pro' | null => {
      if (tabId === 'budgets' && !entitlements.advancedBudgets) return 'Premium';
      if (tabId === 'goals' && !entitlements.savingsGoals) return 'Premium';
      if (tabId === 'bills' && !entitlements.billsWarranties) return 'Premium';
      if (tabId === 'staff' && !entitlements.domesticHelpMuster) return 'Family Pro';
      return null;
    },
    [entitlements]
  );
  const customCategories = useMemo(() => budgets.map((b) => b.category), [budgets]);
  const allTransactions = useMemo(
    () =>
      [...transactions, ...privateTransactions].sort((a, b) =>
        b.date.localeCompare(a.date)
      ),
    [transactions, privateTransactions]
  );
  const currentUserRole: HouseholdRole = useMemo(() => {
    if (!user) return 'member';
    if (household && household.ownerId === user.uid) return 'owner';
    return members.find((m) => m.uid === user.uid)?.role || 'member';
  }, [household, members, user]);
  const currentMemberName = useMemo(() => {
    if (!user) return 'Member';
    return (
      members.find((m) => m.uid === user.uid)?.displayName ||
      user.displayName ||
      user.email?.split('@')[0] ||
      'Member'
    );
  }, [members, user]);

  const handleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in cancelled.');
    } finally {
      setSigningIn(false);
    }
  };

  const refreshRefsAndSelect = async (newHouseholdId: string) => {
    if (!user) return;
    const snap = await getDocs(query(collection(db, `users/${user.uid}/householdRefs`), limit(20)));
    setHouseholdRefs(
      snap.docs.map((d) => ({
        householdId: d.id,
        name: (d.data().name as string) || 'Home',
        role: (d.data().role as HouseholdRole) || 'member',
      }))
    );
    setActiveHouseholdId(newHouseholdId);
  };

  const handleCreateFirstHome = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !setupHomeName.trim()) return;
    setSetupBusy(true);
    setSetupErr(null);
    try {
      const id = await createHousehold(user, setupHomeName.trim(), currency, Number(setupHomeBudget || 0));
      await refreshRefsAndSelect(id);
      showToast('Household created');
    } catch (err) {
      setSetupErr(err instanceof Error ? err.message : 'Could not create home.');
    } finally {
      setSetupBusy(false);
    }
  };

  const handleJoinFirstHome = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !setupJoinCode.trim()) return;
    setSetupBusy(true);
    setSetupErr(null);
    try {
      const res = await joinHouseholdByCode(user, setupJoinCode.trim());
      await refreshRefsAndSelect(res.householdId);
      showToast(`Joined ${res.name}`);
    } catch (err) {
      setSetupErr(err instanceof Error ? err.message : 'Invalid invite code.');
    } finally {
      setSetupBusy(false);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAF8] dark:bg-[#0B0F14]">
        <p className="text-sm text-[#64748B] dark:text-[#94A3B8]">Loading GharKhata...</p>
      </div>
    );
  }

  if (!user) {
    return <LandingView onSignIn={handleSignIn} signingIn={signingIn} authError={authError} />;
  }

  if (loadingHomes) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAF8] dark:bg-[#0B0F14]">
        <p className="text-sm text-[#64748B] dark:text-[#94A3B8]">Loading your households...</p>
      </div>
    );
  }

  // Friendly actionable screen if Firestore rules deny profile access
  if (profileSyncError) {
    return (
      <div className="min-h-screen bg-[#F8FAF8] dark:bg-[#0B0F14] flex items-center justify-center p-6">
        <div className="w-full max-w-lg bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-7 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold text-[#D97706]">Firestore Access Blocked</p>
              <h1 className="mt-1 text-xl font-bold font-display text-[#0F172A] dark:text-[#F1F5F9]">
                {profileSyncError === 'permission-denied'
                  ? 'Firestore rules need to be published'
                  : 'Could not load your profile'}
              </h1>
            </div>
            <button
              type="button"
              onClick={() => signOut(auth)}
              className="text-xs font-medium text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9] whitespace-nowrap"
            >
              Sign Out
            </button>
          </div>

          <p className="text-sm text-[#475569] dark:text-[#CBD5E1] leading-relaxed">
            {profileSyncError === 'permission-denied'
              ? 'Google Sign-In succeeded, but Firestore denied reading your profile. Open Firebase Console → Build → Firestore Database → Rules, paste this project’s firestore.rules file, and click Publish.'
              : 'A temporary connection error occurred while loading your profile. Please try again.'}
          </p>

          <button
            type="button"
            onClick={() => setProfileRetryNonce((n) => n + 1)}
            className="w-full py-2.5 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg transition-colors"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  // First-time onboarding when user has no households yet
  if (!activeHouseholdId || !household) {
    return (
      <div className="min-h-screen bg-[#F8FAF8] dark:bg-[#0B0F14] flex items-center justify-center p-6">
        <div className="w-full max-w-xl bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-8 space-y-8">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-[#0F766E] dark:text-[#5EEAD4]">Welcome to GharKhata</p>
              <h1 className="mt-1 text-2xl font-bold font-display text-[#0F172A] dark:text-[#F1F5F9]">
                Set up your family home
              </h1>
              <p className="text-sm text-[#475569] dark:text-[#CBD5E1] mt-1">
                Create a new household ledger or join an existing one using a 6-character invite code.
              </p>
            </div>
            <button
              type="button"
              onClick={() => signOut(auth)}
              className="text-xs font-medium text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9] whitespace-nowrap"
            >
              Sign Out
            </button>
          </div>

          <form onSubmit={handleCreateFirstHome} className="space-y-4">
            <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#F1F5F9]">Create a new home</h2>
            <div className="grid sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                maxLength={60}
                value={setupHomeName}
                onChange={(e) => setSetupHomeName(e.target.value)}
                placeholder="Home name (e.g. Main Home)"
                className="px-3.5 py-2.5 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
              />
              <input
                type="number"
                min="0"
                value={setupHomeBudget}
                onChange={(e) => setSetupHomeBudget(e.target.value)}
                placeholder="Monthly budget (₹)"
                className="px-3.5 py-2.5 text-sm font-mono tabular-nums bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
              />
            </div>
            <button
              type="submit"
              disabled={setupBusy}
              className="w-full py-2.5 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg transition-colors disabled:opacity-60"
            >
              {setupBusy ? 'Setting up...' : 'Create Household'}
            </button>
          </form>

          <div className="border-t border-[#E4EBE7] dark:border-[#232D3B] pt-6">
            <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#F1F5F9] mb-3">Or join with an invite code</h2>
            <form onSubmit={handleJoinFirstHome} className="flex gap-2.5">
              <input
                type="text"
                maxLength={12}
                value={setupJoinCode}
                onChange={(e) => setSetupJoinCode(e.target.value.toUpperCase())}
                placeholder="e.g. AB7K9P"
                className="flex-1 px-3.5 py-2.5 text-sm font-mono uppercase tracking-wider bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
              />
              <button
                type="submit"
                disabled={setupBusy}
                className="px-5 py-2.5 text-sm font-semibold bg-[#F1F5F3] dark:bg-[#18202C] hover:border-[#0F766E] border border-[#E4EBE7] dark:border-[#232D3B] text-[#0F172A] dark:text-[#F1F5F9] rounded-lg whitespace-nowrap disabled:opacity-60"
              >
                Join
              </button>
            </form>
          </div>

          {setupErr && <p className="text-xs text-[#DC2626] dark:text-[#F87171]">{setupErr}</p>}
        </div>
      </div>
    );
  }

  const openNewTxModal = (voice = false) => {
    setTxEditing(null);
    setTxAutoVoice(voice);
    setTxModalOpen(true);
  };

  const handleSaveTx = async (data: {
    type: TransactionType;
    amount: number;
    category: string;
    note: string;
    paymentMode: PaymentMode;
    date: string;
    memberId: string;
    memberName: string;
    receiptRef?: string;
    visibility: TransactionVisibility;
  }) => {
    if (txEditing) {
      if (txEditing.visibility === 'private') {
        await updatePrivateTransaction(user.uid, txEditing.id, {
          type: data.type,
          amount: data.amount,
          category: data.category,
          note: data.note,
          paymentMode: data.paymentMode,
          date: data.date,
          memberName: currentMemberName,
          receiptRef: data.receiptRef,
        });
        showToast('Private entry updated');
      } else {
        await updateTransaction(household.id, txEditing.id, data);
        showToast('Entry updated');
      }
    } else if (data.visibility === 'private') {
      await addPrivateTransaction(user.uid, {
        type: data.type,
        amount: data.amount,
        category: data.category,
        note: data.note,
        paymentMode: data.paymentMode,
        date: data.date,
        memberName: currentMemberName,
        receiptRef: data.receiptRef,
      });
      showToast('Private entry saved (only you)');
    } else {
      await addTransaction(household.id, user.uid, data);
      showToast('Entry added to family ledger');
    }
  };

  const handleDeleteTx = async (id: string) => {
    const target = allTransactions.find((t) => t.id === id);
    if (target?.visibility === 'private') {
      await deletePrivateTransaction(user.uid, id);
      showToast('Private entry deleted');
    } else {
      await deleteTransaction(household.id, id);
      showToast('Entry deleted');
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAF8] dark:bg-[#0B0F14] text-[#0F172A] dark:text-[#F1F5F9] flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-[248px] shrink-0 bg-white dark:bg-[#121821] border-r border-[#E4EBE7] dark:border-[#232D3B] sticky top-0 h-screen">
        <div className="h-16 px-5 flex items-center gap-2.5 border-b border-[#E4EBE7] dark:border-[#232D3B]">
          <div className="w-8 h-8 rounded-lg bg-[#0F172A] text-[#5EEAD4] flex items-center justify-center shrink-0">
            <Home className="w-4 h-4" />
          </div>
          <span className="text-lg font-bold tracking-tight font-display text-[#0F172A] dark:text-[#F1F5F9]">
            GharKhata
          </span>
        </div>

        {/* Multi-home switcher */}
        <div className="px-4 py-4 border-b border-[#E4EBE7] dark:border-[#232D3B]">
          <label className="block text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8] px-2 mb-1.5">
            Active Home
          </label>
          <div className="relative">
            <Home className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#5EEAD4] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={household.id}
              onChange={async (e) => {
                const nextId = e.target.value;
                setActiveHouseholdId(nextId);
                await updateUserPrefs(user.uid, { activeHouseholdId: nextId });
              }}
              className="w-full pl-8 pr-3 py-2 text-sm font-medium bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
            >
              {householdRefs.map((ref) => (
                <option key={ref.householdId} value={ref.householdId}>
                  {ref.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map(({ id, icon: Icon }) => {
            const active = view === id;
            const lockedPlan = getLockedPlanLabel(id);
            return (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#E6F4F2] dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#5EEAD4]'
                    : 'text-[#475569] dark:text-[#CBD5E1] hover:bg-[#F8FAF8] dark:hover:bg-[#18202C] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{labels[id]}</span>
                {lockedPlan && (
                  <Lock
                    className="w-3 h-3 ml-auto shrink-0 text-[#D97706] dark:text-[#FBBF24]"
                    aria-label={`${lockedPlan} feature`}
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[#E4EBE7] dark:border-[#232D3B] space-y-3">
          <div className="flex items-center justify-between px-2">
            <span className="text-xs font-medium text-[#475569] dark:text-[#CBD5E1] truncate max-w-[140px]">
              {currentMemberName}
            </span>
            <button
              type="button"
              onClick={() => setDarkMode((v) => !v)}
              aria-label="Toggle theme"
              className="p-1.5 rounded-md text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9] hover:bg-[#F1F5F3] dark:hover:bg-[#18202C]"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
          <button
            type="button"
            onClick={() => signOut(auth)}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-[#64748B] hover:text-[#DC2626] dark:hover:text-[#F87171] hover:bg-[#F8FAF8] dark:hover:bg-[#18202C] rounded-lg transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            {labels.signOut}
          </button>
        </div>
      </aside>

      {/* Mobile slide-over menu */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/45" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative w-72 max-w-[82vw] bg-white dark:bg-[#121821] h-full flex flex-col p-5 z-10 border-r border-[#E4EBE7] dark:border-[#232D3B]">
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#0F172A] text-[#5EEAD4] flex items-center justify-center shrink-0">
                  <Home className="w-4 h-4" />
                </div>
                <span className="text-lg font-bold font-display">GharKhata</span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close menu"
                className="p-1.5 rounded-lg text-[#64748B]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 space-y-1">
              {NAV_ITEMS.map(({ id, icon: Icon }) => {
                const lockedPlan = getLockedPlanLabel(id);
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setView(id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg ${
                      view === id
                        ? 'bg-[#E6F4F2] dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#5EEAD4]'
                        : 'text-[#475569] dark:text-[#CBD5E1]'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{labels[id]}</span>
                    {lockedPlan && (
                      <Lock
                        className="w-3 h-3 ml-auto shrink-0 text-[#D97706] dark:text-[#FBBF24]"
                        aria-label={`${lockedPlan} feature`}
                      />
                    )}
                  </button>
                );
              })}
            </nav>
            <div className="pt-4 border-t border-[#E4EBE7] dark:border-[#232D3B] flex items-center justify-between">
              <button
                type="button"
                onClick={() => setDarkMode((v) => !v)}
                className="inline-flex items-center gap-2 text-xs font-medium text-[#475569] dark:text-[#CBD5E1]"
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                {darkMode ? 'Light' : 'Dark'}
              </button>
              <button
                type="button"
                onClick={() => signOut(auth)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#DC2626]"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 bg-white/95 dark:bg-[#121821]/95 backdrop-blur-sm border-b border-[#E4EBE7] dark:border-[#232D3B] px-4 md:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-2 -ml-2 rounded-lg text-[#475569] dark:text-[#CBD5E1]"
            >
              <Menu className="w-5 h-5" />
            </button>
            <p className="text-sm text-[#64748B] dark:text-[#94A3B8] truncate">
              <span className="font-medium text-[#0F172A] dark:text-[#F1F5F9]">{household.name}</span>
              <span className="mx-2 text-[#CBD5E1] dark:text-[#334155]">/</span>
              <span>{labels[view]}</span>
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <TrialStatusBadge billing={billing} onClick={() => setUpgradeModalOpen(true)} />
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => openNewTxModal(true)}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#F8FAF8] dark:bg-[#18202C] border border-[#E4EBE7] dark:border-[#232D3B] hover:border-[#0F766E] text-[#0F172A] dark:text-[#F1F5F9] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Mic className="w-3.5 h-3.5" />
              {labels.voiceEntry}
            </button>
            <button
              type="button"
              onClick={() => openNewTxModal(false)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              {labels.addEntry}
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1220px] mx-auto px-4 md:px-8 py-8 pb-8 lg:pb-10">
          <IOSInstallHintBanner />
          <TrialExpiryBanner
            billing={billing}
            onUpgrade={() => setUpgradeModalOpen(true)}
            onExportCsv={() => {
              exportTransactionsCsv(allTransactions, household.name);
              showToast('Ledger exported as CSV');
            }}
            onExportJson={() => {
              exportHouseholdJson({
                householdName: household.name,
                currency,
                monthlyBudget: household.monthlyBudget,
                transactions: allTransactions,
                budgets,
                goals,
                bills,
                staff,
              });
              showToast('Full backup exported as JSON');
            }}
          />
          {view === 'overview' && (
            <OverviewView
              monthKey={monthKey}
              onChangeMonth={setMonthKey}
              currency={currency}
              monthlyBudget={household.monthlyBudget}
              transactions={allTransactions}
              budgets={budgets}
              goals={goals}
              bills={bills}
              onNavigate={setView}
              onOpenReport={() => setReportModalOpen(true)}
              onAddEntry={() => openNewTxModal(false)}
              onEditTx={(tx) => {
                setTxEditing(tx);
                setTxAutoVoice(false);
                setTxModalOpen(true);
              }}
              onDeleteTx={handleDeleteTx}
              seeding={seeding}
              onSeedDemo={async () => {
                setSeeding(true);
                try {
                  await seedStarterHouseholdData(household.id, user.uid, currentMemberName);
                  setMonthKey('2026-12');
                  showToast('December sample ledger loaded (20 entries)');
                } finally {
                  setSeeding(false);
                }
              }}
              onClearDemo={async () => {
                setSeeding(true);
                try {
                  await clearSampleHouseholdData(household.id);
                  showToast('Sample ledger cleared');
                } finally {
                  setSeeding(false);
                }
              }}
            />
          )}

          {view === 'transactions' && (
            <TransactionsView
              transactions={allTransactions}
              householdName={household.name}
              currency={currency}
              members={members}
              onOpenReport={() => setReportModalOpen(true)}
              onAddEntry={() => openNewTxModal(false)}
              onEdit={(tx) => {
                setTxEditing(tx);
                setTxAutoVoice(false);
                setTxModalOpen(true);
              }}
              onDelete={handleDeleteTx}
            />
          )}

          {view === 'budgets' && !entitlements.advancedBudgets && (
            <SoftLockBanner
              featureName="Advanced category budgets"
              requiredPlanLabel="Premium"
              onUpgrade={() => setUpgradeModalOpen(true)}
            />
          )}

          {view === 'budgets' && (
            <BudgetsView
              monthKey={monthKey}
              currency={currency}
              monthlyBudget={household.monthlyBudget}
              budgets={budgets}
              transactions={transactions}
              onSaveOverallBudget={async (amt) => {
                await updateHouseholdBudget(household.id, amt);
                showToast('Monthly budget updated');
              }}
              onUpsertCategoryBudget={async (cat, lim) => {
                await upsertBudget(household.id, user.uid, cat, lim);
                showToast(`${cat} budget saved`);
              }}
              onDeleteBudget={async (id) => {
                await deleteBudget(household.id, id);
                showToast('Category budget removed');
              }}
            />
          )}

          {view === 'goals' && (
            <>
              {!entitlements.savingsGoals && (
                <SoftLockBanner
                  featureName="Savings goals tracker"
                  requiredPlanLabel="Premium"
                  onUpgrade={() => setUpgradeModalOpen(true)}
                />
              )}
              <GoalsView
              currency={currency}
              goals={goals}
              onAddGoal={async (input) => {
                await addGoal(household.id, user.uid, input);
                showToast('Savings goal created');
              }}
              onContribute={async (goal, amt, logAsExpense) => {
                await contributeToGoal(household.id, goal.id, goal.savedAmount + amt);
                if (logAsExpense) {
                  await addTransaction(household.id, user.uid, {
                    type: 'expense',
                    amount: amt,
                    category: 'Other',
                    note: `Saved toward ${goal.name}`,
                    paymentMode: 'Bank',
                    date: getTodayStr(),
                    memberId: user.uid,
                    memberName: currentMemberName,
                  });
                }
                showToast(`Added funds to ${goal.name}`);
              }}
              onDeleteGoal={async (id) => {
                await deleteGoal(household.id, id);
                showToast('Goal deleted');
              }}
            />
            </>
          )}

          {view === 'staff' && (
            <>
              {!entitlements.domesticHelpMuster && (
                <SoftLockBanner
                  featureName="Domestic help muster & payroll"
                  requiredPlanLabel="Family Pro"
                  onUpgrade={() => setUpgradeModalOpen(true)}
                />
              )}
              <StaffMusterView
              monthKey={monthKey}
              onChangeMonth={setMonthKey}
              currency={currency}
              staff={staff}
              musterByStaff={musterByStaff}
              onAddStaff={async (input) => {
                await addStaffMember(household.id, user.uid, input);
                showToast('Staff member added');
              }}
              onDeleteStaff={async (id) => {
                await deleteStaffMember(household.id, id);
                showToast('Staff member removed');
              }}
              onUpdateMuster={async (staffId, days, paid, paidAmount) => {
                setMusterByStaff((prev) => ({
                  ...prev,
                  [staffId]: { monthKey, days, paid, paidAmount },
                }));
                await saveMusterSheet(household.id, staffId, monthKey, user.uid, days, paid, paidAmount);
              }}
              onPayStaffAndLog={async (member, dueAmt, days) => {
                setMusterByStaff((prev) => ({
                  ...prev,
                  [member.id]: { monthKey, days, paid: true, paidAmount: dueAmt },
                }));
                await saveMusterSheet(household.id, member.id, monthKey, user.uid, days, true, dueAmt);
                if (dueAmt > 0) {
                  await addTransaction(household.id, user.uid, {
                    type: 'expense',
                    amount: dueAmt,
                    category: 'Domestic Help',
                    note: `${member.name} (${member.role}) - ${monthKey}`,
                    paymentMode: 'Cash',
                    date: getTodayStr(),
                    memberId: user.uid,
                    memberName: currentMemberName,
                  });
                }
                showToast(`Marked ${member.name} paid & logged`);
              }}
            />
            </>
          )}

          {view === 'bills' && (
            <>
              {!entitlements.billsWarranties && (
                <SoftLockBanner
                  featureName="Bills & warranty vault"
                  requiredPlanLabel="Premium"
                  onUpgrade={() => setUpgradeModalOpen(true)}
                />
              )}
              <BillsWarrantiesView
                currency={currency}
                bills={bills}
                onAddBill={async (input) => {
                  await addBillItem(household.id, user.uid, input);
                  showToast(input.kind === 'bill' ? 'Bill reminder added' : 'Warranty saved');
                }}
                onPayAndLog={async (bill) => {
                  const res = await markBillPaidAndLog(household.id, user.uid, currentMemberName, bill);
                  if (res.advanced) {
                    showToast(`Paid ${bill.title} & logged · next due ${formatShortDate(res.nextDueDate)}`);
                  } else {
                    showToast(`Paid ${bill.title} & recorded`);
                  }
                }}
                onToggleStatus={async (id, nextStatus) => {
                  await toggleBillStatus(household.id, id, nextStatus);
                }}
                onDelete={async (id) => {
                  await deleteBillItem(household.id, id);
                  showToast('Item deleted');
                }}
              />
            </>
          )}

          {view === 'translate' && <LiveTranslateView />}

          {view === 'family' && (
            <FamilyView
              household={household}
              householdRefs={householdRefs}
              members={members}
              transactions={transactions}
              currentUserId={user.uid}
              currentUserRole={currentUserRole}
              currency={currency}
              language={language}
              darkMode={darkMode}
              onSelectHousehold={async (nextId) => {
                setActiveHouseholdId(nextId);
                await updateUserPrefs(user.uid, { activeHouseholdId: nextId });
                showToast('Switched home');
              }}
              onCreateHousehold={async (name, cur, budget) => {
                const newId = await createHousehold(user, name, cur, budget);
                await refreshRefsAndSelect(newId);
                showToast(`Created ${name}`);
              }}
              onJoinHousehold={async (code) => {
                const res = await joinHouseholdByCode(user, code);
                await refreshRefsAndSelect(res.householdId);
                showToast(`Joined ${res.name}`);
              }}
              onUpdateMemberRole={async (memberId, role) => {
                await updateMemberRole(household.id, memberId, role);
                showToast(`Updated role to ${role}`);
              }}
              onRemoveMember={async (memberId, displayName) => {
                await removeHouseholdMember(
                  household.id,
                  memberId,
                  typeof household.memberCount === 'number'
                );
                showToast(`Removed ${displayName}`);
              }}
              onLeaveHousehold={async () => {
                await removeHouseholdMember(
                  household.id,
                  user.uid,
                  typeof household.memberCount === 'number',
                  { isSelfLeave: true }
                );
                const remaining = householdRefs.filter((r) => r.householdId !== household.id);
                setHouseholdRefs(remaining);
                setActiveHouseholdId(remaining[0]?.householdId || null);
                showToast(`Left ${household.name}`);
              }}
              onRegenerateInvite={async () => {
                await regenerateInviteCode(
                  household.id,
                  household.name,
                  household.ownerId,
                  household.inviteCode,
                  typeof household.memberCount === 'number'
                );
                showToast('Generated new invite code');
              }}
              onUpdatePrefs={async (prefs) => {
                if (prefs.currency) setCurrency(prefs.currency);
                if (prefs.language) setLanguage(prefs.language);
                await updateUserPrefs(user.uid, prefs);
                showToast('Preferences saved');
              }}
              onToggleDark={() => setDarkMode((v) => !v)}
              privateEntryCount={privateTransactions.length}
              onDeletePrivateEntries={async () => {
                const count = await deleteAllPrivateTransactions(user.uid);
                showToast(`Deleted ${count} private ${count === 1 ? 'entry' : 'entries'}`);
              }}
              onAccountDeleted={async () => {
                await signOut(auth);
                showToast('Account permanently deleted');
              }}
            />
          )}
        </main>

        <footer className="w-full max-w-[1220px] mx-auto px-4 md:px-8 pt-4 pb-24 lg:pb-6 lg:pr-48 border-t border-[#E4EBE7] dark:border-[#232D3B] flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
          <span>GharKhata · Shared Family Expense Tracker</span>
          <span className="tabular-nums">{formatAppVersionLabel()}</span>
        </footer>

        {/* Compact mobile bottom nav (5 primary destinations) */}
        <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-14 bg-white dark:bg-[#121821] border-t border-[#E4EBE7] dark:border-[#232D3B] grid grid-cols-5">
          {(['overview', 'transactions', 'budgets', 'goals', 'staff'] as AppView[]).map((id) => {
            const Icon = NAV_ITEMS.find((n) => n.id === id)!.icon;
            const active = view === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                  active ? 'text-[#0F766E] dark:text-[#5EEAD4]' : 'text-[#64748B] dark:text-[#94A3B8]'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span className="truncate max-w-[68px]">{id === 'transactions' ? 'Ledger' : labels[id].split(' ')[0]}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Add / Edit Transaction Modal with Voice Entry */}
      <TransactionModal
        open={txModalOpen}
        onClose={() => setTxModalOpen(false)}
        onSave={handleSaveTx}
        currency={currency}
        members={members}
        currentUserId={user.uid}
        currentUserName={currentMemberName}
        customCategories={customCategories}
        editing={txEditing}
        autoStartVoice={txAutoVoice}
      />

      {/* Subscription Upgrade & Pricing Modal */}
      <UpgradeModal
        open={upgradeModalOpen}
        onClose={() => setUpgradeModalOpen(false)}
        billing={billing}
        uid={user.uid}
        householdId={activeHouseholdId || undefined}
        currency={currency}
        onBillingUpdated={(next) => setBilling((prev) => ({ ...prev, ...next }))}
        onExportCsv={() => {
          exportTransactionsCsv(allTransactions, household.name);
          showToast('Ledger exported as CSV');
        }}
        onExportJson={() => {
          exportHouseholdJson({
            householdName: household.name,
            currency,
            monthlyBudget: household.monthlyBudget,
            transactions: allTransactions,
            budgets,
            goals,
            bills,
            staff,
          });
          showToast('Full backup exported as JSON');
        }}
      />

      {/* Printable Monthly Family PDF Report & WhatsApp Share Modal */}
      <MonthlyReportModal
        open={reportModalOpen}
        onClose={() => setReportModalOpen(false)}
        householdName={household.name}
        monthKey={monthKey}
        currency={currency}
        monthlyBudget={household.monthlyBudget}
        transactions={allTransactions}
        bills={bills}
        onNotify={showToast}
      />

      {/* Floating "+ Add Expense" quick action button */}
      <button
        type="button"
        onClick={() => openNewTxModal(false)}
        className="fixed bottom-[72px] lg:bottom-7 right-4 lg:right-8 z-40 inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold rounded-full bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] shadow-lg shadow-[#0F766E]/25 transition-all hover:scale-[1.02] active:scale-[0.98] whitespace-nowrap"
      >
        <Plus className="w-4 h-4" />
        Add Expense
      </button>

      {/* Quiet toast feedback */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-32 lg:bottom-20 right-4 lg:right-8 z-50 px-4 py-2.5 text-xs font-medium bg-[#0F172A] dark:bg-[#F1F5F9] text-white dark:text-[#0F172A] rounded-2xl shadow-lg"
        >
          {toast}
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}

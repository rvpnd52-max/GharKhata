import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Home,
  Info,
  LogOut,
  Moon,
  Plus,
  RefreshCw,
  Shield,
  Sun,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { auth } from '../firebase';
import { formatAppVersionLabel } from '../utils/appVersion';
import { PWAInstallButton } from './PWAInstallButton';
import {
  ACCOUNT_DELETE_CONFIRM_PHRASE,
  type AccountDeletionReadiness,
  fetchAccountDeletionReadiness,
  MAX_REAUTH_WINDOW_MS,
  reauthenticateForDeletion,
  submitAccountDeletion,
} from '../services/accountDeletion';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  CURRENCY_META,
  CurrencyCode,
  FAMILY_PRO_MAX_MEMBERS,
  formatMoney,
  Household,
  HouseholdMember,
  HouseholdRef,
  HouseholdRole,
  LANGUAGE_LABELS,
  LanguageCode,
  TransactionItem,
} from '../types';

interface FamilyViewProps {
  household: Household;
  householdRefs: HouseholdRef[];
  members: HouseholdMember[];
  transactions: TransactionItem[]; // Shared household transactions ONLY (private excluded)
  currentUserId: string;
  currentUserRole: HouseholdRole;
  currency: CurrencyCode;
  language: LanguageCode;
  darkMode: boolean;
  onSelectHousehold: (householdId: string) => Promise<void>;
  onCreateHousehold: (name: string, currency: CurrencyCode, monthlyBudget: number) => Promise<void>;
  onJoinHousehold: (inviteCode: string) => Promise<void>;
  onUpdateMemberRole: (memberId: string, role: Extract<HouseholdRole, 'admin' | 'member'>) => Promise<void>;
  onRemoveMember: (memberId: string, displayName: string) => Promise<void>;
  onLeaveHousehold: () => Promise<void>;
  onRegenerateInvite: () => Promise<void>;
  onUpdatePrefs: (prefs: { currency?: CurrencyCode; language?: LanguageCode }) => Promise<void>;
  onToggleDark: () => void;
  privateEntryCount?: number;
  onDeletePrivateEntries?: () => Promise<void>;
  onAccountDeleted?: () => Promise<void>;
}

export const FamilyView: React.FC<FamilyViewProps> = ({
  household,
  householdRefs,
  members,
  transactions,
  currentUserId,
  currentUserRole,
  currency,
  language,
  darkMode,
  onSelectHousehold,
  onCreateHousehold,
  onJoinHousehold,
  onUpdateMemberRole,
  onRemoveMember,
  onLeaveHousehold,
  onRegenerateInvite,
  onUpdatePrefs,
  onToggleDark,
  privateEntryCount = 0,
  onDeletePrivateEntries,
  onAccountDeleted,
}) => {
  const [confirmClearPrivate, setConfirmClearPrivate] = useState(false);
  const [clearingPrivate, setClearingPrivate] = useState(false);
  const [deletePanelOpen, setDeletePanelOpen] = useState(false);
  const [deleteReadiness, setDeleteReadiness] = useState<AccountDeletionReadiness | null>(null);
  const [checkingReadiness, setCheckingReadiness] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [reauthVerifiedAt, setReauthVerifiedAt] = useState<number | null>(null);
  const [reauthenticating, setReauthenticating] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [regenBusy, setRegenBusy] = useState(false);
  const [memberBusyId, setMemberBusyId] = useState<string | null>(null);
  const [newHomeName, setNewHomeName] = useState('');
  const [newHomeBudget, setNewHomeBudget] = useState('50000');
  const [creating, setCreating] = useState(false);

  const [joinCode, setJoinCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinMsg, setJoinMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const maxMembers = Math.max(
    1,
    Math.min(household.maxMembers || FAMILY_PRO_MAX_MEMBERS, FAMILY_PRO_MAX_MEMBERS)
  );
  const capacityPct = Math.min(100, Math.round((members.length / maxMembers) * 100));
  const isOwner = currentUserRole === 'owner';
  const isAdminOrOwner = isOwner || currentUserRole === 'admin';
  const ownsSharedHouseholdWithOthers = isOwner && members.length > 1;
  const reauthFresh =
    reauthVerifiedAt !== null && Date.now() - reauthVerifiedAt <= MAX_REAUTH_WINDOW_MS;
  const canSubmitAccountDeletion =
    Boolean(deleteReadiness?.canDeleteLive) &&
    deleteConfirmText === ACCOUNT_DELETE_CONFIRM_PHRASE &&
    reauthFresh &&
    !ownsSharedHouseholdWithOthers &&
    !deletingAccount;

  const openDeletePanel = async () => {
    setDeletePanelOpen(true);
    setDeleteError(null);
    setCheckingReadiness(true);
    try {
      const readiness = await fetchAccountDeletionReadiness();
      setDeleteReadiness(readiness);
    } finally {
      setCheckingReadiness(false);
    }
  };

  const handleReauth = async () => {
    const user = auth.currentUser;
    if (!user) {
      setDeleteError('Please sign in again before verifying your identity.');
      return;
    }
    setReauthenticating(true);
    setDeleteError(null);
    try {
      const verifiedAt = await reauthenticateForDeletion(user);
      setReauthVerifiedAt(verifiedAt);
    } catch (err) {
      setDeleteError(
        err instanceof Error && err.message.includes('popup-closed')
          ? 'Google verification popup was closed. Please try again.'
          : 'Could not verify your identity with Google. Please try again.'
      );
    } finally {
      setReauthenticating(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!canSubmitAccountDeletion) return;
    setDeletingAccount(true);
    setDeleteError(null);
    try {
      const res = await submitAccountDeletion({ confirmPhrase: deleteConfirmText });
      if (!res.ok || !res.deleted) {
        if (res.errorCode === 'REAUTH_REQUIRED') {
          setReauthVerifiedAt(null);
        }
        setDeleteError(res.error || 'Account deletion could not be completed.');
        return;
      }
      if (onAccountDeleted) {
        await onAccountDeleted();
      }
    } finally {
      setDeletingAccount(false);
    }
  };

  // Member-wise spending report strictly over shared household transactions
  const memberStats = useMemo(() => {
    const map = new Map<string, { name: string; spent: number; income: number; count: number }>();
    members.forEach((m) => {
      map.set(m.uid, { name: m.displayName, spent: 0, income: 0, count: 0 });
    });
    let totalSpent = 0;
    transactions.forEach((t) => {
      if (t.visibility === 'private') return;
      const key = t.memberId || t.memberName || 'member';
      const entry = map.get(key) || { name: t.memberName || 'Member', spent: 0, income: 0, count: 0 };
      if (t.type === 'income') entry.income += t.amount;
      else {
        entry.spent += t.amount;
        totalSpent += t.amount;
      }
      entry.count += 1;
      map.set(key, entry);
    });
    const rows = Array.from(map.entries())
      .map(([uid, val]) => ({
        uid,
        ...val,
        sharePct: totalSpent > 0 ? Math.round((val.spent / totalSpent) * 100) : 0,
      }))
      .sort((a, b) => b.spent - a.spent);
    return { rows, totalSpent };
  }, [members, transactions]);

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(household.inviteCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard restriction
    }
  };

  const handleRegenerate = async () => {
    if (!isAdminOrOwner) return;
    setRegenBusy(true);
    try {
      await onRegenerateInvite();
    } finally {
      setRegenBusy(false);
    }
  };

  const handleRoleToggle = async (member: HouseholdMember) => {
    if (!isOwner || member.role === 'owner') return;
    const nextRole = member.role === 'admin' ? 'member' : 'admin';
    setMemberBusyId(member.uid);
    try {
      await onUpdateMemberRole(member.uid, nextRole);
    } finally {
      setMemberBusyId(null);
    }
  };

  const handleRemove = async (member: HouseholdMember) => {
    setMemberBusyId(member.uid);
    try {
      await onRemoveMember(member.uid, member.displayName);
    } finally {
      setMemberBusyId(null);
    }
  };

  const handleCreateHome = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHomeName.trim()) return;
    setCreating(true);
    try {
      await onCreateHousehold(newHomeName.trim(), currency, Number(newHomeBudget || 0));
      setNewHomeName('');
    } finally {
      setCreating(false);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCode.trim()) return;
    setJoining(true);
    setJoinMsg(null);
    try {
      await onJoinHousehold(joinCode.trim());
      setJoinCode('');
      setJoinMsg({ type: 'ok', text: 'Joined household successfully.' });
    } catch (err) {
      setJoinMsg({ type: 'err', text: err instanceof Error ? err.message : 'Could not join household.' });
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold font-display tracking-tight text-[#0F172A] dark:text-[#F1F5F9]">
            Family & Multi-Home Settings
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#94A3B8] mt-0.5">
            Manage roles, invite members (up to {maxMembers}), compare shared spending, and set global currency or language
          </p>
        </div>
        <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#0F172A] text-[#5EEAD4] text-xs font-semibold">
          <Shield className="w-3.5 h-3.5" />
          <span className="capitalize">Your Role: {currentUserRole}</span>
        </div>
      </div>

      {/* Invite & Members with Capacity + Roles */}
      <section className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6 space-y-5">
          <div>
            <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
              Share Household Invite Code
            </h2>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-1">
              Share this code with spouse, parents, or family members to sync {household.name} in real time.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-xl">
            <span className="text-2xl font-bold font-mono tracking-[0.2em] text-[#0F766E] dark:text-[#5EEAD4]">
              {household.inviteCode}
            </span>
            <div className="flex items-center gap-2">
              {isAdminOrOwner && (
                <button
                  type="button"
                  disabled={regenBusy}
                  onClick={handleRegenerate}
                  title="Generate new invite code"
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#475569] dark:text-[#CBD5E1] hover:border-[#0F766E] disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${regenBusy ? 'animate-spin' : ''}`} />
                  Reset
                </button>
              )}
              <button
                type="button"
                onClick={copyCode}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9] hover:border-[#0F766E]"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy Code'}
              </button>
            </div>
          </div>

          {/* Capacity meter */}
          <div className="space-y-2 pt-2 border-t border-[#E4EBE7] dark:border-[#232D3B]">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#475569] dark:text-[#CBD5E1] inline-flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#5EEAD4]" />
                Members in {household.name}
              </span>
              <span className="font-mono font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                {members.length} / {maxMembers}
              </span>
            </div>
            <div className="h-2 rounded-full bg-[#F1F5F3] dark:bg-[#18202C] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  capacityPct >= 95 ? 'bg-[#DC2626]' : capacityPct >= 75 ? 'bg-[#D97706]' : 'bg-[#0F766E]'
                }`}
                style={{ width: `${capacityPct}%` }}
              />
            </div>
            <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
              Family Pro supports up to {FAMILY_PRO_MAX_MEMBERS} synced household members with role-based permissions.
            </p>
          </div>

          <ul className="divide-y divide-[#E4EBE7] dark:divide-[#232D3B]">
            {members.map((m) => {
              const isSelf = m.uid === currentUserId;
              const canManageRole = isOwner && m.role !== 'owner' && !isSelf;
              const canRemove =
                !isSelf &&
                ((isOwner && m.role !== 'owner') ||
                  (currentUserRole === 'admin' && m.role === 'member'));
              const busy = memberBusyId === m.uid;

              return (
                <li key={m.uid} className="py-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-medium text-[#0F172A] dark:text-[#F1F5F9] truncate">
                      {m.displayName} {isSelf ? '(You)' : ''}
                    </span>
                    <span
                      className={`px-2 py-0.5 text-[10px] font-semibold rounded-full capitalize ${
                        m.role === 'owner'
                          ? 'bg-[#0F172A] text-[#5EEAD4]'
                          : m.role === 'admin'
                          ? 'bg-[#E6F4F2] dark:bg-[#14B8A6]/15 text-[#0F766E] dark:text-[#5EEAD4]'
                          : 'bg-[#F1F5F3] dark:bg-[#18202C] text-[#64748B] dark:text-[#94A3B8]'
                      }`}
                    >
                      {m.role}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {canManageRole && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleRoleToggle(m)}
                        className="px-2.5 py-1 text-[11px] font-medium rounded-lg border border-[#E4EBE7] dark:border-[#232D3B] hover:border-[#0F766E] text-[#475569] dark:text-[#CBD5E1] disabled:opacity-50"
                      >
                        {m.role === 'admin' ? 'Make Member' : 'Make Admin'}
                      </button>
                    )}
                    {canRemove && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleRemove(m)}
                        aria-label={`Remove ${m.displayName}`}
                        className="p-1.5 rounded-lg text-[#64748B] hover:text-[#DC2626] hover:bg-[#FEF2F2] dark:hover:bg-[#DC2626]/10 disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {isSelf && !isOwner && (
                      <button
                        type="button"
                        onClick={onLeaveHousehold}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-lg text-[#DC2626] hover:bg-[#FEF2F2] dark:hover:bg-[#DC2626]/10"
                      >
                        <LogOut className="w-3 h-3" />
                        Leave
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Join via code + Create new home */}
        <div className="lg:col-span-6 space-y-6">
          <form
            onSubmit={handleJoin}
            className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-[#0F766E] dark:text-[#5EEAD4]" />
              <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
                Join a Family Household
              </h2>
            </div>
            <div className="flex gap-2.5">
              <input
                type="text"
                maxLength={12}
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="Enter 6-char code"
                className="flex-1 px-3.5 py-2 text-sm font-mono uppercase tracking-wider bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
              />
              <button
                type="submit"
                disabled={joining}
                className="px-4 py-2 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg whitespace-nowrap disabled:opacity-60"
              >
                {joining ? 'Joining...' : 'Join Home'}
              </button>
            </div>
            {joinMsg && (
              <p className={`text-xs ${joinMsg.type === 'ok' ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}>
                {joinMsg.text}
              </p>
            )}
          </form>

          <form
            onSubmit={handleCreateHome}
            className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <Home className="w-4 h-4 text-[#0F766E] dark:text-[#5EEAD4]" />
              <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
                Add Another Home
              </h2>
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                maxLength={60}
                value={newHomeName}
                onChange={(e) => setNewHomeName(e.target.value)}
                placeholder="e.g. Parents Home"
                className="px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
              />
              <input
                type="number"
                min="0"
                value={newHomeBudget}
                onChange={(e) => setNewHomeBudget(e.target.value)}
                placeholder="Monthly budget"
                className="px-3.5 py-2 text-sm font-mono tabular-nums bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
              />
            </div>
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg whitespace-nowrap disabled:opacity-60"
            >
              <Plus className="w-4 h-4" />
              {creating ? 'Creating...' : 'Create Home'}
            </button>
          </form>
        </div>
      </section>

      {/* Member-Wise Shared Spending Report */}
      <section className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
              Member-Wise Shared Spending Report
            </h2>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
              Totals across shared household transactions only. Private personal entries are never included.
            </p>
          </div>
          <span className="text-sm font-mono font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
            Shared Total: {formatMoney(memberStats.totalSpent, currency)}
          </span>
        </div>

        {memberStats.rows.length === 0 || memberStats.totalSpent === 0 ? (
          <p className="text-xs text-[#64748B] dark:text-[#94A3B8] py-6 text-center">
            No shared household expenses recorded yet. Add a shared entry to see member contributions.
          </p>
        ) : (
          <div className="grid lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-6 h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={memberStats.rows} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={darkMode ? '#232D3B' : '#E4EBE7'} vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fill: darkMode ? '#94A3B8' : '#64748B', fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tickFormatter={(v) => formatMoney(Number(v), currency, true)}
                    tick={{ fill: darkMode ? '#94A3B8' : '#64748B', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    width={64}
                  />
                  <Tooltip
                    formatter={(val) => [formatMoney(Number(val), currency), 'Shared Spend']}
                    contentStyle={{
                      backgroundColor: darkMode ? '#0F172A' : '#FFFFFF',
                      borderColor: darkMode ? '#232D3B' : '#E4EBE7',
                      borderRadius: '12px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="spent" fill="#0F766E" radius={[8, 8, 0, 0]} maxBarSize={56} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="lg:col-span-6 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-[#64748B] dark:text-[#94A3B8] border-b border-[#E4EBE7] dark:border-[#232D3B]">
                  <tr>
                    <th className="py-2 pr-3">Member</th>
                    <th className="py-2 px-3 text-right">Entries</th>
                    <th className="py-2 px-3 text-right">Share</th>
                    <th className="py-2 pl-3 text-right">Spent</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4EBE7] dark:divide-[#232D3B]">
                  {memberStats.rows.map((row) => (
                    <tr key={row.uid}>
                      <td className="py-2.5 pr-3 font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                        {row.name}
                      </td>
                      <td className="py-2.5 px-3 text-right text-xs text-[#64748B] dark:text-[#94A3B8] font-mono">
                        {row.count}
                      </td>
                      <td className="py-2.5 px-3 text-right text-xs font-mono text-[#0F766E] dark:text-[#5EEAD4]">
                        {row.sharePct}%
                      </td>
                      <td className="py-2.5 pl-3 text-right font-mono font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                        {formatMoney(row.spent, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Switch Homes & Preferences */}
      <section className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6">
          <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9] mb-4">
            Your Homes ({householdRefs.length})
          </h2>
          <div className="divide-y divide-[#E4EBE7] dark:divide-[#232D3B]">
            {householdRefs.map((ref) => {
              const active = ref.householdId === household.id;
              return (
                <button
                  key={ref.householdId}
                  type="button"
                  onClick={() => onSelectHousehold(ref.householdId)}
                  className="w-full py-3 flex items-center justify-between text-left hover:text-[#0F766E] dark:hover:text-[#5EEAD4] transition-colors"
                >
                  <div>
                    <p className="text-sm font-semibold">{ref.name}</p>
                    <p className="text-xs text-[#64748B] dark:text-[#94A3B8] capitalize">{ref.role}</p>
                  </div>
                  <span className={`text-xs font-medium ${active ? 'text-[#0F766E] dark:text-[#5EEAD4]' : 'text-[#64748B]'}`}>
                    {active ? 'Active' : 'Switch'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-6 bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6 space-y-5">
          <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
            Global Currency & Language
          </h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">Currency (12 supported)</label>
              <select
                value={currency}
                onChange={(e) => onUpdatePrefs({ currency: e.target.value as CurrencyCode })}
                className="w-full px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
              >
                {(Object.keys(CURRENCY_META) as CurrencyCode[]).map((code) => (
                  <option key={code} value={code}>
                    {CURRENCY_META[code].label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">Language</label>
              <select
                value={language}
                onChange={(e) => onUpdatePrefs({ language: e.target.value as LanguageCode })}
                className="w-full px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
              >
                {(Object.keys(LANGUAGE_LABELS) as LanguageCode[]).map((code) => (
                  <option key={code} value={code}>
                    {LANGUAGE_LABELS[code]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="pt-2 flex items-center justify-between border-t border-[#E4EBE7] dark:border-[#232D3B]">
            <span className="text-sm text-[#475569] dark:text-[#CBD5E1]">Appearance</span>
            <button
              type="button"
              onClick={onToggleDark}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              {darkMode ? 'Light Mode' : 'Dark Mode'}
            </button>
          </div>
          <div className="pt-3 flex flex-wrap items-center gap-4 border-t border-[#E4EBE7] dark:border-[#232D3B] text-xs text-[#64748B] dark:text-[#94A3B8]">
            <a href="/privacy.html" target="_blank" rel="noopener noreferrer" className="hover:text-[#0F766E] dark:hover:text-[#5EEAD4]">
              Privacy Policy
            </a>
            <a href="/terms.html" target="_blank" rel="noopener noreferrer" className="hover:text-[#0F766E] dark:hover:text-[#5EEAD4]">
              Terms of Service
            </a>
            <a href="/delete-account.html" target="_blank" rel="noopener noreferrer" className="hover:text-[#0F766E] dark:hover:text-[#5EEAD4]">
              Account &amp; Data Deletion
            </a>
          </div>
        </div>
      </section>

      {/* Privacy & Personal Data Controls */}
      <section className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
              Privacy &amp; Personal Data
            </h2>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
              Delete your private entries ({privateEntryCount}) immediately below, revoke Google Sign-In
              from your Google Account, or review the{' '}
              <a
                href="/delete-account.html"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-[#0F766E] dark:text-[#5EEAD4] underline underline-offset-2"
              >
                Account &amp; Data Deletion Guide
              </a>
              . Core profile records (<code>users/{'{uid}'}</code>) are protected against direct browser
              deletion for account security and removed on verified support request.
            </p>
          </div>
          <a
            href="https://myaccount.google.com/permissions"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] hover:border-[#0F766E] text-[#0F172A] dark:text-[#F1F5F9] rounded-lg whitespace-nowrap"
          >
            Google Permissions
          </a>
        </div>

        {onDeletePrivateEntries && (
          <div className="pt-3 border-t border-[#E4EBE7] dark:border-[#232D3B] flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-[#475569] dark:text-[#CBD5E1]">
              {confirmClearPrivate
                ? `Permanently delete all ${privateEntryCount} private entries? This cannot be undone.`
                : `Private entries stored under your account: ${privateEntryCount}`}
            </span>
            <div className="flex items-center gap-2">
              {confirmClearPrivate && (
                <button
                  type="button"
                  disabled={clearingPrivate}
                  onClick={() => setConfirmClearPrivate(false)}
                  className="px-3 py-1.5 text-xs font-medium text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]"
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                disabled={clearingPrivate || privateEntryCount === 0}
                onClick={async () => {
                  if (!confirmClearPrivate) {
                    setConfirmClearPrivate(true);
                    return;
                  }
                  setClearingPrivate(true);
                  try {
                    await onDeletePrivateEntries();
                    setConfirmClearPrivate(false);
                  } finally {
                    setClearingPrivate(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg border border-[#DC2626]/30 text-[#DC2626] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#DC2626]/10 disabled:opacity-50 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {clearingPrivate
                  ? 'Deleting...'
                  : confirmClearPrivate
                  ? 'Confirm Delete Private Entries'
                  : 'Delete My Private Entries'}
              </button>
            </div>
          </div>
        )}

        {/* Permanent Account Deletion (staged behind production backend + feature flag) */}
        <div className="pt-4 border-t border-[#E4EBE7] dark:border-[#232D3B] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                Permanent Account Deletion
              </p>
              <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                Removes your profile, private entries, solo households, and Firebase sign-in via{' '}
                <code className="font-mono">POST /api/account/delete</code>.
              </p>
            </div>
            {!deletePanelOpen ? (
              <button
                type="button"
                onClick={openDeletePanel}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg border border-[#DC2626]/40 text-[#DC2626] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#DC2626]/10 whitespace-nowrap"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                Delete My Account
              </button>
            ) : (
              <button
                type="button"
                disabled={deletingAccount}
                onClick={() => {
                  setDeletePanelOpen(false);
                  setDeleteConfirmText('');
                  setDeleteError(null);
                }}
                className="px-3 py-1.5 text-xs font-medium text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9] disabled:opacity-50"
              >
                Close
              </button>
            )}
          </div>

          {deletePanelOpen && (
            <div className="p-4 rounded-xl border border-[#DC2626]/30 bg-[#FEF2F2]/60 dark:bg-[#DC2626]/10 space-y-3">
              {checkingReadiness ? (
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                  Checking account deletion readiness...
                </p>
              ) : (
                deleteReadiness &&
                !deleteReadiness.canDeleteLive && (
                  <div className="p-3 rounded-lg bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] text-xs text-[#475569] dark:text-[#CBD5E1]">
                    <span className="font-semibold text-[#B45309] dark:text-[#FBBF24]">
                      Deletion Not Yet Active:{' '}
                    </span>
                    {deleteReadiness.reason}
                  </div>
                )
              )}

              {ownsSharedHouseholdWithOthers && (
                <div className="p-3 rounded-lg bg-white dark:bg-[#121821] border border-[#DC2626]/40 text-xs text-[#B91C1C] dark:text-[#FCA5A5]">
                  <strong>Shared household safeguard:</strong> You own{' '}
                  <span className="font-semibold">{household.name}</span> with{' '}
                  {members.length - 1} other {members.length - 1 === 1 ? 'member' : 'members'}.
                  Remove other members first so shared family records are not lost.
                </div>
              )}

              <ul className="text-[11px] text-[#475569] dark:text-[#CBD5E1] list-disc pl-4 space-y-1">
                <li>Deletes your user profile, private entries, and solo owned households.</li>
                <li>Removes you from households owned by others and updates member counts atomically.</li>
                <li>Anonymizes billing token hashes to prevent replay while removing personal IDs.</li>
              </ul>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={reauthenticating || deletingAccount}
                  onClick={handleReauth}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] text-[#0F172A] dark:text-[#F1F5F9] hover:border-[#0F766E] disabled:opacity-50"
                >
                  {reauthFresh ? (
                    <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                  ) : (
                    <Shield className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#5EEAD4]" />
                  )}
                  {reauthenticating
                    ? 'Verifying...'
                    : reauthFresh
                    ? 'Identity Verified (10m window)'
                    : 'Step 1: Re-authenticate with Google'}
                </button>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="delete-account-confirm"
                  className="block text-[11px] font-medium text-[#475569] dark:text-[#CBD5E1]"
                >
                  Step 2: Type{' '}
                  <code className="font-mono font-semibold text-[#DC2626] dark:text-[#F87171]">
                    {ACCOUNT_DELETE_CONFIRM_PHRASE}
                  </code>{' '}
                  to confirm permanent deletion
                </label>
                <input
                  id="delete-account-confirm"
                  type="text"
                  autoComplete="off"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder={ACCOUNT_DELETE_CONFIRM_PHRASE}
                  className="w-full sm:max-w-xs px-3 py-1.5 text-xs font-mono bg-white dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
                />
              </div>

              {deleteError && (
                <p className="text-xs text-[#DC2626] dark:text-[#F87171]">{deleteError}</p>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={!canSubmitAccountDeletion}
                  onClick={handleDeleteAccount}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {deletingAccount ? 'Deleting Account...' : 'Permanently Delete Account'}
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* About App */}
      <section className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <Info className="w-4 h-4 text-[#0F766E] dark:text-[#5EEAD4] mt-0.5 shrink-0" />
          <div>
            <h2 className="text-base font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
              About App
            </h2>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
              GharKhata · Shared Family Expense Tracker
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <PWAInstallButton />
          <span className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8] tabular-nums">
            {formatAppVersionLabel()}
          </span>
        </div>
      </section>
    </div>
  );
};

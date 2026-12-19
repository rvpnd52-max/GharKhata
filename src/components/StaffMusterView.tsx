import React, { useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react';
import {
  AttendanceCode,
  calculateMusterDue,
  CURRENCY_META,
  CurrencyCode,
  DomesticStaff,
  formatMoney,
  formatMonthLabel,
  getDaysInMonth,
  MusterSheet,
  shiftMonthKey,
} from '../types';

interface StaffMusterViewProps {
  monthKey: string;
  onChangeMonth: (next: string) => void;
  currency: CurrencyCode;
  staff: DomesticStaff[];
  musterByStaff: Record<string, MusterSheet>;
  onAddStaff: (input: { name: string; role: string; rateType: 'monthly' | 'daily'; rate: number; contactHint?: string }) => Promise<void>;
  onDeleteStaff: (staffId: string) => Promise<void>;
  onUpdateMuster: (staffId: string, days: Record<string, AttendanceCode>, paid: boolean, paidAmount: number) => Promise<void>;
  onPayStaffAndLog: (staff: DomesticStaff, amount: number, days: Record<string, AttendanceCode>) => Promise<void>;
}

const CYCLE_ORDER: (AttendanceCode | undefined)[] = ['P', 'A', 'H', 'E', undefined];

const CODE_STYLES: Record<AttendanceCode, string> = {
  P: 'bg-[#0F766E] text-white dark:bg-[#14B8A6] dark:text-[#042F2E]',
  A: 'bg-[#DC2626] text-white dark:bg-[#EF4444] dark:text-white',
  H: 'bg-[#D97706] text-white dark:bg-[#F59E0B] dark:text-[#0F172A]',
  E: 'bg-[#1E40AF] text-white dark:bg-[#3B82F6] dark:text-white',
};

export const StaffMusterView: React.FC<StaffMusterViewProps> = ({
  monthKey,
  onChangeMonth,
  currency,
  staff,
  musterByStaff,
  onAddStaff,
  onDeleteStaff,
  onUpdateMuster,
  onPayStaffAndLog,
}) => {
  const [showNew, setShowNew] = useState(false);
  const [name, setName] = useState('');
  const [role, setRole] = useState('Maid');
  const [rateType, setRateType] = useState<'monthly' | 'daily'>('monthly');
  const [rate, setRate] = useState('');
  const [contactHint, setContactHint] = useState('');
  const [saving, setSaving] = useState(false);

  const daysCount = getDaysInMonth(monthKey);
  const dayNumbers = Array.from({ length: daysCount }, (_, i) => i + 1);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(rate);
    if (!name.trim() || !Number.isFinite(num) || num <= 0) return;
    setSaving(true);
    try {
      await onAddStaff({ name: name.trim(), role: role.trim() || 'Helper', rateType, rate: num, contactHint });
      setName('');
      setRate('');
      setContactHint('');
      setShowNew(false);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleDay = async (member: DomesticStaff, dayNum: number) => {
    const sheet = musterByStaff[member.id];
    const existingDays = { ...(sheet?.days || {}) };
    const key = String(dayNum);
    const current = existingDays[key];
    const nextIdx = (CYCLE_ORDER.indexOf(current) + 1) % CYCLE_ORDER.length;
    const nextVal = CYCLE_ORDER[nextIdx];
    if (nextVal) existingDays[key] = nextVal;
    else delete existingDays[key];
    await onUpdateMuster(member.id, existingDays, sheet?.paid || false, sheet?.paidAmount || 0);
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold font-display tracking-tight text-[#0F172A] dark:text-[#F1F5F9]">
            Domestic Help & Muster Cards
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#94A3B8] mt-0.5">
            Tap any day to cycle: P (Present) · A (Absent) · H (Half) · E (Extra)
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg">
            <button
              type="button"
              onClick={() => onChangeMonth(shiftMonthKey(monthKey, -1))}
              aria-label="Previous month"
              className="p-1.5 rounded-md text-[#475569] dark:text-[#CBD5E1] hover:bg-[#F1F5F3] dark:hover:bg-[#18202C]"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-2.5 text-xs font-medium text-[#0F172A] dark:text-[#F1F5F9] whitespace-nowrap">
              {formatMonthLabel(monthKey)}
            </span>
            <button
              type="button"
              onClick={() => onChangeMonth(shiftMonthKey(monthKey, 1))}
              aria-label="Next month"
              className="p-1.5 rounded-md text-[#475569] dark:text-[#CBD5E1] hover:bg-[#F1F5F3] dark:hover:bg-[#18202C]"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => setShowNew((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add Staff
          </button>
        </div>
      </div>

      {showNew && (
        <form
          onSubmit={handleCreate}
          className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6 grid sm:grid-cols-2 lg:grid-cols-5 gap-4 items-end"
        >
          <div>
            <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">Name</label>
            <input
              type="text"
              required
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Sunita Didi"
              className="w-full px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">Role</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="w-full px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
            >
              <option>Maid</option>
              <option>Cook</option>
              <option>Cook & Maid</option>
              <option>Driver</option>
              <option>Milkman</option>
              <option>Newspaper</option>
              <option>Watchman</option>
              <option>Other</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">Billing Type</label>
            <select
              value={rateType}
              onChange={(e) => setRateType(e.target.value as 'monthly' | 'daily')}
              className="w-full px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
            >
              <option value="monthly">Monthly Salary</option>
              <option value="daily">Per Day / Visit</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
              Rate ({CURRENCY_META[currency].symbol.trim()})
            </label>
            <input
              type="number"
              min="1"
              required
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              placeholder={rateType === 'monthly' ? '6000' : '65'}
              className="w-full px-3.5 py-2 text-sm font-mono tabular-nums bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">Timing Note</label>
            <input
              type="text"
              maxLength={40}
              value={contactHint}
              onChange={(e) => setContactHint(e.target.value)}
              placeholder="e.g. 8 AM daily"
              className="w-full px-3.5 py-2 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9]"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-5 flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setShowNew(false)}
              className="px-4 py-2 text-sm font-medium text-[#475569] dark:text-[#CBD5E1] hover:bg-[#F1F5F3] dark:hover:bg-[#18202C] rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg disabled:opacity-60"
            >
              {saving ? 'Adding...' : 'Save Staff Member'}
            </button>
          </div>
        </form>
      )}

      {staff.length === 0 ? (
        <div className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-12 text-center text-sm text-[#64748B] dark:text-[#94A3B8]">
          No domestic help or daily vendors added yet. Track maids, cooks, drivers, milkmen, and newspaper deliveries here.
        </div>
      ) : (
        <div className="space-y-6">
          {staff.map((member) => {
            const sheet = musterByStaff[member.id];
            const days = sheet?.days || {};
            const calc = calculateMusterDue(member, days, monthKey);
            return (
              <section
                key={member.id}
                className="bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl fintech-card p-6 space-y-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-semibold font-display text-[#0F172A] dark:text-[#F1F5F9]">
                      {member.name}
                    </h2>
                    <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
                      {member.role} · {formatMoney(member.rate, currency)}/{member.rateType === 'monthly' ? 'month' : 'day'}
                      {member.contactHint ? ` · ${member.contactHint}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-4">
                    <div className="text-right">
                      <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                        {sheet?.paid ? 'Settled' : 'Estimated due'}
                      </p>
                      <p className="text-lg font-semibold font-mono tabular-nums text-[#0F172A] dark:text-[#F1F5F9]">
                        {formatMoney(sheet?.paid ? sheet.paidAmount : calc.dueAmount, currency)}
                      </p>
                    </div>
                    {sheet?.paid ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#16A34A] dark:text-[#4ADE80]">
                        <Check className="w-4 h-4" />
                        Paid
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onPayStaffAndLog(member, calc.dueAmount, days)}
                        className="px-4 py-2 text-xs font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg whitespace-nowrap"
                      >
                        Mark Paid & Log
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteStaff(member.id)}
                      aria-label={`Remove ${member.name}`}
                      className="p-1.5 rounded-md text-[#64748B] hover:text-[#DC2626] hover:bg-[#F1F5F3] dark:hover:bg-[#18202C]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Attendance summary strip */}
                <p className="text-xs font-mono tabular-nums text-[#475569] dark:text-[#CBD5E1]">
                  Present: {calc.present} · Absent: {calc.absent} · Half-day: {calc.half} · Extra: {calc.extra}
                </p>

                {/* 31-day attendance muster grid */}
                <div className="grid grid-cols-7 sm:grid-cols-11 lg:grid-cols-16 gap-1.5">
                  {dayNumbers.map((d) => {
                    const code = days[String(d)];
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => handleToggleDay(member, d)}
                        title={`Day ${d}: ${code || 'Unmarked'} (click to toggle)`}
                        className={`h-10 rounded-md border text-xs font-mono tabular-nums flex flex-col items-center justify-center transition-colors ${
                          code
                            ? `${CODE_STYLES[code]} border-transparent font-semibold`
                            : 'bg-[#F8FAF8] dark:bg-[#0B0F14] border-[#E4EBE7] dark:border-[#232D3B] text-[#64748B] dark:text-[#94A3B8] hover:border-[#0F766E]'
                        }`}
                      >
                        <span className="leading-none text-[10px] opacity-80">{d}</span>
                        <span className="leading-none mt-0.5 text-[11px]">{code || '·'}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};

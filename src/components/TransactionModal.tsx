import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, X } from 'lucide-react';
import {
  CURRENCY_META,
  CurrencyCode,
  EXPENSE_CATEGORIES,
  getTodayStr,
  HouseholdMember,
  INCOME_CATEGORIES,
  parseVoiceExpense,
  PAYMENT_MODES,
  PaymentMode,
  QUICK_CATEGORY_CHIPS,
  TransactionItem,
  TransactionType,
} from '../types';

interface TransactionModalProps {
  open: boolean;
  onClose: () => void;
  onSave: (data: {
    type: TransactionType;
    amount: number;
    category: string;
    note: string;
    paymentMode: PaymentMode;
    date: string;
    memberId: string;
    memberName: string;
    receiptRef?: string;
  }) => Promise<void>;
  currency: CurrencyCode;
  members: HouseholdMember[];
  currentUserId: string;
  currentUserName: string;
  customCategories?: string[];
  editing?: TransactionItem | null;
  autoStartVoice?: boolean;
}

interface SpeechRecognitionEventLike {
  results: {
    0: {
      0: {
        transcript: string;
      };
    };
  };
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

export const TransactionModal: React.FC<TransactionModalProps> = ({
  open,
  onClose,
  onSave,
  currency,
  members,
  currentUserId,
  currentUserName,
  customCategories = [],
  editing,
  autoStartVoice = false,
}) => {
  const [type, setType] = useState<TransactionType>('expense');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('Groceries');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('UPI');
  const [date, setDate] = useState(getTodayStr());
  const [memberId, setMemberId] = useState(currentUserId);
  const [note, setNote] = useState('');
  const [receiptRef, setReceiptRef] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<string | null>(null);

  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceStartedRef = useRef(false);

  const expenseCats = Array.from(new Set([...EXPENSE_CATEGORIES, ...customCategories]));
  const categories = type === 'income' ? INCOME_CATEGORIES : expenseCats;

  useEffect(() => {
    if (!open) {
      recRef.current?.stop();
      setListening(false);
      voiceStartedRef.current = false;
      return;
    }
    setError(null);
    setVoiceStatus(null);
    if (editing) {
      setType(editing.type);
      setAmount(String(editing.amount));
      setCategory(editing.category);
      setPaymentMode(editing.paymentMode);
      setDate(editing.date);
      setMemberId(editing.memberId);
      setNote(editing.note);
      setReceiptRef(editing.receiptRef || '');
    } else {
      setType('expense');
      setAmount('');
      setCategory('Groceries');
      setPaymentMode('UPI');
      setDate(getTodayStr());
      setMemberId(currentUserId);
      setNote('');
      setReceiptRef('');
    }
  }, [open, editing, currentUserId]);

  const stopVoice = () => {
    recRef.current?.stop();
    setListening(false);
  };

  const startVoice = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SR) {
      setVoiceStatus('Voice entry is not supported in this browser. Type your entry instead.');
      return;
    }
    try {
      const rec = new SR();
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      recRef.current = rec;
      setListening(true);
      setVoiceStatus('Listening... say e.g. "450 groceries UPI" or "Doodh 60 cash"');

      rec.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript || '';
        const parsed = parseVoiceExpense(transcript);
        setType(parsed.type);
        if (parsed.amount !== null) setAmount(String(parsed.amount));
        setCategory(parsed.category);
        setPaymentMode(parsed.paymentMode);
        setNote(parsed.note);
        setVoiceStatus(`Heard: "${transcript}"`);
        setListening(false);
      };
      rec.onerror = () => {
        setVoiceStatus('Could not hear clearly. Please try again or type below.');
        setListening(false);
      };
      rec.onend = () => {
        setListening(false);
      };
      rec.start();
    } catch {
      setVoiceStatus('Microphone access denied. Check browser permissions.');
      setListening(false);
    }
  };

  useEffect(() => {
    if (open && autoStartVoice && !editing && !voiceStartedRef.current) {
      voiceStartedRef.current = true;
      const t = setTimeout(startVoice, 180);
      return () => clearTimeout(t);
    }
  }, [open, autoStartVoice, editing]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      setError('Enter a valid amount greater than 0.');
      return;
    }
    const chosenMember = members.find((m) => m.uid === memberId);
    setSaving(true);
    setError(null);
    try {
      await onSave({
        type,
        amount: num,
        category: categories.includes(category) ? category : categories[0],
        note,
        paymentMode,
        date,
        memberId: memberId || currentUserId,
        memberName: chosenMember?.displayName || currentUserName,
        receiptRef,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save entry.');
    } finally {
      setSaving(false);
    }
  };

  const currencySymbol = CURRENCY_META[currency].symbol.trim();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[3px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tx-modal-title"
    >
      <div className="w-full max-w-lg bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl p-6 max-h-[92vh] overflow-y-auto fintech-card">
        <div className="flex items-center justify-between gap-4 mb-5">
          <h2 id="tx-modal-title" className="text-lg font-bold font-display text-[#0F172A] dark:text-[#F1F5F9]">
            {editing ? 'Edit Entry' : 'Add Expense or Income'}
          </h2>
          <div className="flex items-center gap-2">
            {!editing && (
              <button
                type="button"
                onClick={listening ? stopVoice : startVoice}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-xl border transition-colors whitespace-nowrap shrink-0 ${
                  listening
                    ? 'bg-[#DC2626] border-[#DC2626] text-white'
                    : 'bg-[#F8FAF8] dark:bg-[#18202C] border-[#E4EBE7] dark:border-[#232D3B] text-[#0F172A] dark:text-[#F1F5F9] hover:border-[#0F766E]'
                }`}
              >
                {listening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                {listening ? 'Stop' : 'Voice'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-1.5 rounded-xl text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9] hover:bg-[#F1F5F3] dark:hover:bg-[#18202C] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {voiceStatus && (
          <p className="mb-4 text-xs text-[#0F766E] dark:text-[#5EEAD4] bg-[#E6F4F2] dark:bg-[#14B8A6]/15 px-3.5 py-2.5 rounded-xl">
            {voiceStatus}
          </p>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Segmented type switcher */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#F1F5F3] dark:bg-[#18202C] rounded-xl">
            <button
              type="button"
              onClick={() => {
                setType('expense');
                if (INCOME_CATEGORIES.includes(category)) setCategory('Groceries');
              }}
              className={`py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
                type === 'expense'
                  ? 'bg-white dark:bg-[#121821] text-[#0F172A] dark:text-[#F1F5F9] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]'
              }`}
            >
              Expense
            </button>
            <button
              type="button"
              onClick={() => {
                setType('income');
                if (!INCOME_CATEGORIES.includes(category)) setCategory('Salary');
              }}
              className={`py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
                type === 'income'
                  ? 'bg-white dark:bg-[#121821] text-[#0F766E] dark:text-[#5EEAD4] shadow-xs'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]'
              }`}
            >
              Income
            </button>
          </div>

          {/* Prominent INR Amount input */}
          <div className="grid sm:grid-cols-5 gap-4">
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
                Amount ({currency})
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-lg font-semibold text-[#0F766E] dark:text-[#5EEAD4]">
                  {currencySymbol}
                </span>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0"
                  className="w-full pl-9 pr-4 py-3 text-xl font-bold font-mono tabular-nums bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-xl text-[#0F172A] dark:text-[#F1F5F9]"
                />
              </div>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
                Date
              </label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3.5 py-3 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-xl text-[#0F172A] dark:text-[#F1F5F9]"
              />
            </div>
          </div>

          {/* One-Tap Category Chips (Expenses) */}
          {type === 'expense' && (
            <div>
              <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-2">
                Quick Category
              </label>
              <div className="flex flex-wrap gap-2">
                {QUICK_CATEGORY_CHIPS.map((chip) => {
                  const active = category === chip.category;
                  return (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => setCategory(chip.category)}
                      className={`px-3.5 py-1.5 text-xs font-semibold rounded-full border transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#0F766E] border-[#0F766E] text-white dark:bg-[#14B8A6] dark:border-[#14B8A6] dark:text-[#042F2E]'
                          : 'bg-[#F8FAF8] dark:bg-[#18202C] border-[#E4EBE7] dark:border-[#232D3B] text-[#475569] dark:text-[#CBD5E1] hover:border-[#0F766E]'
                      }`}
                    >
                      {chip.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
                All Categories
              </label>
              <select
                value={categories.includes(category) ? category : categories[0]}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-xl text-[#0F172A] dark:text-[#F1F5F9]"
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
                Payment Mode
              </label>
              <select
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value as PaymentMode)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-xl text-[#0F172A] dark:text-[#F1F5F9]"
              >
                {PAYMENT_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
                Family Member
              </label>
              <select
                value={memberId}
                onChange={(e) => setMemberId(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-xl text-[#0F172A] dark:text-[#F1F5F9]"
              >
                {(members.length > 0 ? members : [{ uid: currentUserId, displayName: currentUserName, role: 'owner' as const }]).map((m) => (
                  <option key={m.uid} value={m.uid}>
                    {m.displayName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
                Receipt Ref (optional)
              </label>
              <input
                type="text"
                maxLength={120}
                value={receiptRef}
                onChange={(e) => setReceiptRef(e.target.value)}
                placeholder="Bill # or UPI Ref"
                className="w-full px-3.5 py-2.5 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-xl text-[#0F172A] dark:text-[#F1F5F9]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
              Note / Description
            </label>
            <input
              type="text"
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Amul milk, Electricity bill, Metro recharge"
              className="w-full px-3.5 py-2.5 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-xl text-[#0F172A] dark:text-[#F1F5F9]"
            />
          </div>

          {error && <p className="text-xs text-[#DC2626] dark:text-[#F87171]">{error}</p>}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 text-sm font-medium text-[#475569] dark:text-[#CBD5E1] hover:bg-[#F1F5F3] dark:hover:bg-[#18202C] rounded-xl transition-colors whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-6 py-2.5 text-sm font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-xl transition-colors whitespace-nowrap disabled:opacity-60"
            >
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Save Entry'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

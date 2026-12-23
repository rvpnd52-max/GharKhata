import React, { useEffect, useRef, useState } from 'react';
import { Camera, ClipboardPaste, ListChecks, Loader2, Lock, Mic, MicOff, Users, X } from 'lucide-react';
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
  TransactionVisibility,
} from '../types';
import { getAuthHeaders } from '../firebase';
import { parseSmsOrUpiText } from '../utils/smsParser';
import { apiUrl } from '../utils/api';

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
    visibility: TransactionVisibility;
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

interface ExpenseDecisionResponse {
  model: string;
  entryType: {
    value: 'expense' | 'income';
    confidence: number;
    probabilities: { expense: number; income: number };
  };
  category: {
    selected: string;
    confidence: number;
    topOptions: Array<{ category: string; key: string; probability: number }>;
  };
  isEssential: {
    probability: number;
    confidence: number;
    label: 'essential' | 'discretionary' | 'uncertain';
  };
  reviewPriority: {
    score: number;
    normalized: number;
    maxScore: number;
    confidence: number;
    topLevelIndex: number;
    topLevelLabel: string;
    probabilities: Record<string, number>;
  };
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
  const [visibility, setVisibility] = useState<TransactionVisibility>('shared');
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
  const [scanning, setScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState<string | null>(null);
  const [smsOpen, setSmsOpen] = useState(false);
  const [smsText, setSmsText] = useState('');
  const [deciding, setDeciding] = useState(false);
  const [decisionResult, setDecisionResult] = useState<ExpenseDecisionResponse | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);

  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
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
    setScanStatus(null);
    setSmsOpen(false);
    setSmsText('');
    setDecisionResult(null);
    setDecisionError(null);
    if (editing) {
      setType(editing.type);
      setVisibility(editing.visibility === 'private' ? 'private' : 'shared');
      setAmount(String(editing.amount));
      setCategory(editing.category);
      setPaymentMode(editing.paymentMode);
      setDate(editing.date);
      setMemberId(editing.memberId);
      setNote(editing.note);
      setReceiptRef(editing.receiptRef || '');
    } else {
      setType('expense');
      setVisibility('shared');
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

  const handleReceiptSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setScanStatus('Please upload a JPG, PNG, or WebP receipt photo.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setScanStatus('Image is too large. Please choose a photo under 4 MB.');
      return;
    }

    setScanning(true);
    setScanStatus('Scanning receipt with AI...');
    setError(null);

    try {
      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = typeof reader.result === 'string' ? reader.result : '';
          const commaIdx = result.indexOf(',');
          resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
        };
        reader.onerror = () => reject(new Error('Could not read file.'));
        reader.readAsDataURL(file);
      });

      const res = await fetch(apiUrl('/api/ai/scan-receipt'), {
        method: 'POST',
        headers: await getAuthHeaders(),
        body: JSON.stringify({ mimeType: file.type, data: base64Data }),
      });
      const data = await res.json();
      if (!res.ok) {
        setScanStatus(data?.error || 'Could not scan receipt.');
        return;
      }

      setType('expense');
      if (typeof data.amount === 'number' && data.amount > 0) setAmount(String(data.amount));
      if (typeof data.category === 'string' && expenseCats.includes(data.category)) {
        setCategory(data.category);
      }
      if (typeof data.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.date)) {
        setDate(data.date);
      }
      if (typeof data.paymentMode === 'string' && PAYMENT_MODES.includes(data.paymentMode as PaymentMode)) {
        setPaymentMode(data.paymentMode as PaymentMode);
      }
      if (typeof data.receiptRef === 'string') setReceiptRef(data.receiptRef);
      if (typeof data.note === 'string' && data.note.trim()) setNote(data.note.trim());

      setScanStatus(
        data.merchant
          ? `Receipt scanned from ${data.merchant}. Review and save below.`
          : 'Receipt details extracted. Review and save below.'
      );
    } catch {
      setScanStatus('Could not reach receipt scanner. Please try again or enter manually.');
    } finally {
      setScanning(false);
    }
  };

  const applyParsedSms = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setScanStatus('Paste an SMS or UPI payment message first.');
      return;
    }
    const parsed = parseSmsOrUpiText(trimmed);
    setType(parsed.type);
    if (parsed.amount !== null) setAmount(String(parsed.amount));
    const pool = parsed.type === 'income' ? INCOME_CATEGORIES : expenseCats;
    setCategory(pool.includes(parsed.category) ? parsed.category : pool[0]);
    setPaymentMode(parsed.paymentMode);
    if (parsed.date) setDate(parsed.date);
    if (parsed.receiptRef) setReceiptRef(parsed.receiptRef);
    setNote(parsed.note);
    setSmsOpen(false);
    setSmsText('');
    setScanStatus(
      parsed.amount !== null
        ? `Filled from SMS/UPI message${parsed.merchant ? ` (${parsed.merchant})` : ''}. Review and save below.`
        : 'Could not spot an amount in that message — please enter the amount and review below.'
    );
  };

  const handlePasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setSmsText(text);
        applyParsedSms(text);
      } else {
        setScanStatus('Clipboard is empty. Paste your SMS or UPI text in the box.');
      }
    } catch {
      setScanStatus('Clipboard access blocked. Long-press or Ctrl+V inside the box.');
    }
  };

  const handleSortAndCheck = async () => {
    const trimmedNote = note.trim();
    if (!trimmedNote) {
      setDecisionError('Enter a note first (e.g. "Amul milk and bread" or "Monthly electricity bill").');
      return;
    }
    setDeciding(true);
    setDecisionError(null);
    setDecisionResult(null);
    try {
      const numericAmount = Number(amount);
      const res = await fetch(apiUrl('/api/ai/decide-expense'), {
        method: 'POST',
        headers: await getAuthHeaders(),
        body: JSON.stringify({
          note: trimmedNote,
          amount: Number.isFinite(numericAmount) && numericAmount > 0 ? numericAmount : null,
          currency,
          typeHint: type,
          customCategories,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDecisionError(data?.error || 'Could not evaluate this entry right now.');
        return;
      }
      const parsed = data as ExpenseDecisionResponse;
      setDecisionResult(parsed);

      if (parsed.entryType.confidence >= 0.55) {
        setType(parsed.entryType.value);
      }
      const targetPool = parsed.entryType.value === 'income' ? INCOME_CATEGORIES : expenseCats;
      if (parsed.category.confidence >= 0.55 && targetPool.includes(parsed.category.selected)) {
        setCategory(parsed.category.selected);
      }
    } catch {
      setDecisionError('Could not reach the sorting service. Please try again.');
    } finally {
      setDeciding(false);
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
        memberId: visibility === 'private' ? currentUserId : memberId || currentUserId,
        memberName:
          visibility === 'private'
            ? currentUserName
            : chosenMember?.displayName || currentUserName,
        receiptRef,
        visibility,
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/55 p-4 backdrop-blur-[3px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tx-modal-title"
    >
      <div className="w-full max-w-lg bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-2xl p-6 max-h-[92vh] overflow-y-auto fintech-card">
        <div className="flex items-center justify-between gap-3 mb-5">
          <h2 id="tx-modal-title" className="text-lg font-bold font-display text-[#0F172A] dark:text-[#F1F5F9]">
            {editing ? 'Edit Entry' : 'Add Expense or Income'}
          </h2>
          <div className="flex items-center gap-1.5">
            {!editing && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={handleReceiptSelected}
                />
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-xl border bg-[#F8FAF8] dark:bg-[#18202C] border-[#E4EBE7] dark:border-[#232D3B] text-[#0F172A] dark:text-[#F1F5F9] hover:border-[#0F766E] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  {scanning ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0F766E]" /> : <Camera className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#5EEAD4]" />}
                  <span>Scan</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSmsOpen((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-xl border transition-colors whitespace-nowrap shrink-0 ${
                    smsOpen
                      ? 'bg-[#0F766E] border-[#0F766E] text-white dark:bg-[#14B8A6] dark:border-[#14B8A6] dark:text-[#042F2E]'
                      : 'bg-[#F8FAF8] dark:bg-[#18202C] border-[#E4EBE7] dark:border-[#232D3B] text-[#0F172A] dark:text-[#F1F5F9] hover:border-[#0F766E]'
                  }`}
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>SMS</span>
                </button>
                <button
                  type="button"
                  onClick={listening ? stopVoice : startVoice}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-xl border transition-colors whitespace-nowrap shrink-0 ${
                    listening
                      ? 'bg-[#DC2626] border-[#DC2626] text-white'
                      : 'bg-[#F8FAF8] dark:bg-[#18202C] border-[#E4EBE7] dark:border-[#232D3B] text-[#0F172A] dark:text-[#F1F5F9] hover:border-[#0F766E]'
                  }`}
                >
                  {listening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                  {listening ? 'Stop' : 'Voice'}
                </button>
              </>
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
          <p className="mb-3 text-xs text-[#0F766E] dark:text-[#5EEAD4] bg-[#E6F4F2] dark:bg-[#14B8A6]/15 px-3.5 py-2.5 rounded-xl">
            {voiceStatus}
          </p>
        )}

        {scanStatus && (
          <p className="mb-3 text-xs text-[#0F172A] dark:text-[#E2E8F0] bg-[#F1F5F3] dark:bg-[#18202C] border border-[#E4EBE7] dark:border-[#232D3B] px-3.5 py-2.5 rounded-xl">
            {scanStatus}
          </p>
        )}

        {smsOpen && !editing && (
          <div className="mb-4 p-3.5 rounded-xl bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                Paste Bank SMS or UPI Message
              </label>
              <button
                type="button"
                onClick={handlePasteFromClipboard}
                className="text-[11px] font-semibold text-[#0F766E] dark:text-[#5EEAD4] hover:underline"
              >
                Paste from clipboard
              </button>
            </div>
            <textarea
              rows={3}
              value={smsText}
              onChange={(e) => setSmsText(e.target.value)}
              placeholder="e.g. Sent Rs.480.00 from HDFC Bank A/c XX1234 to Swiggy on 18-12-26. UPI Ref 635124890123"
              className="w-full px-3 py-2 text-xs bg-white dark:bg-[#121821] border border-[#E4EBE7] dark:border-[#232D3B] rounded-lg text-[#0F172A] dark:text-[#F1F5F9] resize-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setSmsOpen(false);
                  setSmsText('');
                }}
                className="px-3 py-1.5 text-xs font-medium text-[#64748B] hover:text-[#0F172A] dark:hover:text-[#F1F5F9]"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => applyParsedSms(smsText)}
                className="px-3.5 py-1.5 text-xs font-semibold bg-[#0F766E] hover:bg-[#0D645E] dark:bg-[#14B8A6] dark:hover:bg-[#2DD4BF] text-white dark:text-[#042F2E] rounded-lg"
              >
                Auto-Fill Details
              </button>
            </div>
          </div>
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

          {/* Shared vs Private visibility toggle */}
          {editing ? (
            <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] text-xs text-[#475569] dark:text-[#CBD5E1]">
              {visibility === 'private' ? (
                <>
                  <Lock className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#5EEAD4]" />
                  <span>Private entry · visible only to your account</span>
                </>
              ) : (
                <>
                  <Users className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#5EEAD4]" />
                  <span>Shared family entry · visible to all household members</span>
                </>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setVisibility('shared')}
                className={`flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-xl border transition-colors ${
                  visibility === 'shared'
                    ? 'bg-[#E6F4F2] dark:bg-[#14B8A6]/15 border-[#0F766E] text-[#0F766E] dark:text-[#5EEAD4]'
                    : 'bg-[#F8FAF8] dark:bg-[#0B0F14] border-[#E4EBE7] dark:border-[#232D3B] text-[#64748B]'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                Shared Family
              </button>
              <button
                type="button"
                onClick={() => setVisibility('private')}
                className={`flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-xl border transition-colors ${
                  visibility === 'private'
                    ? 'bg-[#0F172A] border-[#0F172A] text-[#5EEAD4] dark:bg-[#1E293B] dark:border-[#14B8A6]'
                    : 'bg-[#F8FAF8] dark:bg-[#0B0F14] border-[#E4EBE7] dark:border-[#232D3B] text-[#64748B]'
                }`}
              >
                <Lock className="w-3.5 h-3.5" />
                Private (Only Me)
              </button>
            </div>
          )}

          {/* Prominent Amount input */}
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
                value={visibility === 'private' ? currentUserId : memberId}
                disabled={visibility === 'private'}
                onChange={(e) => setMemberId(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-xl text-[#0F172A] dark:text-[#F1F5F9] disabled:opacity-60"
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
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1]">
                Note / Description
              </label>
              <button
                type="button"
                disabled={deciding || !note.trim()}
                onClick={handleSortAndCheck}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-[#E4EBE7] dark:border-[#232D3B] bg-[#F8FAF8] dark:bg-[#18202C] text-[#0F766E] dark:text-[#5EEAD4] hover:border-[#0F766E] transition-colors disabled:opacity-50"
              >
                {deciding ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <ListChecks className="w-3 h-3" />
                )}
                <span>{deciding ? 'Checking...' : 'Sort & Check'}</span>
              </button>
            </div>
            <input
              type="text"
              maxLength={200}
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                if (decisionError) setDecisionError(null);
              }}
              placeholder="e.g. Amul milk, Electricity bill, Metro recharge"
              className="w-full px-3.5 py-2.5 text-sm bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] rounded-xl text-[#0F172A] dark:text-[#F1F5F9]"
            />
          </div>

          {decisionError && (
            <p
              role="alert"
              className="text-xs px-3.5 py-2.5 rounded-xl border border-[#DC2626]/30 bg-[#FEE2E2]/70 dark:bg-[#DC2626]/15 text-[#991B1B] dark:text-[#FCA5A5]"
            >
              {decisionError}
            </p>
          )}

          {decisionResult && (
            <div className="p-4 rounded-xl bg-[#F8FAF8] dark:bg-[#0B0F14] border border-[#E4EBE7] dark:border-[#232D3B] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
                  <ListChecks className="w-3.5 h-3.5 text-[#0F766E] dark:text-[#5EEAD4]" />
                  <span>Suggested Sort & Check</span>
                </div>
                <span className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                  {decisionResult.entryType.value === 'income' ? 'Income' : 'Expense'} ·{' '}
                  {Math.round(decisionResult.entryType.confidence * 100)}%
                </span>
              </div>

              {decisionResult.category.topOptions.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">
                    Top category matches (tap to apply)
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {decisionResult.category.topOptions.map((opt) => {
                      const active = category === opt.category;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => {
                            const nextType = decisionResult.entryType.value;
                            const pool = nextType === 'income' ? INCOME_CATEGORIES : expenseCats;
                            if (pool.includes(opt.category)) {
                              setType(nextType);
                              setCategory(opt.category);
                            }
                          }}
                          className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border transition-colors tabular-nums ${
                            active
                              ? 'bg-[#0F766E] border-[#0F766E] text-white dark:bg-[#14B8A6] dark:border-[#14B8A6] dark:text-[#042F2E]'
                              : 'bg-white dark:bg-[#121821] border-[#E4EBE7] dark:border-[#232D3B] text-[#0F172A] dark:text-[#F1F5F9] hover:border-[#0F766E]'
                          }`}
                        >
                          {opt.category} · {Math.round(opt.probability * 100)}%
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-3 pt-1">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-[#475569] dark:text-[#CBD5E1]">
                      Essential vs Discretionary
                    </span>
                    <span className="font-semibold text-[#0F172A] dark:text-[#F1F5F9] tabular-nums">
                      {Math.round(decisionResult.isEssential.probability * 100)}% essential
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-[#E4EBE7] dark:bg-[#232D3B] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#0F766E] dark:bg-[#14B8A6]"
                      style={{
                        width: `${Math.max(0, Math.min(100, Math.round(decisionResult.isEssential.probability * 100)))}%`,
                      }}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-[#475569] dark:text-[#CBD5E1]">
                      Review Priority
                    </span>
                    <span className="font-semibold text-[#0F172A] dark:text-[#F1F5F9] tabular-nums">
                      {decisionResult.reviewPriority.score.toFixed(2)} / {decisionResult.reviewPriority.maxScore}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-[#E4EBE7] dark:bg-[#232D3B] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#D97706] dark:bg-[#F59E0B]"
                      style={{
                        width: `${Math.max(0, Math.min(100, Math.round(decisionResult.reviewPriority.normalized * 100)))}%`,
                      }}
                    />
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                {decisionResult.reviewPriority.topLevelLabel}
              </p>
            </div>
          )}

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

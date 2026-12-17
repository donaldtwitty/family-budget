/**
 * state.js — Application state, localStorage persistence, and all
 * derived balance/ledger calculations for the dual-account register.
 */

/* eslint-disable no-unused-vars */

const STORAGE_KEY     = 'family-budget-v5';
const API_TOKEN_KEY   = 'family-budget-api-token';
const AI_PROXY_URL    = '/api/ai/proxy';

/** @type {object} Live application data */
let AppData = {};

/* ── API Token (server auth) ─────────────────────────────── */

function _getApiToken() {
  try { return localStorage.getItem(API_TOKEN_KEY) || ''; } catch { return ''; }
}

function _authHeaders(extra) {
  const token = _getApiToken();
  const h = { 'Content-Type': 'application/json', ...extra };
  if (token) h['Authorization'] = `Bearer ${token}`;
  return h;
}

/* ── Load / Save ─────────────────────────────────────────── */

/** A brand-new budget with placeholder names and zero amounts. */
function defaultAppData() {
  return migrateAppData({
    accounts: DEFAULT_ACCOUNTS.map((a) => ({ ...a })),
    bills:    DEFAULT_BILLS.map((b)    => ({ ...b })),
    income:   DEFAULT_INCOME.map((i)   => ({ ...i })),
    goals:    DEFAULT_GOALS.map((g)    => ({ ...g })),
    debts:    DEFAULT_DEBTS.map((d)    => ({ ...d })),
    ledger:   [],
  });
}

/** Loads this device's copy. The server's changes arrive through syncNow() in sync.js. */
function loadAppData() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    AppData = stored ? migrateAppData(JSON.parse(stored)) : defaultAppData();
  } catch (err) {
    console.warn('localStorage load failed, using defaults:', err);
    AppData = defaultAppData();
  }
  _loadBase();
}

/** Returns a copy of any older AppData shape, upgraded to the current schema. */
function migrateAppData(old) {
  const list     = (v) => (Array.isArray(v) ? v : []);
  const accounts = (Array.isArray(old.accounts) && old.accounts.length ? old.accounts : DEFAULT_ACCOUNTS)
    .map((a) => ({ ...a, openingBalance: a.openingBalance ?? 0 }));
  const accountId = (x) => x.accountId || accounts[0].id;
  return {
    ...old,
    accounts,
    bills:  list(old.bills).map((b) => ({
      ...b, accountId: accountId(b), cat: b.cat || 'Other', day: parseInt(b.day, 10) || 1,
    })),
    income: list(old.income).map((i) => ({ ...i, accountId: accountId(i) })),
    ledger: list(old.ledger).map((e) => ({ ...e, accountId: accountId(e) })),
    goals:  list(old.goals),
    debts:  list(old.debts),
    budgets: old.budgets && typeof old.budgets === 'object' && !Array.isArray(old.budgets) ? old.budgets : {},
    customCategories:     list(old.customCategories),
    customBillCategories: list(old.customBillCategories),
    otherLabel: typeof old.otherLabel === 'string' ? old.otherLabel : '',
  };
}

let _saveTimer = null;

/** Saves to this device immediately, then shares with the server a moment later. */
function saveAppData() {
  try {
    _persistSync();
  } catch (err) {
    console.error('Save failed:', err);
    _flashSave('err');
  }
  clearTimeout(_saveTimer);
  _saveTimer = setTimeout(syncNow, 150);
}

/** @param {'ok'|'err'|'auth'|'locked'|'offline'} type */
function _flashSave(type) {
  const el = document.getElementById('savemsg');
  if (!el) return;
  const msgs = {
    ok:      '✓ Saved',
    err:     '⚠ Save failed',
    auth:    '⚠ Sync needs access code',
    locked:  '⚠ Server is locked: access code not set up',
    offline: 'Saved on this device, will sync later',
  };
  el.textContent = msgs[type];
  el.className   = `save-msg ${type === 'ok' ? 'ok' : 'err'}`;
  setTimeout(() => { el.textContent = ''; el.className = 'save-msg'; }, 3000);
}

/* ── Ledger Mutations ────────────────────────────────────── */

/**
 * Adds a transaction and returns the new entry's id.
 * @param {{ type: string, name: string, amount: number, date: string,
 *           category: string, accountId: string, billId?: string,
 *           incomeId?: string, note?: string }} entry
 */
function logTransaction(entry) {
  const id = uid();
  AppData.ledger.push({
    id,
    billId:   null,
    incomeId: null,
    note:     '',
    category: '',
    ...entry,
  });
  saveAppData();
  return id;
}

/** Logs a bill payment, and pays down the linked debt if there is one. @returns {string} entry id */
function recordBillPayment(bill, { amount, date, note = '' }) {
  const entry = {
    type: 'bill', name: bill.name, amount, date, category: bill.cat,
    accountId: bill.accountId, billId: bill.id, note,
  };
  const due = unpaidDues(bill)[0];
  // Remember which month this covers, unless it is clearly an older payment being back-filled
  if (due && _daysBetween(_parseISO(date), due.date) <= 20) entry.period = due.period;

  const debt = bill.debtId && AppData.debts.find((d) => d.id === bill.debtId);
  if (debt) {
    const interest  = debt.rate > 0 ? debt.balance * (debt.rate / 100) / 12 : 0;
    const principal = Math.min(debt.balance, Math.max(0, amount - interest));
    entry.debtId    = debt.id;
    entry.debtDelta = principal;
    AppData.debts   = AppData.debts.map((d) => d.id === debt.id ? { ...d, balance: d.balance - principal } : d);
  }
  return logTransaction(entry);
}

/** Copy of a budget with one entry removed and its effect on a debt or goal reversed. */
function withoutTransaction(data, id) {
  const entry = data.ledger.find((e) => e.id === id);
  if (!entry) return data;
  const out = { ...data, ledger: data.ledger.filter((e) => e.id !== id) };
  if (entry.debtDelta) {
    out.debts = data.debts.map((d) => d.id === entry.debtId ? { ...d, balance: d.balance + entry.debtDelta } : d);
  }
  if (entry.goalId) {
    out.goals = data.goals.map((g) => g.id === entry.goalId ? { ...g, saved: Math.max(0, g.saved - entry.amount) } : g);
  }
  return out;
}

/** Removes an entry without asking (used by Undo). @param {string} id */
function undoTransaction(id) {
  AppData = withoutTransaction(AppData, id);
  saveAppData();
}

/** Removes a ledger entry after confirmation. @param {string} id */
function deleteTransaction(id) {
  if (!confirm('Delete this transaction? This cannot be undone.')) return;
  undoTransaction(id);
}

/* ── Bill Status ─────────────────────────────────────────── */

const UPCOMING_DAYS = 7; // show next month's bill this many days before it is due

function _parseISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Whole days from a to b. */
function _daysBetween(a, b) { return Math.round((b - a) / 86400000); }

/** A bill's due date `offset` months from the given date; day 31 falls on the last day of short months. */
function _dueIn(bill, from, offset) {
  const first = new Date(from.getFullYear(), from.getMonth() + offset, 1);
  const y = first.getFullYear(), m = first.getMonth();
  return {
    period: `${y}-${String(m + 1).padStart(2, '0')}`,
    date:   new Date(y, m, Math.min(Math.max(1, parseInt(bill.day, 10) || 1), new Date(y, m + 1, 0).getDate())),
  };
}

/**
 * Months ("YYYY-MM") this bill has been paid for. Payments made in the app record their
 * month; older and imported ones count toward the nearest due date.
 * @returns {Set<string>}
 */
function paidPeriods(bill) {
  const payments = AppData.ledger.filter((e) => e.type === 'bill' && e.billId === bill.id);
  const paid     = new Set(payments.filter((e) => e.period).map((e) => e.period));
  payments.filter((e) => !e.period).sort((a, b) => a.date.localeCompare(b.date)).forEach((e) => {
    const on   = _parseISO(e.date);
    const dues = [-1, 0, 1].map((offset) => _dueIn(bill, on, offset));
    let i = 0;
    dues.forEach((due, n) => {
      if (Math.abs(_daysBetween(on, due.date)) <= Math.abs(_daysBetween(on, dues[i].date))) i = n;
    });
    // That month is already covered and this came over a week later: it is the next month, paid early
    if (paid.has(dues[i].period) && i < 2 && _daysBetween(dues[i].date, on) > 7) i++;
    paid.add(dues[i].period);
  });
  return paid;
}

/**
 * Due dates still waiting to be paid, oldest first: last month's if it was missed,
 * this month's, and next month's once it is close.
 * @returns {Array<{ period: string, date: Date, status: 'overdue'|'pending' }>}
 */
function unpaidDues(bill, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const paid  = paidPeriods(bill);
  const last  = _dueIn(bill, today, -1), next = _dueIn(bill, today, 1);
  const dues  = [_dueIn(bill, today, 0)];
  // Only call last month missed if the bill was being tracked just before that
  if ([-2, -3, -4].some((offset) => paid.has(_dueIn(bill, today, offset).period))) dues.unshift(last);
  if (_daysBetween(today, next.date) <= UPCOMING_DAYS) dues.push(next);
  return dues
    .filter((due) => !paid.has(due.period))
    .map((due) => ({ ...due, status: due.date < today ? 'overdue' : 'pending' }));
}

/** @returns {'paid'|'pending'|'overdue'} */
function getBillStatus(bill) {
  return unpaidDues(bill)[0]?.status || 'paid';
}

/** Every unpaid bill with its next due date, soonest first. @param {string} [accountId] */
function unpaidBills(accountId) {
  return AppData.bills
    .filter((b) => !accountId || b.accountId === accountId)
    .map((bill) => ({ bill, due: unpaidDues(bill)[0] }))
    .filter(({ due }) => due)
    .sort((a, b) => a.due.date - b.due.date);
}

/** @param {string} accountId @returns {Array} */
function pendingBills(accountId) { return unpaidBills(accountId).map(({ bill }) => bill); }

/** Unpaid bills due today or within the next 3 days. */
function billsDueSoon() {
  const now   = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return AppData.bills.flatMap((bill) => unpaidDues(bill, now)
    .map((due) => ({ bill, due, daysLeft: _daysBetween(today, due.date) }))
    .filter(({ daysLeft }) => daysLeft >= 0 && daysLeft <= 3));
}

/* ── Balance Calculations ────────────────────────────────── */

/**
 * Running balance for an account.
 * Starts from the account's openingBalance, then applies all ledger entries.
 * @param {string} accountId
 * @returns {number}
 */
function realBalance(accountId) {
  const acc     = AppData.accounts.find((a) => a.id === accountId);
  const opening = (acc && acc.openingBalance) ? Number(acc.openingBalance) : 0;
  return opening + AppData.ledger
    .filter((e) => e.accountId === accountId)
    .reduce((sum, e) => sum + signedAmount(e), 0);
}

/** An entry's effect on its account: money in is positive, money out is negative. */
function signedAmount(e) {
  return e.type === 'income' || e.type === 'transfer-in' ? e.amount : -e.amount;
}

/**
 * Safe to Spend = realBalance minus bills that are due AND whose covering
 * paycheck has already been received.
 *
 * For accounts with multiple income sources (e.g. RBFCU paid on the 6th and
 * 21st), a PENDING bill is only deducted once the income source that covers it
 * has been logged this month.  Covering income = the income source whose
 * expected day is the largest day ≤ the bill's due day.
 * OVERDUE bills are always deducted regardless (they're already past due).
 *
 * @param {string} accountId
 * @returns {number}
 */
function safeToSpend(accountId) {
  const balance = realBalance(accountId);

  // Income sources for this account sorted by expected day ascending
  const accIncome = AppData.income
    .filter((i) => i.accountId === accountId)
    .sort((a, b) => (a.day || 0) - (b.day || 0));

  const deductions = AppData.bills
    .filter((b) => b.accountId === accountId)
    .reduce((sum, b) => sum + b.amount * unpaidDues(b).filter((due) => {
      if (due.status === 'overdue') return true; // past due — always deduct

      // Covering income = income source with the largest expected day ≤ bill's day
      const covering = [...accIncome].reverse().find((i) => (i.day || 0) <= b.day);
      if (!covering) return true; // no pay day comes first this month → deduct

      // PENDING bill: only deduct if the paycheck that covers it has arrived
      return incomeReceivedInMonth(covering.id, due.period).length > 0;
    }).length, 0);

  return balance - deductions;
}

/* ── Ledger Queries ──────────────────────────────────────── */

/**
 * All ledger entries sorted newest first.
 * @returns {Array}
 */
function getSortedLedger() {
  return [...AppData.ledger].sort(
    (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)
  );
}

/**
 * Ledger with running balance appended to each entry, per account.
 * Sorted oldest first for calculation, result reversed to newest first.
 * @returns {Array<object>} entries with .runningBalance[accountId]
 */
function getRunningBalances() {
  const sorted = [...AppData.ledger].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)
  );
  const running = {};
  AppData.accounts.forEach((acc) => { running[acc.id] = Number(acc.openingBalance) || 0; });

  const result = sorted.map((e) => {
    running[e.accountId] = (running[e.accountId] || 0) + signedAmount(e);
    return { ...e, runningBalance: { ...running } };
  });

  return result.reverse();
}

/** @returns {string} Current month prefix as "YYYY-MM" */
function _monthKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/* ── Month-parameterized ledger queries ──────────────────── */

/** @param {string} mk "YYYY-MM" @returns {Array} */
function spendingForMonth(mk) {
  return AppData.ledger
    .filter((e) => e.type === 'expense' && e.date.startsWith(mk))
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** @param {string} mk @returns {Array} */
function incomeForMonth(mk) {
  return AppData.ledger
    .filter((e) => e.type === 'income' && e.date.startsWith(mk))
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** @param {string} incomeId @param {string} mk @returns {Array} */
function incomeReceivedInMonth(incomeId, mk) {
  return AppData.ledger.filter(
    (e) => e.type === 'income' && e.incomeId === incomeId && e.date.startsWith(mk)
  );
}

/** @param {string} mk @returns {Array} */
function unlinkedIncomeForMonth(mk) {
  return AppData.ledger.filter(
    (e) => e.type === 'income' && !e.incomeId && e.date.startsWith(mk)
  ).sort((a, b) => b.date.localeCompare(a.date));
}

/** @param {string} mk @returns {Array<{ name: string, emoji: string, total: number }>} */
function spendingByCategoryForMonth(mk) {
  const map = {};
  spendingForMonth(mk).forEach((e) => {
    map[e.category] = (map[e.category] || 0) + e.amount;
  });
  return Object.entries(map)
    .map(([name, total]) => ({ name, emoji: spendEmoji(name), total }))
    .sort((a, b) => b.total - a.total);
}

/* ── Current-month convenience wrappers ──────────────────── */

/** @returns {Array} */
function thisMonthSpending() { return spendingForMonth(_monthKey()); }
/** @returns {Array} */
function thisMonthIncome()   { return incomeForMonth(_monthKey()); }
/** @param {string} incomeId @returns {Array} */
function incomeReceivedThisMonth(incomeId) { return incomeReceivedInMonth(incomeId, _monthKey()); }
/** @returns {Array} */
function unlinkedIncomeThisMonth() { return unlinkedIncomeForMonth(_monthKey()); }
/** @returns {Array<{ name: string, emoji: string, total: number }>} */
function spendingByCategory() { return spendingByCategoryForMonth(_monthKey()); }

/** @returns {number} */
function totalSaved() {
  return AppData.goals.reduce((s, g) => s + g.saved, 0);
}

/** @returns {number} */
function totalDebt() {
  return AppData.debts.reduce((s, d) => s + d.balance, 0);
}

/** Total assets minus total debt. @returns {number} */
function netWorth() {
  const assets = AppData.accounts.reduce((s, a) => s + realBalance(a.id), 0)
               + AppData.goals.reduce((s, g) => s + g.saved, 0);
  return assets - totalDebt();
}

/** Sum of income entries for a month. @param {string} [mk] @returns {number} */
function thisMonthIncomeTotal(mk) {
  const key = mk || _monthKey();
  return AppData.ledger.filter((e) => e.type === 'income' && e.date.startsWith(key)).reduce((s, e) => s + e.amount, 0);
}

/** Sum of all outgoing entries for a month. @param {string} [mk] @returns {number} */
function thisMonthOutgoingTotal(mk) {
  const key = mk || _monthKey();
  return AppData.ledger
    .filter((e) => e.type !== 'income' && e.type !== 'transfer-in' && e.date.startsWith(key))
    .reduce((s, e) => s + e.amount, 0);
}

/** Savings rate 0–100 for a month. @param {string} [mk] @returns {number} */
function savingsRate(mk) {
  const inc = thisMonthIncomeTotal(mk);
  if (inc <= 0) return 0;
  return clamp(((inc - thisMonthOutgoingTotal(mk)) / inc) * 100, 0, 100);
}

/** @returns {number} */
function billsDueSoonCount() { return billsDueSoon().length; }

/** Consecutive days (backwards from today/yesterday) with at least one expense. @returns {number} */
function spendingStreakDays() {
  const dates = new Set(AppData.ledger.filter((e) => e.type === 'expense').map((e) => e.date));
  const d = new Date(); d.setHours(0, 0, 0, 0);
  const iso = (dt) => `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
  if (!dates.has(iso(d))) d.setDate(d.getDate() - 1);
  let streak = 0;
  while (dates.has(iso(d))) { streak++; d.setDate(d.getDate() - 1); }
  return streak;
}

/**
 * Returns the display label for a category name.
 * "Other" can be renamed via AppData.otherLabel.
 * @param {string} name
 * @returns {string}
 */
function catDisplayName(name) {
  if (name === 'Other' && AppData.otherLabel) return AppData.otherLabel;
  return name;
}

/** Built-in + custom spending categories. @returns {Array} */
function allSpendingCategories() {
  const custom = (AppData.customCategories || []).map((c) => ({ ...c, custom: true }));
  return [...SPENDING_CATEGORIES, ...custom];
}

/** Built-in + custom bill categories. @returns {Array<string>} */
function allBillCategories() {
  return [...BILL_CATEGORIES, ...(AppData.customBillCategories || [])];
}

/** Income entries grouped by month, newest first. @returns {Array} */
function incomeByMonth() {
  const map = {};
  AppData.ledger.filter((e) => e.type === 'income').forEach((e) => {
    const mk = e.date.slice(0, 7);
    if (!map[mk]) map[mk] = [];
    map[mk].push(e);
  });
  return Object.keys(map).sort((a, b) => b.localeCompare(a)).map((mk) => ({
    month: mk, label: monthLabel(mk),
    entries: map[mk].sort((a, b) => b.date.localeCompare(a.date)),
  }));
}

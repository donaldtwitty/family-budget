/**
 * state.js — Application state, localStorage persistence, and all
 * derived balance/ledger calculations for the dual-account register.
 */

/* eslint-disable no-unused-vars */

const STORAGE_KEY     = 'family-budget-v5';         // + ":" + household id
const SESSION_KEY     = 'family-budget-session';    // this phone's sign-in
const ACCOUNT_KEY     = 'family-budget-account';    // who is signed in, kept for offline starts
const HOUSEHOLD_KEY   = 'family-budget-household';  // which household's ledger is open
const AI_PROXY_URL    = '/api/ai/proxy';

/** @type {object} Live application data */
let AppData = {};

/* ── Sign-in and household ───────────────────────────────── */

function _read(key) { try { return localStorage.getItem(key) || ''; } catch { return ''; } }

/** The session secret this phone signed in with, or ''. */
function sessionToken() { return _read(SESSION_KEY); }

/** The household whose ledger is open, or ''. */
function currentHouseholdId() { return _read(HOUSEHOLD_KEY); }

/** The signed-in person ({ id, name, email, ... }), as last seen online. */
function currentAccount() { try { return JSON.parse(_read(ACCOUNT_KEY)) || null; } catch { return null; } }

/** Where this phone keeps its copy of the open household's ledger. */
function ledgerKey() { return `${STORAGE_KEY}:${currentHouseholdId()}`; }

function _authHeaders(extra) {
  const token = sessionToken();
  const h = { 'Content-Type': 'application/json', ...extra };
  if (token) h['Authorization'] = `Bearer ${token}`;
  return h;
}

/* ── Load / Save ─────────────────────────────────────────── */

/** A brand-new ledger: one empty account and nothing scheduled. */
function defaultAppData() {
  return migrateAppData({ accounts: DEFAULT_ACCOUNTS.map((a) => ({ ...a })) });
}

/** Loads this device's copy. The server's changes arrive through syncNow() in sync.js. */
function loadAppData() {
  try {
    const stored = localStorage.getItem(ledgerKey());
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
    .map((a) => ({
      ...a,
      openingBalance: a.openingBalance ?? 0,
      type: a.type || (/sav/i.test(a.name || '') ? 'savings' : 'checking'),
    }));
  const accountId = (x) => x.accountId || accounts[0].id;
  const ledger = list(old.ledger).map((e) => ({ ...e, accountId: accountId(e) }));
  // Early versions started with made-up "Bill 1" style items at $0; drop any never filled in
  const filledIn = (x) => x.amount > 0;
  return {
    ...old,
    accounts,
    ledger,
    bills:  list(old.bills).filter(filledIn)
      .map((b) => upgradeScheduled({ ...b, accountId: accountId(b), cat: b.cat || 'Other' }, ledger, 'billId')),
    income: list(old.income).filter(filledIn)
      .map((i) => upgradeScheduled({ ...i, accountId: accountId(i) }, ledger, 'incomeId')),
    goals:  list(old.goals).filter((g) => !/^g[1-3]$/.test(g.id) || g.target > 0 || g.saved > 0),
    debts:  list(old.debts).filter((d) => !/^d[1-5]$/.test(d.id) || d.balance > 0 || d.payment > 0),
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

/** @param {'ok'|'err'|'auth'|'gone'|'offline'} type */
function _flashSave(type) {
  const el = document.getElementById('savemsg');
  if (!el) return;
  const msgs = {
    ok:      '✓ Saved',
    err:     '⚠ Save failed',
    auth:    '⚠ Please sign in again to sync',
    gone:    '⚠ You are no longer in this household',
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
  const me = currentAccount();
  AppData.ledger.push({
    id,
    billId:   null,
    incomeId: null,
    note:     '',
    category: '',
    // Who added it, so a shared household can see who did what
    ...(me ? { by: { id: me.id, name: me.name } } : {}),
    ...entry,
  });
  saveAppData();
  return id;
}

/** Copy of a budget with one entry removed and its effect on a debt or goal undone. */
function withoutTransaction(data, id) {
  const entry = data.ledger.find((e) => e.id === id);
  if (!entry) return data;
  const gone = (e) => e.id === id || (entry.transferId && e.transferId === entry.transferId);
  const out  = { ...data, ledger: data.ledger.filter((e) => !gone(e)) };
  if (entry.when) { // put a scheduled item back, unless it has since moved further on
    const key = entry.incomeId ? 'income' : 'bills', itemId = entry.incomeId || entry.billId;
    out[key] = data[key].map((i) => i.id === itemId && _same(i.when, nextWhen(i, entry.when)) ? { ...i, when: entry.when } : i);
  }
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

/** Removes an entry (both halves of a transfer). @returns {Function} puts it back */
function deleteTransaction(id) {
  const entry = AppData.ledger.find((e) => e.id === id);
  if (!entry) return () => {};
  const removed = AppData.ledger.filter((e) => e.id === id || (entry.transferId && e.transferId === entry.transferId));
  undoTransaction(id);
  return () => restoreTransaction(entry, removed);
}

/** The reverse of withoutTransaction, applied to the budget as it is now (it may have synced since). */
function restoreTransaction(entry, removed) {
  if (AppData.ledger.some((e) => e.id === entry.id)) return;
  AppData.ledger = [...AppData.ledger, ...removed];
  if (entry.when) { // recorded again, so its scheduled item moves on again
    const key = entry.incomeId ? 'income' : 'bills', itemId = entry.incomeId || entry.billId;
    AppData[key] = AppData[key].map((i) => i.id === itemId && _same(i.when, entry.when) ? { ...i, when: nextWhen(i, entry.when) } : i);
  }
  if (entry.debtDelta) {
    AppData.debts = AppData.debts.map((d) => d.id === entry.debtId ? { ...d, balance: d.balance - entry.debtDelta } : d);
  }
  if (entry.goalId) {
    AppData.goals = AppData.goals.map((g) => g.id === entry.goalId ? { ...g, saved: g.saved + entry.amount } : g);
  }
  saveAppData();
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
  return ['income', 'transfer-in', 'adjust-in'].includes(e.type) ? e.amount : -e.amount;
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

/** Sum of income entries for a month. @param {string} [mk] @returns {number} */
function thisMonthIncomeTotal(mk) {
  const key = mk || _monthKey();
  return AppData.ledger.filter((e) => e.type === 'income' && e.date.startsWith(key)).reduce((s, e) => s + e.amount, 0);
}

/** Sum of all outgoing entries for a month. @param {string} [mk] @returns {number} */
function thisMonthOutgoingTotal(mk) {
  const key = mk || _monthKey();
  return AppData.ledger
    .filter((e) => ['bill', 'expense', 'goal'].includes(e.type) && e.date.startsWith(key))
    .reduce((s, e) => s + e.amount, 0);
}

/** Savings rate 0–100 for a month. @param {string} [mk] @returns {number} */
function savingsRate(mk) {
  const inc = thisMonthIncomeTotal(mk);
  if (inc <= 0) return 0;
  return clamp(((inc - thisMonthOutgoingTotal(mk)) / inc) * 100, 0, 100);
}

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
  return SPENDING_CATEGORIES.find((c) => c.name === name)?.label || name;
}

/**
 * Every category money can go out under: bills first, then everyday spending,
 * then the household's own. Each has a group: 'bills', 'everyday' or 'custom'.
 * @returns {Array<{name: string, emoji: string, group: string}>}
 */
function allSpendingCategories() {
  const custom = [
    ...(AppData.customCategories || []).map((c) => ({ ...c, custom: true })),
    ...(AppData.customBillCategories || []).map((name) => ({ name, emoji: '🧾', custom: true })),
  ].map((c) => ({ ...c, group: 'custom' }));
  return [
    ...BILL_SPEND_CATEGORIES.map((c) => ({ ...c, group: 'bills' })),
    ...SPENDING_CATEGORIES.map((c) => ({ ...c, group: 'everyday' })),
    ...custom,
  ];
}

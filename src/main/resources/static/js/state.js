/**
 * state.js — Application state, localStorage persistence, and all
 * derived balance/ledger calculations for the dual-account register.
 */

/* eslint-disable no-unused-vars */

const STORAGE_KEY = 'family-budget-v5';

/** @type {object} Live application data */
let AppData = {};

/* ── Load / Save ─────────────────────────────────────────── */

/**
 * Loads AppData from the server (source of truth for cross-device sync),
 * falling back to localStorage if the server is unreachable, then defaults.
 * Returns a Promise so the caller can await before first render.
 */
async function loadAppData() {
  // Server is authoritative — always fetch so all devices stay in sync
  try {
    const res = await fetch('/api/data');
    if (res.status === 200) {
      const json = await res.text();
      if (json && json.trim().length > 0) {
        AppData = JSON.parse(json);
        _migrate();
        _applyAutopay();
        localStorage.setItem(STORAGE_KEY, json);
        return;
      }
    }
  } catch (err) {
    console.warn('Server fetch failed, falling back to localStorage:', err);
  }

  // Server unavailable or empty — use localStorage as offline fallback
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      AppData = JSON.parse(stored);
      _migrate();
      _applyAutopay();
      return;
    }
  } catch (err) {
    console.warn('localStorage load failed, using defaults:', err);
  }

  AppData = {
    accounts: DEFAULT_ACCOUNTS.map((a) => ({ ...a })),
    bills:    DEFAULT_BILLS.map((b)    => ({ ...b })),
    income:   DEFAULT_INCOME.map((i)   => ({ ...i })),
    goals:    DEFAULT_GOALS.map((g)    => ({ ...g })),
    debts:    DEFAULT_DEBTS.map((d)    => ({ ...d })),
    ledger:   [],
  };
}

/**
 * Auto-logs ledger entries for bills marked as autopay that are overdue
 * this cycle. Runs on every load; safe to call multiple times because
 * getBillStatus() checks for existing ledger entries before we create one.
 * @private
 */
function _applyAutopay() {
  const today = new Date();
  let changed = false;

  AppData.bills
    .filter((b) => b.auto && getBillStatus(b) === 'overdue')
    .forEach((b) => {
      const cycleStart = getCycleStart(b.day, today);
      const dateISO    = cycleStart.toISOString().slice(0, 10);
      AppData.ledger.push({
        id:        uid(),
        type:      'bill',
        name:      b.name,
        amount:    b.amount,
        date:      dateISO,
        category:  b.cat || 'Other',
        accountId: b.accountId,
        billId:    b.id,
        incomeId:  null,
        note:      'autopay',
      });

      // Reduce linked debt balance by the principal portion
      if (b.debtId) {
        AppData.debts = AppData.debts.map((d) => {
          if (d.id !== b.debtId) return d;
          const monthlyInterest = d.rate > 0 ? d.balance * (d.rate / 100) / 12 : 0;
          const principal       = Math.max(0, b.amount - monthlyInterest);
          return { ...d, balance: Math.max(0, d.balance - principal) };
        });
      }
      changed = true;
    });

  if (changed) saveAppData();
}

/**
 * Migrates older AppData shapes to the current schema.
 * @private
 */
function _migrate() {
  // Add accounts array if missing (upgrade from pre-dual-account)
  if (!Array.isArray(AppData.accounts)) {
    AppData.accounts = DEFAULT_ACCOUNTS.map((a) => ({ ...a }));
  }
  // Ensure all accounts have an openingBalance field (upgrade from pre-opening-balance)
  AppData.accounts = AppData.accounts.map((a) => ({
    ...a,
    openingBalance: a.openingBalance ?? 0,
  }));
  // Convert old paid:{} to empty ledger (data loss is unavoidable for old paid flags,
  // but all financial amounts are preserved)
  if (!Array.isArray(AppData.ledger)) {
    AppData.ledger = [];
  }
  // Ensure all bills have required fields
  AppData.bills = (AppData.bills || []).map((b) => ({
    ...b,
    accountId: b.accountId || AppData.accounts[0].id,
    cat:       b.cat  || 'Other',
    day:       parseInt(b.day, 10) || 1,
  }));
  // Ensure all income sources have an accountId
  AppData.income = (AppData.income || []).map((i) => ({
    ...i,
    accountId: i.accountId || AppData.accounts[0].id,
  }));
  // Ensure all ledger entries have accountId
  AppData.ledger = AppData.ledger.map((e) => ({
    ...e,
    accountId: e.accountId || AppData.accounts[0].id,
  }));
  if (!Array.isArray(AppData.goals))  AppData.goals  = [];
  if (!Array.isArray(AppData.debts))  AppData.debts  = [];
  if (!Array.isArray(AppData.income)) AppData.income = [];
  if (typeof AppData.budgets !== 'object' || Array.isArray(AppData.budgets)) AppData.budgets = {};
  if (!Array.isArray(AppData.customCategories))     AppData.customCategories     = [];
  if (!Array.isArray(AppData.customBillCategories)) AppData.customBillCategories = [];
}

let _saveTimer = null;

/**
 * Persists AppData to localStorage and syncs to server. Debounced 150ms.
 */
function saveAppData() {
  clearTimeout(_saveTimer);
  _saveTimer = setTimeout(() => {
    const json = JSON.stringify(AppData);
    try {
      localStorage.setItem(STORAGE_KEY, json);
      _flashSave('ok');
    } catch (err) {
      console.error('Save failed:', err);
      _flashSave('err');
    }
    fetch('/api/data', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: json,
    }).catch((err) => console.warn('Server sync failed:', err));
  }, 150);
}

/** @param {'ok'|'err'} type */
function _flashSave(type) {
  const el = document.getElementById('savemsg');
  if (!el) return;
  el.textContent = type === 'ok' ? '✓ Saved' : '⚠ Save failed';
  el.className   = `save-msg ${type}`;
  setTimeout(() => { el.textContent = ''; el.className = 'save-msg'; }, 1800);
}

/* ── Ledger Mutations ────────────────────────────────────── */

/**
 * Adds a transaction to the ledger and saves.
 * @param {{ type: string, name: string, amount: number, date: string,
 *           category: string, accountId: string, billId?: string,
 *           incomeId?: string, note?: string }} entry
 */
/** @returns {string} the new entry's id */
function logTransaction(entry) {
  const newEntry = { id: uid(), billId: null, incomeId: null, note: '', category: '', ...entry };
  AppData.ledger.push(newEntry);
  saveAppData();
  return newEntry.id;
}

/**
 * Removes a ledger entry by id.
 * @param {string} id
 */
function deleteTransaction(id) {
  AppData.ledger = AppData.ledger.filter((e) => e.id !== id);
  saveAppData();
}

/* ── Bill Status ─────────────────────────────────────────── */

/**
 * Determines the current status of a bill.
 * @param {{ id: string, day: number }} bill
 * @returns {'paid'|'pending'|'overdue'}
 */
function getBillStatus(bill) {
  const day = parseInt(bill.day, 10);
  if (!day || day < 1 || day > 31) return 'pending';
  const now = new Date();
  const cycleStart = getCycleStart(day, now);
  const cycleStartISO = cycleStart.toISOString().slice(0, 10);
  const paid = AppData.ledger.some(
    (e) => e.type === 'bill' && e.billId === bill.id && e.date >= cycleStartISO
  );
  if (paid) return 'paid';
  if (now.getDate() >= bill.day) return 'overdue';
  return 'pending';
}

/**
 * Returns all bills that are pending or overdue for a given account.
 * @param {string} accountId
 * @returns {Array}
 */
function pendingBills(accountId) {
  return AppData.bills
    .filter((b) => b.accountId === accountId)
    .filter((b) => {
      const status = getBillStatus(b);
      return status === 'pending' || status === 'overdue';
    })
    .sort((a, b) => a.day - b.day);
}

/* ── Balance Calculations ────────────────────────────────── */

/**
 * Running balance for an account, starting from the account's opening balance.
 * Income and transfer-in add; everything else subtracts.
 * @param {string} accountId
 * @returns {number}
 */
function realBalance(accountId) {
  const acc     = AppData.accounts.find((a) => a.id === accountId);
  const opening = acc ? (acc.openingBalance || 0) : 0;
  return AppData.ledger
    .filter((e) => e.accountId === accountId)
    .reduce((sum, e) =>
      (e.type === 'income' || e.type === 'transfer-in') ? sum + e.amount : sum - e.amount
    , opening);
}

/**
 * Safe to Spend = realBalance minus total of all unpaid pending/overdue bills.
 * @param {string} accountId
 * @returns {number}
 */
function safeToSpend(accountId) {
  const balance  = realBalance(accountId);
  const pending  = AppData.bills
    .filter((b) => b.accountId === accountId)
    .filter((b) => getBillStatus(b) !== 'paid')
    .reduce((sum, b) => sum + b.amount, 0);
  return balance - pending;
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
  AppData.accounts.forEach((acc) => { running[acc.id] = 0; });

  const result = sorted.map((e) => {
    if (e.type === 'income') {
      running[e.accountId] = (running[e.accountId] || 0) + e.amount;
    } else {
      running[e.accountId] = (running[e.accountId] || 0) - e.amount;
    }
    return { ...e, runningBalance: { ...running } };
  });

  return result.reverse();
}

/**
 * Spending entries for a given YYYY-MM (defaults to current month).
 * @param {string} [month] YYYY-MM
 * @returns {Array}
 */
function thisMonthSpending(month) {
  const mk = month || (() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  })();
  return AppData.ledger
    .filter((e) => e.type === 'expense' && e.date.startsWith(mk))
    .sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * All income entries in the ledger, newest first.
 * @returns {Array}
 */
function allIncome() {
  return [...AppData.ledger]
    .filter((e) => e.type === 'income')
    .sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Income grouped by YYYY-MM, newest month first.
 * @returns {Array<{month:string, label:string, entries:Array}>}
 */
function incomeByMonth() {
  const map = {};
  allIncome().forEach((e) => {
    const mk = e.date.slice(0, 7);
    if (!map[mk]) map[mk] = [];
    map[mk].push(e);
  });
  return Object.keys(map)
    .sort((a, b) => b.localeCompare(a))
    .map((mk) => {
      const [yr, mo] = mk.split('-');
      const label = new Date(Number(yr), Number(mo) - 1, 1)
        .toLocaleString('en-US', { month: 'long', year: 'numeric' });
      return { month: mk, label, entries: map[mk] };
    });
}

/**
 * Income ledger entries linked to a specific income source (all time).
 * @param {string} incomeId
 * @returns {Array}
 */
function incomeReceived(incomeId) {
  return AppData.ledger
    .filter((e) => e.type === 'income' && e.incomeId === incomeId)
    .sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Income ledger entries NOT linked to any income source template (all time).
 * @returns {Array}
 */
function unlinkedIncome() {
  return AppData.ledger
    .filter((e) => e.type === 'income' && !e.incomeId)
    .sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Spending grouped by category for a given YYYY-MM (defaults to current month).
 * @param {string} [month] YYYY-MM
 * @returns {Array<{ name: string, emoji: string, total: number }>}
 */
function spendingByCategory(month) {
  const map = {};
  thisMonthSpending(month).forEach((e) => {
    map[e.category] = (map[e.category] || 0) + e.amount;
  });
  return Object.entries(map)
    .map(([name, total]) => ({ name, emoji: spendEmoji(name), total }))
    .sort((a, b) => b.total - a.total);
}

/**
 * Returns the combined list of built-in and user-created spending categories.
 * @returns {Array<{name: string, emoji: string, custom?: boolean}>}
 */
function allSpendingCategories() {
  const custom = (AppData.customCategories || []).map((c) => ({ ...c, custom: true }));
  return [...SPENDING_CATEGORIES, ...custom];
}

/**
 * Returns the combined list of built-in and user-created bill categories.
 * @returns {Array<string>}
 */
function allBillCategories() {
  return [...BILL_CATEGORIES, ...(AppData.customBillCategories || [])];
}

/** @returns {number} */
function totalSaved() {
  return AppData.goals.reduce((s, g) => s + g.saved, 0);
}

/** @returns {number} */
function totalDebt() {
  return AppData.debts.reduce((s, d) => s + d.balance, 0);
}

/** Total assets (account balances + goal savings) minus total debt. @returns {number} */
function netWorth() {
  const assets = AppData.accounts.reduce((s, a) => s + realBalance(a.id), 0)
               + AppData.goals.reduce((s, g) => s + g.saved, 0);
  return assets - totalDebt();
}

/**
 * Total income ledger entries for a given YYYY-MM (defaults to current month).
 * @param {string} [month]
 * @returns {number}
 */
function thisMonthIncome(month) {
  const mk = month || (() => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth()+1).padStart(2,'0')}`; })();
  return AppData.ledger
    .filter((e) => e.type === 'income' && e.date.startsWith(mk))
    .reduce((s, e) => s + e.amount, 0);
}

/**
 * Total outgoing (all non-income) ledger entries for a given YYYY-MM.
 * @param {string} [month]
 * @returns {number}
 */
function thisMonthOutgoing(month) {
  const mk = month || (() => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth()+1).padStart(2,'0')}`; })();
  return AppData.ledger
    .filter((e) => e.type !== 'income' && e.type !== 'transfer-in' && e.date.startsWith(mk))
    .reduce((s, e) => s + e.amount, 0);
}

/**
 * Savings rate for a month: (income - outgoing) / income, 0–100.
 * @param {string} [month]
 * @returns {number}
 */
function savingsRate(month) {
  const inc = thisMonthIncome(month);
  if (inc <= 0) return 0;
  return clamp(((inc - thisMonthOutgoing(month)) / inc) * 100, 0, 100);
}

/**
 * Count of pending bills due within the next 3 days.
 * @returns {number}
 */
function billsDueSoonCount() {
  const todayDay = new Date().getDate();
  return AppData.bills.filter((b) => {
    if (getBillStatus(b) !== 'pending') return false;
    const daysUntil = b.day - todayDay;
    return daysUntil >= 0 && daysUntil <= 3;
  }).length;
}

/**
 * Consecutive days (working backwards from today/yesterday) with at least one expense logged.
 * @returns {number}
 */
function spendingStreakDays() {
  const dates = new Set(AppData.ledger.filter((e) => e.type === 'expense').map((e) => e.date));
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  const iso = (dt) => `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
  // If nothing logged today, start counting from yesterday
  if (!dates.has(iso(d))) d.setDate(d.getDate() - 1);
  let streak = 0;
  while (dates.has(iso(d))) { streak++; d.setDate(d.getDate() - 1); }
  return streak;
}

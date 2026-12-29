/**
 * schedule.js — Expected paychecks and bills, the household running balance,
 * and the look-ahead that shows where the balance is going.
 *
 * Every scheduled item (AppData.bills, AppData.income) has:
 *   repeat  how often it happens (see REPEATS)
 *   when    its next occurrence: { due, date }, or null when it has no date yet
 *           due  = the date the pattern gives;  date = when it is really expected.
 *           Moving one occurrence changes `date` only, so the pattern is untouched.
 *   day     day of the month the pattern uses (and day2, for twice a month)
 *
 * Recording an occurrence adds it to the ledger and moves `when` to the next one.
 */

/* eslint-disable no-unused-vars */

const REPEATS = {
  once:        'One time',
  weekly:      'Every week',
  biweekly:    'Every 2 weeks',
  semimonthly: 'Twice a month',
  monthly:     'Every month',
  quarterly:   'Every 3 months',
  yearly:      'Every year',
  varies:      'It varies',
};
const REPEAT_DAYS   = { weekly: 7, biweekly: 14 };
const REPEAT_MONTHS = { monthly: 1, quarterly: 3, yearly: 12 };

/* ── Dates (all "YYYY-MM-DD" strings) ────────────────────── */

function _toISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function parseISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function addDays(iso, days) {
  const d = parseISO(iso);
  d.setDate(d.getDate() + days);
  return _toISO(d);
}

/** Whole days from one date to another. */
function daysBetween(from, to) { return Math.round((parseISO(to) - parseISO(from)) / 86400000); }

/** The given day `months` after a date's month; day 31 means the last day of shorter months. */
function _dayInMonth(iso, months, day) {
  const d = parseISO(iso);
  const last = new Date(d.getFullYear(), d.getMonth() + months + 1, 0);
  return _toISO(new Date(last.getFullYear(), last.getMonth(), Math.min(day, last.getDate())));
}

/* ── The pattern ─────────────────────────────────────────── */

/** The occurrence after `when`, or null if there isn't one or its date isn't known. */
function nextWhen(item, when) {
  if (!when) return null;
  let due = null;
  if (REPEAT_DAYS[item.repeat]) {
    due = addDays(when.due, REPEAT_DAYS[item.repeat]);
  } else if (REPEAT_MONTHS[item.repeat]) {
    due = _dayInMonth(when.due, REPEAT_MONTHS[item.repeat], item.day);
  } else if (item.repeat === 'semimonthly') {
    due = [0, 1].flatMap((m) => [item.day, item.day2].map((day) => _dayInMonth(when.due, m, day)))
      .filter((d) => d > when.due).sort()[0];
  }
  return due ? { due, date: item.changes?.[due]?.date || due } : null;
}

/* ── One occurrence changed: "this one only" ─────────────── */

/**
 * What one occurrence of a paycheck or bill is expected to be: its own amount when
 * that one was changed, otherwise the usual amount. Occurrences are keyed by their
 * scheduled date (when.due), so a changed date doesn't lose the change.
 */
function amountOn(item, when) {
  const own = when && item.changes?.[when.due]?.amount;
  return own > 0 ? own : item.amount;
}

/** The changes with one occurrence's entry (and any older ones) removed. */
function _changesAfter(item, due) {
  const out = {};
  Object.entries(item.changes || {}).forEach(([key, value]) => { if (key > due) out[key] = value; });
  return out;
}

/**
 * Changes one occurrence only: its amount (null = back to usual) and/or its date.
 * @param {{due: string, date: string}} when the occurrence, as the schedule produced it
 */
function changeOccurrence(kind, item, when, { amount, date }) {
  const changes = { ...(item.changes || {}) };
  const own = { ...(changes[when.due] || {}) };
  if (amount !== undefined) { if (amount > 0 && Math.abs(amount - item.amount) >= 0.005) own.amount = amount; else delete own.amount; }
  if (date !== undefined) { if (date && date !== when.due) own.date = date; else delete own.date; }
  if (Object.keys(own).length) changes[when.due] = own; else delete changes[when.due];
  const update = { changes };
  if (item.when && item.when.due === when.due) update.when = { due: when.due, date: own.date || when.due };
  _updateScheduled(kind, item.id, update);
  saveAppData();
}

/** The occurrence of an item with this scheduled date, from its next one on. */
function occurrenceOf(item, due) {
  for (let when = item.when, n = 0; when && n < 400; when = nextWhen(item, when), n++) {
    if (when.due === due) return when;
    if (when.due > due) break;
  }
  return null;
}

/**
 * Gives a bill or paycheck from an older version (day of the month only) a real next date:
 * the month after the one its latest payment covered, or this month if it has none.
 */
function upgradeScheduled(item, ledger, idField) {
  if (item.repeat) return item;
  const out  = { ...item, repeat: 'monthly', day: Math.min(31, Math.max(1, parseInt(item.day, 10) || 1)) };
  const last = ledger.filter((e) => e[idField] === item.id).map((e) => e.date).sort().pop();
  const thisMonth = _dayInMonth(todayISO(), 0, out.day);
  let due = thisMonth;
  if (last) {
    const covered = [-1, 0, 1].map((m) => _dayInMonth(last, m, out.day))
      .sort((a, b) => Math.abs(daysBetween(last, a)) - Math.abs(daysBetween(last, b)))[0];
    due = _dayInMonth(covered, 1, out.day);
    if (daysBetween(due, todayISO()) > 45) due = thisMonth; // not used for a while: start fresh
  }
  out.when = { due, date: due };
  return out;
}

/* ── Scheduled items ─────────────────────────────────────── */

/** @param {'bill'|'income'} kind */
function scheduleList(kind) { return kind === 'income' ? AppData.income : AppData.bills; }

function findScheduled(kind, id) { return scheduleList(kind).find((i) => i.id === id); }

function _updateScheduled(kind, id, changes) {
  const key = kind === 'income' ? 'income' : 'bills';
  AppData[key] = AppData[key].map((i) => i.id === id ? { ...i, ...changes } : i);
}

/** Adds the next occurrence to the ledger and moves the item on. @returns {string} entry id */
function recordScheduled(kind, item, { amount, date, note = '', accountId, name, category }) {
  const isIncome = kind === 'income';
  const entry = {
    // A one-time purchase planned ahead is still ordinary spending once it happens
    type: isIncome ? 'income' : item.repeat === 'once' ? 'expense' : 'bill',
    name: name || item.name, amount, date, note,
    category:  category || (isIncome ? 'Income' : item.cat),
    accountId: accountId || item.accountId,
    billId:    isIncome ? null : item.id,
    incomeId:  isIncome ? item.id : null,
    when:      item.when,
  };
  const debt = item.debtId && AppData.debts.find((d) => d.id === item.debtId);
  if (debt) {
    const interest  = debt.rate > 0 ? debt.balance * (debt.rate / 100) / 12 : 0;
    const principal = Math.min(debt.balance, Math.max(0, amount - interest));
    entry.debtId    = debt.id;
    entry.debtDelta = principal;
    AppData.debts   = AppData.debts.map((d) => d.id === debt.id ? { ...d, balance: d.balance - principal } : d);
  }
  _updateScheduled(kind, item.id, { when: nextWhen(item, item.when), changes: _changesAfter(item, item.when?.due || '') });
  return logTransaction(entry);
}

/* ── Catching the same money entered twice ───────────────── */

const MATCH_DAYS = 10;

/** True when two names are the same apart from case, spaces and punctuation, or one contains the other. */
function sameName(a, b) {
  const clean = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const x = clean(a), y = clean(b);
  if (!x || !y) return false;
  return x === y || (Math.min(x.length, y.length) >= 3 && (x.includes(y) || y.includes(x)));
}

function _daysApart(a, b) { return Math.abs(parseISO(a) - parseISO(b)) / 86400000; }

/**
 * A scheduled paycheck or bill that something just entered by hand probably is:
 * same account, next date within 10 days, and the same name or the same amount.
 * A name match wins over an amount match, then the nearest date.
 * @param {'income'|'bill'} kind
 * @returns {object|null} the scheduled item
 */
function findScheduledMatch(kind, { name, amount, date, accountId }) {
  const found = scheduleList(kind)
    .filter((i) => i.when && i.accountId === accountId && _daysApart(i.when.date, date) <= MATCH_DAYS)
    .map((i) => ({ i, named: sameName(i.name, name), same: Math.abs(i.amount - amount) < 0.005 }))
    .filter((m) => m.named || m.same)
    .sort((a, b) => (b.named - a.named) || (_daysApart(a.i.when.date, date) - _daysApart(b.i.when.date, date)));
  return found.length ? found[0].i : null;
}

/**
 * A ledger entry already recorded for a paycheck or bill that is about to be scheduled:
 * same account, same name, within 10 days of its first date, and not already tied to another item.
 * @param {'income'|'bill'} kind
 * @returns {object|null} the ledger entry
 */
function findRecordedMatch(kind, { name, date, accountId }) {
  const types = kind === 'income' ? ['income'] : ['expense', 'bill'];
  return AppData.ledger
    .filter((e) => types.includes(e.type) && e.accountId === accountId && !e.billId && !e.incomeId
      && sameName(e.name, name) && _daysApart(e.date, date) <= MATCH_DAYS)
    .sort((a, b) => _daysApart(a.date, date) - _daysApart(b.date, date))[0] || null;
}

/**
 * The same money in a different account: same name and amount, already in the ledger
 * within 10 days, or waiting on the schedule. Scheduled items count when `scheduled` is
 * 'near' (due within 10 days) or 'any' (a new repeating item: the dates needn't line up).
 * @param {'income'|'bill'} kind
 * @returns {{accountId: string, name: string, amount: number, date: string, scheduled: boolean}|null}
 */
function findInOtherAccount(kind, { name, amount, date, accountId }, scheduled = 'no') {
  const types = kind === 'income' ? ['income'] : ['expense', 'bill'];
  const near  = (d) => !!d && !!date && _daysApart(d, date) <= MATCH_DAYS;
  const same  = (x) => x.accountId !== accountId && Math.abs(x.amount - amount) < 0.005 && sameName(x.name, name);
  const entry = AppData.ledger.filter((e) => types.includes(e.type) && same(e) && near(e.date))
    .sort((a, b) => _daysApart(a.date, date) - _daysApart(b.date, date))[0];
  if (entry) return { accountId: entry.accountId, name: entry.name, amount: entry.amount, date: entry.date, scheduled: false };
  if (scheduled === 'no') return null;
  const item = scheduleList(kind).find((i) => same(i) && (scheduled === 'any' || near(i.when?.date)));
  return item ? { accountId: item.accountId, name: item.name, amount: item.amount, date: item.when?.date || '', scheduled: true } : null;
}

/** Takes an item off the schedule; its ledger entries stay. @returns {Function} puts it back */
function removeScheduled(kind, id) {
  const key = kind === 'income' ? 'income' : 'bills';
  const item = findScheduled(kind, id);
  AppData[key] = AppData[key].filter((i) => i.id !== id);
  saveAppData();
  return () => {
    if (!item || findScheduled(kind, id)) return;
    AppData[key] = [...AppData[key], item];
    saveAppData();
  };
}

/**
 * Schedules an item whose occurrence was already recorded by hand: ties that entry to it
 * and starts the item after it. A one-time item needs nothing more, so it isn't added.
 * @returns {object|null} the item added, or null
 */
function scheduleAfterRecorded(kind, item, entry) {
  const key = kind === 'income' ? 'incomeId' : 'billId';
  AppData.ledger = AppData.ledger.map((e) => e.id === entry.id ? { ...e, [key]: item.id } : e);
  if (item.repeat === 'once') return null;
  let when = item.when;
  for (let n = 0; when && when.date <= entry.date && n < 400; n++) when = nextWhen(item, when);
  const added = { ...item, when };
  scheduleList(kind).push(added);
  return added;
}

/** Passes over the next occurrence without recording anything. */
function skipScheduled(kind, item) {
  _updateScheduled(kind, item.id, { when: nextWhen(item, item.when), changes: _changesAfter(item, item.when?.due || '') });
  saveAppData();
}

/** Changes the date of the next occurrence only. */
function moveScheduled(kind, item, date) {
  _updateScheduled(kind, item.id, { when: { due: item.when ? item.when.due : date, date } });
  saveAppData();
}

/* ── Running balance ─────────────────────────────────────── */

/** 'checking' or 'savings' for an account id (unknown accounts count as checking). */
function accountType(id) {
  return AppData.accounts.find((a) => a.id === id)?.type === 'savings' ? 'savings' : 'checking';
}

/** All checking accounts together: the money the household spends from. */
function checkingBalance() { return _typeBalance('checking'); }

/** All savings accounts together. */
function savingsBalance() { return _typeBalance('savings'); }

function _typeBalance(type) {
  return AppData.accounts.filter((a) => accountType(a.id) === type).reduce((sum, a) => sum + realBalance(a.id), 0);
}

/**
 * Every entry, newest first. Each shows the balance after it for its kind of account:
 * the checking total for checking entries, the savings total for savings entries.
 * Balances start from the accounts' starting balances and never reset.
 * A transfer between two accounts of the same kind shows once, since it doesn't change that total.
 */
function ledgerRows() {
  const totals = { checking: 0, savings: 0 };
  AppData.accounts.forEach((a) => { totals[accountType(a.id)] += Number(a.openingBalance) || 0; });
  const order = new Map(AppData.ledger.map((e, i) => [e.id, i]));
  const legs  = new Map();
  AppData.ledger.filter((e) => e.transferId).forEach((e) => legs.set(`${e.transferId}/${e.type}`, e));
  const rows = [...AppData.ledger]
    .sort((a, b) => a.date.localeCompare(b.date) || order.get(a.id) - order.get(b.id))
    .map((entry) => {
      const type = accountType(entry.accountId);
      totals[type] += signedAmount(entry);
      return { entry, type, balance: totals[type] };
    });
  const sameKind = (e) => {
    const other = legs.get(`${e.transferId}/transfer-in`);
    return other && accountType(other.accountId) === accountType(e.accountId);
  };
  return rows.filter(({ entry }) => !(entry.transferId && entry.type === 'transfer-out' && sameKind(entry))).reverse();
}

/**
 * What is expected in checking from now through a date, oldest first, with the projected balance.
 * Late bills still count, since they have to be paid. Late pay does not, until it arrives.
 */
function upcomingRows(through) {
  const today = todayISO();
  const rows  = ['income', 'bill'].flatMap((kind) => scheduleList(kind)
    .filter((item) => accountType(item.accountId) === 'checking').flatMap((item) => {
    const found = [];
    for (let when = item.when; when && when.date <= through && found.length < 60; when = nextWhen(item, when)) {
      found.push({ kind, item, when, date: when.date, amount: amountOn(item, when), first: !found.length, late: when.date < today });
    }
    return found;
  }));
  const effective = (r) => (r.late ? today : r.date);
  rows.sort((a, b) => effective(a).localeCompare(effective(b))
    || b.late - a.late || a.date.localeCompare(b.date)
    || (a.kind === 'income' ? 0 : 1) - (b.kind === 'income' ? 0 : 1));
  let balance = checkingBalance();
  return rows.map((r) => {
    if (r.kind === 'bill') balance -= r.amount;
    else if (!r.late) balance += r.amount;
    return { ...r, balance };
  });
}

/**
 * The lowest checking gets before the next money comes in (after today),
 * or over the next 30 days when nothing is expected.
 * @returns {{ amount: number, until: object|null }}
 */
function lowestAhead() {
  const today = todayISO();
  const rows  = upcomingRows(addDays(today, 62));
  const until = rows.find((r) => r.kind === 'income' && r.date > today) || null;
  const limit = until ? until.date : addDays(today, 31);
  const amount = rows.filter((r) => r.date < limit)
    .reduce((low, r) => Math.min(low, r.balance), checkingBalance());
  return { amount, until };
}

/**
 * The lowest each checking account gets before its own next paycheck, lowest first.
 * For an account that gets paid, this is the paycheck plan's "Left before payday", so the
 * header and the Scheduled tab always agree. An account with bills but no paycheck counts
 * the bills due in the next 30 days. An account with nothing scheduled is left out.
 * @returns {Array<{ accountId: string, amount: number, until: string|null }>}
 */
function lowestByAccount() {
  const today = todayISO();
  const end   = addDays(today, 31);
  const plans = new Map(paycheckPlan(1).map((p) => [p.accountId, p]));
  return AppData.accounts.filter((a) => accountType(a.id) === 'checking').map((acc) => {
    const plan = plans.get(acc.id);
    if (plan) return { accountId: acc.id, amount: plan.periods[0].left, until: plan.periods[1].date };
    const bills = AppData.bills.filter((b) => b.accountId === acc.id && b.when);
    if (!bills.length) return null;
    let due = 0;
    for (const b of bills) {
      for (let when = b.when, n = 0; when && when.date < end && n < 60; when = nextWhen(b, when), n++) due += amountOn(b, when);
    }
    return { accountId: acc.id, amount: realBalance(acc.id) - due, until: null };
  }).filter(Boolean).sort((a, b) => a.amount - b.amount);
}

/* ── Paycheck plan ───────────────────────────────────────── */

/**
 * Which paycheck covers which bills, per checking account that gets paid.
 *
 * Each account's money is split into periods: "now" (today's balance, until the first payday)
 * and one period per upcoming payday, until the next payday into the same account. A bill falls
 * in the period its due date is in, so it is paid from the last paycheck before it is due. A bill
 * marked payFrom: 'earlier' moves one period back (money set aside from the check before that).
 * Late bills belong to "now". Paychecks landing on the same day count as one.
 *
 * @param {number} [checks=4] how many upcoming paychecks to show per account
 * @returns {Array<{ accountId: string, periods: Array<{
 *   date: string|null, income: Array<{item, date}>, amount: number,
 *   bills: Array<{item, date, late: boolean, early: boolean}>, billTotal: number,
 *   left: number, balanceAfter: number }> }>}
 *   The first period of each account has date null (now); its amount is today's balance.
 */
function paycheckPlan(checks = 4) {
  const today = todayISO();
  const occurrences = (item, through) => {
    const found = [];
    for (let when = item.when; when && when.date <= through && found.length < 200; when = nextWhen(item, when)) {
      found.push(when);
    }
    return found;
  };
  const accounts = AppData.accounts.filter((a) => accountType(a.id) === 'checking');
  return accounts.map((acc) => {
    const incomes = AppData.income.filter((i) => i.accountId === acc.id && i.when);
    // Paydays from today on (a late, unrecorded paycheck counts as arriving today)
    const byDay = new Map();
    for (let horizon = 45; horizon <= 400 && byDay.size <= checks; horizon *= 2) {
      byDay.clear();
      for (const item of incomes) {
        for (const when of occurrences(item, addDays(today, horizon))) {
          const date = when.date;
          const day = date < today ? today : date;
          if (!byDay.has(day)) byDay.set(day, []);
          byDay.get(day).push({ item, when, date, amount: amountOn(item, when) });
        }
      }
    }
    const paydays = [...byDay.keys()].sort();
    if (!paydays.length) return null;
    const shown = paydays.slice(0, checks);
    const end   = paydays[checks] || addDays(shown[shown.length - 1], 31);

    const periods = [{ date: null, income: [], amount: realBalance(acc.id), bills: [] },
      ...shown.map((date) => {
        const income = byDay.get(date);
        return { date, income, amount: income.reduce((sum, r) => sum + r.amount, 0), bills: [] };
      })];
    const periodOf = (date) => {
      let index = 0;
      shown.forEach((payday, i) => { if (date >= payday) index = i + 1; });
      return index;
    };
    for (const item of AppData.bills.filter((b) => b.accountId === acc.id && b.when)) {
      for (const when of occurrences(item, end).filter((w) => w.date < end)) {
        const date  = when.date;
        const late  = date < today;
        const early = item.payFrom === 'earlier';
        const index = late ? 0 : Math.max(0, periodOf(date) - (early ? 1 : 0));
        periods[index].bills.push({ item, when, date, amount: amountOn(item, when), late, early: early && index < periodOf(date) });
      }
    }
    let balance = 0;
    periods.forEach((p) => {
      p.bills.sort((a, b) => a.date.localeCompare(b.date) || a.item.name.localeCompare(b.item.name));
      p.billTotal    = p.bills.reduce((sum, b) => sum + b.amount, 0);
      p.left         = p.amount - p.billTotal;
      balance       += p.left;
      p.balanceAfter = balance;
    });
    return { accountId: acc.id, periods };
  }).filter(Boolean);
}

/**
 * The two paychecks a bill can come out of, matching how paycheckPlan places it: the last
 * payday on or before its due date, and the one before that. A null date is the money already there.
 * @returns {{usual: {date, names}, earlier: {date, names}}|null} null when there is nothing to choose
 */
function payChoices(accountId, due) {
  const today = todayISO();
  if (!due || due < today || accountType(accountId) !== 'checking') return null;
  const byDay = new Map();
  for (const item of AppData.income.filter((i) => i.accountId === accountId && i.when)) {
    for (let when = item.when, n = 0; when && when.date <= due && n < 400; when = nextWhen(item, when), n++) {
      const day = when.date < today ? today : when.date;
      byDay.set(day, [...new Set([...(byDay.get(day) || []), item.name])]);
    }
  }
  const paydays = [...byDay.keys()].sort().map((date) => ({ date, names: byDay.get(date) }));
  if (!paydays.length) return null;
  return { usual: paydays[paydays.length - 1], earlier: paydays[paydays.length - 2] || { date: null, names: [] } };
}

/** Next unpaid occurrence of each bill that is late, due today, or due within 3 days. */
function billsDueSoon() {
  const today = todayISO();
  return AppData.bills.filter((b) => b.when)
    .map((bill) => ({ bill, daysLeft: daysBetween(today, bill.when.date) }))
    .filter(({ daysLeft }) => daysLeft <= 3);
}

/* ── Changing recorded entries ───────────────────────────── */

/** Edits an entry, carrying any amount change through to its linked debt or goal. */
function editTransaction(id, changes) {
  const entry = AppData.ledger.find((e) => e.id === id);
  if (!entry) return;
  const updated = { ...entry, ...changes };
  const diff    = updated.amount - entry.amount;
  if (entry.debtId && diff) {
    const debt  = AppData.debts.find((d) => d.id === entry.debtId);
    const before = debt ? debt.balance + entry.debtDelta : 0;
    updated.debtDelta = Math.min(before, Math.max(0, entry.debtDelta + diff));
    AppData.debts = AppData.debts.map((d) => d.id === entry.debtId ? { ...d, balance: before - updated.debtDelta } : d);
  }
  if (entry.goalId && diff) {
    AppData.goals = AppData.goals.map((g) => g.id === entry.goalId ? { ...g, saved: Math.max(0, g.saved + diff) } : g);
  }
  AppData.ledger = AppData.ledger.map((e) => e.id === id ? updated : e);
  saveAppData();
}

/** Adds one visible line that brings an account to the bank's figure. */
function matchBankBalance(accountId, actual) {
  const diff = Math.round((actual - realBalance(accountId)) * 100) / 100;
  if (!diff) return false;
  logTransaction({
    type: diff > 0 ? 'adjust-in' : 'adjust-out', name: 'Matched to bank', amount: Math.abs(diff),
    date: todayISO(), category: 'Adjustment', accountId,
  });
  return true;
}

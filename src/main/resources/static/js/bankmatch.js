/**
 * bankmatch.js — Works out what each bank transaction is: something already in the ledger,
 * a scheduled bill or paycheck, a transfer between the household's own accounts, or new.
 * Nothing here changes the ledger until approveBank() is called for one of them.
 */

/* eslint-disable no-unused-vars */

const ENTERED_DAYS  = 7;  // the bank can post days after something was entered by hand
const TRANSFER_DAYS = 4;

/** Words that say nothing about who was paid. */
const PLAIN_WORDS = new Set(['the', 'and', 'payment', 'pay', 'paycheck', 'payroll', 'bill', 'auto', 'autopay', 'card', 'credit', 'debit',
  'bank', 'checking', 'savings', 'online', 'purchase', 'inc', 'llc', 'com', 'www', 'federal', 'fcu', 'deposit', 'direct', 'ach', 'pmt', 'web', 'loan', 'house']);

/** Plaid's categories, most specific first, in this app's names. */
const BANK_CATEGORIES = [
  ['FOOD_AND_DRINK_GROCERIES', 'Groceries'], ['FOOD_AND_DRINK', 'Dining Out'],
  ['TRANSPORTATION_GAS', 'Gas'], ['TRAVEL', 'Travel'],
  ['MEDICAL_PHARMACIES', 'Pharmacy'], ['MEDICAL_VETERINARY', 'Pets'], ['MEDICAL', 'Medical'],
  ['GENERAL_MERCHANDISE_ONLINE', 'Online/Amazon'], ['GENERAL_MERCHANDISE_PET', 'Pets'],
  ['GENERAL_MERCHANDISE_GIFTS', 'Gifts'], ['GENERAL_MERCHANDISE', 'Shopping'],
  ['HOME_IMPROVEMENT', 'Home/Hardware'], ['PERSONAL_CARE', 'Personal Care'], ['ENTERTAINMENT', 'Entertainment'],
  ['RENT_AND_UTILITIES_TELEPHONE', 'Phone'], ['RENT_AND_UTILITIES_INTERNET', 'Internet / TV'],
  ['RENT_AND_UTILITIES_WATER', 'Water'], ['RENT_AND_UTILITIES_GAS_AND_ELECTRICITY', 'Electric'], ['RENT_AND_UTILITIES_RENT', 'Mortgage / Rent'],
  ['LOAN_PAYMENTS_CAR', 'Car Payment'], ['LOAN_PAYMENTS_MORTGAGE', 'Mortgage / Rent'], ['LOAN_PAYMENTS_CREDIT_CARD', 'Credit Card'], ['LOAN_PAYMENTS', 'Loan'],
];

function _bankWords(s) { return String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !PLAIN_WORDS.has(w)); }

/** True when a bank's description and one of our names are about the same payee. */
function bankNameMatches(tx, name) {
  if (sameName(tx.merchant, name) || sameName(tx.name, name)) return true;
  const words = new Set([..._bankWords(tx.name), ..._bankWords(tx.merchant)]);
  return _bankWords(name).some((w) => words.has(w));
}

/** The name a new entry gets: the shop's name when the bank knows it. */
function bankName(tx) { return tx.merchant || tx.name.replace(/\s+/g, ' ').trim(); }

/** The category used last time for this payee, else the bank's own idea, else Other. */
function bankCategory(tx) {
  const last = AppData.ledger.filter((e) => ['expense', 'bill'].includes(e.type) && e.category && sameName(e.name, bankName(tx)))
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  if (last) return last.category;
  return (BANK_CATEGORIES.find(([prefix]) => (tx.category || '').startsWith(prefix)) || [])[1] || 'Other';
}

/** Scheduled bills or paychecks this transaction could be, best first. */
function bankScheduledMatches(tx) {
  const kind = tx.amount > 0 ? 'bill' : 'income', amount = Math.abs(tx.amount);
  return scheduleList(kind)
    .filter((i) => i.when && i.accountId === tx.accountId && _daysApart(i.when.date, tx.date) <= MATCH_DAYS)
    .map((item) => {
      const usual = amountOn(item, item.when);
      return { item, named: bankNameMatches(tx, item.name), exact: Math.abs(usual - amount) < 0.005, close: Math.abs(usual - amount) <= usual * 0.25 };
    })
    .filter((m) => m.exact || (m.named && m.close))
    .sort((a, b) => (b.exact + b.named) - (a.exact + a.named) || _daysApart(a.item.when.date, tx.date) - _daysApart(b.item.when.date, tx.date))
    .map((m) => ({ kind, item: m.item }));
}

/**
 * What to do with each transaction that isn't in the ledger yet, oldest first.
 * Each ledger entry and each scheduled item is offered to one transaction only.
 * @param {Array<{id, accountId, date, name, merchant, amount, category}>} transactions money out is positive
 * @returns {Array<{ tx, as: 'entered'|'transfer'|'scheduled'|'new', entry?, other?, kind?, item?, category? }>}
 */
function planBankReview(transactions) {
  const known = new Set(AppData.ledger.map((e) => e.bankId).filter(Boolean));
  const mine  = new Set(AppData.accounts.map((a) => a.id));
  const open  = transactions.filter((t) => !known.has(t.id) && mine.has(t.accountId))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const plan = new Map(), usedEntries = new Set(), usedItems = new Set();

  for (const tx of open) {
    const entry = AppData.ledger
      .filter((e) => !e.bankId && !usedEntries.has(e.id) && e.accountId === tx.accountId && !/^adjust/.test(e.type)
        && Math.abs(signedAmount(e) + tx.amount) < 0.005 && _daysApart(e.date, tx.date) <= ENTERED_DAYS)
      .sort((a, b) => bankNameMatches(tx, b.name) - bankNameMatches(tx, a.name) || _daysApart(a.date, tx.date) - _daysApart(b.date, tx.date))[0];
    if (entry) { usedEntries.add(entry.id); plan.set(tx.id, { tx, as: 'entered', entry }); }
  }
  const isTransfer = (t) => /transfer|xfer/i.test(`${t.name} ${t.category || ''}`);
  for (const tx of open) {
    if (plan.has(tx.id) || tx.amount <= 0) continue;
    const other = open.find((t) => !plan.has(t.id) && t.accountId !== tx.accountId && Math.abs(t.amount + tx.amount) < 0.005
      && _daysApart(t.date, tx.date) <= TRANSFER_DAYS && (isTransfer(t) || isTransfer(tx)));
    if (other) { plan.set(tx.id, { tx, as: 'transfer', other }); plan.set(other.id, null); }
  }
  for (const tx of open) {
    if (plan.has(tx.id)) continue;
    const match = bankScheduledMatches(tx).find((m) => !usedItems.has(m.item.id));
    if (match) { usedItems.add(match.item.id); plan.set(tx.id, { tx, as: 'scheduled', ...match }); }
    else plan.set(tx.id, { tx, as: 'new', category: tx.amount > 0 ? bankCategory(tx) : 'Income' });
  }
  return open.map((t) => plan.get(t.id)).filter(Boolean);
}

/** Puts one reviewed transaction in the ledger, or ties it to the entry already there. @returns {Function} undo */
function approveBank({ tx, as, entry, other, kind, item, name, category }) {
  const amount = Math.abs(tx.amount);
  const tie = (entryId, bankId) => {
    AppData.ledger = AppData.ledger.map((e) => e.id === entryId ? { ...e, bankId } : e);
    saveAppData();
  };
  if (as === 'entered') {
    tie(entry.id, tx.id);
    return () => tie(entry.id, null);
  }
  if (as === 'transfer') {
    const transferId = uid(), title = (id) => AppData.accounts.find((a) => a.id === id)?.name || '';
    const id = logTransaction({ transferId, bankId: tx.id, type: 'transfer-out', name: `Transfer to ${title(other.accountId)}`, amount, date: tx.date, category: 'Transfer', accountId: tx.accountId });
    logTransaction({ transferId, bankId: other.id, type: 'transfer-in', name: `Transfer from ${title(tx.accountId)}`, amount, date: other.date, category: 'Transfer', accountId: other.accountId });
    return () => undoTransaction(id);
  }
  if (as === 'scheduled') {
    const id = recordScheduled(kind, findScheduled(kind, item.id), { amount, date: tx.date });
    tie(id, tx.id);
    return () => undoTransaction(id);
  }
  const id = logTransaction({ bankId: tx.id, type: tx.amount > 0 ? 'expense' : 'income', name: name || bankName(tx), amount, date: tx.date,
    category: tx.amount > 0 ? category || 'Other' : 'Income', accountId: tx.accountId });
  return () => undoTransaction(id);
}

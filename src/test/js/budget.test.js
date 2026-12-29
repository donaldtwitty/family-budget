/**
 * Tests for the browser-side money logic and phone-to-phone sync.
 * Run with: node --test src/test/js/budget.test.js
 */
const test   = require('node:test');
const assert = require('node:assert');
const fs     = require('node:fs');
const path   = require('node:path');
const vm     = require('node:vm');
const { randomUUID } = require('node:crypto');

const JS = path.join(__dirname, '../../main/resources/static/js');
const source = ['data', 'utils', 'state', 'sync', 'schedule', 'bankmatch'].map((f) => fs.readFileSync(path.join(JS, `${f}.js`), 'utf8')).join('\n');

/**
 * A stand-in for BudgetController: one household ('home') whose members hold the session 'S',
 * and it refuses saves from anyone who is out of date.
 */
class Server {
  constructor() { this.data = null; this.rev = 'none'; this.online = true; this.loseReply = false; this.urls = []; }
  async fetch(url, { method = 'GET', headers, body }) {
    if (!this.online) throw new Error('offline');
    this.urls.push(url);
    const reply = (status, data) => ({ status, headers: { get: () => this.rev }, json: async () => JSON.parse(data ?? 'null') });
    if (headers.Authorization !== 'Bearer S') return reply(401);
    if (url !== '/api/households/home/data') return reply(404);
    if (method === 'GET') return this.data ? reply(200, this.data) : reply(204);
    if (headers['X-Budget-Revision'] !== this.rev) return reply(409, this.data);
    this.data = body; this.rev = randomUUID();
    if (this.loseReply) { this.loseReply = false; throw new Error('timeout'); }
    return reply(200, '{}');
  }
}

const SIGNED_IN = { 'family-budget-session': 'S', 'family-budget-household': 'home' };

function phone({ now = '2026-12-17T12:00:00', server = new Server(), store = { ...SIGNED_IN }, events = [] } = {}) {
  const clock = { now };
  class FakeDate extends Date {
    constructor(...a) { a.length ? super(...a) : super(clock.now); }
    static now() { return new Date(clock.now).getTime(); }
  }
  const ctx = vm.createContext({
    Date: FakeDate, Intl, AbortSignal, console: { warn() {}, error() {} }, confirm: () => true,
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    document: { getElementById: () => null }, setTimeout() {}, clearTimeout() {},
    onSignedOut() { events.push('signed-out'); }, onHouseholdGone() { events.push('gone'); },
    fetch: (u, o) => server.fetch(u, o),
  });
  vm.runInContext(`${source};globalThis.app = { get data() { return AppData; }, set data(d) { AppData = migrateAppData(d); },
    loadAppData, syncNow, saveAppData, logTransaction, undoTransaction, deleteTransaction, findInOtherAccount, payChoices, planBankReview, approveBank, bankNameMatches, removeScheduled, realBalance, recordScheduled, skipScheduled,
    moveScheduled, nextWhen, checkingBalance, savingsBalance, ledgerRows, upcomingRows, lowestAhead, billsDueSoon, editTransaction,
    matchBankBalance, paycheckPlan, amountOn, changeOccurrence, occurrenceOf, sameName, findScheduledMatch, findRecordedMatch, scheduleAfterRecorded, lowestByAccount, allSpendingCategories, catDisplayName, incomeTotal: thisMonthIncomeTotal, outgoingTotal: thisMonthOutgoingTotal }`, ctx);
  ctx.app.loadAppData();
  return Object.assign(ctx.app, { clock, store, server, events });
}

const on  = (date) => ({ due: date, date });
const CAR = { id: 'car', name: 'Car', amount: 400, repeat: 'monthly', day: 19, when: on('2026-12-19'), cat: 'Debt', accountId: 'a' };
const PAY = { id: 'pay', name: 'Pay', amount: 900, repeat: 'biweekly', day: 24, when: on('2026-12-24'), accountId: 'a' };
const budget = (over = {}) => ({
  accounts: [{ id: 'a', name: 'A', openingBalance: 1000 }, { id: 'b', name: 'B', openingBalance: 0 }],
  bills: [CAR], income: [], goals: [], debts: [], ledger: [], ...over,
});
function at(now, over) { const p = phone({ now: `${now}T12:00:00` }); p.data = budget(over); return p; }

const pay = (p, kind, item, date, amount = item.amount) =>
  p.recordScheduled(kind, p.data[kind === 'income' ? 'income' : 'bills'].find((i) => i.id === item.id), { amount, date });
const plain = (x) => JSON.parse(JSON.stringify(x));

/* ── Running balance ─────────────────────────────────────── */

test('the balance carries over from month to month and never resets', () => {
  const p = at('2026-12-17');
  p.logTransaction({ type: 'expense', name: 'Oct', amount: 100, date: '2026-10-05', accountId: 'a' });
  p.logTransaction({ type: 'income', name: 'Nov', amount: 300, date: '2026-11-05', accountId: 'b' });
  p.logTransaction({ type: 'expense', name: 'Dec', amount: 50, date: '2026-12-05', accountId: 'a' });
  assert.deepEqual(plain(p.ledgerRows().map((r) => [r.entry.name, r.balance])), [['Dec', 1150], ['Nov', 1200], ['Oct', 900]]);
  p.clock.now = '2027-01-02T12:00:00';
  assert.equal(p.checkingBalance(), 1150);
});

test('a transfer shows once, leaves the household balance alone, and deletes as one', () => {
  const p = at('2026-12-17');
  const id = p.logTransaction({ transferId: 't', type: 'transfer-out', name: 'To B', amount: 100, accountId: 'a', date: '2026-12-10' });
  p.logTransaction({ transferId: 't', type: 'transfer-in', name: 'From A', amount: 100, accountId: 'b', date: '2026-12-10' });
  assert.deepEqual(plain(p.ledgerRows().map((r) => r.balance)), [1000]);
  assert.equal(p.realBalance('b'), 100);
  assert.equal(p.outgoingTotal(), 0);
  p.undoTransaction(id);
  assert.equal(p.data.ledger.length, 0);
});

test('matching the bank adds one line for the difference, and is not income or spending', () => {
  const p = at('2026-12-17');
  p.matchBankBalance('a', 950.25);
  assert.equal(p.realBalance('a'), 950.25);
  assert.equal(p.matchBankBalance('a', 950.25), false);
  p.matchBankBalance('a', -20);
  assert.equal(p.realBalance('a'), -20);
  assert.equal(p.data.ledger.length, 2);
  assert.equal(p.incomeTotal(), 0);
  assert.equal(p.outgoingTotal(), 0);
});

/* ── Checking and savings ────────────────────────────────── */

const SAVINGS = { id: 's', name: 'Rainy day', type: 'savings', openingBalance: 3000 };

test('savings stays out of the checking balance and the lowest point', () => {
  const p = at('2026-12-17', { accounts: [...budget().accounts, SAVINGS], income: [PAY],
    bills: [CAR, { ...CAR, id: 'ins', amount: 900, accountId: 's' }] });
  assert.equal(p.checkingBalance(), 1000);
  assert.equal(p.savingsBalance(), 3000);
  assert.equal(p.lowestAhead().amount, 600); // the savings bill isn't counted
});

test('moving money to savings shows on both sides, each with its own balance', () => {
  const p = at('2026-12-17', { accounts: [...budget().accounts, SAVINGS] });
  p.logTransaction({ transferId: 't', type: 'transfer-out', name: 'To savings', amount: 200, accountId: 'a', date: '2026-12-10' });
  p.logTransaction({ transferId: 't', type: 'transfer-in', name: 'From checking', amount: 200, accountId: 's', date: '2026-12-10' });
  assert.deepEqual(plain(p.ledgerRows().map((r) => [r.entry.name, r.type, r.balance])),
    [['From checking', 'savings', 3200], ['To savings', 'checking', 800]]);
});

test('accounts from the older version are sorted into checking and savings by name', () => {
  const p = at('2026-12-17', { accounts: [{ id: 'x', name: 'Chase Checking' }, { id: 'y', name: 'Joint Savings' }] });
  assert.deepEqual(plain(p.data.accounts.map((a) => a.type)), ['checking', 'savings']);
});

/* ── Dates that move ─────────────────────────────────────── */

test('each repeat finds its next date', () => {
  const p = at('2026-12-17');
  const next = (item, from) => p.nextWhen(item, on(from))?.due ?? null;
  assert.equal(next({ repeat: 'weekly' }, '2026-12-28'), '2027-01-04');
  assert.equal(next({ repeat: 'biweekly' }, '2026-12-24'), '2027-01-07');
  assert.equal(next({ repeat: 'semimonthly', day: 1, day2: 15 }, '2026-12-01'), '2026-12-15');
  assert.equal(next({ repeat: 'semimonthly', day: 1, day2: 15 }, '2026-12-15'), '2027-01-01');
  assert.equal(next({ repeat: 'semimonthly', day: 15, day2: 31 }, '2027-02-15'), '2027-02-28');
  assert.equal(next({ repeat: 'monthly', day: 31 }, '2027-01-31'), '2027-02-28');
  assert.equal(next({ repeat: 'monthly', day: 31 }, '2027-02-28'), '2027-03-31');
  assert.equal(next({ repeat: 'quarterly', day: 30 }, '2026-11-30'), '2027-02-28');
  assert.equal(next({ repeat: 'yearly', day: 29 }, '2028-02-29'), '2029-02-28');
  assert.equal(next({ repeat: 'varies' }, '2026-12-24'), null);
  assert.equal(next({ repeat: 'once' }, '2026-12-24'), null);
});

test('moving one payday does not move the ones after it', () => {
  const p = at('2026-12-17', { income: [PAY] });
  p.moveScheduled('income', p.data.income[0], '2026-12-23');
  assert.deepEqual(plain(p.upcomingRows('2027-01-10').filter((r) => r.kind === 'income').map((r) => r.date)), ['2026-12-23', '2027-01-07']);
});

test('paying on another day for another amount keeps the schedule', () => {
  const p = at('2026-12-17');
  pay(p, 'bill', CAR, '2026-12-12', 415);
  assert.equal(p.checkingBalance(), 585);
  assert.deepEqual(plain(p.data.bills[0].when), on('2027-01-19'));
});

test('skipping records nothing', () => {
  const p = at('2026-12-17');
  p.skipScheduled('bill', p.data.bills[0]);
  assert.equal(p.data.ledger.length, 0);
  assert.equal(p.data.bills[0].when.due, '2027-01-19');
});

test('an item that varies asks for a date, and undo gives its old one back', () => {
  const p = at('2026-12-17', { income: [{ ...PAY, repeat: 'varies', when: on('2026-12-17') }] });
  const id = pay(p, 'income', PAY, '2026-12-17');
  assert.equal(p.data.income[0].when, null); // needs a date now
  p.undoTransaction(id);
  assert.equal(p.data.income[0].when.date, '2026-12-17');
});

test('undoing an older payment does not rewind a bill that has moved on', () => {
  const p = at('2026-12-17');
  const first = pay(p, 'bill', CAR, '2026-12-17');
  pay(p, 'bill', CAR, '2026-12-17');
  p.undoTransaction(first);
  assert.equal(p.data.bills[0].when.due, '2027-02-19');
});

/* ── Looking ahead ───────────────────────────────────────── */

test('the lowest point before payday counts every bill before it, and none after', () => {
  const p = at('2026-12-17', { income: [PAY], bills: [CAR, { ...CAR, id: 'w', amount: 50, when: on('2026-12-23'), day: 23 }, { ...CAR, id: 'x', amount: 999, when: on('2026-12-26'), day: 26 }] });
  const low = p.lowestAhead();
  assert.equal(low.amount, 550);
  assert.equal(low.until.date, '2026-12-24');
});

test('a late bill still counts, a late paycheck does not', () => {
  const p = at('2026-12-27', { income: [PAY] });
  const rows = p.upcomingRows('2026-12-31');
  assert.deepEqual(plain(rows.map((r) => [r.item.name, r.late, r.balance])), [['Car', true, 600], ['Pay', true, 600]]);
  assert.equal(p.lowestAhead().amount, 600);
});

test('bills due within 3 days raise a reminder', () => {
  assert.equal(at('2026-12-16').billsDueSoon().length, 1);
  assert.equal(at('2026-12-15').billsDueSoon().length, 0);
  assert.equal(at('2026-12-19').billsDueSoon().length, 1);
  assert.equal(at('2026-12-24').billsDueSoon().length, 1); // late still counts
});

/* ── Debts and edits ─────────────────────────────────────── */

const LOAN = { id: 'loan', name: 'Loan', balance: 1000, payment: 400, rate: 0, day: 19 };

test('undoing a payment restores exactly what it took off the debt', () => {
  const p = at('2026-12-17', { bills: [{ ...CAR, debtId: 'loan' }], debts: [{ ...LOAN, balance: 250 }] });
  const id = pay(p, 'bill', CAR, '2026-12-17');
  assert.equal(p.data.debts[0].balance, 0);
  p.undoTransaction(id);
  assert.equal(p.data.debts[0].balance, 250);
  assert.equal(p.data.bills[0].when.due, '2026-12-19');
});

test('correcting a payment amount corrects the debt too', () => {
  const p = at('2026-12-17', { bills: [{ ...CAR, debtId: 'loan' }], debts: [LOAN] });
  const id = pay(p, 'bill', CAR, '2026-12-17');
  p.editTransaction(id, { amount: 450 });
  assert.equal(p.data.debts[0].balance, 550);
  assert.equal(p.checkingBalance(), 550);
  p.undoTransaction(id);
  assert.equal(p.data.debts[0].balance, 1000);
});

/* ── Data from the older budget version ──────────────────── */

test('older bills get a real next date and keep their history', () => {
  const old = { id: 'car', name: 'Car', amount: 400, day: 19, cat: 'Debt', accountId: 'a' };
  const entry = (date) => ({ id: date, type: 'bill', billId: 'car', name: 'Car', amount: 400, accountId: 'a', date });
  const due = (now, dates) => at(now, { bills: [old], ledger: dates.map(entry) }).data.bills[0].when.due;
  assert.equal(due('2026-12-17', []), '2026-12-19');
  assert.equal(due('2026-12-17', ['2026-11-19']), '2026-12-19');
  assert.equal(due('2026-12-17', ['2026-12-16']), '2027-01-19');
  assert.equal(due('2026-12-17', ['2026-03-19']), '2026-12-19');
});

test('empty placeholders from the older version are dropped, real ones kept', () => {
  const p = at('2026-12-17', {
    bills: [{ id: 'b1', name: 'Bill 1', amount: 0, day: 1 }, CAR],
    goals: [{ id: 'g1', name: 'Goal', target: 0, saved: 0 }, { id: 'g2', name: 'Trip', target: 500, saved: 0 }],
    debts: [{ id: 'd1', name: 'Debt', balance: 0, payment: 0 }, LOAN],
  });
  assert.deepEqual(plain([p.data.bills, p.data.goals, p.data.debts].map((l) => l.map((x) => x.name))), [['Car'], ['Trip'], ['Loan']]);
});

/* ── Sync between two phones ─────────────────────────────── */

const spend = (p, name, amount = 10) =>
  p.logTransaction({ type: 'expense', name, amount, date: '2026-12-17', category: 'Gas', accountId: 'a' });
const names = (p) => p.data.ledger.map((e) => e.name).sort();

async function pair(over) {
  const server = new Server();
  const one = phone({ server }), two = phone({ server });
  one.data = budget(over); one.saveAppData();
  await one.syncNow(); await two.syncNow();
  return { server, one, two };
}

test('entries made on both phones at once are all kept', async () => {
  const { one, two } = await pair();
  spend(one, 'Gas'); spend(two, 'Lunch');
  await one.syncNow(); await two.syncNow(); await one.syncNow();
  assert.deepEqual(names(one), ['Gas', 'Lunch']);
  assert.deepEqual(names(two), ['Gas', 'Lunch']);
});

test('an entry made offline survives and syncs later', async () => {
  const { server, one, two } = await pair();
  server.online = false;
  spend(one, 'Offline');
  assert.equal(await one.syncNow(), 'offline');
  server.online = true;
  spend(two, 'Online'); await two.syncNow();
  const reopened = phone({ server, store: one.store });
  await reopened.syncNow();
  assert.deepEqual(names(reopened), ['Offline', 'Online']);
});

test('a deletion on one phone is not brought back by the other', async () => {
  const { one, two } = await pair();
  const id = spend(one, 'Mistake'); await one.syncNow(); await two.syncNow();
  one.undoTransaction(id); await one.syncNow();
  spend(two, 'Other'); await two.syncNow(); await one.syncNow();
  assert.deepEqual(names(one), ['Other']);
});

test('edits to different fields of one bill are both kept', async () => {
  const { one, two } = await pair();
  one.data.bills[0].amount = 425; one.saveAppData();
  two.data.bills[0].name = 'Truck'; two.saveAppData();
  await one.syncNow(); await two.syncNow(); await one.syncNow();
  assert.equal(one.data.bills[0].amount, 425);
  assert.equal(one.data.bills[0].name, 'Truck');
});

test('both phones adding to one goal counts both amounts', async () => {
  const { one, two } = await pair({ goals: [{ id: 'g', name: 'Trip', saved: 100, target: 1000 }] });
  one.data.goals[0].saved += 50; one.saveAppData();
  two.data.goals[0].saved += 50; two.saveAppData();
  await one.syncNow(); await two.syncNow(); await one.syncNow();
  assert.equal(one.data.goals[0].saved, 200);
});

test('both phones marking one bill paid records it once, debt included', async () => {
  const bill = { ...CAR, debtId: 'loan' };
  const { one, two } = await pair({ bills: [bill], debts: [{ ...LOAN, balance: 5000 }] });
  pay(one, 'bill', CAR, '2026-12-17');
  pay(two, 'bill', CAR, '2026-12-16', 410); // same bill, different date and amount
  await one.syncNow(); await two.syncNow(); await one.syncNow();
  for (const p of [one, two]) {
    assert.equal(p.data.ledger.length, 1);
    assert.equal(p.data.debts[0].balance, 4600);
    assert.equal(p.data.bills[0].when.due, '2027-01-19'); // moved on once
  }
});

test('a save whose reply was lost is not applied twice', async () => {
  const { server, one, two } = await pair({ goals: [{ id: 'g', name: 'Trip', saved: 100, target: 1000 }] });
  one.data.goals[0].saved += 50; one.saveAppData();
  server.loseReply = true;
  assert.equal(await one.syncNow(), 'offline');
  await two.syncNow(); spend(two, 'Between'); await two.syncNow();
  await one.syncNow();
  assert.equal(one.data.goals[0].saved, 150);
  assert.deepEqual(names(one), ['Between']);
});

test('a new phone takes the family budget, not its own placeholders', async () => {
  const { server, one } = await pair();
  const fresh = phone({ server });
  spend(fresh, 'Before first sync');
  await fresh.syncNow(); await one.syncNow();
  assert.deepEqual(one.data.bills.map((b) => b.name), ['Car']);
  assert.deepEqual(names(one), ['Before first sync']);
});

test('if the server loses its data, a phone restores it', async () => {
  const { server, one } = await pair();
  server.data = null; server.rev = 'none';
  await one.syncNow();
  assert.equal(JSON.parse(server.data).bills[0].name, 'Car');
});

test('one phone moves a payday while the other records it: the recording wins', async () => {
  const { one, two } = await pair({ income: [PAY] });
  one.moveScheduled('income', one.data.income[0], '2026-12-23');
  pay(two, 'income', PAY, '2026-12-17');
  await one.syncNow(); await two.syncNow(); await one.syncNow();
  for (const p of [one, two]) assert.equal(p.data.income[0].when.due, '2027-01-07');
});

test('the ledger syncs to the open household only, and each household keeps its own copy on the phone', async () => {
  const server = new Server();
  const p = phone({ server });
  p.logTransaction({ type: 'income', name: 'Gift', amount: 25, date: '2026-12-17', accountId: 'acc1' });
  assert.equal(await p.syncNow(), 'ok');
  assert.ok(server.urls.every((u) => u === '/api/households/home/data'));
  assert.ok(p.store['family-budget-v5:home'].includes('Gift'));
  assert.equal(p.store['family-budget-v5'], undefined);
  const other = phone({ server, store: { ...p.store, 'family-budget-household': 'kids' } });
  assert.equal(other.data.ledger.length, 0, 'another household starts from its own copy');
});

test('a phone that is signed out does not call the server; an ended sign-in asks to sign in again', async () => {
  const server = new Server();
  const out = phone({ server, store: {} });
  assert.equal(await out.syncNow(), 'auth');
  assert.equal(server.urls.length, 0);

  const ended = phone({ server, store: { 'family-budget-session': 'old', 'family-budget-household': 'home' } });
  assert.equal(await ended.syncNow(), 'auth');
  assert.deepEqual(plain(ended.events), ['signed-out']);
  const removed = phone({ server, store: { 'family-budget-session': 'S', 'family-budget-household': 'gone' } });
  assert.equal(await removed.syncNow(), 'gone');
  assert.deepEqual(plain(removed.events), ['gone']);
});

test('each entry records who added it', () => {
  const p = phone({ store: { ...SIGNED_IN, 'family-budget-account': JSON.stringify({ id: 'u1', name: 'Donald' }) } });
  p.logTransaction({ type: 'expense', name: 'Gas', amount: 30, date: '2026-12-17', accountId: 'acc1' });
  assert.deepEqual(plain(p.data.ledger[0].by), { id: 'u1', name: 'Donald' });
});

/* ── Paycheck plan ───────────────────────────────────────── */

const RENT = { id: 'rent', name: 'Rent', amount: 1200, repeat: 'monthly', day: 1, when: on('2027-01-01'), accountId: 'a' };

test('each bill comes out of the last paycheck before it is due, and each check shows what is left', () => {
  const p = at('2026-12-17', { income: [PAY], bills: [CAR, RENT] });
  const [plan] = p.paycheckPlan(2);
  assert.equal(plan.accountId, 'a');
  const [now, first, second] = plan.periods;
  assert.equal(now.date, null);
  assert.equal(now.amount, 1000);
  assert.deepEqual(plain(now.bills.map((b) => b.item.id)), ['car']);       // due 12-19, before payday 12-24
  assert.equal(now.left, 600);
  assert.equal(first.date, '2026-12-24');
  assert.deepEqual(plain(first.bills.map((b) => [b.item.id, b.date])), [['rent', '2027-01-01']]); // before 01-07
  assert.equal(first.left, 900 - 1200);
  assert.equal(first.balanceAfter, 300);
  assert.equal(second.date, '2027-01-07');
  assert.deepEqual(plain(second.bills.map((b) => [b.item.id, b.date])), [['car', '2027-01-19']]);
  assert.equal(second.balanceAfter, 300 + 900 - 400);
});

test('a bill set aside early moves to the paycheck before, and late bills belong to now', () => {
  const late = { ...CAR, id: 'late', name: 'Late', when: on('2026-12-10') };
  const p = at('2026-12-17', { income: [PAY], bills: [{ ...RENT, payFrom: 'earlier' }, late] });
  const [{ periods: [now, first] }] = p.paycheckPlan(2);
  assert.deepEqual(plain(now.bills.map((b) => [b.item.id, b.late, b.early])), [['late', true, false], ['rent', false, true]]);
  assert.ok(first.bills.every((b) => b.item.id !== 'rent' || b.date !== '2027-01-01'));
});

test('each account is planned on its own, and paychecks on the same day count as one', () => {
  const va  = { id: 'va', name: 'VA', amount: 4428.10, repeat: 'monthly', day: 1, when: on('2027-01-01'), accountId: 'b' };
  const bah = { id: 'bah', name: 'BAH', amount: 1000, repeat: 'monthly', day: 1, when: on('2027-01-01'), accountId: 'b' };
  const mortgage = { id: 'm', name: 'Mortgage', amount: 2421.55, repeat: 'monthly', day: 1, when: on('2027-01-01'), accountId: 'b' };
  const p = at('2026-12-17', { income: [PAY, va, bah], bills: [CAR, mortgage] });
  const plans = p.paycheckPlan(2);
  assert.deepEqual(plain(plans.map((x) => x.accountId)), ['a', 'b']);
  const b = plans[1];
  assert.equal(b.periods[1].amount, 5428.10);
  assert.deepEqual(plain(b.periods[1].income.map((r) => r.item.id).sort()), ['bah', 'va']);
  assert.deepEqual(plain(b.periods[1].bills.map((x) => x.item.id)), ['m']);
  assert.ok(plans[0].periods.every((per) => per.bills.every((x) => x.item.accountId === 'a')));
});

test('an account with no paycheck set up has no plan', () => {
  const p = at('2026-12-17', { income: [], bills: [CAR] });
  assert.deepEqual(plain(p.paycheckPlan()), []);
});

/* ── Categories ──────────────────────────────────────────── */

test('one category list: bills, then everyday spending, then the household\'s own', () => {
  const p = at('2026-12-17', { customCategories: [{ name: 'Car Repairs', emoji: 'x' }], customBillCategories: ['Water Softener'] });
  const cats = p.allSpendingCategories();
  const groupOf = (n) => cats.find((c) => c.name === n)?.group;
  assert.equal(groupOf('Car Payment'), 'bills');
  assert.equal(groupOf('Water'), 'bills');
  assert.equal(groupOf('Groceries'), 'everyday');
  assert.equal(groupOf('Car Repairs'), 'custom');
  assert.equal(groupOf('Water Softener'), 'custom');
  assert.equal(new Set(cats.map((c) => c.name)).size, cats.length);
  assert.equal(p.catDisplayName('Gas'), 'Gas / Fuel');
});

test('lowest per account matches each account\'s "left before payday", lowest first', () => {
  const va  = { id: 'va', name: 'VA', amount: 4000, repeat: 'monthly', day: 1, when: on('2027-01-01'), accountId: 'b' };
  const gym = { id: 'gym', name: 'Gym', amount: 111.07, repeat: 'monthly', day: 21, when: on('2026-12-21'), accountId: 'b' };
  const p = at('2026-12-17', { income: [PAY, va], bills: [CAR, RENT, gym] });
  const lows = p.lowestByAccount();
  const plans = p.paycheckPlan(1);
  for (const low of lows) {
    const plan = plans.find((x) => x.accountId === low.accountId);
    assert.equal(low.amount, plan.periods[0].left);
    assert.equal(low.until, plan.periods[1].date);
  }
  assert.ok(lows[0].amount <= lows[1].amount);
});

test('an account with bills but no paycheck counts the next 30 days; one with nothing scheduled is left out', () => {
  const p = at('2026-12-17', { income: [], bills: [CAR] });
  const lows = p.lowestByAccount();
  assert.equal(lows.length, 1);
  assert.equal(lows[0].until, null);
  assert.equal(lows[0].amount, 1000 - 400);
});

/* ── Same money entered twice ────────────────────────────── */

test('names match apart from case and punctuation, or when one contains the other', () => {
  const p = at('2026-12-17', {});
  assert.ok(p.sameName('AFS Paycheck', 'afs paycheck'));
  assert.ok(p.sameName('AT&T', 'AT&T Mobile'));
  assert.ok(!p.sameName('Citi', 'Spotify'));
  assert.ok(!p.sameName('', 'Rent'));
});

test('a paycheck entered by hand is matched to the scheduled one in the same account', () => {
  const p = at('2026-12-21', { income: [PAY] });          // PAY is due 12-24 into account a
  const match = (o) => p.findScheduledMatch('income', { accountId: 'a', date: '2026-12-21', amount: 1, ...o });
  assert.equal(match({ name: 'Paycheck' })?.id, PAY.id);  // by name, even with another amount
  assert.equal(match({ name: 'Work', amount: PAY.amount })?.id, PAY.id); // by amount
  assert.equal(match({ name: 'Work' }), null);
  assert.equal(match({ name: 'Paycheck', accountId: 'b' }), null);
  assert.equal(match({ name: 'Paycheck', date: '2026-11-01' }), null); // too far from its date
});

test('scheduling something already recorded ties the entry to it and starts after it', () => {
  const p = at('2026-12-17', { income: [], bills: [] });
  p.logTransaction({ type: 'income', name: 'AFS Paycheck', amount: 3193.43, date: '2026-12-17', category: 'Income', accountId: 'a' });
  const recorded = p.findRecordedMatch('income', { name: 'afs paycheck', date: '2026-12-17', accountId: 'a' });
  assert.equal(recorded.amount, 3193.43);
  const item = { id: 'afs', name: 'AFS Paycheck', amount: 2545.48, repeat: 'semimonthly', day: 6, day2: 17, when: on('2026-12-17'), accountId: 'a' };
  const added = p.scheduleAfterRecorded('income', item, recorded);
  assert.equal(added.when.date, '2027-01-06');
  assert.equal(p.data.ledger.find((e) => e.id === recorded.id).incomeId, 'afs');
  assert.equal(p.findRecordedMatch('income', { name: 'AFS Paycheck', date: '2026-12-17', accountId: 'a' }), null); // already tied
  const once = p.scheduleAfterRecorded('income', { ...item, id: 'x', repeat: 'once' }, recorded);
  assert.equal(once, null);
  assert.equal(p.data.income.length, 1);
});

/* ── Changing one paycheck or bill only ──────────────────── */

const SEMI = { id: 'afs', name: 'AFS Paycheck', amount: 2545.48, repeat: 'semimonthly', day: 6, day2: 21, when: on('2027-01-06'), accountId: 'a' };

test('one later paycheck gets its own amount and date; the rest stay usual', () => {
  const p = at('2026-12-17', { income: [SEMI], bills: [] });
  const item = () => p.data.income[0];
  const jan21 = p.occurrenceOf(item(), '2027-01-21');
  p.changeOccurrence('income', item(), jan21, { amount: 3193.43, date: '2027-01-20' });
  const [plan] = p.paycheckPlan(3);
  assert.deepEqual(plain(plan.periods.slice(1).map((x) => [x.date, x.amount])),
    [['2027-01-06', 2545.48], ['2027-01-20', 3193.43], ['2027-02-06', 2545.48]]);
  assert.equal(p.amountOn(item(), item().when), 2545.48);   // Jan 6 unchanged
});

test('changing the next one moves its date too, and recording it clears the change', () => {
  const p = at('2026-12-17', { income: [SEMI], bills: [] });
  p.changeOccurrence('income', p.data.income[0], p.data.income[0].when, { amount: 3000, date: '2027-01-05' });
  const item = p.data.income[0];
  assert.equal(item.when.date, '2027-01-05');
  assert.equal(p.amountOn(item, item.when), 3000);
  p.recordScheduled('income', item, { amount: 3000, date: '2027-01-05' });
  const after = p.data.income[0];
  assert.equal(after.when.date, '2027-01-21');
  assert.deepEqual(plain(after.changes), {});
});

test('setting the amount back to usual removes the change', () => {
  const p = at('2026-12-17', { income: [SEMI], bills: [] });
  const occ = p.occurrenceOf(p.data.income[0], '2027-01-21');
  p.changeOccurrence('income', p.data.income[0], occ, { amount: 100 });
  p.changeOccurrence('income', p.data.income[0], occ, { amount: 2545.48 });
  assert.deepEqual(plain(p.data.income[0].changes), {});
});

test('a bill changed for one month counts in the lowest balance and the plan', () => {
  const p = at('2026-12-17', { income: [PAY], bills: [CAR] });
  p.changeOccurrence('bill', p.data.bills[0], p.data.bills[0].when, { amount: 500 });
  const [plan] = p.paycheckPlan(1);
  assert.equal(plan.periods[0].bills[0].amount, 500);
  assert.equal(p.lowestByAccount()[0].amount, 1000 - 500);
});

/* ── The same money in two accounts, and deleting with Undo ── */

const VA = { name: 'VA Benefits', amount: 4587.51, date: '2026-12-29' };
function twoAccounts(server) {
  const p = phone({ now: '2026-12-29T12:00:00', ...(server ? { server } : {}) });
  p.data = { ...p.data, accounts: [{ id: 'r', name: 'RBFCU', type: 'checking', openingBalance: 0 }, { id: 'u', name: 'USAA', type: 'checking', openingBalance: 0 }],
    bills: [], ledger: [], income: [{ id: 'va', name: VA.name, amount: VA.amount, repeat: 'monthly', day: 29, when: on('2026-12-29'), accountId: 'r' }] };
  return p;
}

test('the same name and amount in another account is noticed, in the ledger and on the schedule', () => {
  const p = twoAccounts();
  assert.equal(p.findInOtherAccount('income', { ...VA, accountId: 'u' }), null);
  assert.equal(p.findInOtherAccount('income', { ...VA, accountId: 'u' }, 'near').scheduled, true);
  p.logTransaction({ type: 'income', ...VA, accountId: 'u' });
  const found = p.findInOtherAccount('income', { ...VA, accountId: 'r' });
  assert.equal(found.accountId, 'u');
  assert.equal(found.scheduled, false);
});

test('a different amount, kind, account or date is not taken for the same money', () => {
  const p = twoAccounts();
  p.logTransaction({ type: 'income', ...VA, accountId: 'u' });
  assert.equal(p.findInOtherAccount('income', { ...VA, amount: 100, accountId: 'r' }), null);
  assert.equal(p.findInOtherAccount('bill', { ...VA, accountId: 'r' }), null);
  assert.equal(p.findInOtherAccount('income', { ...VA, accountId: 'u' }), null);
  assert.equal(p.findInOtherAccount('income', { ...VA, date: '2027-01-29', accountId: 'r' }), null);
  assert.ok(p.findInOtherAccount('income', { ...VA, date: '2027-02-28', accountId: 'u' }, 'any'));
});

test('undoing a delete puts the entry and its schedule back', () => {
  const p = twoAccounts();
  const id = p.recordScheduled('income', p.data.income[0], { amount: VA.amount, date: VA.date });
  const undo = p.deleteTransaction(id);
  assert.equal(p.realBalance('r'), 0);
  assert.equal(p.data.income[0].when.due, '2026-12-29');
  undo(); undo();
  assert.equal(p.realBalance('r'), VA.amount);
  assert.equal(p.data.ledger.length, 1);
  assert.equal(p.data.income[0].when.due, '2027-01-29');
});

test('undoing a delete restores both sides of a transfer, and debts and goals', () => {
  const p = twoAccounts();
  p.data = { ...p.data, debts: [{ id: 'd', name: 'D', balance: 400, rate: 0 }], goals: [{ id: 'g', name: 'G', saved: 50, target: 100 }] };
  const t = p.logTransaction({ transferId: 't', type: 'transfer-out', name: 'x', amount: 5, date: VA.date, accountId: 'r' });
  p.logTransaction({ transferId: 't', type: 'transfer-in', name: 'x', amount: 5, date: VA.date, accountId: 'u' });
  const d = p.logTransaction({ type: 'bill', name: 'D', amount: 100, date: VA.date, accountId: 'r', debtId: 'd', debtDelta: 100 });
  const g = p.logTransaction({ type: 'goal', name: 'G', amount: 20, date: VA.date, accountId: 'r', goalId: 'g' });
  const undos = [t, d, g].map((id) => p.deleteTransaction(id));
  assert.equal(p.data.ledger.length, 0);
  assert.equal(p.data.debts[0].balance, 500);
  assert.equal(p.data.goals[0].saved, 30);
  undos.forEach((u) => u());
  assert.equal(p.data.ledger.length, 4);
  assert.equal(p.data.debts[0].balance, 400);
  assert.equal(p.data.goals[0].saved, 50);
});

test('an undone delete reaches the other phone even after the delete synced', async () => {
  const server = new Server();
  const one = twoAccounts(server), two = phone({ now: '2026-12-29T12:00:00', server });
  const id = one.logTransaction({ type: 'income', ...VA, accountId: 'u' });
  await one.syncNow(); await two.syncNow();
  const undo = one.deleteTransaction(id);
  await one.syncNow(); await two.syncNow();
  assert.equal(two.data.ledger.length, 0);
  undo();
  await one.syncNow(); await two.syncNow();
  assert.equal(two.data.ledger.length, 1);
});

test('a scheduled item can be removed and put back', () => {
  const p = twoAccounts();
  const undo = p.removeScheduled('income', 'va');
  assert.equal(p.data.income.length, 0);
  undo(); undo();
  assert.equal(p.data.income.length, 1);
});

test('the paychecks offered for a bill are the ones the plan uses', () => {
  const bill = { ...CAR, id: 'b', name: 'B', day: 10, when: on('2027-01-10') };
  const p = at('2026-12-17', { income: [PAY], bills: [bill] });
  const { usual, earlier } = p.payChoices('a', '2027-01-10');
  assert.deepEqual(plain([usual.date, earlier.date, usual.names]), ['2027-01-07', '2026-12-24', ['Pay']]);
  const dateOf = (payFrom) => {
    p.data = { ...p.data, bills: [{ ...bill, payFrom }] };
    return p.paycheckPlan(3)[0].periods.find((x) => x.bills.some((b) => b.date === '2027-01-10')).date;
  };
  assert.equal(dateOf(null), usual.date);
  assert.equal(dateOf('earlier'), earlier.date);
  assert.equal(p.payChoices('a', '2026-12-24').earlier.date, null);
  assert.equal(p.payChoices('a', '2026-12-20'), null);
  assert.equal(p.payChoices('nope', '2027-01-10'), null);
});

/* ── Bank transactions ───────────────────────────────────── */

const btx = (id, accountId, date, name, amount, more = {}) => ({ id, accountId, date, name, merchant: null, amount, category: null, ...more });

function bankPhone(server) {
  const p = twoAccounts(server);
  p.data = { ...p.data, income: [{ id: 'va', name: 'VA Benefits', amount: 4587.51, repeat: 'monthly', day: 29, when: on('2026-12-29'), accountId: 'u' }],
    bills: [{ id: 'att', name: 'AT&T Internet', amount: 30.26, repeat: 'monthly', day: 30, when: on('2026-12-30'), cat: 'Internet / TV', accountId: 'r' }] };
  return p;
}
const kinds = (plan) => plain(plan.map((x) => [x.tx.id, x.as]));

test('bank transactions are recognized as entered, scheduled, a transfer, or new', () => {
  const p = bankPhone();
  p.logTransaction({ type: 'expense', name: 'HEB', amount: 1.93, date: '2026-12-22', category: 'Groceries', accountId: 'r' });
  const plan = p.planBankReview([
    btx('a', 'r', '2026-12-24', 'H-E-B #123 SAN ANTONIO', 1.93),
    btx('b', 'u', '2026-12-29', 'VACP TREAS 310 XXVA BENEF', -4587.51),
    btx('c', 'r', '2026-12-29', 'ATT* BILL INTERNET', 31.5),
    btx('d', 'u', '2026-12-28', 'ONLINE TRANSFER', 200), btx('e', 'r', '2026-12-29', 'DEPOSIT', -200),
    btx('f', 'r', '2026-12-29', 'HEB GAS', 40, { merchant: 'HEB', category: 'TRANSPORTATION_GAS' }),
    btx('g', 'gone', '2026-12-29', 'X', 5),
  ]);
  assert.deepEqual(kinds(plan).sort(), [['a', 'entered'], ['b', 'scheduled'], ['c', 'scheduled'], ['d', 'transfer'], ['f', 'new']]);
  assert.equal(plan.find((x) => x.tx.id === 'f').category, 'Groceries', 'the category used before wins');
});

test('one entry and one scheduled item each match one transaction only', () => {
  const p = bankPhone();
  p.logTransaction({ type: 'expense', name: 'Anthropic', amount: 10.66, date: '2026-12-24', category: 'Subscriptions', accountId: 'r' });
  const plan = p.planBankReview([btx('a', 'r', '2026-12-24', 'ANTHROPIC', 10.66), btx('b', 'r', '2026-12-24', 'ANTHROPIC', 10.66),
    btx('c', 'r', '2026-12-29', 'ATT INTERNET', 30.26), btx('d', 'r', '2026-12-30', 'ATT INTERNET', 30.26)]);
  assert.deepEqual(kinds(plan), [['a', 'entered'], ['b', 'new'], ['c', 'scheduled'], ['d', 'new']]);
});

test('approving never counts money twice, and undo puts everything back', () => {
  const p = bankPhone();
  p.logTransaction({ type: 'expense', name: 'HEB', amount: 1.93, date: '2026-12-22', category: 'Groceries', accountId: 'r' });
  const list = [btx('a', 'r', '2026-12-24', 'HEB', 1.93), btx('b', 'u', '2026-12-29', 'VA', -4587.51),
    btx('d', 'u', '2026-12-28', 'TRANSFER', 200), btx('e', 'r', '2026-12-29', 'TRANSFER', -200), btx('f', 'r', '2026-12-29', 'Lowes', 47)];
  const before = plain(p.data);
  const undos = p.planBankReview(list).map((x) => p.approveBank(x));
  assert.equal(p.planBankReview(list).length, 0);
  assert.equal(p.realBalance('u').toFixed(2), '4387.51');
  assert.equal(p.realBalance('r').toFixed(2), '151.07');
  assert.equal(p.data.income[0].when.due, '2027-01-29');
  undos.reverse().forEach((u) => u());
  assert.equal(p.planBankReview(list).length, 4);
  assert.deepEqual(plain(p.data.income[0].when), before.income[0].when);
  assert.equal(p.data.ledger.length, 1);
});

test('two phones approving the same bank transaction record it once', async () => {
  const server = new Server();
  const one = bankPhone(server);
  one.saveAppData(); await one.syncNow();
  const two = phone({ now: '2026-12-29T12:00:00', server });
  await two.syncNow();
  const list = [btx('f', 'r', '2026-12-29', 'Lowes', 47), btx('d', 'u', '2026-12-28', 'TRANSFER', 200), btx('e', 'r', '2026-12-29', 'TRANSFER', -200)];
  one.planBankReview(list).forEach((x) => one.approveBank(x));
  two.planBankReview(list).forEach((x) => two.approveBank(x));
  await one.syncNow(); await two.syncNow(); await one.syncNow();
  for (const p of [one, two]) {
    assert.equal(p.data.ledger.length, 3);
    assert.equal(p.realBalance('r'), 153);
  }
});

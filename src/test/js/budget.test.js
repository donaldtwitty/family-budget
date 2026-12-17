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
const source = ['data', 'utils', 'state', 'sync'].map((f) => fs.readFileSync(path.join(JS, `${f}.js`), 'utf8')).join('\n');

/** A stand-in for BudgetController: refuses saves from anyone who is out of date. */
class Server {
  constructor() { this.data = null; this.rev = 'none'; this.online = true; this.loseReply = false; }
  async fetch(url, { method = 'GET', headers, body }) {
    if (!this.online) throw new Error('offline');
    const reply = (status, data) => ({ status, headers: { get: () => this.rev }, json: async () => JSON.parse(data ?? 'null') });
    if (method === 'GET') return this.data ? reply(200, this.data) : reply(204);
    if (headers['X-Budget-Revision'] !== this.rev) return reply(409, this.data);
    this.data = body; this.rev = randomUUID();
    if (this.loseReply) { this.loseReply = false; throw new Error('timeout'); }
    return reply(200, '{}');
  }
}

function phone({ now = '2026-12-17T12:00:00', server = new Server(), store = {} } = {}) {
  const clock = { now };
  class FakeDate extends Date {
    constructor(...a) { a.length ? super(...a) : super(clock.now); }
    static now() { return new Date(clock.now).getTime(); }
  }
  const ctx = vm.createContext({
    Date: FakeDate, Intl, AbortSignal, console: { warn() {}, error() {} }, confirm: () => true,
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    document: { getElementById: () => null }, setTimeout() {}, clearTimeout() {},
    showApiTokenModal() {}, fetch: (u, o) => server.fetch(u, o),
  });
  vm.runInContext(`${source};globalThis.app = { get data() { return AppData; }, set data(d) { AppData = migrateAppData(d); },
    loadAppData, syncNow, saveAppData, logTransaction, recordBillPayment, undoTransaction, getBillStatus,
    safeToSpend, realBalance, getRunningBalances, billsDueSoonCount, unpaidDues }`, ctx);
  ctx.app.loadAppData();
  return Object.assign(ctx.app, { clock, store, server });
}

const CAR = { id: 'car', name: 'Car', amount: 400, day: 19, cat: 'Debt', accountId: 'a' };
const budget = (over = {}) => ({
  accounts: [{ id: 'a', name: 'A', openingBalance: 1000 }, { id: 'b', name: 'B', openingBalance: 0 }],
  bills: [CAR], income: [], goals: [], debts: [], ledger: [], ...over,
});
const paid = (date, bill = CAR) => ({ id: `p${date}`, type: 'bill', billId: bill.id, amount: bill.amount, accountId: 'a', date });
function at(now, over) { const p = phone({ now: `${now}T12:00:00` }); p.data = budget(over); return p; }

/* ── Bills ───────────────────────────────────────────────── */

test('last month\'s payment does not cover this month', () => {
  const p = at('2026-12-17', { ledger: [paid('2026-11-19')] });
  assert.equal(p.getBillStatus(CAR), 'pending');
  assert.equal(p.billsDueSoonCount(), 1);
  assert.equal(p.safeToSpend('a'), 200);
});

test('paying early covers the upcoming due date', () => {
  const p = at('2026-12-17', { ledger: [paid('2026-11-19')] });
  p.recordBillPayment(CAR, { amount: 400, date: '2026-12-17' });
  p.clock.now = '2026-12-19T12:00:00';
  assert.equal(p.getBillStatus(CAR), 'paid');
  assert.equal(p.safeToSpend('a'), 200); // deducted once, not twice
});

test('older payments with no recorded month still count when paid early', () => {
  assert.equal(at('2026-12-19', { ledger: [paid('2026-11-19'), paid('2026-12-17')] }).getBillStatus(CAR), 'paid');
  assert.equal(at('2026-12-19', { ledger: [paid('2026-11-19'), paid('2026-12-02')] }).getBillStatus(CAR), 'paid');
});

test('two part payments do not cover the next month', () => {
  assert.equal(at('2026-12-17', { ledger: [paid('2026-11-19'), paid('2026-11-21')] }).getBillStatus(CAR), 'pending');
});

test('a bill is due on its day and overdue the day after', () => {
  assert.equal(at('2026-12-19').getBillStatus(CAR), 'pending');
  assert.equal(at('2026-12-20').getBillStatus(CAR), 'overdue');
});

test('a missed month stays overdue into the next month, then clears', () => {
  const p = at('2026-12-03', { ledger: [paid('2026-10-19')] });
  assert.equal(p.getBillStatus(CAR), 'overdue');
  p.recordBillPayment(CAR, { amount: 400, date: '2026-12-03' });
  assert.equal(p.getBillStatus(CAR), 'pending'); // December is still owed
});

test('next month\'s bill appears across the month and year boundary', () => {
  const rent = { ...CAR, id: 'rent', day: 1 };
  const p = at('2026-12-30', { bills: [rent], ledger: [paid('2026-12-01', rent)] });
  assert.equal(p.unpaidDues(rent)[0].period, '2027-01');
  assert.equal(p.billsDueSoonCount(), 1);
});

test('a bill due on the 31st falls on the last day of short months', () => {
  const bill = { ...CAR, day: 31 };
  const due = at('2027-02-10', { bills: [bill] }).unpaidDues(bill)[0].date;
  assert.equal(`${due.getMonth() + 1}/${due.getDate()}`, '2/28');
});

test('a pending bill is held back only once its paycheck arrives', () => {
  const income = [{ id: 'pay', name: 'Pay', amount: 900, day: 15, accountId: 'a' }];
  const p = at('2026-12-16', { income });
  assert.equal(p.safeToSpend('a'), 1000);
  p.logTransaction({ type: 'income', name: 'Pay', amount: 900, date: '2026-12-15', accountId: 'a', incomeId: 'pay' });
  assert.equal(p.safeToSpend('a'), 1500);
});

/* ── Register, debts, goals ──────────────────────────────── */

test('the register matches the account balances', () => {
  const p = at('2026-12-17', { ledger: [
    { id: '1', name: 'x', type: 'transfer-out', amount: 100, accountId: 'a', date: '2026-12-10' },
    { id: '2', name: 'x', type: 'transfer-in', amount: 100, accountId: 'b', date: '2026-12-10' }] });
  assert.deepEqual({ ...p.getRunningBalances()[0].runningBalance }, { a: 900, b: 100 });
  assert.equal(p.realBalance('a'), 900);
  assert.equal(p.realBalance('b'), 100);
});

test('undoing a payment restores exactly what it took off the debt', () => {
  const bill = { ...CAR, debtId: 'loan' };
  const p = at('2026-12-17', { bills: [bill], debts: [{ id: 'loan', name: 'Loan', balance: 250, payment: 400, rate: 0, day: 19 }] });
  const id = p.recordBillPayment(bill, { amount: 400, date: '2026-12-17' });
  assert.equal(p.data.debts[0].balance, 0);
  p.undoTransaction(id);
  assert.equal(p.data.debts[0].balance, 250);
  assert.equal(p.data.ledger.length, 0);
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
  const { one, two } = await pair({ bills: [bill], debts: [{ id: 'loan', name: 'Loan', balance: 5000, payment: 400, rate: 0, day: 19 }] });
  one.recordBillPayment(one.data.bills[0], { amount: 400, date: '2026-12-17' });
  two.recordBillPayment(two.data.bills[0], { amount: 400, date: '2026-12-17' });
  await one.syncNow(); await two.syncNow(); await one.syncNow();
  for (const p of [one, two]) {
    assert.equal(p.data.ledger.length, 1);
    assert.equal(p.data.debts[0].balance, 4600);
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

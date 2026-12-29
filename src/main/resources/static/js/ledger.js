/**
 * ledger.js — The ledger (home), Scheduled and More screens, and their forms.
 * The math lives in schedule.js.
 */

/* eslint-disable no-unused-vars */

const LEDGER_PAGE = 60;
let ledgerLimit   = LEDGER_PAGE;
const ACCOUNTS_OPEN_KEY = 'family-budget-accounts-open';

function _accountName(id) { return AppData.accounts.find((a) => a.id === id)?.name || ''; }

/** "Fri, Dec 19", with the year when it isn't this one. */
function dayLabel(iso) {
  const d = parseISO(iso);
  const opts = { weekday: 'short', month: 'short', day: 'numeric' };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString('en-US', opts);
}

/* ── Header ──────────────────────────────────────────────── */

function updateHeader() {
  const checking = checkingBalance(), savings = savingsBalance();
  const lows = lowestByAccount();
  const { amount, until } = lowestAhead();
  const LOW_ROWS = 3;
  const lowRow = (r) => `
    <div class="hdr-low__row">
      <span>${esc(_accountName(r.accountId))}<span class="hdr-low__date">${r.until ? (r.until === todayISO() ? 'before today' : `before ${shortDate(parseISO(r.until))}`) : 'next 30 days'}</span></span>
      <strong class="${r.amount < 0 ? 'hdr-fig__value--low' : ''}">${fmt(r.amount)}</strong>
    </div>`;
  const lowest = lows.length ? `
    <div class="hdr-low hdr-low--list">
      <p class="hdr-low__title">Lowest before Paycheck</p>
      ${lows.slice(0, LOW_ROWS).map(lowRow).join('')}
      ${lows.length > LOW_ROWS ? `<p class="hdr-low__more">and ${lows.length - LOW_ROWS} more on the Scheduled tab</p>` : ''}
    </div>` : `
    <div class="hdr-low">
      <span>${until ? `Lowest before Paycheck <span class="hdr-low__date">${shortDate(parseISO(until.date))}</span>` : 'Lowest, next 30 days'}</span>
      <strong class="${amount < 0 ? 'hdr-fig__value--low' : ''}">${fmt(amount)}</strong>
    </div>`;
  const figure = (label, value) => `
    <div>
      <p class="hdr-fig__label">${label}</p>
      <p class="hdr-fig__value ${value < 0 ? 'hdr-fig__value--low' : ''}">${fmt(value)}</p>
    </div>`;
  const open  = localStorage.getItem(ACCOUNTS_OPEN_KEY) === '1';
  const group = (type, title) => {
    const list = AppData.accounts.filter((a) => accountType(a.id) === type);
    return list.length ? `
      <p class="acct-group">${title}</p>
      ${list.map((a) => `
        <button class="acct-row" data-action="edit-account" data-id="${esc(a.id)}">
          <span>${esc(a.name)}</span><strong>${fmt(realBalance(a.id))}</strong>
        </button>`).join('')}` : '';
  };
  document.getElementById('hdr-figures').innerHTML = `
    <div class="hdr-figures">${figure('Checking Balance', checking)}${figure('Savings Balance', savings)}</div>
    ${lowest}
    <button class="acct-toggle" data-action="toggle-accounts" aria-expanded="${open}" aria-controls="acct-panel">
      <span>Accounts (${AppData.accounts.length})</span>${ICON_CHEVRON_RIGHT}
    </button>
    <div class="acct-panel" id="acct-panel"${open ? '' : ' hidden'}>
      ${group('checking', 'Checking')}${group('savings', 'Savings')}
      <button class="acct-row acct-row--add" data-action="add-account">+ Add account</button>
    </div>`;
}

/** Opens or closes the account list in the header; remembered on this device. */
function toggleAccounts() {
  const open = localStorage.getItem(ACCOUNTS_OPEN_KEY) === '1';
  localStorage.setItem(ACCOUNTS_OPEN_KEY, open ? '0' : '1');
  updateHeader();
}

/* ── Ledger screen ───────────────────────────────────────── */

function _money(amount, isIn) {
  return `<span class="led-row__amt ${isIn ? 'led-row__amt--in' : ''}">${isIn ? '+' : '−'}${fmt(amount)}</span>`;
}

/** The running balance after an entry, labeled when it is the savings total. */
function _balance(amount, type) {
  return `<span class="led-row__bal ${amount < 0 ? 'led-row__bal--low' : ''}">${type === 'savings' ? 'Savings ' : ''}${fmt(amount)}</span>`;
}

/** Paid / Got it button for a scheduled item's next occurrence. */
function _doneButton(kind, item) {
  return `<button class="led-done" data-action="quick-record" data-kind="${kind}" data-id="${esc(item.id)}">${kind === 'income' ? 'Got it' : 'Paid'}</button>`;
}

function _entryRow({ entry: e, type, balance }) {
  const from     = e.transferId && e.type === 'transfer-in' && AppData.ledger.find((x) => x.transferId === e.transferId && x.type === 'transfer-out');
  // A transfer inside checking (or inside savings) is one row with no change to the total
  const transfer = from && accountType(from.accountId) === type;
  const sub      = transfer
    ? `${_accountName(from.accountId)} to ${_accountName(e.accountId)}`
    : [_accountName(e.accountId), catDisplayName(e.category), e.note].filter(Boolean).join(' · ');
  return `
    <button class="led-row" data-action="edit-entry" data-id="${esc(e.id)}">
      <span class="led-row__main">
        <span class="led-row__name">${esc(transfer ? 'Transfer' : e.name)}</span>
        <span class="led-row__sub">${esc(sub)}</span>
      </span>
      <span class="led-row__nums">${transfer ? `<span class="led-row__amt">${fmt(e.amount)}</span>` : _money(e.amount, signedAmount(e) > 0)}${_balance(balance, type)}</span>
    </button>`;
}

function _startCard() {
  return `
    <div class="card">
      <p class="led-start__title">What's in the bank right now?</p>
      <p class="led-start__text">Enter today's balance for ${esc(AppData.accounts[0].name)}. Everything you record adds to it or subtracts from it, and it never resets.</p>
      <label class="form-label" for="f-start">Balance today ($)</label>
      <input id="f-start" class="form-input" type="number" step="0.01" placeholder="0.00" inputmode="decimal" />
      <button class="btn btn--primary mt-8" data-action="save-start">Start my ledger</button>
    </div>`;
}

function renderLedger() {
  const today  = todayISO();
  const isNew  = !AppData.ledger.length && AppData.accounts.every((a) => !Number(a.openingBalance));
  const rows   = ledgerRows();
  let lastDate = '';
  const past   = rows.slice(0, ledgerLimit).map((r) => {
    const head = r.entry.date === lastDate ? ''
      : `<p class="led-date">${r.entry.date === today ? 'Today' : dayLabel(r.entry.date)}</p>`;
    lastDate = r.entry.date;
    return head + _entryRow(r);
  }).join('');

  return `
    ${isNew ? _startCard() : ''}
    ${bankCard()}
    ${_dueNowCard()}
    ${past ? `<div class="led-list">${past}</div>` : '<div class="empty-state">No entries yet. Tap + to add one.</div>'}
    ${rows.length > ledgerLimit ? '<button class="led-more" data-action="older-entries">Show older entries</button>' : ''}`;
}

/**
 * Paychecks and bills due today or late, at the top of the ledger, so recording one
 * is a single tap and there's no need to add it again with +.
 */
function _dueNowCard() {
  const today = todayISO();
  const due = ['income', 'bill'].flatMap((kind) => scheduleList(kind)
    .filter((i) => i.when && i.when.date <= today).map((item) => ({ kind, item })))
    .sort((a, b) => (a.kind === 'income' ? 0 : 1) - (b.kind === 'income' ? 0 : 1) || a.item.when.date.localeCompare(b.item.when.date));
  if (!due.length) return '';
  const row = ({ kind, item }) => {
    const late = item.when.date < today;
    return `
      <div class="led-row">
        <button class="led-row__main" data-action="open-upcoming" data-kind="${kind}" data-id="${esc(item.id)}">
          <span class="led-row__name">${esc(item.name)}${item.auto ? ' <span class="auto-badge">AUTO</span>' : ''}</span>
          <span class="led-row__sub">${late ? `<span class="led-late">Late, was ${dayLabel(item.when.date)}</span>` : 'Due today'} · ${esc(_accountName(item.accountId))}</span>
        </button>
        <span class="led-row__nums">${_money(amountOn(item, item.when), kind === 'income')}</span>
        ${_doneButton(kind, item)}
      </div>`;
  };
  return `
    <div class="due-now">
      <p class="due-now__title">Due now</p>
      <div class="led-list">${due.map(row).join('')}</div>
      <p class="due-now__hint">Different amount? Tap the name first.</p>
    </div>`;
}

/* ── Scheduled screen ────────────────────────────────────── */

function renderScheduled() {
  const today   = todayISO();
  const section = (kind, title, addLabel) => {
    const items = scheduleList(kind)
      .filter((i) => i.when || i.repeat !== 'once')
      .sort((a, b) => (a.when?.date || '0').localeCompare(b.when?.date || '0'));
    const row = (i) => {
      const late = i.when && i.when.date < today;
      const when = !i.when ? '<span class="led-late">Needs a date</span>'
        : late ? `<span class="led-late">Late, was ${dayLabel(i.when.date)}</span>`
        : i.when.date === today ? 'Today' : dayLabel(i.when.date);
      return `
        <div class="led-row">
          <button class="led-row__main" data-action="open-upcoming" data-kind="${kind}" data-id="${esc(i.id)}">
            <span class="led-row__name">${esc(i.name)}${i.auto ? ' <span class="auto-badge">AUTO</span>' : ''}</span>
            <span class="led-row__sub">${when} · ${REPEATS[i.repeat]} · ${esc(_accountName(i.accountId))}</span>
          </button>
          <span class="led-row__nums">${_money(amountOn(i, i.when), kind === 'income')}</span>
          ${i.when ? _doneButton(kind, i) : '<span class="led-done led-done--none"></span>'}
        </div>`;
    };
    return `
      <p class="section-heading mt-6">${title}</p>
      ${items.length ? `<div class="led-list">${items.map(row).join('')}</div>` : '<div class="empty-state">None yet.</div>'}
      <button class="btn btn--outline-green btn--icon mt-8" data-action="add-scheduled" data-kind="${kind}">${ICON_PLUS} ${addLabel}</button>`;
  };
  const view = scheduledView();
  const toggle = `
    <div class="seg" role="group" aria-label="Show scheduled items">
      <button class="seg__btn${view === 'paycheck' ? ' seg__btn--on' : ''}" data-action="sched-view" data-view="paycheck" aria-pressed="${view === 'paycheck'}">By paycheck</button>
      <button class="seg__btn${view === 'date' ? ' seg__btn--on' : ''}" data-action="sched-view" data-view="date" aria-pressed="${view === 'date'}">By date</button>
    </div>`;
  if (view === 'paycheck') {
    return toggle + '<p class="sched-hint">Each bill comes out of the last paycheck before it\'s due. Tap a bill to change it.</p>'
      + _renderPaycheckPlan();
  }
  return toggle + '<p class="sched-hint">Tap Paid or Got it when it happens, and it goes into the ledger. Tap the name to change the date or amount.</p>'
    + section('income', 'Money coming in', 'Add a paycheck') + section('bill', 'Bills', 'Add a bill');
}

/* ── Paycheck plan ───────────────────────────────────────── */

const SCHED_VIEW_KEY = 'family-budget-sched-view';

/** 'paycheck' (bills grouped under the check that pays them) or 'date' (one list). */
function scheduledView() {
  try { return localStorage.getItem(SCHED_VIEW_KEY) === 'date' ? 'date' : 'paycheck'; } catch { return 'paycheck'; }
}

function setScheduledView(view) {
  localStorage.setItem(SCHED_VIEW_KEY, view === 'date' ? 'date' : 'paycheck');
}

let planChecks = 2;

function showMorePaychecks() { planChecks += 2; }

function _renderPaycheckPlan() {
  const add = `
    <div class="plan-add">
      <button class="btn btn--outline-green btn--icon" data-action="add-scheduled" data-kind="income">${ICON_PLUS} Add a paycheck</button>
      <button class="btn btn--outline-green btn--icon" data-action="add-scheduled" data-kind="bill">${ICON_PLUS} Add a bill</button>
    </div>`;
  const plans = paycheckPlan(planChecks + 1);
  if (!plans.length) {
    return `<div class="empty-state">Add your paycheck and it shows which bills each paycheck covers and what's left.</div>` + add;
  }
  const many = plans.length > 1;
  const more = plans.some((p) => p.periods.length > planChecks + 1);
  return plans.map(({ accountId, periods }) =>
    (many ? `<p class="section-heading mt-6">${esc(_accountName(accountId))}</p>` : '')
    + periods.slice(0, planChecks + 1).map((p) => _paycheckCard(p)).join('')).join('')
    + (more ? '<button class="led-more" data-action="more-paychecks">Show more paychecks</button>' : '')
    + add;
}

function _paycheckCard(p) {
  const today = todayISO();
  const now   = p.date === null;
  const lateIncome = !now && p.income.some((r) => r.date < today);
  const title = now ? 'Before the next paycheck'
    : `${p.date === today ? 'Today' : dayLabel(p.date)}${lateIncome ? ' <span class="led-late">(late)</span>' : ''}`;
  const source = now ? 'Balance now' : p.income.map((r) =>
    `<button class="plan-card__pay" data-action="open-upcoming" data-kind="income" data-id="${esc(r.item.id)}" data-due="${esc(r.when.due)}">${esc(r.item.name)}${p.income.length > 1 ? ` ${fmt(r.amount)}` : ''}${r.amount !== r.item.amount ? ' <span class="plan-card__changed">changed</span>' : ''}</button>`).join('');
  const bill = ({ item, when, date, amount, late, early }) => `
    <div class="led-row">
      <button class="led-row__main" data-action="open-upcoming" data-kind="bill" data-id="${esc(item.id)}" data-due="${esc(when.due)}">
        <span class="led-row__name">${esc(item.name)}${item.auto ? ' <span class="auto-badge">AUTO</span>' : ''}${amount !== item.amount ? ' <span class="plan-card__changed">changed</span>' : ''}</span>
        <span class="led-row__sub">${late ? `<span class="led-late">Late, was ${dayLabel(date)}</span>` : `Due ${date === today ? 'today' : dayLabel(date)}`}${early ? ' · set aside early' : ''}</span>
      </button>
      <span class="led-row__nums">${_money(amount, false)}</span>
      ${item.when && item.when.date === date ? _doneButton('bill', item) : '<span class="led-done led-done--none"></span>'}
    </div>`;
  const left = `<span class="plan-left${p.left < 0 ? ' plan-left--short' : ''}">${fmt(p.left)}</span>`;
  return `
    <div class="plan-card${now ? ' plan-card--now' : ''}">
      <div class="plan-card__head">
        <div>
          <p class="plan-card__when">${now ? '' : 'Paycheck · '}${title}</p>
          <div class="plan-card__source">${source}</div>
        </div>
        <span class="plan-card__amount">${now ? fmt(p.amount) : '+' + fmt(p.amount)}</span>
      </div>
      ${p.bills.length ? `<div class="led-list">${p.bills.map(bill).join('')}</div>`
        : `<p class="plan-card__none">${now ? 'No bills due before then.' : 'No bills due from this check.'}</p>`}
      <div class="plan-card__foot">
        <span>${now ? 'Left before payday' : 'Left from this check'}</span>${left}
      </div>
      ${now ? '' : `<p class="plan-card__after">Account after these bills: ${fmt(p.balanceAfter)}</p>`}
    </div>`;
}

/* ── More screen ─────────────────────────────────────────── */

function renderMore() {
  const group = (title, items) => `
    <p class="section-heading mt-6">${title}</p>
    <div class="led-list">${items.map(([label, attrs]) => `<button class="more-row" ${attrs}>${label}${ICON_CHEVRON_RIGHT}</button>`).join('')}</div>`;
  return group('Plan', [
    ['Savings goals', 'data-action="set-tab" data-tab="goals"'],
    ['Debts', 'data-action="set-tab" data-tab="debts"'],
    ['Spending limits', 'data-action="show-budget-settings"'],
    ['This year so far', 'data-action="show-ytd-summary"'],
  ]) + group('Bring in and take out', [
    ...(Bank?.enabled ? [
      ['Bank connections', 'data-action="set-tab" data-tab="banks"'],
      ['Bank transactions to review', 'data-action="set-tab" data-tab="review"'],
    ] : []),
    ['Import bank CSV', 'data-action="start-csv-import"'],
    ['Export ledger', 'data-action="export-csv"'],
  ]) + group('People', [
    ['Household and members', 'data-action="show-household"'],
    ['Your account', 'data-action="show-account"'],
  ]) + group('This app', [
    ['PIN lock', 'data-action="show-pin-settings"'],
    ['Bill reminders', 'data-action="enable-notifications"'],
    ['Install on your phone', 'data-action="show-install"'],
  ]);
}

/* ── Starting balance ────────────────────────────────────── */

function saveStartingBalance() {
  const amount = parseFloat(val('f-start'));
  if (Number.isNaN(amount)) { alert('Please enter the balance your bank shows.'); return; }
  const first = AppData.accounts[0].id;
  AppData.accounts = AppData.accounts.map((a) => a.id === first ? { ...a, openingBalance: amount } : a);
  saveAppData();
}

/* ── Add an entry ────────────────────────────────────────── */

function _repeatOptions(sel) {
  return Object.entries(REPEATS).map(([k, label]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${label}</option>`).join('');
}

/**
 * Category choices for money going out, grouped as Bills, Everyday spending and Your categories.
 * A category no longer on the list (an older one) stays as a choice so nothing changes by itself.
 */
function _spendCatOptions(sel) {
  const cats = allSpendingCategories();
  const option = (c) => `<option value="${esc(c.name)}"${c.name === sel ? ' selected' : ''}>${esc(catDisplayName(c.name))}</option>`;
  const group = (key, label) => {
    const list = cats.filter((c) => c.group === key);
    return list.length ? `<optgroup label="${label}">${list.map(option).join('')}</optgroup>` : '';
  };
  const kept = sel && !cats.some((c) => c.name === sel) ? `<option value="${esc(sel)}" selected>${esc(sel)}</option>` : '';
  return `<option value="">Choose…</option>${kept}`
    + group('bills', 'Bills') + group('everyday', 'Everyday spending') + group('custom', 'Your categories');
}

/** @param {'out'|'in'} dir @param {object} [draft] values to keep when switching direction */
/** The three big choices at the top of the Add form: money out, money in, transfer. */
function entryTypePicker(selected) {
  const choice = (type, label, icon, action) => `
    <button class="type-pick__btn type-pick__btn--${type}${selected === type ? ' is-on' : ''}" aria-pressed="${selected === type}" ${action}>
      <span class="type-pick__icon">${icon}</span><span class="type-pick__label">${label}</span>
    </button>`;
  return `
    <div class="type-pick" role="group" aria-label="Type of entry">
      ${choice('out', 'Money out', ICON_MONEY_OUT, 'data-action="entry-dir" data-dir="out"')}
      ${choice('in', 'Money in', ICON_MONEY_IN, 'data-action="entry-dir" data-dir="in"')}
      ${choice('transfer', 'Transfer', ICON_TRANSFER, 'data-action="show-transfer"')}
    </div>`;
}

function showEntryForm(dir = 'out', draft = {}) {
  const isOut = dir === 'out';
  showModal('Add to ledger', `
    ${entryTypePicker(dir)}
    <div><label class="form-label" for="f-name">${isOut ? 'Paid to' : 'From'}</label><input id="f-name" class="form-input" type="text" value="${esc(draft.name || '')}" placeholder="${isOut ? 'e.g. H-E-B, Electric' : 'e.g. Paycheck'}" autocomplete="off" /></div>
    <div class="form-grid-2">
      <div><label class="form-label" for="f-amount">Amount ($)</label><input id="f-amount" class="form-input" type="number" value="${esc(draft.amount || '')}" placeholder="0.00" min="0" step="0.01" inputmode="decimal" /></div>
      <div><label class="form-label" for="f-date">Date</label><input id="f-date" class="form-input" type="date" value="${esc(draft.date || todayISO())}" /></div>
    </div>
    ${isOut ? `<div><label class="form-label" for="f-category">Category</label><select id="f-category" class="form-input">${_spendCatOptions(draft.category)}</select></div>` : ''}
    <div><label class="form-label" for="f-account">Account</label><select id="f-account" class="form-input">${newAccountOptions(draft.accountId)}</select></div>
    <div><label class="form-label" for="f-note">Note <span class="form-hint-inline">(optional)</span></label><input id="f-note" class="form-input" type="text" value="${esc(draft.note || '')}" autocomplete="off" /></div>
    <button class="btn btn--primary" data-action="save-entry" data-dir="${dir}">Save</button>
    <button class="btn btn--subtle" data-action="add-scheduled" data-kind="${isOut ? 'bill' : 'income'}">${isOut ? 'A bill that repeats? Set it up instead' : 'A paycheck that repeats? Set it up instead'}</button>
    ${isOut ? `
      <button class="btn btn--subtle" data-action="start-receipt-scan">Scan a receipt instead</button>
      <button class="btn btn--subtle" data-action="add-custom-cat">Add a category</button>` : ''}
  `);
}

/** Shows the second day box only for "twice a month". */
function _watchRepeat() {
  const sel = document.getElementById('f-repeat'), wrap = document.getElementById('f-day2-wrap');
  const toggle = () => { wrap.hidden = sel.value !== 'semimonthly'; };
  sel.addEventListener('change', toggle);
  toggle();
}

function switchEntryDir(dir) {
  showEntryForm(dir, {
    name: val('f-name'), amount: val('f-amount'), date: val('f-date'), category: val('f-category'),
    accountId: val('f-account'), note: val('f-note'),
  });
}

/** Reads the repeat fields shared by both forms; null (after telling the user) if they don't make sense. */
function _readSchedule() {
  const repeat = val('f-repeat'), date = val('f-date'), day2 = Math.round(numVal('f-day2'));
  if (!date && repeat !== 'varies') { alert('Please choose a date.'); return null; }
  if (repeat === 'semimonthly' && (day2 < 1 || day2 > 31 || day2 === parseISO(date).getDate())) {
    alert('Please enter the other day of the month it happens.'); return null;
  }
  const out = { repeat, when: date ? { due: date, date } : null };
  if (date) out.day = parseISO(date).getDate();
  if (repeat === 'semimonthly') out.day2 = day2;
  return out;
}

function saveEntry(dir) {
  const name = val('f-name'), amount = numVal('f-amount'), note = val('f-note');
  const accountId = val('f-account'), category = val('f-category');
  if (!name || amount <= 0) { alert('Please enter a name and an amount.'); return; }
  if (dir === 'out' && !category) { alert('Please choose a category.'); return; }
  if (!accountId) { alert('Please choose an account.'); return; }
  const date = val('f-date');
  if (!date) { alert('Please choose a date.'); return; }
  // A future date is a one-off planned ahead: it waits on the Scheduled tab until it happens
  const schedule = { repeat: 'once', when: { due: date, date }, day: parseISO(date).getDate() };
  const happened = date <= todayISO();
  const entry = { dir, name, amount, note, accountId, category, schedule, date, happened };

  const other = findInOtherAccount(dir === 'out' ? 'bill' : 'income', entry, 'near');
  if (other) { askOtherAccount(other, accountId, () => _matchThenFinish(entry)); return; }
  _matchThenFinish(entry);
}

/** Something that already happened may be a paycheck or bill that is waiting on the Scheduled tab. */
function _matchThenFinish(entry) {
  const { dir, name, amount, date, accountId, happened } = entry;
  const kind  = dir === 'out' ? 'bill' : 'income';
  const match = happened && findScheduledMatch(kind, { name, amount, date, accountId });
  if (match) { _askSameAsScheduled(kind, match, entry); return; }
  _finishEntry(entry);
}

function _finishEntry({ dir, name, amount, note, accountId, category, schedule, date, happened }) {
  if (schedule.repeat === 'once' && happened) {
    logTransaction(dir === 'out'
      ? { type: 'expense', name, amount, date, category, accountId, note }
      : { type: 'income', name, amount, date, category: 'Income', accountId, note });
  } else {
    const kind = dir === 'out' ? 'bill' : 'income';
    const item = { id: uid(), name, amount, accountId, ...schedule };
    if (dir === 'out') item.cat = category;
    scheduleList(kind).push(item);
    if (happened) recordScheduled(kind, item, { amount, date, note });
    else saveAppData();
  }
  hideModal();
}

/* ── "Is this the same one?" ─────────────────────────────── */

let _pendingMatch = null;
let _addAnyway = null;

/**
 * The same name and amount is already in another account: ask before counting it twice.
 * @param {object} other from findInOtherAccount
 * @param {string} accountId where this one is going
 * @param {Function} proceed runs if both are real
 * @param {{kind: string, id: string}} [item] the scheduled item being recorded, if that is what this is
 */
function askOtherAccount(other, accountId, proceed, item) {
  _addAnyway = proceed;
  const there = esc(_accountName(other.accountId)), here = esc(_accountName(accountId));
  const when  = other.date ? ` ${other.scheduled ? 'for' : 'on'} ${dayLabel(other.date)}` : '';
  showModal(`Already in ${_accountName(other.accountId)}?`, `
    <p class="match-text"><strong>${esc(other.name)}</strong> ${fmt(other.amount)} is already ${other.scheduled ? 'scheduled' : 'recorded'} in <strong>${there}</strong>${when}.
      Is this the same money?</p>
    <button class="btn btn--primary" data-action="hide-modal">Yes, don't add it again</button>
    <button class="btn btn--subtle" data-action="add-anyway">No, add it to ${here} too</button>
    ${item ? `<p class="form-hint">If it never goes into ${here}, take it off that account's schedule:</p>
    <button class="btn btn--subtle" data-action="del-scheduled" data-kind="${item.kind}" data-id="${esc(item.id)}">Remove from schedule</button>` : ''}`);
}

function addAnyway() {
  const proceed = _addAnyway;
  _addAnyway = null;
  hideModal();
  if (proceed) proceed();
}

/** Entering by hand something that looks like a scheduled paycheck or bill: ask before adding it twice. */
function _askSameAsScheduled(kind, item, entry) {
  _pendingMatch = { type: 'entry', kind, item, entry };
  const isIn = kind === 'income';
  showModal('Is this the scheduled one?', `
    <p class="match-text">You have <strong>${esc(item.name)}</strong> scheduled for ${dayLabel(item.when.date)} (${fmt(item.amount)}).
      Is this ${fmt(entry.amount)} ${isIn ? 'that paycheck' : 'that bill'}?</p>
    <button class="btn btn--primary" data-action="resolve-match" data-choice="yes">Yes, mark it ${isIn ? 'received' : 'paid'}</button>
    <button class="btn btn--subtle" data-action="resolve-match" data-choice="no">No, it's something else</button>
    <p class="sync-note">Either way, ${fmt(entry.amount)} goes into the ledger once.</p>`);
}

/** Scheduling something that was already entered by hand: ask before counting it twice. */
function _askAlreadyRecorded(kind, item, recorded) {
  _pendingMatch = { type: 'scheduled', kind, item, recorded };
  const isIn = kind === 'income';
  const once = item.repeat === 'once';
  showModal('Already in the ledger?', `
    <p class="match-text"><strong>${esc(recorded.name)}</strong> ${isIn ? '+' : '−'}${fmt(recorded.amount)} was already recorded on ${dayLabel(recorded.date)}.
      Is that this ${isIn ? 'paycheck' : 'bill'}?</p>
    <button class="btn btn--primary" data-action="resolve-match" data-choice="yes">${once ? "Yes, don't add it again" : `Yes, start with the next one`}</button>
    <button class="btn btn--subtle" data-action="resolve-match" data-choice="no">No, add it as well</button>`);
}

function resolveMatch(choice) {
  const m = _pendingMatch;
  _pendingMatch = null;
  if (!m) { hideModal(); return; }
  const same = choice === 'yes';
  if (m.type === 'entry') {
    if (same) {
      const { amount, date, note } = m.entry;
      recordScheduled(m.kind, m.item, { amount, date, note });
      hideModal();
    } else {
      _finishEntry(m.entry);
    }
    return;
  }
  if (same) {
    scheduleAfterRecorded(m.kind, m.item, m.recorded);
    saveAppData();
  } else {
    scheduleList(m.kind).push(m.item);
    saveAppData();
  }
  hideModal();
}

/* ── Coming-up item: record, move or skip ────────────────── */

function openUpcoming(kind, id, due, mode) {
  const item = findScheduled(kind, id);
  if (!item) return;
  const isIn  = kind === 'income', today = todayISO();
  const occ   = due ? occurrenceOf(item, due) : item.when;
  if (occ && mode !== 'record' && occ.date > today) { _showChangeOne(kind, item, occ); return; }
  const when  = item.when?.date;
  const attrs = `data-kind="${kind}" data-id="${esc(id)}"`;
  showModal(item.name, `
    <p class="form-hint">${when ? `Expected ${dayLabel(when)}` : 'No date set'} · ${REPEATS[item.repeat]}</p>
    <div class="form-grid-2">
      <div><label class="form-label" for="f-amount">Actual amount ($)</label><input id="f-amount" class="form-input" type="number" value="${amountOn(item, item.when)}" min="0" step="0.01" inputmode="decimal" /></div>
      <div><label class="form-label" for="f-date">${isIn ? 'Date received' : 'Date paid'}</label><input id="f-date" class="form-input" type="date" max="${today}" value="${when && when < today ? when : today}" /></div>
    </div>
    <div><label class="form-label" for="f-note">Note <span class="form-hint-inline">(optional)</span></label><input id="f-note" class="form-input" type="text" autocomplete="off" /></div>
    <button class="btn btn--primary" data-action="record-upcoming" ${attrs}>${isIn ? 'Money received' : 'Mark as paid'}</button>
    <hr class="sync-divider" />
    <div><label class="form-label" for="f-move">${when ? 'Different date this time?' : 'When do you expect it?'}</label><input id="f-move" class="form-input" type="date" value="${when || ''}" /></div>
    <button class="btn btn--subtle" data-action="move-upcoming" ${attrs}>${when ? 'Move this one only' : 'Set date'}</button>
    ${when ? `<button class="btn btn--subtle" data-action="skip-upcoming" ${attrs}>Skip this one</button>` : ''}
    <button class="btn btn--subtle" data-action="edit-scheduled" ${attrs}>Edit amount or schedule</button>
  `);
}

/** A future paycheck or bill: change this one's amount or date, without touching the rest. */
function _showChangeOne(kind, item, occ) {
  const isIn  = kind === 'income';
  const isNext = item.when && item.when.due === occ.due;
  const attrs = `data-kind="${kind}" data-id="${esc(item.id)}" data-due="${esc(occ.due)}"`;
  const changed = item.changes?.[occ.due];
  showModal(item.name, `
    <p class="form-hint">${isIn ? 'Paycheck' : 'Bill'} on ${dayLabel(occ.date)}${occ.date !== occ.due ? ` (moved from ${dayLabel(occ.due)})` : ''} · usually ${fmt(item.amount)}, ${REPEATS[item.repeat].toLowerCase()}</p>
    <div class="form-grid-2">
      <div><label class="form-label" for="f-amount">Amount this time ($)</label><input id="f-amount" class="form-input" type="number" value="${amountOn(item, occ)}" min="0" step="0.01" inputmode="decimal" /></div>
      <div><label class="form-label" for="f-date">Date this time</label><input id="f-date" class="form-input" type="date" value="${occ.date}" /></div>
    </div>
    <button class="btn btn--primary" data-action="save-change-one" ${attrs}>Save for this one only</button>
    ${changed ? `<button class="btn btn--subtle" data-action="reset-change-one" ${attrs}>Back to the usual ${fmt(item.amount)} on ${dayLabel(occ.due)}</button>` : ''}
    <hr class="sync-divider" />
    <button class="btn btn--subtle" data-action="edit-scheduled" data-kind="${kind}" data-id="${esc(item.id)}">Change every ${isIn ? 'paycheck' : 'bill'} (usual amount or schedule)</button>
    ${isNext ? `
      <button class="btn btn--subtle" data-action="open-upcoming" data-mode="record" data-kind="${kind}" data-id="${esc(item.id)}">${isIn ? 'Came early? Mark it received' : 'Paid early? Mark it paid'}</button>
      <button class="btn btn--subtle" data-action="skip-upcoming" data-kind="${kind}" data-id="${esc(item.id)}">Skip this one</button>` : ''}
  `);
}

function saveChangeOne(kind, id, due, reset) {
  const item = findScheduled(kind, id);
  const occ  = item && occurrenceOf(item, due);
  if (!occ) { hideModal(); return; }
  if (reset) { changeOccurrence(kind, item, occ, { amount: null, date: null }); hideModal(); return; }
  const amount = numVal('f-amount'), date = val('f-date');
  if (amount <= 0) { alert('Please enter a valid amount.'); return; }
  if (!date) { alert('Please choose a date.'); return; }
  changeOccurrence(kind, item, occ, { amount, date });
  hideModal();
}

function recordUpcoming(kind, id) {
  const item = findScheduled(kind, id);
  const amount = numVal('f-amount'), date = val('f-date');
  if (amount <= 0) { alert('Please enter a valid amount.'); return; }
  if (!date || date > todayISO()) { alert('Use today or an earlier date. To change a future date, use the box below.'); return; }
  _recordOnce(kind, item, { amount, date, note: val('f-note') });
}

/** Records a scheduled item, unless the same money already went into another account. */
function _recordOnce(kind, item, details) {
  const save = () => {
    const entryId = recordScheduled(kind, item, details);
    hideModal();
    showUndoToast(entryId, `${kind === 'income' ? 'Received' : 'Paid'} ${item.name}`);
  };
  const other = findInOtherAccount(kind, { name: item.name, accountId: item.accountId, ...details });
  if (other) askOtherAccount(other, item.accountId, save, { kind, id: item.id }); else save();
}

function quickRecord(kind, id) {
  const item = findScheduled(kind, id);
  if (!item) return;
  _recordOnce(kind, item, { amount: amountOn(item, item.when), date: todayISO() });
}

function moveUpcoming(kind, id) {
  const date = val('f-move');
  if (!date) { alert('Please choose a date.'); return; }
  moveScheduled(kind, findScheduled(kind, id), date);
  hideModal();
}

function skipUpcoming(kind, id) {
  const item = findScheduled(kind, id);
  if (!confirm(`Skip ${item.name} this time? Nothing will be recorded.`)) return;
  skipScheduled(kind, item);
  hideModal();
}

/* ── Scheduled item form ─────────────────────────────────── */

function showScheduledForm(kind, id) {
  const item  = id ? findScheduled(kind, id) : null;
  const isIn  = kind === 'income';
  const attrs = `data-kind="${kind}" data-id="${esc(item?.id || '')}"`;
  const debts = AppData.debts.map((d) => `<option value="${esc(d.id)}"${item?.debtId === d.id ? ' selected' : ''}>${esc(d.name)} (${fmt(d.balance)})</option>`).join('');
  showModal(`${item ? 'Edit' : 'Add'} ${isIn ? 'paycheck' : 'bill'}`, `
    <div><label class="form-label" for="f-name">Name</label><input id="f-name" class="form-input" type="text" value="${esc(item?.name || '')}" placeholder="${isIn ? 'e.g. Paycheck' : 'e.g. Electric'}" autocomplete="off" /></div>
    <div class="form-grid-2">
      <div><label class="form-label" for="f-amount">Usual amount ($)</label><input id="f-amount" class="form-input" type="number" value="${item?.amount || ''}" placeholder="0.00" min="0" step="0.01" inputmode="decimal" autocomplete="off" /></div>
      <div><label class="form-label" for="f-repeat">Repeats</label><select id="f-repeat" class="form-input">${_repeatOptions(item?.repeat || (isIn ? 'biweekly' : 'monthly'))}</select></div>
    </div>
    <div><label class="form-label" for="f-date">Next date</label><input id="f-date" class="form-input" type="date" value="${item ? item.when?.date || '' : todayISO()}" /></div>
    <div id="f-day2-wrap" hidden><label class="form-label" for="f-day2">Other day of the month (1–31)</label><input id="f-day2" class="form-input" type="number" min="1" max="31" value="${item?.day2 || ''}" /></div>
    <div><label class="form-label" for="f-account">Account</label><select id="f-account" class="form-input">${newAccountOptions(item?.accountId)}</select></div>
    ${isIn ? '' : `
      <div id="f-payfrom-wrap" hidden><label class="form-label" for="f-payfrom">Which paycheck pays this?</label><select id="f-payfrom" class="form-input">
        <option value=""></option>
        <option value="earlier"${item?.payFrom === 'earlier' ? ' selected' : ''}></option>
      </select><p class="form-hint" id="f-payfrom-hint"></p></div>
      <div><label class="form-label" for="f-cat">Category</label><select id="f-cat" class="form-input">${_spendCatOptions(item?.cat)}</select></div>
      ${debts ? `<div><label class="form-label" for="f-debt">Pays down a debt</label><select id="f-debt" class="form-input"><option value="">No</option>${debts}</select></div>` : ''}
      <label class="form-checkbox"><input id="f-auto" type="checkbox" ${item?.auto ? 'checked' : ''} /> Paid automatically by the bank</label>`}
    <button class="btn btn--primary" data-action="save-scheduled" ${attrs}>Save</button>
    ${item && !isIn ? `<button class="btn btn--subtle" data-action="show-bill-history" data-id="${esc(item.id)}">Payment history</button>` : ''}
    ${item ? `<button class="btn btn--outline-red" data-action="del-scheduled" ${attrs}>Delete</button>` : ''}
  `);
  _watchRepeat();
  if (!isIn) {
    ['f-date', 'f-account', 'f-repeat'].forEach((f) => document.getElementById(f).addEventListener('change', updatePayFrom));
    updatePayFrom();
  }
}

/** Names the real paychecks a bill can come out of; hidden when there is nothing to choose. */
function updatePayFrom() {
  const wrap = document.getElementById('f-payfrom-wrap');
  if (!wrap) return;
  const choices = payChoices(val('f-account'), val('f-date'));
  wrap.hidden = !choices;
  if (!choices) return;
  const label = ({ date, names }) => date ? `${names.join(' + ')}, ${date === todayISO() ? 'today' : dayLabel(date)}` : 'Money already in the account';
  const [usual, earlier] = document.getElementById('f-payfrom').options;
  usual.textContent   = label(choices.usual);
  earlier.textContent = `${label(choices.earlier)} (set aside early)`;
  document.getElementById('f-payfrom-hint').textContent = val('f-repeat') === 'once' ? '' : 'Later ones follow the same pattern.';
}

function saveScheduled(kind, id) {
  const item = id ? findScheduled(kind, id) : null;
  const name = val('f-name'), amount = numVal('f-amount');
  if (!name || amount <= 0) { alert('Please enter a name and an amount.'); return; }
  if (!val('f-account')) { alert('Please choose an account.'); return; }
  const schedule = _readSchedule();
  if (!schedule) return;
  // Leaving the date and repeat alone must not disturb the pattern behind a moved date
  if (item && item.repeat === schedule.repeat && item.when?.date === schedule.when?.date) {
    delete schedule.when;
    delete schedule.day;
  }
  const fields = { name, amount, accountId: val('f-account'), ...schedule };
  if (schedule.when) fields.changes = {}; // a new pattern: one-time changes no longer line up
  if (kind === 'bill') Object.assign(fields, { cat: val('f-cat') || 'Other Bill', debtId: val('f-debt') || null, auto: checkVal('f-auto'), payFrom: val('f-payfrom') || null });
  if (item) _updateScheduled(kind, id, fields);
  else {
    const added = { id: uid(), ...fields };
    const other = findInOtherAccount(kind, { ...added, date: added.when?.date }, 'any');
    if (other) askOtherAccount(other, added.accountId, () => _addScheduled(kind, added));
    else _addScheduled(kind, added);
    return;
  }
  saveAppData();
  hideModal();
}

function _addScheduled(kind, added) {
  const recorded = added.when && findRecordedMatch(kind, { name: added.name, date: added.when.date, accountId: added.accountId });
  if (recorded) { _askAlreadyRecorded(kind, added, recorded); return; }
  scheduleList(kind).push(added);
  saveAppData();
  hideModal();
}

/* ── Deleting: a screen that says what goes, then Undo ───── */

const DELETE_UNDO_MS = 10000;

function _deleteScreen(title, rows, hint, action, attrs) {
  showModal(title, `
    <p class="match-text">${rows}</p>
    ${hint ? `<p class="form-hint">${hint}</p>` : ''}
    <button class="btn btn--outline-red" data-action="${action}" ${attrs}>Delete</button>
    <button class="btn btn--subtle" data-action="hide-modal">Keep it</button>`);
}

function askDeleteEntry(id) {
  const e = AppData.ledger.find((x) => x.id === id);
  if (!e) return;
  const kind = e.incomeId ? 'income' : 'bill';
  const item = e.when && findScheduled(kind, e.incomeId || e.billId);
  const comesBack = item && _same(item.when, nextWhen(item, e.when));
  const sign = signedAmount(e) >= 0 ? '+' : '−';
  _deleteScreen('Delete this entry?',
    `<strong>${esc(e.name)}</strong> ${sign}${fmt(e.amount)}<br>${esc(_accountName(e.accountId))} · ${dayLabel(e.date)}`,
    e.transferId ? 'Both sides of this transfer will be deleted.'
      : comesBack ? `It will show as due again on your schedule. If it never goes ${kind === 'income' ? 'into' : 'out of'} ${esc(_accountName(item.accountId))}, delete it there too.` : '',
    'confirm-del-entry', `data-id="${esc(id)}"`);
}

function confirmDeleteEntry(id) {
  const name = AppData.ledger.find((e) => e.id === id)?.name || 'entry';
  const undo = deleteTransaction(id);
  hideModal();
  showUndoToast(undo, `Deleted ${name}`, DELETE_UNDO_MS);
}

function askDeleteScheduled(kind, id) {
  const item = findScheduled(kind, id);
  if (!item) return;
  _deleteScreen(`Delete this scheduled ${kind === 'income' ? 'paycheck' : 'bill'}?`,
    `<strong>${esc(item.name)}</strong> ${fmt(item.amount)}<br>${esc(_accountName(item.accountId))} · ${REPEATS[item.repeat]}`,
    'It comes off your schedule. Entries already in your ledger stay there.',
    'confirm-del-scheduled', `data-kind="${kind}" data-id="${esc(id)}"`);
}

function confirmDeleteScheduled(kind, id) {
  const name = findScheduled(kind, id)?.name || 'item';
  const undo = removeScheduled(kind, id);
  hideModal();
  showUndoToast(undo, `Deleted ${name}`, DELETE_UNDO_MS);
}

/* ── Edit a recorded entry ───────────────────────────────── */

function showEditEntry(id) {
  const e = AppData.ledger.find((x) => x.id === id);
  if (!e) return;
  const del = `<button class="btn btn--outline-red" data-action="del-entry" data-id="${esc(id)}">Delete</button>`;
  if (e.transferId) {
    showModal('Transfer', `<p class="form-hint">${fmt(e.amount)} on ${dayLabel(e.date)}. To change it, delete it and add it again.</p>${del}`);
    return;
  }
  showModal('Edit entry', `
    <div><label class="form-label" for="f-name">Name</label><input id="f-name" class="form-input" type="text" value="${esc(e.name)}" autocomplete="off" /></div>
    <div class="form-grid-2">
      <div><label class="form-label" for="f-amount">Amount ($)</label><input id="f-amount" class="form-input" type="number" value="${e.amount}" min="0" step="0.01" inputmode="decimal" /></div>
      <div><label class="form-label" for="f-date">Date</label><input id="f-date" class="form-input" type="date" max="${todayISO()}" value="${esc(e.date)}" /></div>
    </div>
    ${e.type === 'expense' ? `<div><label class="form-label" for="f-category">Category</label><select id="f-category" class="form-input">${_spendCatOptions(e.category)}</select></div>` : ''}
    <div><label class="form-label" for="f-account">Account</label><select id="f-account" class="form-input">${accountOptions(e.accountId)}</select></div>
    <div><label class="form-label" for="f-note">Note</label><input id="f-note" class="form-input" type="text" value="${esc(e.note || '')}" autocomplete="off" /></div>
    <button class="btn btn--primary" data-action="save-entry-edit" data-id="${esc(id)}">Save</button>
    ${del}
  `);
}

function saveEntryEdit(id) {
  const e = AppData.ledger.find((x) => x.id === id);
  const name = val('f-name'), amount = numVal('f-amount'), date = val('f-date');
  if (!name || amount <= 0) { alert('Please enter a name and an amount.'); return; }
  if (!date || date > todayISO()) { alert('Entries in the ledger need a date of today or earlier.'); return; }
  editTransaction(id, { name, amount, date, accountId: val('f-account'), note: val('f-note'), category: val('f-category') || e.category });
  hideModal();
}

/* ── Accounts ────────────────────────────────────────────── */

function showAccountForm(id) {
  const acc   = id ? AppData.accounts.find((a) => a.id === id) : null;
  const color = acc?.color || ACCOUNT_COLORS[AppData.accounts.length % ACCOUNT_COLORS.length];
  showModal(acc ? acc.name : 'Add account', `
    ${acc ? `
      <p class="form-hint">The ledger says <strong>${fmt(realBalance(id))}</strong>.</p>
      <div><label class="form-label" for="f-actual-bal">What does the bank say? ($)</label><input id="f-actual-bal" class="form-input" type="number" step="0.01" placeholder="${realBalance(id).toFixed(2)}" inputmode="decimal" /></div>
      <button class="btn btn--primary" data-action="match-bank" data-id="${esc(id)}">Match the bank</button>
      <p class="sync-note">Adds one line to the ledger for the difference.</p>
      <hr class="sync-divider" />` : ''}
    <div><label class="form-label" for="f-name">Account name</label><input id="f-name" class="form-input" type="text" value="${esc(acc?.name || '')}" placeholder="e.g. Savings" autocomplete="off" /></div>
    <div><label class="form-label" for="f-acc-type">Kind of account</label><select id="f-acc-type" class="form-input">
      <option value="checking"${acc?.type !== 'savings' ? ' selected' : ''}>Checking (counts in Checking Balance)</option>
      <option value="savings"${acc?.type === 'savings' ? ' selected' : ''}>Savings (counts in Savings Balance)</option>
    </select></div>
    <div><label class="form-label" for="f-opening">${acc ? 'Starting balance, before the first entry ($)' : 'Balance today ($)'}</label><input id="f-opening" class="form-input" type="number" step="0.01" value="${acc ? acc.openingBalance : ''}" placeholder="0.00" inputmode="decimal" /></div>
    <input type="hidden" id="f-color" value="${esc(color)}" />
    <button class="btn ${acc ? 'btn--subtle' : 'btn--primary'}" data-action="save-account" data-edit-id="${esc(id || '')}">${acc ? 'Save account details' : 'Add account'}</button>
    ${acc ? `<button class="btn btn--outline-red" data-action="del-account" data-id="${esc(id)}">Delete account</button>` : ''}
  `);
}

function saveBankMatch(id) {
  const actual = parseFloat(val('f-actual-bal'));
  if (Number.isNaN(actual)) { alert('Please enter the balance your bank shows.'); return; }
  if (!matchBankBalance(id, actual)) alert('Already matches. Nothing to add.');
  hideModal();
}

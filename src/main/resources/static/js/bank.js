/**
 * bank.js — Bank connections: connecting through Plaid's window, choosing which account each
 * one feeds, and reviewing transactions before they reach the ledger.
 */

/* eslint-disable no-unused-vars */

const PLAID_SCRIPT  = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';
const BANK_LINK_KEY = 'family-budget-bank-link'; // a bank sign-in under way, for coming back from the bank's own site

/** The server's last answer: { enabled, practice, connections, transactions } */
let Bank = null;
let _bankBusy = false, _bankError = '', _bankTries = 0, _bankReturn = null;
/** Choices made on the review screen before approving: transaction id -> { as, item, kind, name, category } */
let _bankChoice = {};

function _bankPath(rest = '') { return `/api/households/${encodeURIComponent(currentHouseholdId())}/bank${rest}`; }

function _bankRender() { if (['home', 'more', 'review', 'banks'].includes(currentTab)) render(); }

/** Takes in a reply from the server. @returns {boolean} whether it worked */
function _bankTake(res) {
  _bankError = res.ok ? '' : _problem(res);
  if (res.ok) Bank = res.data;
  return res.ok;
}

/** Gets what the server has, then asks it to look for anything new at the banks. */
async function loadBank() {
  if (!sessionToken() || !currentHouseholdId() || _bankBusy) return;
  _bankBusy = true;
  if (!Bank) { _bankTake(await _api(_bankPath())); _bankRender(); }
  if (Bank?.connections.length) _bankTake(await _api(_bankPath('/sync'), { method: 'POST', body: {} }));
  _bankBusy = false;
  _bankRender();
  _bankWaitForFirst();
}

/** A new connection takes a little while to have anything: look again a few times. */
function _bankWaitForFirst() {
  if (Bank?.connections.some((c) => !c.ready) && _bankTries++ < 10) setTimeout(loadBank, 5000);
}

function bankReviewList() {
  if (!Bank) return [];
  return planBankReview(Bank.transactions).map((p) => {
    const choice = _bankChoice[p.tx.id];
    if (!choice) return p;
    if (choice.as === 'scheduled') {
      const item = findScheduled(choice.kind, choice.itemId);
      return item?.when ? { tx: p.tx, as: 'scheduled', kind: choice.kind, item } : p;
    }
    return { tx: p.tx, as: 'new', name: choice.name, category: choice.category };
  });
}

/* ── Connecting ──────────────────────────────────────────── */

/** Runs first when the app opens: notices someone coming back from their bank's own sign-in page. */
function catchBankReturn() {
  if (!new URLSearchParams(location.search).get('oauth_state_id')) return;
  _bankReturn = location.href;
  history.replaceState(null, '', location.pathname);
}

/** Carries on with a bank sign-in that went through the bank's own site. */
function resumeBankLink() {
  if (!_bankReturn) return;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(BANK_LINK_KEY)); } catch { /* nothing saved */ }
  if (saved?.household === currentHouseholdId()) _openPlaid(saved, _bankReturn);
  _bankReturn = null;
}

function _loadPlaid() {
  if (window.Plaid) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = PLAID_SCRIPT;
    s.onload = resolve;
    s.onerror = () => { s.remove(); reject(new Error('blocked')); };
    document.head.appendChild(s);
  });
}

function askConnectBank() {
  const have = Bank.connections.map((c) => c.institution);
  showModal('Connect a bank', `
    <p class="match-text">You'll sign in to your bank in a window run by <strong>Plaid</strong>, the service that carries the information. This app never sees your bank password.</p>
    <p class="form-hint">Some banks send you to their own site to sign in. For others, you enter your bank sign-in with Plaid.</p>
    <p class="form-hint">It can read balances and transactions. It can't move money. Everyone in this household will be able to see them.</p>
    ${have.length ? `<p class="form-hint">Already connected: ${esc(have.join(', '))}. You don't need to connect a bank twice.</p>` : ''}
    <button class="btn btn--primary" data-action="bank-connect">Continue</button>
    <button class="btn btn--subtle" data-action="hide-modal">Not now</button>`);
}

/** @param {string|null} connectionId to sign in again to a bank, or null for a new one */
async function connectBank(connectionId) {
  showModal('Connect a bank', '<p class="match-text">Opening…</p>');
  const res = await _api(_bankPath('/link-token'), { method: 'POST', body: { connectionId } });
  if (!res.ok) { _bankMessage(_problem(res)); return; }
  const link = { token: res.data.linkToken, household: currentHouseholdId(), connectionId };
  localStorage.setItem(BANK_LINK_KEY, JSON.stringify(link));
  await _openPlaid(link, null);
}

function _bankMessage(text) {
  showModal('Connect a bank', `<p class="match-text">${esc(text)}</p><button class="btn btn--primary" data-action="hide-modal">OK</button>`);
}

async function _openPlaid(link, returnedTo) {
  try { await _loadPlaid(); } catch { _bankMessage("Plaid's window couldn't open. Check your connection, or turn off an ad blocker for this page, and try again."); return; }
  hideModal();
  const handler = window.Plaid.create({
    token: link.token,
    ...(returnedTo ? { receivedRedirectUri: returnedTo } : {}),
    onSuccess: (publicToken, info) => { localStorage.removeItem(BANK_LINK_KEY); _bankConnected(link, publicToken, info); },
    onExit: (err) => {
      localStorage.removeItem(BANK_LINK_KEY);
      if (err) _bankMessage(err.display_message || "The bank sign-in didn't finish. Nothing was connected. You can try again.");
    },
  });
  handler.open();
}

async function _bankConnected(link, publicToken, info) {
  _bankTries = 0;
  if (link.connectionId) { setTab('banks'); await loadBank(); return; }
  showModal('Connect a bank', '<p class="match-text">Connecting… this can take a few seconds.</p>');
  const res = await _api(_bankPath('/connect'), { method: 'POST', body: { publicToken, institution: info?.institution?.name || '' } });
  if (!_bankTake(res)) { _bankMessage(_problem(res)); return; }
  hideModal();
  setTab('banks');
  showUndoToast(null, `${info?.institution?.name || 'Bank'} connected. Tap each account to match it.`, DELETE_UNDO_MS);
  _bankWaitForFirst();
}

/* ── Which account feeds which ───────────────────────────── */

function _bankAccounts() { return Bank.connections.flatMap((c) => c.accounts.map((a) => ({ ...a, institution: c.institution }))); }

/** The household account a bank account most likely is, going by the bank's name or its initials. */
function guessAppAccount(bankAccount) {
  const initials = bankAccount.institution.split(/[^A-Za-z]+/).map((w) => w[0] || '').join('').toLowerCase();
  const first = bankAccount.institution.split(/[^A-Za-z0-9]+/)[0].toLowerCase();
  const type = bankAccount.subtype === 'savings' ? 'savings' : 'checking';
  const taken = new Set(Bank ? _bankAccounts().filter((a) => a.id !== bankAccount.id).map((a) => a.appAccountId) : []);
  const found = AppData.accounts.filter((a) => accountType(a.id) === type && !taken.has(a.id)
    && a.name.toLowerCase().split(/[^a-z0-9]+/).some((w) => w && (w === first || (w.length > 2 && w === initials))));
  return found.length === 1 ? found[0].id : '';
}

/**
 * First day to bring in: the day after the account's first entry, since the balance it started
 * with already covers what came before. At most 30 days back.
 */
function bankStartDate(accountId) {
  const today = todayISO(), limit = addDays(today, -30);
  const first = AppData.ledger.filter((e) => e.accountId === accountId).map((e) => e.date).sort()[0] || today;
  const start = first < today ? addDays(first, 1) : today;
  return start < limit ? limit : start;
}

function showBankAccount(id) {
  const a = _bankAccounts().find((x) => x.id === id);
  if (!a) return;
  const chosen = a.appAccountId || guessAppAccount(a);
  showModal(`${a.institution}: ${a.name}${a.mask ? ` ••${a.mask}` : ''}`, `
    <div><label class="form-label" for="f-bank-account">Which of your accounts is this?</label>
      <select id="f-bank-account" class="form-input"><option value="" disabled${chosen ? '' : ' selected'}>Choose an account</option>${accountOptions(chosen)}</select></div>
    <div><label class="form-label" for="f-bank-since">Bring in transactions from</label>
      <input id="f-bank-since" class="form-input" type="date" max="${todayISO()}" value="${a.since || (chosen ? bankStartDate(chosen) : todayISO())}" /></div>
    <p class="form-hint">Not listed? Close this, tap Accounts at the top, add it, then come back.</p>
    <button class="btn btn--primary" data-action="bank-map" data-id="${esc(id)}">Save</button>
    <button class="btn btn--subtle" data-action="bank-map-off" data-id="${esc(id)}">Don't bring this one in</button>`);
  document.getElementById('f-bank-account').addEventListener('change', (e) => {
    document.getElementById('f-bank-since').value = bankStartDate(e.target.value);
  });
}

async function saveBankAccount(id, off) {
  const appAccountId = off ? null : val('f-bank-account'), since = off ? null : val('f-bank-since');
  if (!off && !appAccountId) { alert('Please choose an account.'); return; }
  if (!off && !since) { alert('Please choose a date.'); return; }
  if (!off && _bankAccounts().some((a) => a.id !== id && a.appAccountId === appAccountId)) { alert('Another bank account already feeds that one.'); return; }
  const bank = _bankAccounts().find((a) => a.id === id);
  if (!off && (bank.subtype === 'savings') !== (accountType(appAccountId) === 'savings')) {
    alert(`${bank.name} is a ${bank.subtype} account at the bank, but ${_accountName(appAccountId)} is a ${accountType(appAccountId)} account here. Choose a different one, or tap "Don't bring this one in".`);
    return;
  }
  const res = await _api(_bankPath(`/accounts/${encodeURIComponent(id)}`), { method: 'PUT', body: { appAccountId, since } });
  if (!_bankTake(res)) { alert(_problem(res)); return; }
  hideModal();
  render();
  showUndoToast(null, off ? `${bank.name} won't come in` : `Saved: ${bank.name} feeds ${_accountName(appAccountId)}`);
}

function askDisconnectBank(id) {
  const c = Bank.connections.find((x) => x.id === id);
  if (!c) return;
  _deleteScreen(`Disconnect ${esc(c.institution)}?`, 'No more transactions will come in, and any still waiting for review are deleted.',
    'Entries already in your ledger stay there.', 'bank-disconnect', `data-id="${esc(id)}"`);
}

async function disconnectBank(id) {
  showModal('Disconnecting…', '<p class="match-text">One moment.</p>');
  const res = await _api(_bankPath(`/connections/${encodeURIComponent(id)}`), { method: 'DELETE' });
  if (!_bankTake(res)) { _bankMessage(_problem(res)); return; }
  hideModal();
  render();
}

/* ── Screens ─────────────────────────────────────────────── */

const _bankPractice = () => (Bank.practice ? '<div class="info-panel info-panel--yellow">Practice mode: these are pretend banks, not your real accounts.</div>' : '');

/** On the ledger: how many are waiting, or that a bank needs a new sign-in. */
function bankCard() {
  if (!Bank) return '';
  const count = bankReviewList().length, login = Bank.connections.find((c) => c.status === 'login');
  const row = (title, sub, tab) => `<button class="bank-card" data-action="set-tab" data-tab="${tab}"><span><strong>${title}</strong><span class="led-row__sub">${sub}</span></span>${ICON_CHEVRON_RIGHT}</button>`;
  return (login ? row(`${esc(login.institution)} needs you to sign in again`, 'Nothing new comes in until you do', 'banks') : '')
    + (count ? row(`${count} bank transaction${count === 1 ? '' : 's'} to review`, 'Nothing is added until you OK it', 'review') : '');
}

function renderBanks() {
  if (!Bank) return `<div class="empty-state">${_bankError ? esc(_bankError) : 'Loading…'}</div>`;
  const account = (a) => {
    const app = AppData.accounts.find((x) => x.id === a.appAccountId);
    const diff = app && a.balance !== null ? realBalance(app.id) - a.balance : 0;
    const sub = !app ? 'Not brought in · tap to match it' : a.balance === null ? `Feeds ${esc(app.name)}`
      : `Feeds ${esc(app.name)} · ${Math.abs(diff) < 0.005 ? 'matches your ledger' : `your ledger says ${fmt(realBalance(app.id))}`}`;
    return `
      <button class="led-row" data-action="bank-account" data-id="${esc(a.id)}">
        <span class="led-row__main"><span class="led-row__name">${esc(a.name)}${a.mask ? ` ••${esc(a.mask)}` : ''}</span><span class="led-row__sub">${sub}</span></span>
        <span class="led-row__nums"><span class="led-row__amt">${a.balance === null ? '' : fmt(a.balance)}</span></span>
      </button>`;
  };
  return `
    ${_bankPractice()}
    ${_bankError ? `<div class="info-panel info-panel--yellow">${esc(_bankError)}</div>` : ''}
    ${Bank.connections.map((c) => `
      <p class="section-heading mt-6">${esc(c.institution)}</p>
      ${c.status === 'login' ? `<div class="info-panel info-panel--yellow">This bank wants you to sign in again.</div><button class="btn btn--primary" data-action="bank-relink" data-id="${esc(c.id)}">Sign in again</button>` : ''}
      <div class="led-list">${c.accounts.map(account).join('')}</div>
      <p class="due-now__hint">${c.ready ? (c.lastSync ? `Checked ${new Date(c.lastSync).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}. Banks post new transactions a few times a day.` : '') : 'Getting your transactions. This can take a minute.'}</p>
      ${c.canRemove ? `<button class="btn btn--subtle" data-action="bank-ask-disconnect" data-id="${esc(c.id)}">Disconnect ${esc(c.institution)}</button>` : ''}`).join('')
      || '<div class="empty-state">No banks connected yet. Connect one and its transactions come here for your OK, so you type less in.</div>'}
    <button class="btn btn--primary mt-8" data-action="bank-ask-connect">Connect ${Bank.connections.length ? 'another' : 'a'} bank</button>
    ${Bank.connections.length ? '<button class="btn btn--subtle" data-action="set-tab" data-tab="review">Transactions to review</button>' : ''}`;
}

const _bankMatched = (p) => p.as !== 'new';

function _bankWhat(p) {
  switch (p.as) {
    case 'entered':   return `Already entered: ${esc(p.entry.name)}, ${dayLabel(p.entry.date)}`;
    case 'transfer':  return `Transfer to ${esc(_accountName(p.other.accountId))}`;
    case 'scheduled': {
      const usual = amountOn(p.item, p.item.when);
      return `${p.kind === 'income' ? 'Paycheck' : 'Bill'}: ${esc(p.item.name)}, due ${dayLabel(p.item.when.date)}${Math.abs(usual - Math.abs(p.tx.amount)) >= 0.005 ? ` (usually ${fmt(usual)})` : ''}`;
    }
    default: return `New: ${p.tx.amount > 0 ? esc(catDisplayName(p.category)) : 'Income'}`;
  }
}

function renderReview() {
  if (!Bank) return `<div class="empty-state">${_bankError ? esc(_bankError) : 'Loading…'}</div>`;
  const list = bankReviewList();
  const row = (p) => `
    <div class="led-row">
      <button class="led-row__main" data-action="bank-open" data-id="${esc(p.tx.id)}">
        <span class="led-row__name">${esc(p.name || bankName(p.tx))}</span>
        <span class="led-row__sub">${dayLabel(p.tx.date)} · ${esc(_accountName(p.tx.accountId))}</span>
        <span class="led-row__sub bank-what${_bankMatched(p) ? ' bank-what--match' : ''}">${_bankWhat(p)}</span>
      </button>
      <span class="led-row__nums">${_money(Math.abs(p.tx.amount), p.tx.amount < 0)}</span>
      <button class="led-done" data-action="bank-ok" data-id="${esc(p.tx.id)}" aria-label="OK ${esc(bankName(p.tx))}">OK</button>
    </div>`;
  const part = (title, items, extra = '') => items.length ? `<p class="section-heading mt-6">${title}</p>${extra}<div class="led-list">${items.map(row).join('')}</div>` : '';
  const matched = list.filter(_bankMatched), fresh = list.filter((p) => !_bankMatched(p));
  return `
    ${_bankPractice()}
    ${list.length ? '<p class="sync-note">Tap a name to change what it is. OK puts it in your ledger.</p>' : '<div class="empty-state">Nothing to review. New bank transactions show up here once they post.</div>'}
    ${part('Matched', matched, matched.length > 1 ? `<button class="btn btn--outline-green" data-action="bank-ok-matched">OK all ${matched.length} matched</button>` : '')}
    ${part('New', fresh)}
    <button class="btn btn--subtle mt-8" data-action="set-tab" data-tab="banks">Bank connections</button>`;
}

/* ── Reviewing ───────────────────────────────────────────── */

function okBank(id) {
  const p = bankReviewList().find((x) => x.tx.id === id);
  if (!p) return;
  const undo = approveBank(p);
  delete _bankChoice[id];
  hideModal();
  showUndoToast(undo, p.as === 'entered' ? `Matched ${p.entry.name}` : `Added ${p.name || bankName(p.tx)}`, DELETE_UNDO_MS);
}

function okAllMatched() {
  const undos = [];
  // Worked out again after each one, since recording a bill moves it to its next date
  const ids = bankReviewList().filter(_bankMatched).map((p) => p.tx.id);
  ids.forEach((id) => {
    const p = bankReviewList().find((x) => x.tx.id === id);
    if (p && _bankMatched(p)) undos.push(approveBank(p));
  });
  showUndoToast(() => undos.reverse().forEach((u) => u()), `Added ${undos.length} matched`, DELETE_UNDO_MS);
}

function openBankTransaction(id) {
  const p = bankReviewList().find((x) => x.tx.id === id);
  if (!p) return;
  const out = p.tx.amount > 0, kind = out ? 'bill' : 'income';
  const items = scheduleList(kind).filter((i) => i.when && i.accountId === p.tx.accountId).sort((a, b) => a.when.date.localeCompare(b.when.date));
  const option = (value, label, on) => `<option value="${esc(value)}"${on ? ' selected' : ''}>${label}</option>`;
  showModal(`${out ? '−' : '+'}${fmt(Math.abs(p.tx.amount))} on ${dayLabel(p.tx.date)}`, `
    <p class="form-hint">Bank says: ${esc(p.tx.name)} · ${esc(_accountName(p.tx.accountId))}</p>
    <div><label class="form-label" for="f-bank-as">What is this?</label><select id="f-bank-as" class="form-input">
      ${p.as === 'entered' || p.as === 'transfer' ? option('keep', _bankWhat(p), true) : ''}
      ${option('new', out ? 'A new purchase' : 'New money in', p.as === 'new')}
      ${items.map((i) => option(i.id, `${esc(i.name)}, due ${dayLabel(i.when.date)}`, p.as === 'scheduled' && p.item.id === i.id)).join('')}
    </select></div>
    <div id="f-bank-new">
      <div><label class="form-label" for="f-name">Name</label><input id="f-name" class="form-input" type="text" value="${esc(p.name || bankName(p.tx))}" autocomplete="off" /></div>
      ${out ? `<div><label class="form-label" for="f-category">Category</label><select id="f-category" class="form-input">${_spendCatOptions(p.category || bankCategory(p.tx))}</select></div>` : ''}
    </div>
    <button class="btn btn--primary" data-action="bank-save" data-id="${esc(id)}" data-kind="${kind}">OK, put it in the ledger</button>
    <button class="btn btn--subtle" data-action="bank-skip" data-id="${esc(id)}">Leave it out</button>`);
  const as = document.getElementById('f-bank-as');
  const toggle = () => { document.getElementById('f-bank-new').hidden = as.value !== 'new'; };
  as.addEventListener('change', toggle);
  toggle();
}

function saveBankTransaction(id, kind) {
  const as = val('f-bank-as');
  if (as === 'new') {
    if (!val('f-name')) { alert('Please enter a name.'); return; }
    if (kind === 'bill' && !val('f-category')) { alert('Please choose a category.'); return; }
    _bankChoice[id] = { as: 'new', name: val('f-name'), category: val('f-category') };
  } else if (as === 'keep') delete _bankChoice[id];
  else _bankChoice[id] = { as: 'scheduled', kind, itemId: as };
  okBank(id);
}

async function skipBankTransaction(id) {
  const tx = Bank.transactions.find((t) => t.id === id);
  if (!tx) return;
  const send = (dismissed) => _api(_bankPath('/transactions/dismiss'), { method: 'POST', body: { ids: [id], dismissed } });
  const res = await send(true);
  if (!res.ok) { alert(_problem(res)); return; }
  Bank.transactions = Bank.transactions.filter((t) => t.id !== id);
  hideModal();
  render();
  showUndoToast(async () => {
    if ((await send(false)).ok) Bank.transactions = [...Bank.transactions, tx];
    render();
  }, `Left out ${bankName(tx)}`, DELETE_UNDO_MS);
}

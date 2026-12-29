/**
 * sync.js — Keeps every device on the same budget without losing anyone's entries.
 *
 * Each device remembers the last version it shared with the server (the "base").
 * When the server has moved on, the device compares base → mine and base → theirs,
 * combines both sets of changes, and saves the result. The server refuses any save
 * from a device that has not seen the latest version, so nothing is overwritten.
 */

/* eslint-disable no-unused-vars */

const SYNC_KEY        = 'family-budget-sync';      // + ":" + household id
const REVISION_HEADER = 'X-Budget-Revision';
const SYNC_POLL_MS    = 20000;

/** Where this phone remembers the last version it shared, for the open household. */
function syncKey() { return `${SYNC_KEY}:${currentHouseholdId()}`; }

/* ── Comparing ───────────────────────────────────────────── */

/** Stable JSON: key order does not matter (PostgreSQL reorders keys). */
function _canon(v) {
  if (Array.isArray(v)) return `[${v.map(_canon).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort()
      .map((k) => `${JSON.stringify(k)}:${_canon(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

function _same(a, b) { return _canon(a) === _canon(b); }

/** Compares two budgets, ignoring sync bookkeeping. */
function _sameBudget(a, b) {
  const strip = ({ _savedAt, _writes, ...rest }) => rest;
  return _same(strip(a), strip(b));
}

/* ── Merging ─────────────────────────────────────────────── */

/** Balances that both people can add to at the same time; both changes must count. */
const RUNNING_TOTALS = { debts: 'balance', goals: 'saved' };

/** Merges one value. If both sides changed it, this device's change wins. */
function _mergeValue(base, mine, theirs) {
  return _same(mine, base) ? theirs : mine;
}

/** Both phones changed an item's next date: the one that has been recorded further along wins. */
function _laterWhen(mine, theirs) {
  if (!mine || !theirs) return null;
  return theirs.due > mine.due ? theirs : mine;
}

/** Merges two versions of one record (or plain map), field by field. */
function _mergeRecord(base, mine, theirs, totalField) {
  const out = {};
  new Set([...Object.keys(theirs), ...Object.keys(mine)]).forEach((k) => {
    const value = k === 'when' && base && !_same(mine[k], base[k]) && !_same(theirs[k], base[k])
      ? _laterWhen(mine[k], theirs[k])
      : k === totalField && base
      ? Math.max(0, Math.round((theirs[k] + mine[k] - base[k]) * 100) / 100)
      : _mergeValue(base?.[k], mine[k], theirs[k]);
    if (value !== undefined) out[k] = value;
  });
  return out;
}

/** Merges two lists of records. A record deleted on one side stays if the other side edited it. */
function _mergeList(base, mine, theirs, keyOf, totalField) {
  const index = (list) => new Map((list || []).map((x) => [keyOf(x), x]));
  const b = index(base), m = index(mine), t = index(theirs);
  const out = [];
  new Set([...t.keys(), ...m.keys()]).forEach((key) => {
    const bv = b.get(key), mv = m.get(key), tv = t.get(key);
    if (mv !== undefined && tv !== undefined) {
      out.push(typeof mv === 'object' ? _mergeRecord(bv, mv, tv, totalField) : mv);
    } else {
      const survivor = mv !== undefined ? mv : tv;
      if (bv === undefined || !_same(survivor, bv)) out.push(survivor);
    }
  });
  return out;
}

/** If both phones recorded the same bill, paycheck or bank transaction, keep only one. */
function _dropDoublePayments(base, mine, theirs) {
  const known  = new Set((base.ledger || []).map((e) => e.id));
  const isNew  = (e) => (e.when || e.bankId) && !known.has(e.id);
  const myIds  = new Set(mine.ledger.map((e) => e.id));
  const others = theirs.ledger.filter((e) => isNew(e) && !myIds.has(e.id));
  const shared = new Set(theirs.ledger.map((e) => e.id));
  return mine.ledger.filter((e) => isNew(e) && !shared.has(e.id)).reduce((data, e) => {
    const i = others.findIndex((o) => (e.bankId && o.bankId === e.bankId)
      || (e.when && o.when && o.billId === e.billId && o.incomeId === e.incomeId && o.when.due === e.when.due));
    if (i < 0) return data;
    others.splice(i, 1);
    return withoutTransaction(data, e.id);
  }, mine);
}

/**
 * Three-way merge of whole budgets.
 * @param {object}  base    last version both sides agreed on
 * @param {object}  mine    this device
 * @param {object}  theirs  the server
 * @param {boolean} trusted false when there is no real shared history to compare with
 */
function mergeBudgets(base, mine, theirs, trusted) {
  mine = _dropDoublePayments(base, mine, theirs);
  const byId = (x) => x.id, byName = (x) => x.name, self = (x) => x;
  const out  = {};
  new Set([...Object.keys(theirs), ...Object.keys(mine)]).forEach((k) => {
    if (k === '_savedAt' || k === '_writes') return;
    const b = base[k], m = mine[k], t = theirs[k];
    if (Array.isArray(m) && Array.isArray(t)) {
      const keyOf = k === 'customCategories' ? byName : k === 'customBillCategories' ? self : byId;
      out[k] = _mergeList(b, m, t, keyOf, trusted ? RUNNING_TOTALS[k] : undefined);
    } else if (k === 'budgets' && m && t) {
      out[k] = _mergeRecord(b, m, t);
    } else {
      out[k] = _mergeValue(b, m, t);
    }
  });

  // An account removed on one phone comes back if the other phone just used it
  const have = new Set(out.accounts.map((a) => a.id));
  [...out.ledger, ...out.bills, ...out.income].forEach(({ accountId }) => {
    if (have.has(accountId)) return;
    const lost = [...mine.accounts, ...theirs.accounts].find((a) => a.id === accountId);
    if (lost) { out.accounts.push(lost); have.add(accountId); }
  });
  return out;
}

/* ── Sync state ──────────────────────────────────────────── */

/**
 * rev/data: last version shared with the server. trusted: data is real history, not defaults.
 * pending: a save we sent but never heard back about (it may have reached the server).
 */
let _base = null;

function _freshBase() {
  return { rev: 'none', data: defaultAppData(), trusted: false, pending: null };
}

function _loadBase() {
  try { _base = JSON.parse(localStorage.getItem(syncKey())); } catch { _base = null; }
  if (!_base || !_base.data) _base = _freshBase();
  _base.data = migrateAppData(_base.data);
}

function _persistSync() {
  localStorage.setItem(ledgerKey(), JSON.stringify(AppData));
  localStorage.setItem(syncKey(), JSON.stringify(_base));
}

function hasUnsyncedChanges() { return !_sameBudget(AppData, _base.data); }

/** Takes in the server's version, combining it with anything not yet shared. */
function _receive(rev, remote) {
  if (remote && rev === _base.rev && !_base.pending) return; // nothing new
  if (!remote) { // server has nothing saved: keep ours and share it
    _base = _freshBase();
    _persistSync();
    return;
  }
  const theirs  = migrateAppData(remote);
  const pending = _base.pending;
  if (pending && (theirs._writes || []).includes(pending.id)) {
    _base.data = pending.data; // our unanswered save did arrive
    _base.trusted = true;
  }
  const merged  = mergeBudgets(_base.data, AppData, theirs, _base.trusted);
  const changed = !_sameBudget(merged, AppData);
  _base = { rev, data: theirs, trusted: true, pending: null };
  // Copied, so later edits to AppData can never alter the base we compare against
  if (changed) AppData = migrateAppData(JSON.parse(JSON.stringify(merged)));
  _persistSync();
  if (changed && typeof render === 'function') render();
}

async function _request(options) {
  const res = await fetch(`/api/households/${encodeURIComponent(currentHouseholdId())}/data`, { cache: 'no-store', signal: AbortSignal.timeout(10000), ...options });
  return { status: res.status, rev: res.headers.get(REVISION_HEADER), json: () => res.json() };
}

/** @returns {Promise<'ok'|'auth'|'gone'|'offline'>} */
async function _syncOnce() {
  if (!sessionToken() || !currentHouseholdId()) return 'auth';
  for (let attempt = 0; attempt < 6; attempt++) {
    if (_base.pending || !hasUnsyncedChanges()) {
      const res = await _request({ headers: _authHeaders() });
      if (res.status === 200) _receive(res.rev, await res.json());
      else if (res.status === 204) { if (_base.rev !== 'none' || _base.pending) _receive('none', null); }
      else return _failure(res.status);
      if (!hasUnsyncedChanges()) return 'ok';
    }

    const id   = `${Date.now().toString(36)}-${uid()}`;
    const data = JSON.parse(JSON.stringify(AppData));
    data._writes  = [...(_base.data._writes || []), id].slice(-20);
    _base.pending = { id, data };
    _persistSync();
    const res = await _request({
      method: 'PUT', headers: _authHeaders({ [REVISION_HEADER]: _base.rev }), body: JSON.stringify(data),
    });
    if (res.status === 200) {
      _base = { rev: res.rev, data, trusted: true, pending: null };
      _persistSync();
      if (!hasUnsyncedChanges()) return 'ok';
    } else if (res.status === 409) {
      _receive(res.rev, await res.json());
      if (!hasUnsyncedChanges()) return 'ok';
    } else {
      return _failure(res.status);
    }
  }
  return 'offline';
}

/** 401: the sign-in ended. 404: no longer in this household. Anything else: try again later. */
function _failure(status) {
  return status === 401 ? 'auth' : status === 404 || status === 403 ? 'gone' : 'offline';
}

let _syncRun = null, _syncAgain = false;

/** Runs a sync now. Calls made while one is running are folded into one follow-up run. */
function syncNow() {
  if (_syncRun) { _syncAgain = true; return _syncRun; }
  const hadChanges = hasUnsyncedChanges();
  _syncRun = _syncOnce()
    .catch((err) => { console.warn('Sync failed:', err); return 'offline'; })
    .then((result) => {
      _syncRun = null;
      if (_syncAgain) { _syncAgain = false; return syncNow(); }
      if (result === 'ok') { if (hadChanges) _flashSave('ok'); }
      else if (hasUnsyncedChanges()) _flashSave(result);
      // account.js asks the person to sign in again, or to pick another household
      if (result === 'auth' && typeof onSignedOut === 'function') onSignedOut();
      if (result === 'gone' && typeof onHouseholdGone === 'function') onHouseholdGone();
      return result;
    });
  return _syncRun;
}

/** Picks up the other phone's changes while the app is open, and on return to it. */
function startAutoSync() {
  setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, SYNC_POLL_MS);
  document.addEventListener('visibilitychange', () => syncNow());
  window.addEventListener('online', () => syncNow());
}

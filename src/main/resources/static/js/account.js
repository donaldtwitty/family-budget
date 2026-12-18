/**
 * account.js — Signing in, households, invites, and account settings.
 *
 * Before the ledger opens, ensureReady() makes sure someone is signed in and a household
 * is chosen. Links from emails and invites arrive as ?verify=, ?reset= or ?invite= and are
 * handled here, then removed from the address bar.
 */

/* eslint-disable no-unused-vars */

const OLD_LEDGER_KEY = 'family-budget-v5';   // where the ledger lived before households
const OLD_SYNC_KEY   = 'family-budget-sync';
const INVITE_KEY     = 'family-budget-invite'; // an invite waiting for sign-in (this tab only)

let _authConfig = null;
let _readyResolve = null;

/* ── Talking to the server ───────────────────────────────── */

/** @returns {Promise<{ ok: boolean, status: number, data: any }>} status 0 means offline */
async function _api(path, { method = 'GET', body } = {}) {
  try {
    const res = await fetch(path, {
      method, cache: 'no-store', headers: _authHeaders(),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty reply */ }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

function _problem(res) {
  if (res.status === 0) return "Can't reach the server. Check your connection and try again.";
  return res.data?.message || 'Something went wrong. Please try again.';
}

function _saveAccount(data) {
  const { session, households, oldBudgetWaiting, ...account } = data;
  localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account));
  if (session) localStorage.setItem(SESSION_KEY, session);
}

/* ── Starting up ─────────────────────────────────────────── */

/**
 * Resolves once someone is signed in and a household is open.
 * Works offline when this phone was signed in before.
 */
async function ensureReady() {
  localStorage.removeItem('family-budget-api-token'); // the old shared code is no longer used
  const params = new URLSearchParams(location.search);
  const link = ['verify', 'reset', 'invite'].find((k) => params.get(k));
  if (link) {
    if (link === 'invite') sessionStorage.setItem(INVITE_KEY, params.get('invite'));
    history.replaceState(null, '', location.pathname); // the secret shouldn't stay in the address bar
  }

  return new Promise((resolve) => {
    _readyResolve = resolve;
    if (link === 'verify') _confirmEmail(params.get('verify'));
    else if (link === 'reset') _showAuth('reset', { token: params.get('reset') });
    else _afterSignIn();
  });
}

/** Signed in (or not): load the account, take up any invite, choose a household. */
async function _afterSignIn() {
  if (!sessionToken()) { _showAuth('signin'); return; }
  const me = await _api('/api/auth/me');
  if (me.status === 401) { localStorage.removeItem(SESSION_KEY); _showAuth('signin', { note: 'Please sign in again.' }); return; }
  if (!me.ok) {
    // Offline: carry on with what this phone already has
    if (currentAccount() && currentHouseholdId()) { _open(); return; }
    _showAuth('signin', { error: _problem(me) });
    return;
  }
  _saveAccount(me.data);

  const invite = sessionStorage.getItem(INVITE_KEY);
  if (invite) { _showInvite(invite); return; }
  _chooseHousehold(me.data.households, me.data.oldBudgetWaiting);
}

function _chooseHousehold(households, oldBudgetWaiting) {
  const saved = households.find((h) => h.id === currentHouseholdId());
  if (saved) { _open(saved); return; }
  if (households.length === 1) { _open(households[0]); return; }
  if (households.length > 1) { _showAuth('choose', { households }); return; }
  _showAuth('setup', { oldBudgetWaiting });
}

/**
 * Opens a household. A ledger kept on this phone from before households moves into it when
 * the household is the one that took over the old budget, or was just made on this phone.
 */
function _open(household, madeHere = false) {
  if (household) {
    localStorage.setItem(HOUSEHOLD_KEY, household.id);
    const old = localStorage.getItem(OLD_LEDGER_KEY);
    if (old && (household.fromOldBudget || madeHere) && !localStorage.getItem(ledgerKey())) {
      localStorage.setItem(ledgerKey(), old);
      const base = localStorage.getItem(OLD_SYNC_KEY);
      if (base) localStorage.setItem(syncKey(), base);
    }
    if (old && (household.fromOldBudget || madeHere)) {
      localStorage.removeItem(OLD_LEDGER_KEY);
      localStorage.removeItem(OLD_SYNC_KEY);
    }
  }
  document.getElementById('auth-screen')?.remove();
  document.body.style.overflow = '';
  if (_readyResolve) { const r = _readyResolve; _readyResolve = null; r(); }
}

/** The server says this phone's sign-in has ended. */
function onSignedOut() {
  if (document.getElementById('auth-screen')) return;
  localStorage.removeItem(SESSION_KEY);
  _readyResolve = () => location.reload();
  _showAuth('signin', { note: 'Your sign-in has ended. Please sign in again. Nothing on this phone was lost.' });
}

/** The server says this person is no longer in the open household. */
function onHouseholdGone() {
  if (document.getElementById('auth-screen')) return;
  localStorage.removeItem(ledgerKey());
  localStorage.removeItem(syncKey());
  localStorage.removeItem(HOUSEHOLD_KEY);
  location.reload();
}

/* ── The sign-in screen ──────────────────────────────────── */

const _passwordRule = `At least 10 characters. A few words in a row is easy to remember and hard to guess.`;

/**
 * @param {'signin'|'signup'|'forgot'|'check'|'reset'|'setup'|'choose'|'invite'} mode
 * @param {object} [opts]
 */
function _showAuth(mode, opts = {}) {
  let screen = document.getElementById('auth-screen');
  if (!screen) {
    screen = document.createElement('div');
    screen.id = 'auth-screen';
    screen.setAttribute('role', 'dialog');
    screen.setAttribute('aria-modal', 'true');
    document.body.appendChild(screen);
    document.body.style.overflow = 'hidden';
    screen.addEventListener('submit', (e) => { e.preventDefault(); _onAuthSubmit(e.target); });
    screen.addEventListener('click', _onAuthClick);
  }
  const note  = opts.note  ? `<p class="auth-note">${esc(opts.note)}</p>` : '';
  const error = `<p class="auth-error" id="auth-error" role="alert">${opts.error ? esc(opts.error) : ''}</p>`;
  const email = esc(opts.email || '');
  const views = {
    signin: `
      <h1 class="auth-title">Sign in</h1>${note}
      <form data-form="signin">
        <label class="form-label" for="a-email">Email</label>
        <input id="a-email" name="email" class="form-input" type="email" autocomplete="email" value="${email}" required />
        <label class="form-label" for="a-password">Password</label>
        <input id="a-password" name="password" class="form-input" type="password" autocomplete="current-password" required />
        ${error}
        <button class="btn btn--primary" type="submit">Sign in</button>
      </form>
      <div id="google-button" class="auth-google"></div>
      <button class="auth-link" data-auth="forgot">Forgot password?</button>
      <p class="auth-switch">New here? <button class="auth-link" data-auth="signup">Create an account</button></p>`,
    signup: `
      <h1 class="auth-title">Create an account</h1>${note}
      <form data-form="signup">
        <label class="form-label" for="a-name">Your name</label>
        <input id="a-name" name="name" class="form-input" type="text" autocomplete="name" maxlength="80" required />
        <label class="form-label" for="a-email">Email</label>
        <input id="a-email" name="email" class="form-input" type="email" autocomplete="email" value="${email}" required />
        <label class="form-label" for="a-password">Password</label>
        <input id="a-password" name="password" class="form-input" type="password" autocomplete="new-password" minlength="10" required />
        <p class="auth-hint">${_passwordRule}</p>
        ${error}
        <button class="btn btn--primary" type="submit">Create account</button>
      </form>
      <div id="google-button" class="auth-google"></div>
      <p class="auth-switch">Have an account? <button class="auth-link" data-auth="signin">Sign in</button></p>`,
    forgot: `
      <h1 class="auth-title">Reset your password</h1>
      <p class="auth-text">Enter your email and we'll send you a link to choose a new password.</p>
      <form data-form="forgot">
        <label class="form-label" for="a-email">Email</label>
        <input id="a-email" name="email" class="form-input" type="email" autocomplete="email" value="${email}" required />
        ${error}
        <button class="btn btn--primary" type="submit">Send link</button>
      </form>
      <button class="auth-link" data-auth="signin">Back to sign in</button>`,
    check: `
      <h1 class="auth-title">Check your email</h1>
      <p class="auth-text">${esc(opts.text || 'We sent you a link.')} It can take a minute to arrive; check spam too.</p>
      ${opts.devLink ? `<p class="auth-note">This server isn't sending emails yet, so here is the link:<br><a href="${esc(opts.devLink)}">Open the link</a></p>` : ''}
      ${opts.resend ? `<button class="btn btn--subtle" data-auth="resend" data-email="${email}">Send it again</button>` : ''}
      <button class="auth-link" data-auth="signin">Back to sign in</button>`,
    reset: `
      <h1 class="auth-title">Choose a new password</h1>
      <form data-form="reset" data-token="${esc(opts.token || '')}">
        <label class="form-label" for="a-password">New password</label>
        <input id="a-password" name="password" class="form-input" type="password" autocomplete="new-password" minlength="10" required />
        <p class="auth-hint">${_passwordRule} Every other phone will be signed out.</p>
        ${error}
        <button class="btn btn--primary" type="submit">Save password</button>
      </form>`,
    setup: `
      <h1 class="auth-title">Set up your household</h1>
      <p class="auth-text">A household is everyone who shares one ledger, like you and your spouse.</p>
      <form data-form="create">
        <label class="form-label" for="a-hname">Household name</label>
        <input id="a-hname" name="name" class="form-input" type="text" maxlength="80" placeholder="e.g. The Smith Family" required />
        ${error}
        <button class="btn btn--primary" type="submit">Start a new household</button>
      </form>
      ${opts.oldBudgetWaiting ? `
        <hr class="sync-divider" />
        <p class="auth-text"><strong>Used this app before accounts?</strong> Bring your existing budget into a household. You'll need the old household access code once.</p>
        <form data-form="claim">
          <label class="form-label" for="a-code">Old household access code</label>
          <input id="a-code" name="code" class="form-input" type="password" autocomplete="off" autocapitalize="none" />
          <label class="form-label" for="a-cname">Household name</label>
          <input id="a-cname" name="name" class="form-input" type="text" maxlength="80" placeholder="e.g. The Smith Family" required />
          <button class="btn btn--subtle" type="submit">Bring over our existing budget</button>
        </form>` : ''}
      <p class="auth-text">Joining someone else's household? Ask them for an invite link and open it on this phone.</p>
      <button class="auth-link" data-auth="signout">Sign out</button>`,
    choose: `
      <h1 class="auth-title">Which household?</h1>
      ${(opts.households || []).map((h) => `
        <button class="auth-choice" data-auth="pick" data-id="${esc(h.id)}">
          <span>${esc(h.name)}</span><span class="auth-choice__sub">${h.members} ${h.members === 1 ? 'person' : 'people'}</span>
        </button>`).join('')}
      <button class="auth-link" data-auth="signout">Sign out</button>`,
    invite: `
      <h1 class="auth-title">Join a household</h1>
      <p class="auth-text">${esc(opts.invitedBy || 'Someone')} invited you to share the ledger for <strong>${esc(opts.householdName || '')}</strong>.</p>
      ${error}
      <button class="btn btn--primary" data-auth="accept">Join ${esc(opts.householdName || 'household')}</button>
      <button class="btn btn--subtle" data-auth="decline">Not now</button>`,
  };
  screen.dataset.mode = mode;
  screen._opts = opts;
  screen.innerHTML = `<div class="auth-card">${views[mode]}</div>`;
  screen.querySelector('input')?.focus();
  if (mode === 'signin' || mode === 'signup') _showGoogleButton();
}

function _authError(message) {
  const el = document.getElementById('auth-error');
  if (el) el.textContent = message;
}

async function _busy(form, work) {
  const button = form.querySelector('button[type="submit"]');
  if (button) button.disabled = true;
  try { await work(); } finally { if (button && button.isConnected) button.disabled = false; }
}

async function _onAuthSubmit(form) {
  const f = Object.fromEntries(new FormData(form).entries());
  await _busy(form, async () => {
    switch (form.dataset.form) {
      case 'signin': {
        const res = await _api('/api/auth/signin', { method: 'POST', body: { email: f.email, password: f.password } });
        if (res.ok) { _saveAccount(res.data); _afterSignIn(); return; }
        if (res.data?.code === 'unconfirmed') {
          _showAuth('check', { email: f.email, resend: true, text: 'Your email isn\'t confirmed yet. Open the link we sent when you created your account.' });
          return;
        }
        _authError(_problem(res));
        return;
      }
      case 'signup': {
        const res = await _api('/api/auth/signup', { method: 'POST', body: { name: f.name, email: f.email, password: f.password } });
        if (!res.ok) { _authError(_problem(res)); return; }
        _showAuth('check', { email: f.email, resend: true, devLink: res.data?.devLink,
          text: `We sent a link to ${f.email}. Open it on this phone to finish creating your account.` });
        return;
      }
      case 'forgot': {
        const res = await _api('/api/auth/forgot', { method: 'POST', body: { email: f.email } });
        if (!res.ok) { _authError(_problem(res)); return; }
        _showAuth('check', { email: f.email, devLink: res.data?.devLink,
          text: `If ${f.email} has an account, we sent it a link to choose a new password. The link works for an hour.` });
        return;
      }
      case 'reset': {
        const res = await _api('/api/auth/reset', { method: 'POST', body: { token: form.dataset.token, password: f.password } });
        if (!res.ok) { _authError(_problem(res)); return; }
        _saveAccount(res.data);
        _afterSignIn();
        return;
      }
      case 'create': {
        const res = await _api('/api/households', { method: 'POST', body: { name: f.name } });
        if (!res.ok) { _authError(_problem(res)); return; }
        _open(res.data, true);
        return;
      }
      case 'claim': {
        const res = await _api('/api/households/claim-old', { method: 'POST', body: { code: f.code, name: f.name } });
        if (!res.ok) { _authError(_problem(res)); return; }
        _open(res.data);
        return;
      }
    }
  });
}

async function _onAuthClick(e) {
  const el = e.target.closest('[data-auth]');
  if (!el) return;
  const screen = document.getElementById('auth-screen');
  const email = document.getElementById('a-email')?.value || '';
  switch (el.dataset.auth) {
    case 'signin': case 'signup': case 'forgot':
      _showAuth(el.dataset.auth, { email });
      break;
    case 'resend': {
      el.disabled = true;
      const res = await _api('/api/auth/resend', { method: 'POST', body: { email: el.dataset.email } });
      _showAuth('check', { ...screen._opts, devLink: res.data?.devLink || screen._opts.devLink,
        text: res.ok ? 'We sent a new link.' : _problem(res) });
      break;
    }
    case 'pick': {
      const h = (screen._opts.households || []).find((x) => x.id === el.dataset.id);
      if (h) _open(h);
      break;
    }
    case 'accept': {
      el.disabled = true;
      const token = sessionStorage.getItem(INVITE_KEY);
      const res = await _api('/api/invites/accept', { method: 'POST', body: { token } });
      sessionStorage.removeItem(INVITE_KEY);
      if (!res.ok) { _showAuth('invite', { ...screen._opts, error: _problem(res) }); return; }
      if (currentHouseholdId() && currentHouseholdId() !== res.data.id) {
        localStorage.setItem(HOUSEHOLD_KEY, res.data.id);
        location.reload(); // another household's ledger was open
        return;
      }
      _open(res.data);
      break;
    }
    case 'decline':
      sessionStorage.removeItem(INVITE_KEY);
      _afterSignIn();
      break;
    case 'signout':
      signOutThisPhone();
      break;
  }
}

async function _confirmEmail(token) {
  const res = await _api('/api/auth/confirm', { method: 'POST', body: { token } });
  if (res.ok) { _saveAccount(res.data); _afterSignIn(); return; }
  _showAuth('signin', { error: _problem(res) });
}

async function _showInvite(token) {
  const res = await _api('/api/invites/preview', { method: 'POST', body: { token } });
  if (!res.ok) {
    sessionStorage.removeItem(INVITE_KEY);
    const me = await _api('/api/auth/me');
    if (!me.ok) { _showAuth('signin', { error: _problem(res) }); return; }
    _chooseHousehold(me.data.households, me.data.oldBudgetWaiting);
    if (document.getElementById('auth-screen')) _authError(_problem(res));
    else alert(_problem(res));
    return;
  }
  _showAuth('invite', res.data);
}

/* ── Sign in with Google ─────────────────────────────────── */

async function _showGoogleButton() {
  if (!_authConfig) {
    const res = await _api('/api/auth/config');
    _authConfig = res.ok ? res.data : {};
  }
  const clientId = _authConfig.googleClientId;
  const box = document.getElementById('google-button');
  if (!clientId || !box) return;
  await _loadGoogleScript();
  if (!window.google?.accounts?.id || !box.isConnected) return;
  google.accounts.id.initialize({ client_id: clientId, callback: _onGoogleCredential });
  box.innerHTML = '<p class="auth-or">or</p><div id="google-button-slot"></div>';
  google.accounts.id.renderButton(document.getElementById('google-button-slot'),
    { theme: 'outline', size: 'large', width: 280, text: 'continue_with' });
}

let _googleScript = null;
function _loadGoogleScript() {
  if (!_googleScript) {
    _googleScript = new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = resolve;
      s.onerror = resolve; // offline or blocked: the email form still works
      document.head.appendChild(s);
    });
  }
  return _googleScript;
}

async function _onGoogleCredential(response) {
  const res = await _api('/api/auth/google', { method: 'POST', body: { credential: response.credential } });
  if (!res.ok) { _authError(_problem(res)); return; }
  _saveAccount(res.data);
  _afterSignIn();
}

/* ── Signing out ─────────────────────────────────────────── */

/** Signs out and removes every ledger copy, the PIN and the account from this phone. */
async function signOutThisPhone() {
  if (typeof hasUnsyncedChanges === 'function' && currentHouseholdId() && hasUnsyncedChanges()
      && !confirm('Some changes on this phone haven\'t reached the server yet and will be lost. Sign out anyway?')) return;
  await _api('/api/auth/signout', { method: 'POST' });
  Object.keys(localStorage)
    .filter((k) => k.startsWith('family-budget-') && k !== 'family-budget-theme')
    .forEach((k) => localStorage.removeItem(k));
  sessionStorage.clear();
  location.replace(location.pathname);
}

/* ── More: Household ─────────────────────────────────────── */

async function showHouseholdModal() {
  showModal('Household', '<p class="form-hint">Loading…</p>');
  const hid = currentHouseholdId();
  const [members, list] = await Promise.all([_api(`/api/households/${hid}/members`), _api('/api/households')]);
  if (!members.ok) { showModal('Household', `<div class="info-panel info-panel--yellow">${esc(_problem(members))}</div>`); return; }
  const household = (list.data || []).find((h) => h.id === hid) || { name: '', role: 'MEMBER' };
  const owner = household.role === 'OWNER';
  const rows = members.data.map((m) => `
    <div class="member-row">
      <div>
        <p class="member-row__name">${esc(m.name)}${m.you ? ' (you)' : ''}</p>
        <p class="member-row__sub">${esc(m.email)} · ${m.role === 'OWNER' ? 'Owner' : 'Member'}</p>
      </div>
      ${owner && !m.you ? `
        <div class="member-row__actions">
          ${m.role !== 'OWNER' ? `<button class="auth-link" data-action="make-owner" data-id="${esc(m.userId)}">Make owner</button>` : ''}
          <button class="auth-link auth-link--danger" data-action="remove-member" data-id="${esc(m.userId)}" data-name="${esc(m.name)}">Remove</button>
        </div>` : ''}
    </div>`).join('');
  const others = (list.data || []).filter((h) => h.id !== hid);
  showModal(household.name || 'Household', `
    <div><label class="form-label" for="f-hname">Household name</label><input id="f-hname" class="form-input" type="text" maxlength="80" value="${esc(household.name)}" /></div>
    <button class="btn btn--subtle" data-action="rename-household">Save name</button>
    <p class="section-heading mt-6">People</p>
    <div class="member-list">${rows}</div>
    <button class="btn btn--primary" data-action="create-invite">Invite someone</button>
    <div id="invite-box"></div>
    ${others.length ? `
      <p class="section-heading mt-6">Your other households</p>
      ${others.map((h) => `<button class="more-row" data-action="switch-household" data-id="${esc(h.id)}">${esc(h.name)}${ICON_CHEVRON_RIGHT}</button>`).join('')}` : ''}
    <button class="btn btn--subtle" data-action="new-household">Start another household</button>
    ${members.data.length > 1 ? '<button class="btn btn--outline-red" data-action="leave-household">Leave this household</button>' : ''}
    ${owner ? `
      <hr class="sync-divider" />
      <p class="danger-zone-label">Danger zone</p>
      <button class="btn btn--outline-red" data-action="show-reset-confirm">Erase this household's ledger…</button>` : ''}
  `);
}

async function createInvite() {
  const res = await _api(`/api/households/${currentHouseholdId()}/invites`, { method: 'POST' });
  const box = document.getElementById('invite-box');
  if (!box) return;
  if (!res.ok) { box.innerHTML = `<p class="auth-error">${esc(_problem(res))}</p>`; return; }
  box.innerHTML = `
    <p class="form-hint">Send this link to the person you're inviting. It works once, for ${res.data.days} days. Anyone who has it can join, so send it only to them.</p>
    <input id="invite-link" class="form-input form-input--mono" type="text" readonly value="${esc(res.data.link)}" />
    <div class="form-grid-2">
      <button class="btn btn--subtle" data-action="copy-invite">Copy link</button>
      ${navigator.share ? '<button class="btn btn--subtle" data-action="share-invite">Share…</button>' : ''}
    </div>`;
}

function copyInvite() {
  const input = document.getElementById('invite-link');
  if (!input) return;
  const done = () => { const b = document.querySelector('[data-action="copy-invite"]'); if (b) b.textContent = 'Copied'; };
  if (navigator.clipboard) navigator.clipboard.writeText(input.value).then(done).catch(() => { input.select(); document.execCommand('copy'); done(); });
  else { input.select(); document.execCommand('copy'); done(); }
}

function shareInvite() {
  const link = document.getElementById('invite-link')?.value;
  if (link) navigator.share({ title: 'Join our Family Budget', text: 'Join our household ledger:', url: link }).catch(() => {});
}

async function renameHousehold() {
  const res = await _api(`/api/households/${currentHouseholdId()}`, { method: 'PUT', body: { name: val('f-hname') } });
  if (!res.ok) { alert(_problem(res)); return; }
  showHouseholdModal();
}

async function removeMember(userId, name) {
  if (!confirm(`Remove ${name} from this household? They will lose access to its ledger.`)) return;
  const res = await _api(`/api/households/${currentHouseholdId()}/members/${userId}`, { method: 'DELETE' });
  if (!res.ok) { alert(_problem(res)); return; }
  showHouseholdModal();
}

async function makeOwner(userId) {
  const res = await _api(`/api/households/${currentHouseholdId()}/members/${userId}/owner`, { method: 'POST' });
  if (!res.ok) { alert(_problem(res)); return; }
  showHouseholdModal();
}

async function leaveHousehold() {
  if (!confirm("Leave this household? Its ledger will be removed from this phone and you won't see it anymore.")) return;
  const me = currentAccount();
  const res = await _api(`/api/households/${currentHouseholdId()}/members/${me.id}`, { method: 'DELETE' });
  if (!res.ok) { alert(_problem(res)); return; }
  onHouseholdGone();
}

function switchHousehold(id) {
  localStorage.setItem(HOUSEHOLD_KEY, id);
  location.reload();
}

function newHousehold() {
  const name = prompt('Name for the new household (for example, The Smith Family):');
  if (!name) return;
  _api('/api/households', { method: 'POST', body: { name } }).then((res) => {
    if (!res.ok) { alert(_problem(res)); return; }
    switchHousehold(res.data.id);
  });
}

/* ── More: Your account ──────────────────────────────────── */

async function showAccountModal() {
  const me = await _api('/api/auth/me');
  const account = me.ok ? me.data : currentAccount();
  if (me.ok) _saveAccount(me.data);
  if (!account) { onSignedOut(); return; }
  showModal('Your account', `
    <div><label class="form-label" for="f-myname">Name</label><input id="f-myname" class="form-input" type="text" maxlength="80" value="${esc(account.name)}" /></div>
    <button class="btn btn--subtle" data-action="save-my-name">Save name</button>
    <p class="form-hint">Signed in as <strong>${esc(account.email)}</strong>${account.google ? ' (Google)' : ''}</p>
    <hr class="sync-divider" />
    <p class="section-heading">${account.hasPassword ? 'Change password' : 'Add a password'}</p>
    ${account.hasPassword ? '<div><label class="form-label" for="f-curpw">Current password</label><input id="f-curpw" class="form-input" type="password" autocomplete="current-password" /></div>' : ''}
    <div><label class="form-label" for="f-newpw">New password</label><input id="f-newpw" class="form-input" type="password" autocomplete="new-password" minlength="10" /></div>
    <p class="form-hint">${_passwordRule} Your other phones will be signed out.</p>
    <button class="btn btn--subtle" data-action="change-password">${account.hasPassword ? 'Change password' : 'Add password'}</button>
    <hr class="sync-divider" />
    <button class="btn btn--subtle" data-action="signout-others">Sign out of all other phones</button>
    <button class="btn btn--outline-red" data-action="signout-here">Sign out of this phone</button>
    <p class="sync-note">Signing out removes the ledger and PIN from this phone. It stays safe on the server.</p>
  `);
}

async function saveMyName() {
  const res = await _api('/api/auth/me', { method: 'PUT', body: { name: val('f-myname') } });
  if (!res.ok) { alert(_problem(res)); return; }
  _saveAccount(res.data);
  hideModal();
}

async function changePassword() {
  const res = await _api('/api/auth/password', { method: 'POST', body: { current: val('f-curpw'), password: document.getElementById('f-newpw')?.value || '' } });
  if (!res.ok) { alert(_problem(res)); return; }
  hideModal();
  alert('Password saved. Your other phones have been signed out.');
}

async function signOutOthers() {
  if (!confirm('Sign out of every other phone and computer? This one stays signed in.')) return;
  const res = await _api('/api/auth/signout-others', { method: 'POST' });
  if (!res.ok) { alert(_problem(res)); return; }
  alert('Done. Every other phone will need to sign in again.');
}

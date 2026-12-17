/**
 * pin.js — Full-screen PIN lock overlay.
 *
 * The PIN keeps people from opening the app on this phone. It is a screen lock: the ledger
 * itself is stored on the phone unencrypted, so the phone's own lock still matters.
 *
 * The PIN is never stored. A salted PBKDF2 hash is, with enough rounds that each guess
 * takes a noticeable moment. After repeated wrong PINs the keypad waits before trying again.
 */

/* eslint-disable no-unused-vars */

const PIN_HASH_KEY    = 'family-budget-pin-hash';
const PIN_SESSION_KEY = 'family-budget-pin-session'; // survives refresh, cleared on tab close
const PIN_MAX_DIGITS  = 6;
const PIN_MIN_DIGITS  = 4;
const PIN_ROUNDS      = 600000;                       // PBKDF2-SHA256 rounds
const PIN_FAILS_KEY   = 'family-budget-pin-fails';
const PIN_FREE_TRIES  = 5;                            // wrong PINs before the keypad starts waiting

/** @returns {string|null} */
function getStoredPinHash() { try { return localStorage.getItem(PIN_HASH_KEY); } catch { return null; } }
/** @param {string} hash */
function _storePinHash(hash) { localStorage.setItem(PIN_HASH_KEY, hash); }
function _clearPin() { localStorage.removeItem(PIN_HASH_KEY); }
/** @returns {boolean} */
function hasPinConfigured() { return !!getStoredPinHash(); }

function _markUnlocked() { try { sessionStorage.setItem(PIN_SESSION_KEY, '1'); } catch {} }
function _markLocked()   { try { sessionStorage.removeItem(PIN_SESSION_KEY); } catch {} }
function _isUnlocked()   { try { return sessionStorage.getItem(PIN_SESSION_KEY) === '1'; } catch { return false; } }

const _hex = (bytes) => Array.from(new Uint8Array(bytes)).map((b) => b.toString(16).padStart(2, '0')).join('');

/** Old versions stored a plain SHA-256 of the PIN. @param {string} str @returns {Promise<string>} */
async function _sha256(str) {
  return _hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str)));
}

/** @returns {Promise<string>} "pbkdf2$rounds$salt$hash" */
async function _hashPin(pin, saltHex, rounds = PIN_ROUNDS) {
  const salt = saltHex
    ? new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)))
    : crypto.getRandomValues(new Uint8Array(16));
  const key  = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, key, 256);
  return `pbkdf2$${rounds}$${_hex(salt)}$${_hex(bits)}`;
}

/** Checks a PIN against the stored hash, upgrading an old-style hash once it matches. */
async function _pinMatches(pin) {
  const stored = getStoredPinHash() || '';
  if (!stored.startsWith('pbkdf2$')) {
    const ok = stored === await _sha256(pin);
    if (ok) _storePinHash(await _hashPin(pin));
    return ok;
  }
  const [, rounds, salt] = stored.split('$');
  return stored === await _hashPin(pin, salt, Number(rounds));
}

/* Wrong-PIN waits: 5 free tries, then 30 s, doubling up to 15 minutes. */
function _pinFails() {
  try { return JSON.parse(localStorage.getItem(PIN_FAILS_KEY)) || { count: 0, until: 0 }; } catch { return { count: 0, until: 0 }; }
}
function _recordPinFail() {
  const f = _pinFails();
  const count = f.count + 1;
  const wait  = count < PIN_FREE_TRIES ? 0 : Math.min(15 * 60, 30 * 2 ** (count - PIN_FREE_TRIES));
  localStorage.setItem(PIN_FAILS_KEY, JSON.stringify({ count, until: Date.now() + wait * 1000 }));
  return wait;
}
function _clearPinFails() { try { localStorage.removeItem(PIN_FAILS_KEY); } catch { /* storage unavailable */ } }
/** @returns {number} seconds the keypad must still wait */
function _pinWait() { return Math.max(0, Math.ceil((_pinFails().until - Date.now()) / 1000)); }

function _waitText(seconds) {
  return seconds >= 60 ? `${Math.ceil(seconds / 60)} min` : `${seconds} s`;
}

let _pinPending = '';

/**
 * @param {'unlock'|'create'|'confirm'|'change-old'|'change-new'|'change-confirm'} mode
 * @param {string} [subtitle]
 */
function showPinScreen(mode, subtitle) {
  document.getElementById('pin-screen')?.remove();
  const titles = {
    'unlock':         'Enter your PIN',
    'create':         'Create a PIN',
    'confirm':        'Confirm your PIN',
    'change-old':     'Enter current PIN',
    'change-new':     'Enter new PIN',
    'change-confirm': 'Confirm new PIN',
  };
  const screen = document.createElement('div');
  screen.id = 'pin-screen';
  screen.setAttribute('role', 'dialog');
  screen.setAttribute('aria-modal', 'true');
  screen.innerHTML = `
    <div class="pin-screen__inner">
      <div class="pin-screen__logo" aria-hidden="true">💰</div>
      <h2 class="pin-screen__title">${titles[mode] || 'Enter PIN'}</h2>
      <p class="pin-screen__subtitle ${subtitle && subtitle.startsWith('✗') ? 'pin-screen__subtitle--error' : ''}" id="pin-subtitle">${subtitle ? esc(subtitle) : '&nbsp;'}</p>
      <div class="pin-dots" id="pin-dots" aria-live="polite">
        ${[0,1,2,3,4,5].map((i) => `<span class="pin-dot" data-index="${i}"></span>`).join('')}
      </div>
      <div class="pin-keypad" role="group" aria-label="PIN keypad">
        ${[1,2,3,4,5,6,7,8,9,'',0,'⌫'].map((k) => `
          <button class="pin-key${k === '' ? ' pin-key--empty' : ''}"
                  data-key="${k}"
                  ${k === '' ? 'aria-hidden="true" tabindex="-1"' : `aria-label="${k === '⌫' ? 'Delete' : k}"`}>
            ${k}
          </button>`).join('')}
      </div>
      ${mode === 'unlock' ? '<button class="pin-screen__link" id="pin-forgot">Forgot PIN?</button>' : ''}
    </div>`;
  document.body.appendChild(screen);
  document.body.style.overflow = 'hidden';
  _attachPinKeypad(screen, mode);
}

function _attachPinKeypad(screen, mode) {
  let digits = '';
  const dots = screen.querySelectorAll('.pin-dot');

  function updateDots() {
    dots.forEach((dot, i) => dot.classList.toggle('pin-dot--filled', i < digits.length));
  }

  async function onComplete() {
    const checking = mode === 'unlock' || mode === 'change-old';
    if (checking && _pinWait() > 0) { showPinScreen(mode, `✗ Too many tries, wait ${_waitText(_pinWait())}`); return; }
    if (checking) screen.classList.add('pin-screen--busy');
    switch (mode) {
      case 'unlock':
        if (await _pinMatches(digits)) { _clearPinFails(); _dismissPin(); }
        else { const w = _recordPinFail(); showPinScreen('unlock', w ? `✗ Incorrect PIN, wait ${_waitText(w)}` : '✗ Incorrect PIN, try again'); }
        break;
      case 'create':
        _pinPending = digits; showPinScreen('confirm');
        break;
      case 'confirm':
        if (digits === _pinPending) { _storePinHash(await _hashPin(digits)); _pinPending = ''; _clearPinFails(); _dismissPin(); _pinToast('✓ PIN created'); }
        else { _pinPending = ''; showPinScreen('create', '✗ PINs did not match — try again'); }
        break;
      case 'change-old':
        if (await _pinMatches(digits)) { _clearPinFails(); showPinScreen('change-new'); }
        else { const w = _recordPinFail(); showPinScreen('change-old', w ? `✗ Incorrect PIN, wait ${_waitText(w)}` : '✗ Incorrect PIN'); }
        break;
      case 'change-new':
        _pinPending = digits; showPinScreen('change-confirm');
        break;
      case 'change-confirm':
        if (digits === _pinPending) { _storePinHash(await _hashPin(digits)); _pinPending = ''; hideModal(); _pinToast('✓ PIN updated'); }
        else { _pinPending = ''; showPinScreen('change-new', '✗ PINs did not match — try again'); }
        break;
    }
  }

  screen.querySelectorAll('.pin-key:not(.pin-key--empty)').forEach((key) => {
    key.addEventListener('click', () => {
      const k = key.dataset.key;
      if (k === '⌫') { digits = digits.slice(0, -1); updateDots(); return; }
      if (digits.length >= PIN_MAX_DIGITS) return;
      digits += k;
      updateDots();
      if (digits.length === PIN_MAX_DIGITS) {
        setTimeout(onComplete, 120);
      } else if (digits.length === PIN_MIN_DIGITS) {
        setTimeout(() => { if (digits.length === PIN_MIN_DIGITS) onComplete(); }, 600);
      }
    });
  });

  const forgot = document.getElementById('pin-forgot');
  if (forgot) forgot.addEventListener('click', _showForgotPin);
}

function _dismissPin() {
  const screen = document.getElementById('pin-screen');
  if (screen) { screen.classList.add('pin-screen--exit'); setTimeout(() => screen.remove(), 300); }
  document.body.style.overflow = '';
  _markUnlocked();
}

function _pinToast(msg) {
  const t = document.createElement('div');
  t.className = 'pin-toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add('pin-toast--visible'), 10);
  setTimeout(() => { t.classList.remove('pin-toast--visible'); setTimeout(() => t.remove(), 300); }, 2200);
}

/**
 * Shown on the lock screen itself. Resetting needs the household access code saved on this
 * phone, so picking up the phone is not enough to get past the PIN. A phone with no saved code
 * can only reset by clearing its own copy of the ledger (the server and other phones keep theirs).
 */
function _showForgotPin() {
  const inner = document.querySelector('#pin-screen .pin-screen__inner');
  if (!inner) return;
  const hasCode = !!_getApiToken();
  inner.innerHTML = `
    <h2 class="pin-screen__title">Reset PIN</h2>
    ${hasCode ? `
      <p class="pin-forgot__text">Enter your household access code to choose a new PIN. Your ledger stays as it is.</p>
      <input id="pin-reset-code" class="form-input pin-forgot__input" type="password" autocomplete="off" autocapitalize="none" aria-label="Household access code" />
      <p class="pin-screen__subtitle pin-screen__subtitle--error" id="pin-reset-msg">&nbsp;</p>
      <button class="btn btn--primary" id="pin-reset-go">Reset PIN</button>` : `
      <p class="pin-forgot__text">This phone has no household access code saved, so the only way in is to clear this phone's copy of the ledger. Copies on the server and other phones are not touched.</p>
      <button class="btn btn--outline-red" id="pin-reset-wipe">Clear this phone and reset PIN</button>`}
    <button class="pin-screen__link" id="pin-reset-back">Back</button>`;
  document.getElementById('pin-reset-back').addEventListener('click', () => showPinScreen('unlock'));
  document.getElementById('pin-reset-go')?.addEventListener('click', () => {
    if (_pinWait() > 0) { document.getElementById('pin-reset-msg').textContent = `✗ Too many tries, wait ${_waitText(_pinWait())}`; return; }
    if (document.getElementById('pin-reset-code').value.trim() === _getApiToken()) { _clearPinFails(); _restartPin(); return; }
    const w = _recordPinFail();
    document.getElementById('pin-reset-msg').textContent = w ? `✗ Not the right code, wait ${_waitText(w)}` : '✗ Not the right code';
  });
  document.getElementById('pin-reset-wipe')?.addEventListener('click', () => {
    if (!confirm("Clear this phone's copy of the ledger and reset the PIN? This can't be undone on this phone.")) return;
    [STORAGE_KEY, SYNC_KEY, PIN_FAILS_KEY].forEach((k) => localStorage.removeItem(k));
    _clearPin();
    location.reload();
  });
}

function _restartPin() {
  _clearPin();
  showPinScreen('create', 'Choose a new 4–6 digit PIN');
}

function resetPin() {
  if (!confirm('Reset your PIN? You will need to create a new one.')) return;
  _clearPin(); _clearPinFails(); hideModal(); _dismissPin();
  setTimeout(() => showPinScreen('create'), 320);
}

function showPinSettings() {
  showModal('PIN Lock Settings', `
    <div class="info-panel info-panel--green">${hasPinConfigured() ? 'A PIN is currently set on this device.' : 'No PIN is set yet.'}</div>
    <p class="form-hint">The PIN stops people from opening the app on this phone. Keep your phone's own screen lock on too: that is what protects everything stored on it.</p>
    ${hasPinConfigured() ? `
      <button class="btn btn--primary" data-action="change-pin">🔐 Change PIN</button>
      <button class="btn btn--outline-red" data-action="reset-pin">🗑 Remove PIN</button>` : `
      <button class="btn btn--primary" data-action="create-pin">🔐 Create PIN</button>`}
    <button class="btn btn--subtle" data-action="hide-modal">Cancel</button>
  `);
}

/**
 * Sets up a listener that locks the app whenever the screen sleeps or the
 * user switches away from the app, but NOT on a plain page refresh.
 * pagehide fires before visibilitychange on refresh/navigation, so we use
 * it as a signal to skip the lock for that cycle.
 */
let _lockListenerReady = false;
function _setupSleepLock() {
  if (_lockListenerReady) return;
  _lockListenerReady = true;

  let _refreshing = false;
  window.addEventListener('pagehide', () => { _refreshing = true; });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (_refreshing) { _refreshing = false; return; } // page refresh — don't lock
      _markLocked(); // screen sleep or app switch — lock on return
    } else if (document.visibilityState === 'visible') {
      _refreshing = false;
      if (hasPinConfigured() && !_isUnlocked()) showPinScreen('unlock');
    }
  });
}

/** Called from app.js init */
function initPinLock() {
  _setupSleepLock();

  if (_isUnlocked()) return; // already authenticated this session (e.g. page refresh)

  if (hasPinConfigured()) {
    showPinScreen('unlock');
  } else {
    showPinScreen('create', 'Choose a 4–6 digit PIN to protect your budget');
  }
}

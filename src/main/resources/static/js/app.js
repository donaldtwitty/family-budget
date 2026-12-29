/**
 * app.js — Application entry point.
 * Controls tab state and routes ALL click events via data-action delegation.
 */

/* eslint-disable no-unused-vars */

/* ── UI State ─────────────────────────────────────────────── */
const VALID_TABS = ['home', 'scheduled', 'spend', 'more', 'goals', 'debts', 'review', 'banks'];
let currentTab   = VALID_TABS.includes(sessionStorage.getItem('active-tab'))
                     ? sessionStorage.getItem('active-tab') : 'home';
let spendFilter  = 'All';
let viewMonth    = null;  // null = current month; "YYYY-MM" for historical
let ledgerSearch = '';
let _searchTimer = null;

/** Returns the month key to use for Spend tab queries. */
function _viewKey() { return viewMonth || _monthKey(); }

/** Shifts viewMonth by delta months; clamps at current month. */
function _shiftMonth(delta) {
  const cur    = _viewKey();
  const [y, m] = cur.split('-').map(Number);
  const d      = new Date(y, m - 1 + delta, 1);
  const shifted = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  viewMonth    = shifted >= _monthKey() ? null : shifted;
  ledgerSearch = '';
  render();
}

/* ── Render ──────────────────────────────────────────────── */

/**
 * Re-renders the active tab content and refreshes the header.
 */
function _updateBillsBadge() {
  const badge = document.getElementById('bills-badge');
  if (!badge) return;
  const count = billsDueSoon().length;
  badge.textContent = count > 0 ? count : '';
  badge.style.display = count > 0 ? '' : 'none';
}

function render() {
  const searchFocused = document.activeElement?.id === 'spend-search';
  updateHeader();
  _updateBillsBadge();
  const content = document.getElementById('content');
  switch (currentTab) {
    case 'home':      content.innerHTML = renderLedger();    break;
    case 'scheduled': content.innerHTML = renderScheduled(); break;
    case 'more':      content.innerHTML = renderMore();      break;
    case 'review':    content.innerHTML = renderReview();    break;
    case 'banks':     content.innerHTML = renderBanks();     break;
    case 'spend':  content.innerHTML = renderSpend(spendFilter, _viewKey(), ledgerSearch); break;
    case 'goals':  content.innerHTML = renderGoals();                                    break;
    case 'debts':  content.innerHTML = renderDebts();                                    break;
    default:       content.innerHTML = '';
  }
  applyDynamicStyles();
  _applyAccountColors();
  if (searchFocused) {
    const inp = document.getElementById('spend-search');
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  }
}

/**
 * Applies account accent colors to all [data-acc-id] elements.
 * This is the only place dynamic color is applied — never inline style in HTML.
 */
function _applyAccountColors() {
  document.querySelectorAll('[data-acc-id]').forEach((el) => {
    const acc = AppData.accounts.find((a) => a.id === el.dataset.accId);
    if (acc) el.style.setProperty('--acc-color', acc.color);
  });
}

/** Goals and Debts live inside More. */
function _navTab(tab) { return ['goals', 'debts', 'review', 'banks'].includes(tab) ? 'more' : tab; }

/* ── Tab Switching ───────────────────────────────────────── */

/**
 * @param {string} tab
 */
function setTab(tab) {
  currentTab   = tab;
  sessionStorage.setItem('active-tab', tab);
  ledgerLimit  = LEDGER_PAGE;
  spendFilter  = 'All';
  ledgerSearch = '';

  document.querySelectorAll('.nav-tab').forEach((btn) => {
    const active = btn.dataset.tab === _navTab(tab);
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-current', active ? 'page' : 'false');
  });

  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ── Central Click Delegator ─────────────────────────────── */

document.addEventListener('click', (event) => {
  const target = event.target.closest('[data-action]');
  if (!target) return;

  const action   = target.dataset.action;
  const id       = target.dataset.id       || null;
  const editId   = target.dataset.editId   || null;
  const tab      = target.dataset.tab      || null;
  const filter   = target.dataset.filter   || null;
  const cat      = target.dataset.cat      || null;
  const kind     = target.dataset.kind     || null;

  switch (action) {

    // ── Navigation ─────────────────────────────────────────
    case 'set-tab': setTab(tab); break;

    // ── Ledger ─────────────────────────────────────────────
    case 'save-start':       saveStartingBalance(); render(); break;
    case 'add-entry':        showEntryForm(); break;
    case 'entry-dir':        switchEntryDir(target.dataset.dir); break;
    case 'save-entry':       saveEntry(target.dataset.dir); render(); break;
    case 'more-paychecks':   showMorePaychecks(); render(); break;
    case 'resolve-match':    resolveMatch(target.dataset.choice); render(); break;
    case 'edit-entry':       showEditEntry(id); break;
    case 'save-entry-edit':  saveEntryEdit(id); render(); break;
    case 'del-entry':        askDeleteEntry(id); break;
    case 'confirm-del-entry': confirmDeleteEntry(id); render(); break;
    case 'add-anyway':       addAnyway(); render(); break;
    case 'older-entries':    ledgerLimit += LEDGER_PAGE; render(); break;
    case 'toggle-accounts':  toggleAccounts(); break;
    case 'match-bank':       saveBankMatch(id); render(); break;

    // ── Bank connections ───────────────────────────────────
    case 'bank-ask-connect':    askConnectBank(); break;
    case 'bank-connect':        connectBank(null); break;
    case 'bank-relink':         connectBank(id); break;
    case 'bank-account':        showBankAccount(id); break;
    case 'bank-map':            saveBankAccount(id, false); break;
    case 'bank-map-off':        saveBankAccount(id, true); break;
    case 'bank-ask-disconnect': askDisconnectBank(id); break;
    case 'bank-disconnect':     disconnectBank(id); break;
    case 'bank-ok':             okBank(id); render(); break;
    case 'bank-ok-matched':     okAllMatched(); render(); break;
    case 'bank-open':           openBankTransaction(id); break;
    case 'bank-save':           saveBankTransaction(id, kind); render(); break;
    case 'bank-skip':           skipBankTransaction(id); break;

    // ── Scheduled items ────────────────────────────────────
    case 'open-upcoming':    openUpcoming(kind, id, target.dataset.due, target.dataset.mode); break;
    case 'save-change-one':  saveChangeOne(kind, id, target.dataset.due, false); render(); break;
    case 'reset-change-one': saveChangeOne(kind, id, target.dataset.due, true); render(); break;
    case 'quick-record':     quickRecord(kind, id); render(); break;
    case 'record-upcoming':  recordUpcoming(kind, id); render(); break;
    case 'move-upcoming':    moveUpcoming(kind, id); render(); break;
    case 'skip-upcoming':    skipUpcoming(kind, id); render(); break;
    case 'add-scheduled': {
      // Switching over from the open + form keeps what was typed; a closed window's old values are not reused
      const typed = modalOpen() ? { name: val('f-name'), amount: val('f-amount'), account: val('f-account') } : {};
      showScheduledForm(kind, null);
      if (typed.name) document.getElementById('f-name').value = typed.name;
      if (typed.amount) document.getElementById('f-amount').value = typed.amount;
      if (typed.account) document.getElementById('f-account').value = typed.account;
      updatePayFrom();
      break;
    }
    case 'edit-scheduled':   showScheduledForm(kind, id); break;
    case 'save-scheduled':   saveScheduled(kind, id); render(); break;
    case 'del-scheduled':    askDeleteScheduled(kind, id); break;
    case 'confirm-del-scheduled': confirmDeleteScheduled(kind, id); render(); break;

    // ── Spending ───────────────────────────────────────────
    case 'add-expense':
      showEntryForm();
      break;
    case 'pick-spend-cat':
      pickSpendCategory(cat);
      break;
    case 'add-custom-cat':
      showAddCustomCatForm();
      break;
    case 'save-custom-cat':
      saveCustomCategory();
      break;
    case 'save-expense':
      saveExpense();
      render();
      break;
    case 'del-transaction':
      askDeleteEntry(id);
      break;
    case 'set-spend-filter':
      spendFilter = filter;
      render();
      break;

    // ── Receipt Scanning ───────────────────────────────────
    case 'start-receipt-scan':
      startReceiptScan();
      break;
    case 'show-receipt-picker':
      showReceiptSourcePicker();
      break;
    case 'open-camera':
      openCamera();
      break;
    case 'open-gallery':
      openGallery();
      break;
    case 'open-gallery-direct':
      document.getElementById('receipt-gallery')?.click();
      break;

    // ── Goals ──────────────────────────────────────────────
    case 'add-goal':
      showGoalForm(null);
      break;
    case 'edit-goal':
      showGoalForm(id);
      break;
    case 'del-goal':
      deleteGoal(id);
      render();
      break;
    case 'save-goal':
      saveGoal(editId);
      render();
      break;
    case 'contribute-goal':
      showContributeForm(id);
      break;
    case 'add-funds':
      addFunds(id);
      render();
      break;

    // ── Debts ──────────────────────────────────────────────
    case 'add-debt':
      showDebtForm(null);
      break;
    case 'edit-debt':
      showDebtForm(id);
      break;
    case 'del-debt':
      deleteDebt(id);
      render();
      break;
    case 'save-debt':
      saveDebt(editId);
      render();
      break;

    // ── Modal ──────────────────────────────────────────────
    case 'hide-modal':
      hideModal();
      break;

    // ── PIN ────────────────────────────────────────────────
    case 'show-pin-settings':
      showPinSettings();
      break;
    case 'create-pin':
      hideModal();
      setTimeout(() => showPinScreen('create'), 200);
      break;
    case 'change-pin':
      hideModal();
      setTimeout(() => showPinScreen('change-old'), 200);
      break;
    case 'reset-pin':
      resetPin();
      break;

    // ── CSV Import ────────────────────────────────────────
    case 'start-csv-import':
      startCsvImport();
      break;
    case 'process-csv-import':
      processCsvImport();
      break;
    case 'confirm-csv-import':
      confirmCsvImport();
      break;

    // ── Month Navigation ──────────────────────────────────
    case 'prev-month': _shiftMonth(-1); break;
    case 'next-month': _shiftMonth(1);  break;

    // ── Transfers ──────────────────────────────────────────
    case 'show-transfer':
      showTransferModal();
      break;
    case 'save-transfer':
      saveTransfer();
      render();
      break;

    // ── Dark mode ──────────────────────────────────────────
    case 'toggle-dark-mode':
      _toggleDarkMode();
      break;

    // ── Bill history ───────────────────────────────────────
    case 'show-bill-history':
      showBillHistoryModal(id);
      break;
    case 'show-ytd-summary':
      showYtdSummaryModal();
      break;
    case 'export-csv':
      exportLedgerCsv();
      break;
    case 'show-budget-settings':
      showBudgetSettingsModal();
      break;
    case 'save-budget':
      saveBudget();
      render();
      break;

    // ── Notifications ─────────────────────────────────────
    case 'enable-notifications':
      _requestNotifications();
      break;

    // ── Account Management ─────────────────────────────────
    case 'add-account':
      showAccountForm(null);
      break;
    case 'edit-account':
      showAccountForm(id);
      break;
    case 'save-account':
      saveAccount(editId);
      render();
      break;
    case 'del-account':
      event.stopPropagation();
      deleteAccount(id);
      break;
    case 'confirm-del-account':
      confirmDeleteAccount(id);
      render();
      break;

    // ── Household, account and install ─────────────────────
    case 'show-household':     showHouseholdModal(); break;
    case 'create-invite':      createInvite(); break;
    case 'copy-invite':        copyInvite(); break;
    case 'share-invite':       shareInvite(); break;
    case 'rename-household':   renameHousehold(); break;
    case 'remove-member':      removeMember(id, target.dataset.name || 'this person'); break;
    case 'make-owner':         makeOwner(id); break;
    case 'leave-household':    leaveHousehold(); break;
    case 'switch-household':   switchHousehold(id); break;
    case 'new-household':      newHousehold(); break;
    case 'show-account':       showAccountModal(); break;
    case 'save-my-name':       saveMyName(); break;
    case 'change-password':    changePassword(); break;
    case 'signout-others':     signOutOthers(); break;
    case 'signout-here':       signOutThisPhone(); break;
    case 'sched-view':
      setScheduledView(target.dataset.view);
      render();
      break;
    case 'show-reset-confirm':
      showResetConfirm();
      break;
    case 'confirm-reset-data':
      confirmResetData();
      break;
    case 'show-install':
      showInstallModal();
      break;

    default:
      console.warn(`Unhandled action: "${action}"`);
  }
});

/* ── Modal close handlers ────────────────────────────────── */
document.getElementById('overlay').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) hideModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') hideModal();
});

/* ── Search input ────────────────────────────────────────── */
document.addEventListener('input', (e) => {
  if (e.target.id !== 'spend-search') return;
  ledgerSearch = e.target.value;
  clearTimeout(_searchTimer);
  _searchTimer = setTimeout(() => render(), 200);
});

/* ── Service Worker ──────────────────────────────────────── */
/**
 * Registers the offline copy and keeps the app on the newest version. When a new version takes
 * over while the app is open, the page reloads into it: right away if nothing is being typed,
 * otherwise the next time the app is left. Entries are already saved, so a reload loses nothing.
 */
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const hadVersion = !!navigator.serviceWorker.controller; // false on the very first visit
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    });
  }).catch((err) => console.warn('SW registration failed:', err));

  let reloading = false;
  const reloadNow = () => { if (!reloading) { reloading = true; location.reload(); } };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadVersion || reloading) return;
    if (_safeToReload()) { reloadNow(); return; }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') reloadNow();
    });
  });
}

/** True unless a form is open or something has been typed on the sign-in screen. */
function _safeToReload() {
  if (document.getElementById('overlay')?.classList.contains('open')) return false;
  const typed = [...document.querySelectorAll('#auth-screen input')].some((i) => i.value);
  return !typed;
}

/* ── Dark mode ───────────────────────────────────────────── */
const DARK_KEY = 'family-budget-theme';

function _applyTheme(dark) {
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : '');
  const btn = document.getElementById('dark-mode-btn');
  if (btn) btn.textContent = dark ? '☀️' : '🌙';
}

function _toggleDarkMode() {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  localStorage.setItem(DARK_KEY, isDark ? '' : 'dark');
  _applyTheme(!isDark);
}

function _initDarkMode() {
  _applyTheme(localStorage.getItem(DARK_KEY) === 'dark');
}

/* ── Swipe gestures ──────────────────────────────────────── */
let _swipeX = 0, _swipeY = 0;

document.addEventListener('touchstart', (e) => {
  _swipeX = e.touches[0].clientX;
  _swipeY = e.touches[0].clientY;
}, { passive: true });

document.addEventListener('touchend', (e) => {
  const dx = e.changedTouches[0].clientX - _swipeX;
  const dy = e.changedTouches[0].clientY - _swipeY;
  if (Math.abs(dx) < 60 || Math.abs(dy) > 40) return;
  if (dx < 0) {
    const row = e.target.closest('.ledger-row');
    if (row) { const btn = row.querySelector('[data-action="del-transaction"]'); if (btn) askDeleteEntry(btn.dataset.id); }
  }
}, { passive: true });

/* ── Boot ────────────────────────────────────────────────── */
(async function init() {
  catchBankReturn();
  _initDarkMode();
  registerServiceWorker();
  await ensureReady(); // signed in, with a household chosen (account.js)
  loadAppData();
  // Sync nav highlight with the restored tab before first render
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    const active = btn.dataset.tab === _navTab(currentTab);
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-current', active ? 'page' : 'false');
  });
  render();
  forgetOldReceiptKey();
  initPinLock();
  await syncNow();
  checkBillNotifications();
  startAutoSync();
  resumeBankLink();
  loadBank();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') loadBank(); });
}());

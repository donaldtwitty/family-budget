/**
 * modals.js — All modal rendering and CRUD operations.
 */

/* eslint-disable no-unused-vars */

/* ── Modal infrastructure ────────────────────────────────── */

/**
 * @param {string} title
 * @param {string} bodyHtml
 */
function showModal(title, bodyHtml) {
  document.getElementById('sh-ttl').textContent = title;
  document.getElementById('sh-body').innerHTML  = bodyHtml;
  const ov = document.getElementById('overlay');
  ov.classList.add('open');
  ov.setAttribute('aria-hidden', 'false');
  const first = document.querySelector('#sh-body input, #sh-body select, #sh-body textarea, #sh-body button');
  if (first) first.focus();
}

function hideModal() {
  const ov = document.getElementById('overlay');
  ov.classList.remove('open');
  ov.setAttribute('aria-hidden', 'true');
}

/* ── Form helpers ────────────────────────────────────────── */

/** @returns {string} */
function val(id) { const el = document.getElementById(id); return el ? el.value.trim() : ''; }
/** @returns {number} */
function numVal(id) { const el = document.getElementById(id); return el ? parseFloat(el.value) || 0 : 0; }
/** @returns {boolean} */
function checkVal(id) { const el = document.getElementById(id); return el ? el.checked : false; }

/** @returns {string} <option> elements for accounts */
function accountOptions(sel) {
  return AppData.accounts.map((a) =>
    `<option value="${esc(a.id)}"${a.id === sel ? ' selected' : ''}>${esc(a.name)}</option>`
  ).join('');
}

/* ── Expense CRUD ────────────────────────────────────────── */

function pickSpendCategory(catName) {
  document.querySelectorAll('.cat-picker-btn').forEach((btn) =>
    btn.classList.toggle('cat-picker-btn--active', btn.dataset.cat === catName)
  );
  const hidden = document.getElementById('f-category');
  if (hidden) hidden.value = catName;
  const hint  = document.getElementById('cat-hint');
  const match = allSpendingCategories().find((c) => c.name === catName);
  if (hint && match) { hint.textContent = `${match.emoji} ${match.name} selected`; hint.classList.add('cat-picker__hint--selected'); }
}

function saveExpense() {
  const category  = val('f-category');
  const store     = val('f-store');
  const amount    = numVal('f-amount');
  const date      = val('f-date') || todayISO();
  const accountId = val('f-account') || AppData.accounts[0].id;
  const note      = val('f-note');
  if (!category) { alert('Please select a category.'); return; }
  if (!store)    { alert('Please enter a store or description.'); return; }
  if (amount <= 0) { alert('Please enter a valid amount.'); return; }
  if (date > todayISO()) { alert('A receipt needs a date of today or earlier.'); return; }
  logTransaction({ type: 'expense', name: store, amount, date, category, accountId, note });
  hideModal();
}

/* ── Goal CRUD ───────────────────────────────────────────── */

function showGoalForm(id) {
  const goal   = id ? AppData.goals.find((g) => g.id === id) : null;
  const editId = goal ? esc(goal.id) : '';
  showModal(goal ? 'Edit Goal' : 'Add New Goal', `
    <div class="form-grid-icon">
      <div><label class="form-label" for="f-emoji">Icon</label><input id="f-emoji" class="form-input form-input--emoji" type="text" maxlength="2" value="${esc(goal?.emoji || '🎯')}" /></div>
      <div><label class="form-label" for="f-name">Goal Name</label><input id="f-name" class="form-input" type="text" placeholder="e.g. Hawaii Vacation" value="${esc(goal?.name || '')}" autocomplete="off" /></div>
    </div>
    <div class="form-grid-2">
      <div><label class="form-label" for="f-target">Target ($)</label><input id="f-target" class="form-input" type="number" placeholder="5000" value="${goal?.target || ''}" min="0" /></div>
      <div><label class="form-label" for="f-saved">Already Saved ($)</label><input id="f-saved" class="form-input" type="number" placeholder="0" value="${goal?.saved ?? 0}" min="0" /></div>
    </div>
    <div><label class="form-label" for="f-date">Target Date <span class="form-hint-inline">(optional)</span></label><input id="f-date" class="form-input" type="date" value="${esc(goal?.date || '')}" /></div>
    <button class="btn btn--primary" data-action="save-goal" data-edit-id="${editId}">💾 ${goal ? 'Update' : 'Add'} Goal</button>
  `);
}

function saveGoal(editId) {
  const emoji  = val('f-emoji') || '🎯';
  const name   = val('f-name');
  const target = numVal('f-target');
  const saved  = numVal('f-saved');
  const date   = val('f-date');
  if (!name || target <= 0) { alert('Please enter a name and target amount.'); return; }
  if (editId) {
    AppData.goals = AppData.goals.map((g) => g.id === editId ? { ...g, emoji, name, target, saved, date } : g);
  } else {
    AppData.goals.push({ id: uid(), emoji, name, target, saved, date });
  }
  saveAppData(); hideModal();
}

function deleteGoal(id) {
  if (!confirm('Delete this goal?')) return;
  AppData.goals = AppData.goals.filter((g) => g.id !== id);
  saveAppData();
}

function showContributeForm(id) {
  const goal = AppData.goals.find((g) => g.id === id);
  if (!goal) return;
  showModal(`Add to ${goal.name}`, `
    <p class="form-hint">${fmt(goal.saved)} saved of ${fmt(goal.target)} goal</p>
    <div><label class="form-label" for="f-amount">Amount to Add ($)</label><input id="f-amount" class="form-input" type="number" placeholder="100" min="0" step="0.01" /></div>
    <div><label class="form-label" for="f-account">Deduct from Account</label><select id="f-account" class="form-input">${accountOptions(AppData.accounts[0].id)}</select></div>
    <p class="sync-note">This will reduce your account balance to keep it in sync.</p>
    <button class="btn btn--primary" data-action="add-funds" data-id="${esc(id)}">✅ Add Funds</button>
  `);
}

function addFunds(id) {
  const amount    = numVal('f-amount');
  const accountId = val('f-account') || AppData.accounts[0].id;
  if (!amount || amount <= 0) { alert('Enter a valid amount.'); return; }
  const goal = AppData.goals.find((g) => g.id === id);
  if (!goal) return;
  const remaining = goal.target > 0 ? Math.max(0, goal.target - goal.saved) : Infinity;
  if (remaining === 0) { alert('This goal is already fully funded.'); return; }
  const added = Math.min(amount, remaining);
  if (added < amount) alert(`Only ${fmt(added)} left to reach the goal — adding that amount instead of ${fmt(amount)}.`);
  AppData.goals = AppData.goals.map((g) => g.id === id ? { ...g, saved: g.saved + added } : g);
  logTransaction({ type: 'goal', name: `${goal.name} — contribution`, amount: added, date: todayISO(), category: 'Savings', accountId, goalId: id, note: 'goal contribution' });
  hideModal();
}

/* ── Debt CRUD ───────────────────────────────────────────── */

function showDebtForm(id) {
  const debt   = id ? AppData.debts.find((d) => d.id === id) : null;
  const editId = debt ? esc(debt.id) : '';
  showModal(debt ? 'Edit Debt' : 'Add Debt', `
    <div><label class="form-label" for="f-name">Lender / Name</label><input id="f-name" class="form-input" type="text" placeholder="e.g. Car Loan" value="${esc(debt?.name || '')}" autocomplete="off" /></div>
    <div class="form-grid-2">
      <div><label class="form-label" for="f-balance">Balance ($)</label><input id="f-balance" class="form-input" type="number" placeholder="5000" value="${debt?.balance || ''}" min="0" step="0.01" /></div>
      <div><label class="form-label" for="f-payment">Payment ($)</label><input id="f-payment" class="form-input" type="number" placeholder="200" value="${debt?.payment || ''}" min="0" step="0.01" /></div>
    </div>
    <div class="form-grid-2">
      <div><label class="form-label" for="f-rate">Rate (%)</label><input id="f-rate" class="form-input" type="number" placeholder="6.5" value="${debt?.rate ?? ''}" min="0" step="0.1" /></div>
      <div><label class="form-label" for="f-day">Due Day</label><input id="f-day" class="form-input" type="number" placeholder="15" value="${debt?.day || ''}" min="1" max="31" /></div>
    </div>
    <button class="btn btn--primary" data-action="save-debt" data-edit-id="${editId}">💾 ${debt ? 'Update' : 'Add'} Debt</button>
  `);
}

function saveDebt(editId) {
  const name    = val('f-name');
  const balance = numVal('f-balance');
  const payment = numVal('f-payment');
  const rate    = numVal('f-rate');
  const day     = numVal('f-day') || 1;
  if (!name) { alert('Please enter a name.'); return; }
  if (editId) {
    AppData.debts = AppData.debts.map((d) => d.id === editId ? { ...d, name, balance, payment, rate, day } : d);
  } else {
    AppData.debts.push({ id: uid(), name, balance, payment, rate, day });
  }
  saveAppData(); hideModal();
}

function deleteDebt(id) {
  if (!confirm('Remove this debt?')) return;
  AppData.debts = AppData.debts.filter((d) => d.id !== id);
  saveAppData();
}

/* ── Account Management ──────────────────────────────────── */

function saveAccount(editId) {
  const name           = val('f-name');
  const openingBalance = numVal('f-opening');
  const color          = val('f-color') || ACCOUNT_COLORS[0];
  const type           = val('f-acc-type') === 'savings' ? 'savings' : 'checking';
  if (!name) { alert('Please enter an account name.'); return; }
  if (editId && !val('f-opening')) { alert('Please enter the starting balance (0 is fine).'); return; }
  if (editId) {
    AppData.accounts = AppData.accounts.map((a) => a.id === editId ? { ...a, name, openingBalance, color, type } : a);
  } else {
    AppData.accounts.push({ id: uid(), name, type, color, openingBalance });
  }
  saveAppData(); hideModal();
}

function deleteAccount(id) {
  if (AppData.accounts.length <= 1) {
    showModal('Cannot Delete', `
      <div class="info-panel info-panel--yellow">You must keep at least one account.</div>
      <button class="btn btn--primary" data-action="hide-modal">OK</button>
    `);
    return;
  }
  const txCount     = AppData.ledger.filter((e) => e.accountId === id).length;
  const billCount   = AppData.bills.filter((b) => b.accountId === id).length;
  const incomeCount = AppData.income.filter((i) => i.accountId === id).length;
  if (txCount > 0 || billCount > 0 || incomeCount > 0) {
    const parts = [];
    if (txCount)     parts.push(`${txCount} transaction${txCount !== 1 ? 's' : ''}`);
    if (billCount)   parts.push(`${billCount} bill${billCount !== 1 ? 's' : ''}`);
    if (incomeCount) parts.push(`${incomeCount} income source${incomeCount !== 1 ? 's' : ''}`);
    showModal('Cannot Delete Account', `
      <div class="info-panel info-panel--yellow">
        <strong>⚠ This account still has linked data:</strong><br>${parts.join(', ')}.
        Move or delete those first.
      </div>
      <button class="btn btn--primary" data-action="hide-modal">Got it</button>
    `);
    return;
  }
  const acc = AppData.accounts.find((a) => a.id === id);
  showModal('Delete Account', `
    <div class="info-panel info-panel--yellow">
      <strong>⚠ Delete "${esc(acc?.name || 'this account')}"?</strong><br>
      This cannot be undone.
    </div>
    <button class="btn btn--outline-red" data-action="confirm-del-account" data-id="${esc(id)}">🗑 Yes, Delete</button>
    <button class="btn btn--subtle" data-action="hide-modal">Cancel</button>
  `);
}

function confirmDeleteAccount(id) {
  AppData.accounts = AppData.accounts.filter((a) => a.id !== id);
  saveAppData();
  hideModal();
}

/* ── Sync Modal ──────────────────────────────────────────── */

function showSyncModal() {
  const code = btoa(unescape(encodeURIComponent(JSON.stringify(AppData))));
  showModal('Sync Between Phones', `
    <div class="info-panel info-panel--green">
      <strong>Phones sync on their own.</strong><br>
      Open this same web address on each phone and enter your family's access code.
      The code below is only for backup, or for moving a budget by hand.
    </div>
    <div>
      <div class="code-export">
        <label class="form-label" style="margin:0">Your Export Code</label>
        <button class="copy-btn" id="copy-btn" data-action="copy-code">📋 Copy</button>
      </div>
      <div class="code-box" id="export-code">${esc(code)}</div>
    </div>
    <hr class="sync-divider" />
    <div><label class="form-label" for="f-import">Import Code</label><textarea id="f-import" class="form-input form-input--mono" placeholder="Paste the export code here…"></textarea></div>
    <button class="btn btn--primary" data-action="import-data">⬇️ Import &amp; Sync</button>
    <p class="sync-note">⚠ Importing replaces all data on this phone</p>
    <hr class="sync-divider" />
    <p class="danger-zone-label">🔐 Server Access</p>
    <button class="btn btn--subtle" data-action="show-api-token">🔑 Set Access Code</button>
    <p class="sync-note">Required if your server is password-protected</p>
    <hr class="sync-divider" />
    <p class="danger-zone-label">⚠ Danger Zone</p>
    <button class="btn btn--outline-red" data-action="show-reset-confirm">🗑 Reset All Data…</button>
  `);
}

/* ── Reset All Data ──────────────────────────────────────── */

function showResetConfirm() {
  showModal('Reset All Data', `
    <div class="info-panel info-panel--yellow">
      <strong>⚠ This cannot be undone.</strong><br>
      Every transaction, bill, income source, account, goal, and debt will be permanently deleted from this device and the server.
    </div>
    <div>
      <label class="form-label" for="f-reset-confirm">Type <strong>RESET</strong> to confirm</label>
      <input id="f-reset-confirm" class="form-input" type="text" placeholder="RESET"
             autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" />
    </div>
    <button class="btn btn--outline-red" data-action="confirm-reset-data">🗑 Delete Everything</button>
    <button class="btn btn--subtle" data-action="hide-modal">Cancel</button>
  `);
}

function confirmResetData() {
  if (val('f-reset-confirm') !== 'RESET') {
    alert('Please type RESET (all caps) to confirm.');
    return;
  }

  AppData = defaultAppData();
  saveAppData();
  hideModal();
  render();
}

function copyExportCode() {
  const code = document.getElementById('export-code')?.textContent || '';
  const btn  = document.getElementById('copy-btn');
  const done = () => { if (btn) btn.textContent = '✓ Copied!'; setTimeout(() => { if (btn) btn.textContent = '📋 Copy'; }, 2000); };
  if (navigator.clipboard) {
    navigator.clipboard.writeText(code).then(done).catch(() => { _fallbackCopy(code); done(); });
  } else { _fallbackCopy(code); done(); }
}

function _fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.cssText = 'position:fixed;opacity:0';
  document.body.appendChild(ta); ta.focus(); ta.select();
  document.execCommand('copy'); document.body.removeChild(ta);
}

function importData() {
  const raw = document.getElementById('f-import')?.value.trim();
  if (!raw) { alert('Please paste the export code first.'); return; }
  try {
    const imp = JSON.parse(decodeURIComponent(escape(atob(raw))));
    if (!imp.bills || !imp.income || !imp.goals || !imp.debts) throw new Error('Invalid');
    AppData = migrateAppData(imp);
    saveAppData(); hideModal();
    alert('✅ Data imported successfully!');
  } catch { alert('❌ Invalid code. Make sure you copied the full code.'); }
}

/* ── API Access Token ────────────────────────────────────── */

function showApiTokenModal() {
  const existing = localStorage.getItem('family-budget-api-token');
  showModal('Server Access Code', `
    <div class="info-panel info-panel--green">
      If your server is password-protected, enter the access code here. It is stored only on this device.
    </div>
    <div>
      <label class="form-label" for="f-api-token">Access Code ${existing ? '<span style="color:#1b4332">(✓ configured)</span>' : ''}</label>
      <input id="f-api-token" class="form-input form-input--mono" type="password"
             placeholder="${existing ? '••••••••••••' : 'Enter access code…'}"
             autocomplete="off" autocorrect="off" autocapitalize="none" />
    </div>
    <button class="btn btn--primary" data-action="save-api-token">💾 Save Code</button>
    ${existing ? '<button class="btn btn--outline-red" data-action="clear-api-token">🗑 Remove Code</button>' : ''}
    <button class="btn btn--subtle" data-action="hide-modal">Cancel</button>
  `);
}

function saveApiToken() {
  const token = val('f-api-token');
  if (!token) { alert('Please enter an access code.'); return; }
  localStorage.setItem('family-budget-api-token', token);
  hideModal();
  syncNow().then((result) => {
    if (result === 'auth') alert('That access code was not accepted.');
    if (result === 'limited') alert('Too many wrong access codes were tried. Wait 15 minutes, then enter it again.');
    render();
  });
}

function clearApiToken() {
  if (!confirm('Remove access code? Cloud sync will stop working until you re-enter it.')) return;
  localStorage.removeItem('family-budget-api-token');
  hideModal();
}

/* ── Undo Toast ──────────────────────────────────────────── */

function showUndoToast(transactionId, label) {
  const existing = document.getElementById('undo-toast');
  if (existing) existing.remove();
  const toast = document.createElement('div');
  toast.id = 'undo-toast'; toast.className = 'undo-toast';
  toast.innerHTML = `<span class="undo-toast__msg">${esc(label || 'Transaction logged')}</span><button class="undo-toast__btn" id="undo-toast-btn">Undo</button>`;
  document.body.appendChild(toast);
  const timer = setTimeout(() => toast.remove(), 5000);
  requestAnimationFrame(() => toast.classList.add('undo-toast--visible'));
  document.getElementById('undo-toast-btn').addEventListener('click', () => {
    clearTimeout(timer); toast.remove(); undoTransaction(transactionId); render();
  });
}

/* ── Account Transfer ────────────────────────────────────── */

function showTransferModal() {
  if (AppData.accounts.length < 2) { alert('Need at least two accounts to transfer between.'); return; }
  showModal('Transfer Between Accounts', `
    <div class="form-grid-2">
      <div><label class="form-label" for="f-from">From</label><select id="f-from" class="form-input">${accountOptions(AppData.accounts[0].id)}</select></div>
      <div><label class="form-label" for="f-to">To</label><select id="f-to" class="form-input">${accountOptions(AppData.accounts[1].id)}</select></div>
    </div>
    <div><label class="form-label" for="f-amount">Amount ($)</label><input id="f-amount" class="form-input" type="number" placeholder="0.00" min="0" step="0.01" /></div>
    <div><label class="form-label" for="f-date">Date</label><input id="f-date" class="form-input" type="date" value="${todayISO()}" /></div>
    <button class="btn btn--primary" data-action="save-transfer">⇄ Transfer Funds</button>
  `);
}

function saveTransfer() {
  const fromId = val('f-from'), toId = val('f-to'), amount = numVal('f-amount'), date = val('f-date') || todayISO();
  if (fromId === toId) { alert('From and To accounts must be different.'); return; }
  if (amount <= 0)     { alert('Please enter a valid amount.'); return; }
  if (date > todayISO()) { alert('Record the transfer on the day it happens.'); return; }
  const toAcc = AppData.accounts.find((a) => a.id === toId);
  const fromAcc = AppData.accounts.find((a) => a.id === fromId);
  const transferId = uid();
  logTransaction({ transferId, type: 'transfer-out', name: `Transfer to ${toAcc?.name || ''}`,   amount, date, category: 'Transfer', accountId: fromId });
  logTransaction({ transferId, type: 'transfer-in',  name: `Transfer from ${fromAcc?.name || ''}`, amount, date, category: 'Transfer', accountId: toId });
  hideModal();
}

/* ── Custom spending categories ──────────────────────────── */

function showAddCustomCatForm() {
  showModal('Add Custom Category', `
    <div class="form-grid-2">
      <div><label class="form-label" for="f-emoji">Emoji</label><input id="f-emoji" class="form-input form-input--emoji" type="text" maxlength="2" placeholder="💡" autocomplete="off" /></div>
      <div><label class="form-label" for="f-name">Category Name</label><input id="f-name" class="form-input" type="text" placeholder="e.g. Car Repairs" autocomplete="off" /></div>
    </div>
    <button class="btn btn--primary" data-action="save-custom-cat">✅ Add Category</button>
  `);
}

function saveCustomCategory() {
  const emoji = val('f-emoji') || '💡', name = val('f-name');
  if (!name) { alert('Please enter a category name.'); return; }
  if (allSpendingCategories().some((c) => c.name.toLowerCase() === name.toLowerCase())) { alert('Category already exists.'); return; }
  AppData.customCategories = [...(AppData.customCategories || []), { name, emoji }];
  saveAppData();
  showEntryForm('out', { category: name });
}

/* ── Install Modal ───────────────────────────────────────── */

function showInstallModal() {
  showModal('Install on Your Phone', `
    <div class="info-panel info-panel--yellow">
      <strong>🤖 Samsung Galaxy (Chrome):</strong><br>
      1. Open this web address in <strong>Chrome</strong><br>
      2. Tap ⋮ menu → <strong>Add to Home Screen</strong><br>
      3. Tap <strong>Add</strong>
    </div>
    <div class="info-panel info-panel--yellow">
      <strong>🌐 Samsung Internet:</strong><br>
      Tap ≡ menu → <strong>Add page to</strong> → <strong>Home Screen</strong>
    </div>
    <button class="btn btn--primary" data-action="hide-modal">Got it!</button>
  `);
}

/* ── Bill Payment History ────────────────────────────────── */

function showBillHistoryModal(billId) {
  const bill = AppData.bills.find((b) => b.id === billId);
  if (!bill) return;
  const payments = AppData.ledger
    .filter((e) => e.billId === billId)
    .sort((a, b) => b.date.localeCompare(a.date));

  if (!payments.length) {
    showModal(`History: ${bill.name}`, `
      <div class="empty-state">No payments recorded for ${esc(bill.name)} yet.</div>
    `);
    return;
  }

  const byMonth = {};
  payments.forEach((e) => {
    const mk = e.date.slice(0, 7);
    if (!byMonth[mk]) byMonth[mk] = [];
    byMonth[mk].push(e);
  });

  const rows = Object.keys(byMonth).sort((a, b) => b.localeCompare(a)).map((mk) => {
    const [y, m] = mk.split('-').map(Number);
    const label  = new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
    const entries = byMonth[mk].map((e) => `
      <div class="hist-entry">
        <span class="hist-entry__date">${esc(e.date)}</span>
        <span class="hist-entry__amount">${fmt(e.amount)}</span>
        ${e.note ? `<span class="hist-entry__note">${esc(e.note)}</span>` : ''}
      </div>`).join('');
    return `<p class="section-heading mt-4">${esc(label)}</p>${entries}`;
  }).join('');

  const total = payments.reduce((s, e) => s + e.amount, 0);
  showModal(`History: ${bill.name}`, `
    <div class="info-panel info-panel--green">
      ${payments.length} payment${payments.length !== 1 ? 's' : ''} · Total paid: <strong>${fmt(total)}</strong>
    </div>
    ${rows}
  `);
}

/* ── Year-to-Date Summary ────────────────────────────────── */

function showYtdSummaryModal() {
  const year      = new Date().getFullYear();
  const prefix    = `${year}-`;
  const ytd       = AppData.ledger.filter((e) => e.date.startsWith(prefix));
  const ytdIncome = ytd.filter((e) => e.type === 'income').reduce((s, e) => s + e.amount, 0);
  const ytdSpend  = ytd.filter((e) => e.type === 'expense').reduce((s, e) => s + e.amount, 0);
  const ytdNet    = ytdIncome - ytdSpend;

  const byMonth = {};
  ytd.forEach((e) => {
    const mk = e.date.slice(0, 7);
    if (!byMonth[mk]) byMonth[mk] = { income: 0, expense: 0 };
    if (e.type === 'income')  byMonth[mk].income  += e.amount;
    if (e.type === 'expense') byMonth[mk].expense += e.amount;
  });
  const monthRows = Object.keys(byMonth).sort((a, b) => b.localeCompare(a)).map((mk) => {
    const [y, m] = mk.split('-').map(Number);
    const label  = new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'short', year: 'numeric' });
    const net    = byMonth[mk].income - byMonth[mk].expense;
    return `<tr class="ytd-row">
      <td class="ytd-month">${esc(label)}</td>
      <td class="ytd-in">${fmt(byMonth[mk].income)}</td>
      <td class="ytd-out">${fmt(byMonth[mk].expense)}</td>
      <td class="ytd-net ${net >= 0 ? 'ytd-net--pos' : 'ytd-net--neg'}">${net >= 0 ? '+' : ''}${fmt(net)}</td>
    </tr>`;
  }).join('');

  const catTotals = {};
  ytd.filter((e) => e.type === 'expense').forEach((e) => {
    catTotals[e.category] = (catTotals[e.category] || 0) + e.amount;
  });
  const topCats = Object.entries(catTotals).sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([name, total]) => `<div class="ytd-cat-row"><span>${esc(spendEmoji(name))} ${esc(name)}</span><strong>${fmt(total)}</strong></div>`).join('');

  showModal(`${year} Year-to-Date`, `
    <div class="stat-grid stat-grid--3">
      <div class="stat-box stat-box--saved"><p class="stat-box__label stat-box__label--green">INCOME</p><p class="stat-box__value stat-box__value--green">${fmt(ytdIncome)}</p></div>
      <div class="stat-box stat-box--balance"><p class="stat-box__label stat-box__label--red">SPENT</p><p class="stat-box__value stat-box__value--red">${fmt(ytdSpend)}</p></div>
      <div class="stat-box stat-box--goal"><p class="stat-box__label stat-box__label--gray">NET</p><p class="stat-box__value ${ytdNet >= 0 ? 'stat-box__value--green' : 'stat-box__value--red'}">${ytdNet >= 0 ? '+' : ''}${fmt(ytdNet)}</p></div>
    </div>
    ${topCats ? `<p class="section-heading mt-4">Top Spending Categories</p><div class="card">${topCats}</div>` : ''}
    ${monthRows ? `
      <p class="section-heading mt-4">Monthly Breakdown</p>
      <div class="import-scroll">
        <table class="import-table">
          <thead><tr><th>Month</th><th class="import-th-amt">Income</th><th class="import-th-amt">Spent</th><th class="import-th-amt">Net</th></tr></thead>
          <tbody>${monthRows}</tbody>
        </table>
      </div>` : `<div class="empty-state">No data for ${year} yet.</div>`}
  `);
}

/* ── Export CSV ──────────────────────────────────────────── */

function exportLedgerCsv() {
  if (!AppData.ledger.length) { alert('No transactions to export.'); return; }
  const headers = ['Date', 'Type', 'Name', 'Category', 'Amount', 'Account', 'Note'];
  const rows = getSortedLedger().map((e) => {
    const acc = AppData.accounts.find((a) => a.id === e.accountId);
    return [
      e.date,
      e.type,
      `"${(e.name     || '').replace(/"/g, '""')}"`,
      e.category || '',
      signedAmount(e).toFixed(2),
      `"${(acc ? acc.name : '').replace(/"/g, '""')}"`,
      `"${(e.note     || '').replace(/"/g, '""')}"`,
    ].join(',');
  });
  const csv  = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url; a.download = `family-budget-${todayISO()}.csv`;
  document.body.appendChild(a); a.click();
  document.body.removeChild(a); URL.revokeObjectURL(url);
}

/* ── Budget Settings ─────────────────────────────────────── */

function showBudgetSettingsModal() {
  const cats = allSpendingCategories().map((c) => {
    const safeId  = `budget-${c.name.replace(/\s+/g, '-')}`;
    const isOther = c.name === 'Other';
    const label   = isOther
      ? `<input class="form-input budget-cat-name" id="budget-other-label" type="text"
               placeholder="Other" value="${esc(AppData.otherLabel || '')}" maxlength="24" autocomplete="off" />`
      : `<label class="budget-cat-label" for="${esc(safeId)}"><span>${c.emoji}</span><span>${esc(catDisplayName(c.name))}</span></label>`;
    return `<div class="budget-cat-row">
      ${label}
      <input class="form-input budget-cat-input" type="number" placeholder="No limit"
             id="${esc(safeId)}" value="${AppData.budgets && AppData.budgets[c.name] ? AppData.budgets[c.name] : ''}" min="0" step="1" />
    </div>`;
  }).join('');
  showModal('Monthly Budget Limits', `
    <div class="info-panel info-panel--green">
      Set a monthly spending limit per category. Bars turn red when you go over. Leave blank for no limit.
    </div>
    ${cats}
    <button class="btn btn--primary" data-action="save-budget">💾 Save Limits</button>
  `);
}

function saveBudget() {
  const budgets = {};
  allSpendingCategories().forEach((c) => {
    const el  = document.getElementById(`budget-${c.name.replace(/\s+/g, '-')}`);
    const amt = el ? parseFloat(el.value) || 0 : 0;
    if (amt > 0) budgets[c.name] = amt;
  });
  AppData.budgets = budgets;
  // Save the custom label for "Other"
  const otherLabelEl = document.getElementById('budget-other-label');
  AppData.otherLabel = otherLabelEl ? otherLabelEl.value.trim() : '';
  saveAppData();
  hideModal();
}

/* ── Bill Notifications ──────────────────────────────────── */

function checkBillNotifications() {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const today    = todayISO();
  const notified = JSON.parse(localStorage.getItem('bill-notifs') || '{}');

  billsDueSoon().forEach(({ bill: b, daysLeft }) => {
    if (notified[b.id] === today) return;
    new Notification(`Bill Due ${daysLeft === 0 ? 'Today' : `in ${daysLeft} day${daysLeft !== 1 ? 's' : ''}`}: ${b.name}`, {
      body: `${fmt(b.amount)} due ${dayLabel(b.when.date)}`,
      tag:  `bill-${b.id}`,
    });
    notified[b.id] = today;
  });
  localStorage.setItem('bill-notifs', JSON.stringify(notified));
}

function _requestNotifications() {
  if (typeof Notification === 'undefined') {
    alert('Your browser does not support notifications.');
    return;
  }
  if (Notification.permission === 'granted') {
    checkBillNotifications();
    alert('✅ Bill reminders are already enabled!');
    return;
  }
  Notification.requestPermission().then((perm) => {
    if (perm === 'granted') {
      checkBillNotifications();
      alert('✅ Reminders enabled — you\'ll get a notification when a bill is due within 3 days.');
    } else {
      alert('Notification permission was denied. You can enable it in your browser settings.');
    }
  });
}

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

/** @returns {string} <option> elements for bill categories */
function catOptions(sel) {
  const all      = allBillCategories();
  const isCustom = sel && !all.includes(sel);
  return all.map((c) =>
    `<option value="${esc(c)}"${c === sel ? ' selected' : ''}>${esc(c)}</option>`
  ).join('') + `<option value="__custom__"${isCustom ? ' selected' : ''}>+ Custom…</option>`;
}

/** @returns {string} <option> elements for accounts */
function accountOptions(sel) {
  return AppData.accounts.map((a) =>
    `<option value="${esc(a.id)}"${a.id === sel ? ' selected' : ''}>${esc(a.name)}</option>`
  ).join('');
}

/* ── Log Income ──────────────────────────────────────────── */

/** Shows the income source picker */
function showLogIncomeModal() {
  const cards = AppData.income.map((i) => {
    const acc = AppData.accounts.find((a) => a.id === i.accountId);
    return `<button class="income-source-btn" data-action="log-income-source" data-id="${esc(i.id)}">
      <span class="income-source-btn__name">${esc(i.name)}</span>
      <span class="income-source-btn__amt">${fmt(i.amount)}</span>
      <span class="income-source-btn__acc" data-acc-id="${esc(i.accountId)}">${esc(acc ? acc.name : '')}</span>
    </button>`;
  }).join('');

  showModal('Log Income', `
    <p class="form-hint">Tap the source that just arrived, then confirm the amount and actual date.</p>
    <div class="income-source-grid">${cards}</div>
    <button class="btn btn--subtle mt-8" data-action="log-income-manual">+ Enter manually</button>
  `);
}

/**
 * Opens the confirm form pre-filled from an income template.
 * @param {string} incomeId
 */
function showLogIncomeConfirm(incomeId) {
  const inc = AppData.income.find((i) => i.id === incomeId);
  if (!inc) return;
  showModal(`Log: ${inc.name}`, `
    <div class="info-panel info-panel--green">Confirm the amount and the <strong>actual date it arrived</strong> in your account.</div>
    <div>
      <label class="form-label" for="f-amount">Amount ($)</label>
      <input id="f-amount" class="form-input" type="number" value="${inc.amount}" min="0" step="0.01" />
    </div>
    <div>
      <label class="form-label" for="f-date">Date Received</label>
      <input id="f-date" class="form-input" type="date" value="${todayISO()}" />
    </div>
    <div>
      <label class="form-label" for="f-note">Note <span class="form-hint-inline">(optional)</span></label>
      <input id="f-note" class="form-input" type="text" placeholder="e.g. March early deposit" autocomplete="off" />
    </div>
    <button class="btn btn--primary" data-action="save-income-entry" data-income-id="${esc(incomeId)}">
      💰 Log This Income
    </button>
  `);
}

/** Manual income entry (no template) */
function showLogIncomeManual() {
  showModal('Log Income Manually', `
    <div>
      <label class="form-label" for="f-name">Source Name</label>
      <input id="f-name" class="form-input" type="text" placeholder="e.g. VA Benefits" autocomplete="off" />
    </div>
    <div class="form-grid-2">
      <div>
        <label class="form-label" for="f-amount">Amount ($)</label>
        <input id="f-amount" class="form-input" type="number" placeholder="0.00" min="0" step="0.01" />
      </div>
      <div>
        <label class="form-label" for="f-date">Date Received</label>
        <input id="f-date" class="form-input" type="date" value="${todayISO()}" />
      </div>
    </div>
    <div>
      <label class="form-label" for="f-account">Account</label>
      <select id="f-account" class="form-input">${accountOptions(AppData.accounts[0].id)}</select>
    </div>
    <div>
      <label class="form-label" for="f-note">Note <span class="form-hint-inline">(optional)</span></label>
      <input id="f-note" class="form-input" type="text" autocomplete="off" />
    </div>
    <button class="btn btn--primary" data-action="save-income-manual">💰 Log Income</button>
  `);
}

function saveIncomeEntry(incomeId) {
  const inc    = AppData.income.find((i) => i.id === incomeId);
  if (!inc) return;
  const amount = numVal('f-amount');
  const date   = val('f-date') || todayISO();
  const note   = val('f-note');
  if (amount <= 0) { alert('Please enter a valid amount.'); return; }
  logTransaction({ type: 'income', name: inc.name, amount, date, category: 'Income', accountId: inc.accountId, incomeId, note });
  hideModal();
}

function saveIncomeManual() {
  const name   = val('f-name');
  const amount = numVal('f-amount');
  const date   = val('f-date') || todayISO();
  const accountId = val('f-account') || AppData.accounts[0].id;
  const note   = val('f-note');
  if (!name || amount <= 0) { alert('Please fill all fields.'); return; }
  logTransaction({ type: 'income', name, amount, date, category: 'Income', accountId, incomeId: null, note });
  hideModal();
}

/* ── Pay Bill ────────────────────────────────────────────── */

/**
 * @param {string} billId
 */
function showPayBillModal(billId) {
  const bill  = AppData.bills.find((b) => b.id === billId);
  if (!bill) return;
  const acc   = AppData.accounts.find((a) => a.id === bill.accountId);
  const debt  = bill.debtId ? AppData.debts.find((d) => d.id === bill.debtId) : null;

  const debtNotice = debt ? `
    <div class="info-panel info-panel--green">
      🔗 Linked to <strong>${esc(debt.name)}</strong> — current balance <strong>${fmt(debt.balance)}</strong>.<br>
      Paying this bill will reduce the debt balance by the amount paid.
    </div>` : '';

  showModal(`Pay: ${bill.name}`, `
    <div class="info-panel info-panel--green">
      Logging this payment will deduct from <strong>${esc(acc ? acc.name : '')}</strong>.
    </div>
    ${debtNotice}
    <div>
      <label class="form-label" for="f-amount">Amount Paid ($)</label>
      <input id="f-amount" class="form-input" type="number" value="${bill.amount}" min="0" step="0.01" />
    </div>
    <div>
      <label class="form-label" for="f-date">Date Paid</label>
      <input id="f-date" class="form-input" type="date" value="${todayISO()}" />
    </div>
    <div>
      <label class="form-label" for="f-note">Note <span class="form-hint-inline">(optional)</span></label>
      <input id="f-note" class="form-input" type="text" autocomplete="off" />
    </div>
    <button class="btn btn--primary" data-action="save-bill-payment" data-bill-id="${esc(billId)}">
      ✅ Mark as Paid${debt ? ' & Reduce Debt' : ''}
    </button>
  `);
}

let _lastPaymentUndo = null; // { txId, debtId, debtDelta }

function saveBillPayment(billId) {
  const bill  = AppData.bills.find((b) => b.id === billId);
  if (!bill) return;
  const amount = numVal('f-amount');
  const date   = val('f-date') || todayISO();
  const note   = val('f-note');
  if (amount <= 0) { alert('Please enter a valid amount.'); return; }

  const txId = logTransaction({ type: 'bill', name: bill.name, amount, date, category: bill.cat, accountId: bill.accountId, billId, note });

  let debtDelta = 0;
  if (bill.debtId) {
    AppData.debts = AppData.debts.map((d) => {
      if (d.id !== bill.debtId) return d;
      const monthlyInterest = d.rate > 0 ? d.balance * (d.rate / 100) / 12 : 0;
      const principal       = Math.max(0, amount - monthlyInterest);
      debtDelta = principal;
      return { ...d, balance: Math.max(0, d.balance - principal) };
    });
    saveAppData();
  }

  _lastPaymentUndo = { txId, debtId: bill.debtId || null, debtDelta };

  // Price change alert
  const diff = Math.abs(amount - bill.amount);
  if (diff > 0.01) {
    const msg = `You paid ${fmt(amount)}, which is ${fmt(diff)} ${amount > bill.amount ? 'more' : 'less'} than the usual ${fmt(bill.amount)}. Update the bill amount?`;
    if (confirm(msg)) {
      AppData.bills = AppData.bills.map((b) => b.id === billId ? { ...b, amount } : b);
      saveAppData();
    }
  }

  showModal('Payment Logged', `
    <div class="info-panel info-panel--green">
      ✅ <strong>${esc(bill.name)}</strong> marked as paid · ${fmt(amount)}
    </div>
    <button class="btn btn--subtle" data-action="undo-bill-payment">↩ Undo this payment</button>
    <button class="btn btn--primary" data-action="hide-modal">Done</button>
  `);
  render();
}

function undoBillPayment() {
  if (!_lastPaymentUndo) return;
  const { txId, debtId, debtDelta } = _lastPaymentUndo;
  _lastPaymentUndo = null;

  AppData.ledger = AppData.ledger.filter((e) => e.id !== txId);

  if (debtId && debtDelta > 0) {
    AppData.debts = AppData.debts.map((d) =>
      d.id === debtId ? { ...d, balance: d.balance + debtDelta } : d
    );
  }

  saveAppData();
  hideModal();
}

/* ── Register Modal ──────────────────────────────────────── */

function showRegisterModal() {
  const entries = getRunningBalances();
  const groups  = {};
  entries.forEach((e) => { if (!groups[e.date]) groups[e.date] = []; groups[e.date].push(e); });
  const sortedDates = Object.keys(groups).sort((a, b) => b.localeCompare(a));

  const rows = sortedDates.length
    ? sortedDates.map((date) => `
        <p class="section-heading mt-4">${friendlyDate(date)}</p>
        ${groups[date].map((e) => renderLedgerRow(e, true)).join('')}
      `).join('')
    : '<div class="empty-state">No transactions yet — log income to get started</div>';

  // Running balance totals at top
  const totals = AppData.accounts.map((acc) => `
    <div class="register-total">
      <p class="register-total__name" data-acc-id="${esc(acc.id)}">${esc(acc.name)}</p>
      <p class="register-total__bal">${fmt(realBalance(acc.id))}</p>
      <p class="register-total__safe">Safe: ${fmt(safeToSpend(acc.id))}</p>
    </div>`).join('');

  showModal('Account Register', `
    <div class="register-totals">${totals}</div>
    <div class="register-entries">${rows}</div>
  `);
}

/* ── Expense CRUD ────────────────────────────────────────── */

function showExpenseForm() {
  const catGrid = _buildCatGrid('');

  showModal('Log an Expense', `
    <div class="receipt-scan-bar">
      <p class="receipt-scan-bar__label">Scan a receipt to auto-fill</p>
      <div class="receipt-scan-bar__btns">
        <button class="receipt-scan-btn" data-action="start-receipt-scan"><span>📷</span> Camera</button>
        <button class="receipt-scan-btn" data-action="open-gallery-direct"><span>🖼️</span> Upload</button>
      </div>
    </div>
    <div class="receipt-scan-bar__divider"><span>or enter manually</span></div>
    <div>
      <p class="form-label">Category</p>
      <div class="cat-picker" id="cat-picker">${catGrid}</div>
      <input type="hidden" id="f-category" value="" />
      <p class="cat-picker__hint" id="cat-hint">Tap a category above</p>
    </div>
    <div>
      <label class="form-label" for="f-store">Store / Description</label>
      <input id="f-store" class="form-input" type="text" placeholder="e.g. HEB, Walmart" autocomplete="off" />
    </div>
    <div class="form-grid-2">
      <div>
        <label class="form-label" for="f-amount">Amount ($)</label>
        <input id="f-amount" class="form-input" type="number" placeholder="0.00" min="0" step="0.01" />
      </div>
      <div>
        <label class="form-label" for="f-date">Date</label>
        <input id="f-date" class="form-input" type="date" value="${todayISO()}" />
      </div>
    </div>
    <div>
      <label class="form-label" for="f-account">Charge to Account</label>
      <select id="f-account" class="form-input">${accountOptions(AppData.accounts[0].id)}</select>
    </div>
    <div>
      <label class="form-label" for="f-note">Note <span class="form-hint-inline">(optional)</span></label>
      <input id="f-note" class="form-input" type="text" placeholder="e.g. weekly grocery run" autocomplete="off" />
    </div>
    <button class="btn btn--primary" data-action="save-expense">✅ Save Expense</button>
    <input id="receipt-camera"  type="file" accept="image/*" capture="environment" class="receipt-file-input" aria-hidden="true" />
    <input id="receipt-gallery" type="file" accept="image/*" class="receipt-file-input" aria-hidden="true" />
  `);

  requestAnimationFrame(() => {
    const cam = document.getElementById('receipt-camera');
    const gal = document.getElementById('receipt-gallery');
    if (cam) cam.addEventListener('change', handleReceiptFileChosen);
    if (gal) gal.addEventListener('change', handleReceiptFileChosen);
  });
}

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
  logTransaction({ type: 'expense', name: store, amount, date, category, accountId, note });
  hideModal();
}

/* ── Bill Template CRUD ──────────────────────────────────── */

function showBillForm(id) {
  const bill   = id ? AppData.bills.find((b) => b.id === id) : null;
  const editId = bill ? esc(bill.id) : '';

  // Build the optional debt-link dropdown
  const debtOptions = [
    `<option value="">— None —</option>`,
    ...AppData.debts.map((d) =>
      `<option value="${esc(d.id)}" ${bill?.debtId === d.id ? 'selected' : ''}>${esc(d.name)} (${fmt(d.balance)})</option>`
    ),
  ].join('');

  showModal(bill ? 'Edit Bill' : 'Add New Bill', `
    <div>
      <label class="form-label" for="f-name">Bill Name</label>
      <input id="f-name" class="form-input" type="text" placeholder="e.g. Netflix" value="${esc(bill?.name || '')}" autocomplete="off" />
    </div>
    <div class="form-grid-2">
      <div><label class="form-label" for="f-amount">Amount ($)</label><input id="f-amount" class="form-input" type="number" placeholder="0.00" value="${bill?.amount || ''}" min="0" step="0.01" /></div>
      <div><label class="form-label" for="f-day">Due Day (1–31)</label><input id="f-day" class="form-input" type="number" placeholder="15" value="${bill?.day || ''}" min="1" max="31" /></div>
    </div>
    <div>
      <label class="form-label" for="f-cat">Category</label>
      <select id="f-cat" class="form-input">${catOptions(bill?.cat || 'Housing')}</select>
      <input id="f-cat-custom" class="form-input mt-6" type="text" placeholder="Custom category name…"
             autocomplete="off" style="display:none"
             value="${bill?.cat && !allBillCategories().includes(bill.cat) ? esc(bill.cat) : ''}" />
    </div>
    <div><label class="form-label" for="f-account">Account</label><select id="f-account" class="form-input">${accountOptions(bill?.accountId || AppData.accounts[0].id)}</select></div>
    <div>
      <label class="form-label" for="f-debt">Link to Debt <span class="form-hint-inline">(optional — payments will reduce the balance)</span></label>
      <select id="f-debt" class="form-input">${debtOptions}</select>
    </div>
    <label class="form-checkbox"><input id="f-auto" type="checkbox" ${bill?.auto ? 'checked' : ''} /> Autopay <span class="form-checkbox__note">(auto-deducted)</span></label>
    <button class="btn btn--primary" data-action="save-bill" data-edit-id="${editId}">💾 ${bill ? 'Update' : 'Add'} Bill</button>
  `);

  requestAnimationFrame(() => {
    const sel = document.getElementById('f-cat');
    const custom = document.getElementById('f-cat-custom');
    if (!sel || !custom) return;
    const toggle = () => { const isC = sel.value === '__custom__'; custom.style.display = isC ? '' : 'none'; if (isC) custom.focus(); };
    toggle();
    sel.addEventListener('change', toggle);
  });
}

function saveBill(editId) {
  const name      = val('f-name');
  const amount    = numVal('f-amount');
  const day       = numVal('f-day');
  let   cat       = val('f-cat');
  if (cat === '__custom__') {
    cat = val('f-cat-custom').trim();
    if (!cat) { alert('Please enter a custom category name.'); return; }
    if (!AppData.customBillCategories.includes(cat)) AppData.customBillCategories = [...AppData.customBillCategories, cat];
  }
  const accountId = val('f-account') || AppData.accounts[0].id;
  const debtId    = val('f-debt') || null;
  const auto      = checkVal('f-auto');
  if (!name || amount <= 0 || day < 1 || day > 31) { alert('Please fill all fields correctly.'); return; }
  if (editId) {
    AppData.bills = AppData.bills.map((b) => b.id === editId ? { ...b, name, amount, day, cat, accountId, debtId, auto } : b);
  } else {
    AppData.bills.push({ id: uid(), name, amount, day, cat, accountId, debtId, auto });
    AppData.bills.sort((a, b) => a.day - b.day);
  }
  saveAppData(); hideModal();
}

function deleteBill(id) {
  if (!confirm('Delete this bill?')) return;
  AppData.bills = AppData.bills.filter((b) => b.id !== id);
  saveAppData();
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
  AppData.goals = AppData.goals.map((g) => {
    if (g.id !== id) return g;
    const remaining = Math.max(0, g.target - g.saved);
    if (remaining > 0 && amount > remaining) {
      alert(`Only ${fmt(remaining)} left to reach the goal — adding that amount instead of ${fmt(amount)}.`);
      return { ...g, saved: g.target };
    }
    return { ...g, saved: Math.min(g.target, g.saved + amount) };
  });
  logTransaction({ type: 'goal', name: `${goal.name} — contribution`, amount, date: todayISO(), category: 'Savings', accountId, note: 'goal contribution' });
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

/* ── Income Template CRUD ────────────────────────────────── */

function showIncomeForm(id) {
  const inc    = id ? AppData.income.find((i) => i.id === id) : null;
  const editId = inc ? esc(inc.id) : '';
  showModal(inc ? 'Edit Income Source' : 'Add Income Source', `
    <div><label class="form-label" for="f-name">Source Name</label><input id="f-name" class="form-input" type="text" placeholder="e.g. VA Benefits" value="${esc(inc?.name || '')}" autocomplete="off" /></div>
    <div class="form-grid-2">
      <div><label class="form-label" for="f-amount">Expected Amount ($)</label><input id="f-amount" class="form-input" type="number" placeholder="0.00" value="${inc?.amount ?? ''}" min="0" step="0.01" /></div>
      <div><label class="form-label" for="f-day">Expected Day (1–31)</label><input id="f-day" class="form-input" type="number" placeholder="1" value="${inc?.day ?? ''}" min="1" max="31" /></div>
    </div>
    <div><label class="form-label" for="f-account">Account</label><select id="f-account" class="form-input">${accountOptions(inc?.accountId || AppData.accounts[0].id)}</select></div>
    <button class="btn btn--primary" data-action="save-income-template" data-edit-id="${editId}">💾 ${inc ? 'Update' : 'Add'} Income Source</button>
  `);
}

function saveIncomeTemplate(editId) {
  const name      = val('f-name');
  const amount    = numVal('f-amount');
  const day       = numVal('f-day') || 1;
  const accountId = val('f-account') || AppData.accounts[0].id;
  if (!name || amount <= 0) { alert('Please fill all fields.'); return; }
  if (editId) {
    AppData.income = AppData.income.map((i) => i.id === editId ? { ...i, name, amount, day, accountId } : i);
  } else {
    AppData.income.push({ id: uid(), name, amount, day, accountId });
  }
  saveAppData(); hideModal();
}

function deleteIncome(id) {
  if (!confirm('Remove this income source? Any logged income entries will be unlinked but not deleted.')) return;
  AppData.income = AppData.income.filter((i) => i.id !== id);
  // Unlink ledger entries that referenced this source so they don't silently orphan
  AppData.ledger = AppData.ledger.map((e) => e.incomeId === id ? { ...e, incomeId: null } : e);
  saveAppData();
}

/* ── Account Management ──────────────────────────────────── */

function showAccountForm(id) {
  const acc      = id ? AppData.accounts.find((a) => a.id === id) : null;
  const editId   = acc ? esc(acc.id) : '';
  const curColor = acc?.color || ACCOUNT_COLORS[0];
  const isPreset = ACCOUNT_COLORS.includes(curColor);
  const swatches = ACCOUNT_COLORS.map((c) =>
    `<button class="color-swatch ${c === curColor ? 'color-swatch--active' : ''}" data-action="pick-color" data-color="${c}" style="background:${c}" aria-label="${c}"></button>`
  ).join('');
  showModal(acc ? 'Edit Account' : 'Add Account', `
    <div><label class="form-label" for="f-name">Account Name</label><input id="f-name" class="form-input" type="text" placeholder="e.g. Checking" value="${esc(acc?.name || '')}" autocomplete="off" /></div>
    <div>
      <label class="form-label" for="f-opening">Current Balance ($)</label>
      <input id="f-opening" class="form-input" type="number" placeholder="0.00" value="${acc?.openingBalance ?? 0}" min="0" step="0.01" />
      <p class="form-hint">Set this to your actual bank balance so Safe to Spend is accurate.</p>
    </div>
    <div>
      <label class="form-label">Accent Color</label>
      <div class="color-swatches">
        ${swatches}
        <input type="color" id="f-color-picker" class="color-swatch color-swatch--wheel ${!isPreset ? 'color-swatch--active' : ''}" value="${esc(curColor)}" title="Custom color" />
      </div>
      <input type="hidden" id="f-color" value="${esc(curColor)}" />
    </div>
    <button class="btn btn--primary" data-action="save-account" data-edit-id="${editId}">💾 ${acc ? 'Update' : 'Add'} Account</button>
    ${acc ? `<button class="btn btn--subtle" data-action="show-reconcile" data-id="${esc(acc.id)}">⚖️ Reconcile Balance</button>` : ''}
    ${acc ? `<button class="btn btn--outline-red" data-action="del-account" data-id="${esc(acc.id)}">🗑 Delete Account</button>` : ''}
  `);

  requestAnimationFrame(() => {
    const wheel = document.getElementById('f-color-picker');
    if (wheel) {
      wheel.addEventListener('input', () => {
        document.querySelectorAll('.color-swatch:not(.color-swatch--wheel)').forEach((s) => s.classList.remove('color-swatch--active'));
        wheel.classList.add('color-swatch--active');
        const inp = document.getElementById('f-color');
        if (inp) inp.value = wheel.value;
      });
    }
  });
}

function saveAccount(editId) {
  const name           = val('f-name');
  const openingBalance = numVal('f-opening');
  const color          = val('f-color') || ACCOUNT_COLORS[0];
  if (!name) { alert('Please enter an account name.'); return; }
  if (editId) {
    AppData.accounts = AppData.accounts.map((a) => a.id === editId ? { ...a, name, openingBalance, color } : a);
  } else {
    AppData.accounts.push({ id: uid(), name, color, openingBalance });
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
      <strong>To sync with another phone:</strong><br>
      1. Tap <strong>Copy Code</strong> and send via iMessage<br>
      2. Open app on other phone → Home → Sync Phones<br>
      3. Paste the code and tap <strong>Import</strong>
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

  AppData = {
    accounts: DEFAULT_ACCOUNTS.map((a) => ({ ...a })),
    bills:    DEFAULT_BILLS.map((b)    => ({ ...b })),
    income:   DEFAULT_INCOME.map((i)   => ({ ...i })),
    goals:    DEFAULT_GOALS.map((g)    => ({ ...g })),
    debts:    DEFAULT_DEBTS.map((d)    => ({ ...d })),
    ledger:   [],
  };

  try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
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
    AppData = imp;
    _migrate();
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
  loadAppData().then(() => render());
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
    clearTimeout(timer); toast.remove(); deleteTransaction(transactionId); render();
  });
}

/* ── Quick-pay bill ──────────────────────────────────────── */

function quickPayBill(billId) {
  const bill = AppData.bills.find((b) => b.id === billId);
  if (!bill) return;
  const id = logTransaction({ type: 'bill', name: bill.name, amount: bill.amount, date: todayISO(), category: bill.cat, accountId: bill.accountId, billId: bill.id, note: '' });
  if (bill.debtId) {
    AppData.debts = AppData.debts.map((d) => {
      if (d.id !== bill.debtId) return d;
      const mi = d.rate > 0 ? d.balance * (d.rate / 100) / 12 : 0;
      return { ...d, balance: Math.max(0, d.balance - Math.max(0, bill.amount - mi)) };
    });
    saveAppData();
  }
  showUndoToast(id, `Paid ${bill.name}`);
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
  const toAcc = AppData.accounts.find((a) => a.id === toId);
  const fromAcc = AppData.accounts.find((a) => a.id === fromId);
  logTransaction({ type: 'transfer-out', name: `Transfer to ${toAcc?.name || ''}`,   amount, date, category: 'Transfer', accountId: fromId });
  logTransaction({ type: 'transfer-in',  name: `Transfer from ${fromAcc?.name || ''}`, amount, date, category: 'Transfer', accountId: toId });
  hideModal();
}

/* ── Account Breakdown ───────────────────────────────────── */

function showAccountBreakdownModal(accountId) {
  const acc = AppData.accounts.find((a) => a.id === accountId);
  if (!acc) return;
  const opening  = acc.openingBalance || 0;
  const entries  = AppData.ledger.filter((e) => e.accountId === accountId);
  const income   = entries.filter((e) => e.type === 'income').reduce((s, e) => s + e.amount, 0);
  const outgoing = entries.filter((e) => e.type !== 'income' && e.type !== 'transfer-in').reduce((s, e) => s + e.amount, 0);
  const balance  = realBalance(accountId);
  const unpaid   = AppData.bills.filter((b) => b.accountId === accountId && getBillStatus(b) !== 'paid');
  const safe     = safeToSpend(accountId);
  const billLines = unpaid.length
    ? unpaid.sort((a, b) => a.day - b.day).map((b) => `<div class="breakdown-row"><span class="breakdown-row__name">${esc(b.name)} <span class="breakdown-row__due">due ${ord(b.day)}</span></span><span class="breakdown-row__amt">−${fmt(b.amount)}</span></div>`).join('')
    : '<p class="breakdown-row breakdown-row--none">No unpaid bills this cycle 🎉</p>';
  showModal(`${acc.name} — Breakdown`, `
    <div class="breakdown-section">
      ${opening ? `<div class="breakdown-row"><span class="breakdown-row__name">Opening balance</span><span class="breakdown-row__amt">${fmt(opening)}</span></div>` : ''}
      <div class="breakdown-row breakdown-row--income"><span class="breakdown-row__name">+ Income received</span><span class="breakdown-row__amt">${fmt(income)}</span></div>
      <div class="breakdown-row breakdown-row--out"><span class="breakdown-row__name">− Payments &amp; expenses</span><span class="breakdown-row__amt">${fmt(outgoing)}</span></div>
      <div class="breakdown-row breakdown-row--total"><span class="breakdown-row__name"><strong>Current balance</strong></span><span class="breakdown-row__amt"><strong>${fmt(balance)}</strong></span></div>
    </div>
    <p class="section-heading mt-6">Unpaid bills this cycle</p>
    <div class="breakdown-section">${billLines}</div>
    <div class="breakdown-row breakdown-row--safe"><span class="breakdown-row__name"><strong>Safe to Spend</strong></span><span class="breakdown-row__amt breakdown-row__amt--safe"><strong>${fmt(safe)}</strong></span></div>
  `);
}

/* ── Custom spending categories ──────────────────────────── */

function _buildCatGrid(selectedCat) {
  const cats = allSpendingCategories();
  return cats.map((c) => `
    <button class="cat-picker-btn ${c.name === selectedCat ? 'cat-picker-btn--active' : ''}" data-action="pick-spend-cat" data-cat="${esc(c.name)}" aria-label="${esc(c.name)}">
      <span class="cat-picker-btn__emoji">${c.emoji}</span>
      <span class="cat-picker-btn__name">${esc(catDisplayName(c.name))}</span>
      ${c.custom ? `<button class="cat-picker-btn__del" data-action="del-custom-cat" data-cat="${esc(c.name)}" aria-label="Remove">✕</button>` : ''}
    </button>`).join('') +
    `<button class="cat-picker-btn cat-picker-btn--add" data-action="add-custom-cat"><span class="cat-picker-btn__emoji">➕</span><span class="cat-picker-btn__name">Custom</span></button>`;
}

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
  showExpenseForm();
  requestAnimationFrame(() => pickSpendCategory(name));
}

function deleteCustomCategory(catName) {
  AppData.customCategories = (AppData.customCategories || []).filter((c) => c.name !== catName);
  saveAppData();
  const picker = document.getElementById('cat-picker');
  if (picker) {
    const cur = document.getElementById('f-category')?.value || '';
    picker.innerHTML = _buildCatGrid(cur === catName ? '' : cur);
    if (cur === catName) { const h = document.getElementById('f-category'); if (h) h.value = ''; }
  }
}

function showAddCustomBillCatForm() {
  showModal('Add Custom Bill Category', `
    <div><label class="form-label" for="f-name">Category Name</label><input id="f-name" class="form-input" type="text" placeholder="e.g. Pet Care" autocomplete="off" /></div>
    <button class="btn btn--primary" data-action="save-custom-bill-cat">✅ Add Category</button>
  `);
}

function saveCustomBillCategory() {
  const name = val('f-name');
  if (!name) { alert('Please enter a category name.'); return; }
  if (allBillCategories().some((c) => c.toLowerCase() === name.toLowerCase())) { alert('Category already exists.'); return; }
  AppData.customBillCategories = [...(AppData.customBillCategories || []), name];
  saveAppData();
  const editId = document.querySelector('[data-action="save-bill"]')?.dataset.editId || null;
  showBillForm(editId);
  requestAnimationFrame(() => { const s = document.getElementById('f-cat'); if (s) s.value = name; });
}

/* ── Install Modal ───────────────────────────────────────── */

function showInstallModal() {
  showModal('Install on Your Phone', `
    <div class="info-panel info-panel--yellow">
      <strong>🤖 Samsung Galaxy (Chrome):</strong><br>
      1. Open your GitHub Pages URL in <strong>Chrome</strong><br>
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
      (e.type === 'income' ? e.amount : -e.amount).toFixed(2),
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

/* ── Account Reconciliation ──────────────────────────────── */

function showReconcileModal(accountId) {
  const acc = AppData.accounts.find((a) => a.id === accountId);
  if (!acc) return;
  const appBalance = realBalance(accountId);
  showModal(`Reconcile: ${acc.name}`, `
    <div class="info-panel info-panel--green">
      App calculates your balance as <strong>${fmt(appBalance)}</strong>.
      Enter your bank's actual balance to see the discrepancy.
    </div>
    <div>
      <label class="form-label" for="f-actual-bal">Actual Bank Balance ($)</label>
      <input id="f-actual-bal" class="form-input" type="number"
             placeholder="${appBalance.toFixed(2)}" step="0.01" autocomplete="off" />
    </div>
    <div id="reconcile-diff"></div>
    <button class="btn btn--primary" data-action="save-reconcile" data-id="${esc(accountId)}">✅ Create Adjustment Entry</button>
    <button class="btn btn--subtle" data-action="hide-modal">Cancel</button>
  `);
  requestAnimationFrame(() => {
    document.getElementById('f-actual-bal')?.addEventListener('input', (e) => {
      const actual = parseFloat(e.target.value);
      const el     = document.getElementById('reconcile-diff');
      if (!el || isNaN(actual)) { if (el) el.innerHTML = ''; return; }
      const diff = actual - appBalance;
      if (Math.abs(diff) < 0.01) {
        el.innerHTML = `<div class="info-panel info-panel--green">✅ Balanced — no adjustment needed.</div>`;
      } else {
        el.innerHTML = `<div class="info-panel info-panel--yellow">
          Difference: <strong>${diff > 0 ? '+' : ''}${fmt(diff)}</strong> —
          logs a ${fmt(Math.abs(diff))} ${diff > 0 ? 'income' : 'expense'} adjustment.
        </div>`;
      }
    });
  });
}

function saveReconcile(accountId) {
  const actual     = numVal('f-actual-bal');
  const appBalance = realBalance(accountId);
  const diff       = actual - appBalance;
  if (Math.abs(diff) < 0.01) { alert('Balances match — no adjustment needed.'); hideModal(); return; }
  logTransaction({
    type:      diff > 0 ? 'income' : 'expense',
    name:      'Balance Adjustment',
    amount:    Math.abs(diff),
    date:      todayISO(),
    category:  diff > 0 ? 'Income' : 'Other',
    accountId,
    note:      'reconciliation',
  });
  hideModal();
  render();
}

/* ── Bill Notifications ──────────────────────────────────── */

function checkBillNotifications() {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const today    = todayISO();
  const notified = JSON.parse(localStorage.getItem('bill-notifs') || '{}');
  const now      = new Date();

  AppData.bills.forEach((b) => {
    if (getBillStatus(b) === 'paid') return;
    const dueDate  = new Date(now.getFullYear(), now.getMonth(), b.day);
    const daysLeft = Math.round((dueDate - now) / 86400000);
    if (daysLeft < 0 || daysLeft > 3) return;
    if (notified[b.id] === today) return;
    new Notification(`Bill Due ${daysLeft === 0 ? 'Today' : `in ${daysLeft} day${daysLeft !== 1 ? 's' : ''}`}: ${b.name}`, {
      body: `${fmt(b.amount)} due on the ${ord(b.day)}`,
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

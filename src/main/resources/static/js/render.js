/**
 * render.js — Pure HTML-string renderers for every tab and the header.
 * No inline style= or onclick= anywhere in this file.
 */

/* eslint-disable no-unused-vars */

/* ── Header ─────────────────────────────────────────────── */

/**
 * Builds or refreshes the dual-account header cards.
 */
function updateHeader() {
  document.getElementById('hlbl').textContent = new Date().toLocaleString('en-US', { month: 'long', year: 'numeric' });
  const container = document.getElementById('account-cards');
  if (!container) return;

  // Rebuild cards when account count changes or a card is missing
  const renderedCount = container.querySelectorAll('.acc-card[id^="acc-card-"]').length;
  if (renderedCount !== AppData.accounts.length) {
    container.innerHTML = AppData.accounts.map((acc) => `
      <div class="acc-card" id="acc-card-${esc(acc.id)}" data-acc-id="${esc(acc.id)}">
        <div class="acc-card__header">
          <p class="acc-card__name" data-acc-id="${esc(acc.id)}">${esc(acc.name)}</p>
          <div class="acc-card__actions">
            <button class="acc-card__edit" data-action="edit-account" data-id="${esc(acc.id)}" aria-label="Edit ${esc(acc.name)}">${ICON_PENCIL}</button>
            <button class="acc-card__edit acc-card__del" data-action="del-account" data-id="${esc(acc.id)}" aria-label="Delete ${esc(acc.name)}">${ICON_TRASH}</button>
          </div>
        </div>
        <p class="acc-card__safe-label">Safe to Spend</p>
        <p class="acc-card__safe" id="safe-${esc(acc.id)}" data-action="show-account-breakdown" data-id="${esc(acc.id)}" role="button" tabindex="0">—</p>
        <p class="acc-card__bal-label">Balance</p>
        <p class="acc-card__bal"  id="bal-${esc(acc.id)}">—</p>
      </div>`).join('') +
      `<button class="acc-card acc-card--add" data-action="add-account" aria-label="Add account">
        <span class="acc-card--add__icon">+</span>
        <span>Add</span>
      </button>`;
  }

  AppData.accounts.forEach((acc) => {
    const bal    = realBalance(acc.id);
    const safe   = safeToSpend(acc.id);
    const safeEl = document.getElementById(`safe-${acc.id}`);
    const balEl  = document.getElementById(`bal-${acc.id}`);
    const cardEl = document.getElementById(`acc-card-${acc.id}`);
    if (safeEl) safeEl.textContent = fmt(safe);
    if (balEl)  balEl.textContent  = fmt(bal);
    if (cardEl) cardEl.dataset.state = safe < 0 ? 'negative' : safe < 100 ? 'warning' : 'positive';
  });
}

/* ── Dynamic styles ──────────────────────────────────────── */

/**
 * Applies --fill-width CSS custom property on [data-width] elements.
 * Also applies --acc-color on [data-acc-id] elements.
 */
function applyDynamicStyles() {
  document.querySelectorAll('[data-width]').forEach((el) => {
    el.style.setProperty('--fill-width', `${el.dataset.width}%`);
  });
  document.querySelectorAll('[data-acc-id]').forEach((el) => {
    const acc = AppData.accounts.find((a) => a.id === el.dataset.accId);
    if (acc) el.style.setProperty('--acc-color', acc.color);
  });
}

/* ── Shared partials ─────────────────────────────────────── */

/**
 * @param {number} pct
 * @param {'dark'|'light'} style
 * @param {'white'|'green'} fill
 * @returns {string}
 */
function renderProgressBar(pct, style, fill) {
  const w = clamp(Math.round(pct), 0, 100);
  return `<div class="progress-bar progress-bar--${style}">
    <div class="progress-fill progress-fill--${fill}" data-width="${w}"></div>
  </div>`;
}

/**
 * @param {object}  bill
 * @param {string}  status
 * @param {boolean} showEdit
 * @returns {string}
 */
function renderBillRow(bill, status, showEdit) {
  const acc      = AppData.accounts.find((a) => a.id === bill.accountId) || AppData.accounts[0];
  const editBtns = showEdit ? `
    <div class="edit-btns">
      <button class="icon-btn icon-btn--hist" data-action="show-bill-history" data-id="${esc(bill.id)}" title="Payment history">📋</button>
      <button class="icon-btn icon-btn--edit" data-action="edit-bill" data-id="${esc(bill.id)}">${ICON_PENCIL}</button>
      <button class="icon-btn icon-btn--del"  data-action="del-bill"  data-id="${esc(bill.id)}">${ICON_TRASH}</button>
    </div>` : '';
  const isPayable   = status === 'pending' || status === 'overdue';
  const quickPayBtn = (!showEdit && isPayable)
    ? `<button class="quick-pay-btn" data-action="quick-pay-bill" data-id="${esc(bill.id)}">✓ Paid</button>` : '';
  const rowAction   = isPayable
    ? `data-action="pay-bill" data-id="${esc(bill.id)}" role="button" tabindex="0"`
    : status === 'paid' ? `data-action="view-bill-history" data-id="${esc(bill.id)}" role="button" tabindex="0"` : '';

  return `
    <div class="card bill-row bill-row--${status}" ${rowAction} data-id="${esc(bill.id)}">
      <span class="bill-status-badge bill-status-badge--${status}">${status.toUpperCase()}</span>
      <div class="bill-info">
        <div class="bill-name-row">
          <span class="bill-name-text">${esc(bill.name)}</span>
          ${bill.auto ? '<span class="auto-badge">AUTO</span>' : ''}
        </div>
        <div class="bill-meta">
          <span class="cat-badge ${catClass(bill.cat)}">${esc(bill.cat || 'Other')}</span>
          <span class="due-text">Due ${ord(bill.day)}</span>
          <span class="acc-tag" data-acc-id="${esc(acc.id)}">${esc(acc.name)}</span>
        </div>
      </div>
      <div class="bill-right">
        <span class="bill-amount">${fmt(bill.amount)}</span>
        <span class="bill-annual">${fmt(bill.amount * 12)}/yr</span>
        ${editBtns}
        ${quickPayBtn}
      </div>
    </div>`;
}

/**
 * @param {object}  entry
 * @param {boolean} showBalance
 * @returns {string}
 */
function renderLedgerRow(entry, showBalance) {
  const isIncome   = entry.type === 'income';
  const isExpense  = entry.type === 'expense';
  const isGoal     = entry.type === 'goal';
  const isTransIn  = entry.type === 'transfer-in';
  const isTransOut = entry.type === 'transfer-out';
  const isPositive = isIncome || isTransIn;
  const acc        = AppData.accounts.find((a) => a.id === entry.accountId);
  const emoji      = isIncome ? '💵' : isGoal ? '🎯' : isTransIn ? '↙️' : isTransOut ? '↗️' : isExpense ? spendEmoji(entry.category) : '🧾';

  const balanceCols = showBalance && entry.runningBalance
    ? `<div class="register-balances">
        ${AppData.accounts.map((a) => `
          <div class="register-bal ${a.id === entry.accountId ? 'register-bal--active' : ''}">
            <span class="register-bal__label">${esc(a.name)}</span>
            <span class="register-bal__val">${fmt(entry.runningBalance[a.id] || 0)}</span>
          </div>`).join('')}
       </div>` : '';

  return `
    <div class="ledger-row ledger-row--${entry.type}" data-name="${esc(entry.name.toLowerCase())}">
      <span class="ledger-row__emoji">${emoji}</span>
      <div class="ledger-row__info">
        <p class="ledger-row__name">${esc(entry.name)}</p>
        <p class="ledger-row__meta">${esc(acc ? acc.name : '')}${entry.category ? ` · ${esc(catDisplayName(entry.category))}` : ''}${entry.note ? ` · ${esc(entry.note)}` : ''}</p>
      </div>
      <div class="ledger-row__right">
        <span class="ledger-row__amount ledger-row__amount--${isPositive ? 'in' : 'out'}">
          ${isPositive ? '+' : '−'}${fmt(entry.amount)}
        </span>
        <button class="icon-btn icon-btn--del" data-action="del-transaction" data-id="${esc(entry.id)}">${ICON_TRASH}</button>
      </div>
      ${balanceCols}
    </div>`;
}

/* ── Home Tab ────────────────────────────────────────────── */

/** @param {boolean} showIncome @returns {string} */
function renderHome(showIncome) {
  const allPending = AppData.bills
    .filter((b) => { const s = getBillStatus(b); return s === 'pending' || s === 'overdue'; })
    .sort((a, b) => a.day - b.day);

  const pendingRows = allPending.length
    ? allPending.map((b) => renderBillRow(b, getBillStatus(b), false)).join('')
    : '<div class="empty-state">No pending bills 🎉</div>';

  const recent     = getSortedLedger().slice(0, 5);
  const recentRows = recent.length
    ? recent.map((e) => renderLedgerRow(e, false)).join('')
    : '<div class="empty-state">No transactions yet — tap Log Income to start</div>';

  const goalMini = AppData.goals.map((g) => {
    const p = g.target > 0 ? (g.saved / g.target) * 100 : 0;
    return `<div class="card goal-mini mb-8">
      <div class="goal-mini__row">
        <span class="goal-mini__emoji">${esc(g.emoji)}</span>
        <div class="goal-mini__info">
          <p class="goal-mini__name">${esc(g.name)}</p>
          <p class="goal-mini__sub">${fmt(g.saved)} of ${fmt(g.target)}</p>
        </div>
        <span class="goal-mini__pct">${Math.round(p)}%</span>
      </div>
      ${renderProgressBar(p, 'light', 'green')}
    </div>`;
  }).join('');

  const incomeCards = AppData.income.map((i) => {
    const acc = AppData.accounts.find((a) => a.id === i.accountId);
    return `<button class="income-source-btn" data-action="log-income-source" data-id="${esc(i.id)}">
      <span class="income-source-btn__name">${esc(i.name)}</span>
      <span class="income-source-btn__amt">${fmt(i.amount)}</span>
      <span class="income-source-btn__acc" data-acc-id="${esc(i.accountId)}">${esc(acc ? acc.name : '')}</span>
    </button>`;
  }).join('');

  const nw       = netWorth();
  const monthInc = thisMonthIncomeTotal();
  const monthOut = thisMonthOutgoingTotal();
  const monthNet = monthInc - monthOut;

  return `
    <div class="net-worth-bar">
      <span class="net-worth-bar__label">Net Worth</span>
      <span class="net-worth-bar__val ${nw >= 0 ? 'net-worth-bar__val--pos' : 'net-worth-bar__val--neg'}">${fmt(nw)}</span>
    </div>
    ${(monthInc > 0 || monthOut > 0) ? `
    <div class="card pnl-card">
      <div class="pnl-row"><span class="pnl-row__label">📥 In</span><span class="pnl-row__val pnl-row__val--in">${fmt(monthInc)}</span></div>
      <div class="pnl-row"><span class="pnl-row__label">📤 Out</span><span class="pnl-row__val pnl-row__val--out">${fmt(monthOut)}</span></div>
      <div class="pnl-row pnl-row--net"><span class="pnl-row__label">Net</span><span class="pnl-row__val ${monthNet >= 0 ? 'pnl-row__val--pos' : 'pnl-row__val--neg'}">${monthNet >= 0 ? '+' : ''}${fmt(monthNet)}</span></div>
    </div>` : ''}
    <div class="log-income-bar">
      <button class="btn btn--log-income" data-action="show-log-income">
        ${ICON_DOLLAR} ${showIncome ? 'Hide Income' : 'Log Income'}
      </button>
      <button class="btn btn--subtle" data-action="show-transfer">⇄ Transfer</button>
      <button class="btn btn--register" data-action="show-register">
        ${ICON_BOOK} Register
      </button>
    </div>
    ${showIncome ? `<div class="income-source-grid">${incomeCards}</div>` : ''}
    <p class="section-heading mt-6">⚠️ Pending Bills</p>
    ${pendingRows}
    <p class="section-heading mt-6">🕐 Recent Transactions</p>
    ${recentRows}
    ${AppData.goals.length ? `<p class="section-heading mt-6">🎯 Savings Goals</p>${goalMini}` : ''}
    <div class="settings-btns">
      <button class="btn btn--subtle" data-action="show-sync">⇄ Sync Phones</button>
      <button class="btn btn--subtle" data-action="show-install">📲 Install App</button>
      <button class="btn btn--subtle" data-action="show-pin-settings">🔐 PIN Lock</button>
      <button class="btn btn--subtle" data-action="show-api-key-settings">🔑 Receipt Scan</button>
      <button class="btn btn--subtle" data-action="enable-notifications">🔔 Bill Reminders</button>
    </div>`;
}

/* ── Bills Tab ───────────────────────────────────────────── */

/** @param {boolean} showIncome @param {string} activeFilter @returns {string} */
function renderBills(showIncome, activeFilter) {
  const accountSummaries = AppData.accounts.map((acc) => {
    const total = AppData.bills.filter((b) => b.accountId === acc.id).reduce((s, b) => s + b.amount, 0);
    return `<div class="summary-card">
      <p class="summary-card__label" data-acc-id="${esc(acc.id)}">${esc(acc.name)}</p>
      <p class="summary-card__value">${fmt(total)}/mo</p>
      <p class="summary-card__annual">${fmt(total * 12)}/yr</p>
    </div>`;
  }).join('');

  const incomeRows = AppData.income.map((i) => {
    const acc      = AppData.accounts.find((a) => a.id === i.accountId);
    const received = incomeReceivedThisMonth(i.id);
    const totalRec = received.reduce((s, e) => s + e.amount, 0);
    const badge    = received.length
      ? `<span class="income-status income-status--received">✓ RECEIVED</span>`
      : `<span class="income-status income-status--expected">EXPECTED</span>`;
    const receivedDetail = received.map((e) =>
      `<div class="income-row__entry-row">
        <p class="income-row__entry">↳ ${esc(e.date)} &nbsp;${fmt(e.amount)}${e.note ? ` · ${esc(e.note)}` : ''}</p>
        <button class="icon-btn icon-btn--del" data-action="del-transaction" data-id="${esc(e.id)}" title="Delete this entry">${ICON_TRASH}</button>
      </div>`
    ).join('');
    return `<div class="card income-row">
      <div class="income-row__main">
        <div>
          <p class="income-row__name">${esc(i.name)} ${badge}</p>
          <p class="income-row__day">Expected ${ord(i.day)} · <span data-acc-id="${esc(i.accountId)}">${esc(acc ? acc.name : '')}</span></p>
          ${receivedDetail}
        </div>
        <div class="income-row__right">
          <p class="income-row__amount">${received.length ? fmt(totalRec) : fmt(i.amount)}</p>
          <button class="icon-btn icon-btn--edit" data-action="edit-income" data-id="${esc(i.id)}">${ICON_PENCIL}</button>
          <button class="icon-btn icon-btn--del"  data-action="del-income"  data-id="${esc(i.id)}">${ICON_TRASH}</button>
        </div>
      </div>
    </div>`;
  }).join('');

  const unlinked = unlinkedIncomeThisMonth();
  const unlinkedRows = unlinked.length ? `
    <p class="section-heading mt-2 mb-4">Other Income This Month</p>
    ${unlinked.map((e) => renderLedgerRow(e, false)).join('')}
  ` : '';

  const sorted   = [...AppData.bills].sort((a, b) => a.day - b.day);
  const filtered = activeFilter === 'All' ? sorted : sorted.filter((b) => b.cat === activeFilter);
  const chips    = ['All', ...BILL_CATEGORIES].map((c) =>
    `<button class="chip ${activeFilter === c ? 'active' : ''}" data-action="set-filter" data-filter="${esc(c)}">${esc(c)}</button>`
  ).join('');

  return `
    <div class="summary-grid">${accountSummaries}</div>
    <button class="section-toggle" data-action="toggle-inc" aria-expanded="${showIncome}">
      <span class="section-toggle__label">${ICON_DOLLAR} Income Sources</span>
      <span class="section-toggle__icon">${showIncome ? ICON_CHEVRON_UP : ICON_CHEVRON_DOWN}</span>
    </button>
    ${showIncome ? incomeRows + unlinkedRows + `<button class="btn btn--outline-green btn--icon mb-14" data-action="add-income">${ICON_PLUS} Add Income Source</button>` : ''}
    <div class="chips">${chips}</div>
    ${filtered.map((b) => renderBillRow(b, getBillStatus(b), true)).join('')}
    <button class="btn btn--outline-green btn--icon mt-4" data-action="add-bill">${ICON_PLUS} Add Bill</button>`;
}

/* ── Spend Tab ───────────────────────────────────────────── */

/**
 * @param {string} spendFilter
 * @param {string} viewKey   "YYYY-MM" — which month to display
 * @param {string} search    free-text search term
 * @returns {string}
 */
function renderSpend(spendFilter, viewKey, search) {
  const entries       = spendingForMonth(viewKey);
  const incomeEntries = incomeForMonth(viewKey);
  const catBreakdown  = spendingByCategoryForMonth(viewKey);
  const maxTotal      = catBreakdown.length ? catBreakdown[0].total : 1;

  const [vy, vm]       = viewKey.split('-').map(Number);
  const monthLabel     = new Date(vy, vm - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
  const isCurrentMonth = viewKey === _monthKey();

  const searchTerm  = (search || '').toLowerCase().trim();
  const allFiltered = spendFilter === 'All' ? entries : entries.filter((e) => e.category === spendFilter);
  const filtered    = searchTerm
    ? allFiltered.filter((e) =>
        (e.name     || '').toLowerCase().includes(searchTerm) ||
        (e.category || '').toLowerCase().includes(searchTerm) ||
        (e.note     || '').toLowerCase().includes(searchTerm))
    : allFiltered;

  const groups = {};
  filtered.forEach((e) => { if (!groups[e.date]) groups[e.date] = []; groups[e.date].push(e); });
  const sortedDates = Object.keys(groups).sort((a, b) => b.localeCompare(a));

  const catBars = catBreakdown.slice(0, 6).map((c) => {
    const budget     = AppData.budgets && AppData.budgets[c.name];
    const pct        = budget ? Math.min((c.total / budget) * 100, 100) : (c.total / maxTotal) * 100;
    const overBudget = budget && c.total > budget;
    const budgetText = budget ? ` / ${fmt(budget)}` : '';
    return `<div class="spend-cat-row">
      <div class="spend-cat-row__label"><span>${esc(c.emoji)}</span><span class="spend-cat-row__name">${esc(catDisplayName(c.name))}</span></div>
      <div class="spend-cat-row__bar-wrap">${renderProgressBar(pct, 'light', overBudget ? 'red' : 'green')}</div>
      <span class="spend-cat-row__total${overBudget ? ' spend-cat-row__total--over' : ''}">${fmt(c.total)}${budgetText}</span>
    </div>`;
  }).join('');

  const usedCats = [...new Set(entries.map((e) => e.category))];
  const chips    = ['All', ...usedCats].map((c) =>
    `<button class="chip ${spendFilter === c ? 'active' : ''}" data-action="set-spend-filter" data-filter="${esc(c)}">${esc(catDisplayName(c))}</button>`
  ).join('');

  const txRows = sortedDates.length
    ? sortedDates.map((date) => `
        <p class="section-heading mt-6">${friendlyDate(date)}</p>
        ${groups[date].map((e) => renderLedgerRow(e, false)).join('')}
      `).join('')
    : `<div class="empty-state">${searchTerm ? `No results for "${esc(searchTerm)}"` : 'No expenses logged this month yet 👍'}</div>`;

  const incomeRows = incomeEntries.length ? `
    <p class="section-heading mt-6">💵 Income — ${esc(monthLabel)}</p>
    <div class="income-this-month">${incomeEntries.map((e) => renderLedgerRow(e, false)).join('')}</div>
  ` : '';

  return `
    <div class="hero hero--green">
      <p class="hero__label">Spent This Month</p>
      <p class="hero__amount">${fmt(entries.reduce((s, e) => s + e.amount, 0))}</p>
      <p class="hero__sub">${entries.length} transaction${entries.length !== 1 ? 's' : ''} logged</p>
      ${isCurrentMonth && thisMonthIncomeTotal() > 0 ? `<p class="hero__rate">Saved ${Math.round(savingsRate())}% of income this month</p>` : ''}
    </div>
    ${(() => { const s = spendingStreakDays(); return s >= 2 ? `<div class="streak-badge">🔥 ${s}-day logging streak</div>` : ''; })()}
    <div class="month-nav">
      <button class="month-nav__btn" data-action="prev-month">‹</button>
      <span class="month-nav__label">${esc(monthLabel)}</span>
      <button class="month-nav__btn" data-action="next-month"${isCurrentMonth ? ' disabled' : ''}>›</button>
    </div>
    <div class="spend-btn-stack">
      <button class="btn btn--primary btn--icon" data-action="add-expense">${ICON_PLUS} Log an Expense</button>
      <button class="btn btn--outline-green btn--icon" data-action="start-csv-import">
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
        Import Bank CSV
      </button>
    </div>
    <div class="spend-tools">
      <button class="btn btn--subtle" data-action="show-budget-settings">💰 Budgets</button>
      <button class="btn btn--subtle" data-action="show-ytd-summary">📅 YTD</button>
      <button class="btn btn--subtle" data-action="export-csv">📤 Export</button>
    </div>
    <input id="spend-search" class="spend-search" type="search"
           placeholder="Search transactions…" value="${esc(searchTerm)}" autocomplete="off" />
    ${catBreakdown.length ? `<p class="section-heading mt-6">📊 ${esc(monthLabel)} by Category</p><div class="card">${catBars}</div>` : ''}
    <div class="chips mt-6">${chips}</div>
    ${txRows}
    ${incomeRows}`;
}

/* ── Goals Tab ───────────────────────────────────────────── */

/** @returns {string} */
function renderGoals() {
  const tTarget = AppData.goals.reduce((s, g) => s + g.target, 0);
  const cards   = AppData.goals.map((g) => {
    const p        = g.target > 0 ? (g.saved / g.target) * 100 : 0;
    const daysLeft = g.date ? Math.ceil((new Date(g.date + 'T00:00:00') - new Date()) / 86400000) : null;
    const dClass   = daysLeft === null ? '' : daysLeft < 30 ? 'goal-card__days--urgent' : daysLeft < 90 ? 'goal-card__days--warning' : 'goal-card__days--normal';
    const dText    = daysLeft === null ? '' : daysLeft > 0 ? `${daysLeft} days left` : 'Target date reached';
    return `<div class="card goal-card">
      <div class="goal-card__header">
        <div class="goal-card__identity">
          <span class="goal-card__emoji">${esc(g.emoji)}</span>
          <div>
            <p class="goal-card__name">${esc(g.name)}</p>
            ${daysLeft !== null ? `<p class="goal-card__days ${dClass}">${dText}</p>` : ''}
          </div>
        </div>
        <div class="goal-card__actions">
          <button class="icon-btn icon-btn--edit" data-action="edit-goal" data-id="${esc(g.id)}">${ICON_PENCIL}</button>
          <button class="icon-btn icon-btn--del"  data-action="del-goal"  data-id="${esc(g.id)}">${ICON_TRASH}</button>
        </div>
      </div>
      <div class="stat-grid stat-grid--3">
        <div class="stat-box stat-box--saved"><p class="stat-box__label stat-box__label--green">SAVED</p><p class="stat-box__value stat-box__value--green">${fmt(g.saved)}</p></div>
        <div class="stat-box stat-box--goal"><p class="stat-box__label stat-box__label--gray">GOAL</p><p class="stat-box__value stat-box__value--gray">${fmt(g.target)}</p></div>
        <div class="stat-box stat-box--left"><p class="stat-box__label stat-box__label--yellow">LEFT</p><p class="stat-box__value stat-box__value--yellow">${fmt(Math.max(0, g.target - g.saved))}</p></div>
      </div>
      <div class="goal-card__progress-header"><span>Progress</span><span class="goal-card__pct">${Math.round(p)}%</span></div>
      ${renderProgressBar(p, 'light', 'green')}
      <button class="btn btn--solid-green btn--icon" data-action="contribute-goal" data-id="${esc(g.id)}">${ICON_PLUS} Add Funds</button>
    </div>`;
  }).join('');

  return `
    <div class="hero hero--green">
      <p class="hero__label">Total Saved</p>
      <p class="hero__amount">${fmt(totalSaved())}</p>
      <p class="hero__sub">of ${fmt(tTarget)} across ${AppData.goals.length} goals</p>
    </div>
    ${cards}
    <button class="btn btn--outline-green btn--icon mt-4" data-action="add-goal">${ICON_PLUS} Add Goal</button>`;
}

/* ── Debts Tab ───────────────────────────────────────────── */

/** @returns {string} */
function renderDebts() {
  const tPay  = AppData.debts.reduce((s, d) => s + d.payment, 0);
  const cards = AppData.debts.map((d) => {
    const payoff      = calcPayoff(d, new Date());
    const linkedBill  = AppData.bills.find((b) => b.debtId === d.id);
    const linkedBadge = linkedBill
      ? `<span class="debt-linked-badge">🔗 Linked to "${esc(linkedBill.name)}" bill</span>`
      : `<span class="debt-linked-badge debt-linked-badge--none">No bill linked — <button class="debt-link-hint" data-action="add-bill">link a bill</button></span>`;

    return `<div class="card debt-card">
      <div class="debt-card__header">
        <div><p class="debt-card__name">${esc(d.name)}</p><p class="debt-card__due">Due ${ord(d.day)} each month</p></div>
        <div class="debt-card__actions">
          <button class="icon-btn icon-btn--edit" data-action="edit-debt" data-id="${esc(d.id)}">${ICON_PENCIL}</button>
          <button class="icon-btn icon-btn--del"  data-action="del-debt"  data-id="${esc(d.id)}">${ICON_TRASH}</button>
        </div>
      </div>
      <div class="stat-grid stat-grid--3">
        <div class="stat-box stat-box--balance"><p class="stat-box__label stat-box__label--red">BALANCE</p><p class="stat-box__value stat-box__value--red">${fmt(d.balance)}</p></div>
        <div class="stat-box stat-box--payment"><p class="stat-box__label stat-box__label--green">PAYMENT</p><p class="stat-box__value stat-box__value--green">${fmt(d.payment)}</p></div>
        <div class="stat-box stat-box--rate"><p class="stat-box__label stat-box__label--yellow">RATE</p><p class="stat-box__value stat-box__value--yellow">${d.rate}%</p></div>
      </div>
      ${payoff ? `<p class="debt-card__payoff">📅 ${payoff}</p>` : ''}
      ${linkedBadge}
    </div>`;
  }).join('');

  return `
    <div class="hero hero--red">
      <p class="hero__label">Total Debt Balance</p>
      <p class="hero__amount">${fmt(totalDebt())}</p>
      <p class="hero__sub">Monthly payments: ${fmt(tPay)}</p>
    </div>
    ${cards}
    <button class="btn btn--outline-red btn--icon mt-4" data-action="add-debt">${ICON_PLUS} Add Debt</button>`;
}

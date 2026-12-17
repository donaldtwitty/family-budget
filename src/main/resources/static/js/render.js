/**
 * render.js — Pure HTML-string renderers for every tab and the header.
 * No inline style= or onclick= anywhere in this file.
 */

/* eslint-disable no-unused-vars */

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
 * @param {object}  entry
 * @returns {string}
 */
function renderLedgerRow(entry) {
  const isIncome   = entry.type === 'income';
  const isExpense  = entry.type === 'expense';
  const isGoal     = entry.type === 'goal';
  const isTransIn  = entry.type === 'transfer-in';
  const isTransOut = entry.type === 'transfer-out';
  const isPositive = isIncome || isTransIn;
  const acc        = AppData.accounts.find((a) => a.id === entry.accountId);
  const emoji      = isIncome ? '💵' : isGoal ? '🎯' : isTransIn ? '↙️' : isTransOut ? '↗️' : isExpense ? spendEmoji(entry.category) : '🧾';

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
    </div>`;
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
        ${groups[date].map((e) => renderLedgerRow(e)).join('')}
      `).join('')
    : `<div class="empty-state">${searchTerm ? `No results for "${esc(searchTerm)}"` : 'No expenses logged this month yet 👍'}</div>`;

  const incomeRows = incomeEntries.length ? `
    <p class="section-heading mt-6">💵 Income — ${esc(monthLabel)}</p>
    <div class="income-this-month">${incomeEntries.map((e) => renderLedgerRow(e)).join('')}</div>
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
      : `<span class="debt-linked-badge debt-linked-badge--none">No bill linked — <button class="debt-link-hint" data-action="add-scheduled" data-kind="bill">link a bill</button></span>`;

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

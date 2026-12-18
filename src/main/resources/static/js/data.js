/**
 * data.js — Starting data and built-in spending categories.
 * Real values are entered inside the app, never here.
 * This file is safe to commit to a public GitHub repository.
 */

/* eslint-disable no-unused-vars */

/** A new household starts with one account and fills in the rest. */
const DEFAULT_ACCOUNTS = [
  { id: 'acc1', name: 'Checking', type: 'checking', color: '#1b4332' },
];

/**
 * Categories for bills: the regular payments a household makes each month.
 */
const BILL_SPEND_CATEGORIES = [
  { name: 'Mortgage / Rent',  emoji: '🏠' },
  { name: 'Car Payment',      emoji: '🚗' },
  { name: 'Car Insurance',    emoji: '🛡️' },
  { name: 'Life Insurance',   emoji: '📄' },
  { name: 'Health Insurance', emoji: '🩺' },
  { name: 'Electric',         emoji: '💡' },
  { name: 'Water',            emoji: '🚰' },
  { name: 'Phone',            emoji: '📱' },
  { name: 'Internet / TV',    emoji: '📶' },
  { name: 'Credit Card',      emoji: '💳' },
  { name: 'Loan',             emoji: '🏦' },
  { name: 'Streaming',        emoji: '📺' },
  { name: 'Subscriptions',    emoji: '🔁' },
  { name: 'Kids Activities',  emoji: '🤸' },
  { name: 'Childcare',        emoji: '🧸' },
  { name: 'Home Services',    emoji: '🧰' },
  { name: 'Tithes / Giving',  emoji: '🙏' },
  { name: 'Other Bill',       emoji: '🧾' },
];

/**
 * Categories for everyday spending.
 */
const SPENDING_CATEGORIES = [
  { name: 'Groceries',     emoji: '🛒' },
  { name: 'Gas',           emoji: '⛽', label: 'Gas / Fuel' },
  { name: 'Dining Out',    emoji: '🍔' },
  { name: 'Shopping',      emoji: '🛍️' },
  { name: 'Pharmacy',      emoji: '💊' },
  { name: 'Entertainment', emoji: '🎬' },
  { name: 'Personal Care', emoji: '✂️' },
  { name: 'Medical',       emoji: '🏥' },
  { name: 'Online/Amazon', emoji: '📦' },
  { name: 'Home/Hardware', emoji: '🔧' },
  { name: 'Gifts',         emoji: '🎁' },
  { name: 'Kids',          emoji: '🧒' },
  { name: 'Pets',          emoji: '🐾' },
  { name: 'Travel',        emoji: '✈️' },
  { name: 'Other',         emoji: '💰' },
];

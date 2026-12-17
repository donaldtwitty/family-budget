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
 * Spending categories for the daily expense logger.
 */
const SPENDING_CATEGORIES = [
  { name: 'Groceries',     emoji: '🛒' },
  { name: 'Gas',           emoji: '⛽' },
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

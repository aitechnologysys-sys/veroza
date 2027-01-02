export const MAX_FREE_MONTHS_PER_YEAR = 12;
export const DAYS_UNTIL_COUNTED = 30;
// The failed bill can come a month after the first payment, and Stripe can
// retry it for two more, so this leaves about a month to still pay it.
export const DAYS_UNTIL_UNPAID_CLOSES = 120;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface RewardNumbers {
  firstRewardAt: number;
  rewardEvery: number;
}

/** Codes are stored and compared like this; null when it can't be a code. */
export const normalizeCode = (raw: unknown): string | null => {
  const code = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return /^[A-Z0-9]{3,20}$/.test(code) ? code : null;
};

/** With 5 and 10: one free month at 5 customers, two at 15, three at 25. */
export const freeMonthsEarned = (
  counted: number,
  { firstRewardAt, rewardEvery }: RewardNumbers
) =>
  counted < firstRewardAt
    ? 0
    : 1 + Math.floor((counted - firstRewardAt) / rewardEvery);

/** Customers still needed for free month number `step`. */
export const customersNeeded = (
  counted: number,
  step: number,
  { firstRewardAt, rewardEvery }: RewardNumbers
) => Math.max(0, firstRewardAt + rewardEvery * (step - 1) - counted);

export const countsOn = (firstPaidAt: Date) =>
  new Date(firstPaidAt.getTime() + DAYS_UNTIL_COUNTED * DAY_MS);

/** Counted from the first payment, or from sign-up when they never paid. */
export const unpaidClosesOn = (since: Date) =>
  new Date(since.getTime() + DAYS_UNTIL_UNPAID_CLOSES * DAY_MS);

export const startOfYear = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), 0, 1));

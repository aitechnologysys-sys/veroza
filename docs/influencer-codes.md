# Influencer codes

Influencers get a code and a link. Their followers get a discount, and the
influencer gets a free month for every few customers who pay and stay. This is
ours, not upstream's. Stripe only: with Polar nothing here runs.

## The rules

| Rule | Default | Where |
|---|---|---|
| Discount for the customer | 10% for the first 12 months, monthly and yearly | `percent`, set per influencer (1 to 90) |
| While founding seats are open | the customer gets the founding price instead, and the referral still counts | `StripeService.inviteFor` |
| A referral counts | 30 days after the first real payment | `DAYS_UNTIL_COUNTED` |
| Free months | at 5 customers, then every 10 (5, 15, 25…) | `firstRewardAt`, `rewardEvery`, per influencer |
| Limit | 12 free months per calendar year (UTC); the rest carries over to January | `MAX_FREE_MONTHS_PER_YEAR` |

What does not count: the influencer's own account or a workspace they belong
to, customers who ever had a subscription, a monthly plan cancelled within the
30 days, and a first payment that was refunded or disputed. A yearly customer
who turns off renewal still counts, because the year is paid.

When Stripe gives up on a bill and marks the subscription `unpaid`, the referral
stays open, because paying the bill makes the subscription active again and the
customer can then count. It closes for good 120 days after the first payment, or
after sign-up if they never paid (`DAYS_UNTIL_UNPAID_CLOSES`).

A free month once given is never given again or taken back, also when the
numbers change later. Switching a code off only stops new customers.

## How it works

1. **Link.** `/auth?invite=LENA` is remembered in the browser for 30 days; the
   newest link wins (`invite.code.tsx`). It is not `?code=`, because the
   sign-up page uses `code` for social login.
2. **Checkout.** `POST /billing/embedded` takes `influencerCode` and answers with
   `invite`, or with `inviteProblem` (`unknown`, `off`, `own`, `returning`,
   `try_again`). A problem never blocks the checkout. The discount is one shared
   Stripe coupon per percent, `influencer_<percent>_12m`, created on first use.
   The influencer id and percent go into the subscription metadata; values sent
   by the browser are dropped.
3. **Subscription starts.** The webhook stores an `InfluencerReferral`. An error
   here is logged and never blocks the plan.
4. **Daily check.** `influencerRewardWorkflow` runs `InfluencerRewardService`
   once a day: it adds referrals the webhook missed in the last 7 days, asks
   Stripe who paid and stayed, and gives the free months. The admin numbers can
   therefore be a day old.
5. **Free month.** One month of the influencer's own plan at the price they pay,
   as a customer balance credit in Stripe, so their founding price stays. It
   comes off their next bill. If they are not paying, it waits.

The Billing page shows the discounted price and the date the discount ends.
Both come from the Stripe subscription, through `GET /billing/founding`
(`StripeService.getInviteDiscount`).

The admin page is `/admin/influencers` (super admins, link in the admin bar).
It warns when an open referral has not been checked for 48 hours; look at the
orchestrator logs for `influencer_daily_check_failed`.

## Data

`Influencer`, `InfluencerReferral` (one per customer workspace) and
`InfluencerReward` (one per influencer and step, which is what stops a free
month from being given twice). SQL: `docs/migrations/2026-12-28-influencers.sql`,
to be applied before the image that contains this.

## Good to know

- Each influencer must agree that customers see their name at checkout.
- A code above the founding monthly percent gives less than promised while
  founding seats are open; the admin form says so.
- The admin coupon tool refuses customers who already have a code's discount.
- A code customer who moves from monthly to yearly in the first 12 months keeps
  the discount on that yearly bill.

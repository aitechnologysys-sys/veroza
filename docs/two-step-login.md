# Two-step login

For accounts that log in with email and password (`User.providerName = 'LOCAL'`).
Accounts that use Google or another provider rely on that provider's own second step.

- **Code:** `libraries/helpers/src/auth/totp.ts` (RFC 6238), `libraries/nestjs-libraries/src/database/prisma/two-step/`,
  `apps/backend/src/api/routes/two.step.controller.ts`, `AuthService.loginWithCode`.
- **Login:** `POST /auth/login` answers `{ "twoStep": "<challenge>" }` with no cookie.
  `POST /auth/login/code` with `{ challenge, code }` finishes it. A challenge lasts 5 minutes.
- **Limits:** 5 tries an hour per account, counted in `UserTwoStep`; 30 per 15 minutes per client address.
  The second count is in Redis: without Redis, people with two-step login on can't finish signing in.
- **Turning it off, or making new backup codes,** needs a code from the app or an unused backup code. The password
  is not enough, also for someone who is still signed in. Starting the setup still asks for the password.
- **Turning it on signs out every other device,** and ends reset links that were already sent. The browser that did
  it gets a new login in the same answer, as after signing in: a cookie (without https also the `auth` header). That
  login carries `keptAt`, the exact `User.sessionsValidAfter` of that moment, and `hasEnded` in `session.token.ts`
  lets it through only while the two are equal. So another login made in the same second is still refused, and a
  later "Sign out everywhere" or password reset ends this one too. A caller that sends its login as a header must
  switch to the new one. If ending the logins fails, two-step is on, the backup codes are still returned, and
  `othersSignedOut: false` makes the card say so; the person can then use "Sign out everywhere".
- **Includes "Sign out everywhere"** (`feat/sign-out-everywhere`, PR #60, merged into this branch): the login after
  the code is made by `session.token.ts`, so it ends after 30 days without use like any other. Each token works only
  for its own `purpose`: a reset link can't skip the code, and a challenge is never a login. Merge and deploy #60 first.
- **Upstream:** Postiz has no second step. This is our own addition.
- **`JWT_SECRET`:** it encrypts the stored secret. After changing it, app codes stop working and
  people need two backup codes (one to sign in, one to turn it off, then turn it on again), or the reset below.

## Someone lost their phone and their backup codes

They can't turn it off themselves, even if they are still signed in and know the password. This is the only way.

1. Check that it is really them: they must write from the account's own email address, and
   confirm something only the owner knows, such as the last invoice amount or a connected channel.
2. Run this on the server with their email address. It must say `DELETE 1`.

```bash
docker exec -i postaryx-postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
DELETE FROM "UserTwoStep"
WHERE "userId" = (
  SELECT id FROM "User"
  WHERE lower(email) = lower('THEIR-EMAIL') AND "providerName" = 'LOCAL' AND "deletedAt" IS NULL
);
SQL
```

3. Tell them it is off, and ask them to log in with their password, change it ("Forgot password") and turn it on again.

# Two-step login

For accounts that log in with email and password (`User.providerName = 'LOCAL'`).
Accounts that use Google or another provider rely on that provider's own second step.

- **Code:** `libraries/helpers/src/auth/totp.ts` (RFC 6238), `libraries/nestjs-libraries/src/database/prisma/two-step/`,
  `apps/backend/src/api/routes/two.step.controller.ts`, `AuthService.loginWithCode`.
- **Login:** `POST /auth/login` answers `{ "twoStep": "<challenge>" }` with no cookie.
  `POST /auth/login/code` with `{ challenge, code }` finishes it. A challenge lasts 5 minutes.
- **Limits:** 5 tries an hour per account, counted in `UserTwoStep`; 30 per 15 minutes per client address.
  The second count is in Redis: without Redis, people with two-step login on can't finish signing in.
- **Needs "Sign out everywhere"** (`feat/sign-out-everywhere`): without it, the token in a password reset link
  is accepted as a login and skips the code. Don't release this without it.
- **Upstream:** Postiz has no second step. This is our own addition.
- **`JWT_SECRET`:** it encrypts the stored secret. After changing it, app codes stop working and
  people need a backup code (then turn it off and on), or the reset below.

## Someone lost their phone and their backup codes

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

3. Tell them it is off, and ask them to log in, change the password and turn it on again.

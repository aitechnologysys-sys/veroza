# Encrypted channel tokens

The access and refresh token of every channel (`Integration.token` and `Integration.refreshToken`) can be stored encrypted, so a copy of the database alone is not enough to post as a customer. This includes keys a customer types for Dev.to, Medium, WordPress and similar channels when they are stored in `token`.

The design is upstream Postiz's (`4ff97adfa`, `60d0cf108`): same settings, same stored format, same `encryptTokensWorkflow`. What we added is listed at the end.

## How it works

- `EncryptionService` uses AES-256-GCM. A stored value is `enc:v1:<key fingerprint>:<base64>`. Anything without that prefix is read as a plain token.
- The repositories encrypt on write and decrypt on read. The rest of the code sees plain tokens.
- Activities hand channels to workflows encrypted, and decrypt what a workflow gives them. A job that started with a plain token keeps working.

| Setting | Meaning |
|---|---|
| `ENCRYPTION_PROVIDER` | empty: off, everything as before. `local`: on |
| `ENCRYPTION_KEY` | 32 random bytes in base64 |
| `ENCRYPTION_READ_ONLY` | `true`: encrypted tokens are still read, new ones are stored plain |

**The key.** Losing it means every channel has to be connected again. Changing it has the same effect: only one key is supported. Keep a copy in the password manager of both founders, not next to the database backups.

With a wrong or missing key the backend and the orchestrator refuse to start and say so, instead of telling customers to reconnect. They try the five channels that changed last; one readable channel is enough. A copy of the production database elsewhere also needs the key, or its tokens blanked first.

**If the key is lost for good,** and only then: back up, stop the app, blank the tokens that can't be read, then start with a new key. Every channel then asks to be reconnected. YouTube channels that are not reconnected within 7 days are deleted, so tell customers the same day.

```bash
docker exec -i postaryx-postgres sh -c 'psql -1 -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
UPDATE "Integration" SET "token" = '', "refreshToken" = '', "refreshNeeded" = true
WHERE "token" LIKE 'enc:v1:%' OR "refreshToken" LIKE 'enc:v1:%';
SQL
```

## Turning it on (production, by hand)

Run these in the folder with `docker-compose.yaml`. Back up the database first (step C5 of `deployment-and-run-process.md`).

1. **Deploy the new image without any new setting.** Nothing changes. Check:

   ```bash
   docker exec postaryx node apps/backend/dist/apps/backend/src/stored.tokens.js status
   ```

   Expect `plain` above 0 and `encrypted: 0`. Let it run for a day.

2. **Create the key** and save it in both password managers before using it:

   ```bash
   openssl rand -base64 32
   ```

3. **Add to the production settings file**, then recreate the container (`restart` does not read the file again):

   ```
   ENCRYPTION_PROVIDER="local"
   ENCRYPTION_KEY="<the key>"
   ```

   ```bash
   docker compose -p postaryx-prod up -d postaryx
   docker compose -p postaryx-prod logs --since 5m postaryx | grep -i encryption
   ```

   Expect `Encryption provider: local` and no error. From now on every connected or refreshed channel is stored encrypted.

4. **Check by hand:** connect a test channel, publish one post to it, open its analytics. `status` now shows `encrypted` above 0 and `unreadable: []`.

5. **A day later, encrypt what is already stored:**

   ```bash
   docker exec temporal temporal workflow start --address temporal:7233 \
     --task-queue main --type encryptTokensWorkflow --workflow-id encrypt-tokens
   docker exec temporal temporal workflow result --address temporal:7233 --workflow-id encrypt-tokens
   ```

   The result is `{"changed": N, "failed": 0}`. It can be run again at any time.

6. **Check:** `status` shows `plain: 0`. A new backup holds only encrypted tokens. Backups made before this step still hold plain ones: delete them when they are no longer needed.

## Going back

**After step 3, do not go back to an older image or remove the settings before doing this.** Older code cannot read encrypted tokens, and nothing would be published.

1. Add `ENCRYPTION_READ_ONLY="true"`, keep the other two, and recreate the container as in step 3. New tokens are stored plain, encrypted ones still work. This alone is a safe place to stay.
2. To decrypt what is stored, first look, then apply:

   ```bash
   docker exec postaryx node apps/backend/dist/apps/backend/src/stored.tokens.js decrypt
   docker exec postaryx node apps/backend/dist/apps/backend/src/stored.tokens.js decrypt --apply
   ```

   If it lists `changedMeanwhile`, run it again. `unreadable` channels are damaged and have to be reconnected.
3. When `status` shows `encrypted: 0`, wait a day so running posts finish, then remove the settings or go back to the older image. A post that is still waiting to add a delayed comment also carries an encrypted token: if a customer uses comment delays longer than a day, stay on read-only until those are out.

## What is not encrypted by this

- `customInstanceDetails` is encrypted already, with `JWT_SECRET`.
- `Organization.apiKey`, `GitHub.token`, `ThirdParty.apiKey` and the OAuth app tables.
- YouTube tokens waiting in Redis for a second try to revoke them at Google, for a few days after a channel is deleted.
- Temporal histories from before step 3. Those of posts go 72 hours after the post is done. The token refresh job of a Threads or Instagram (standalone) channel never ends, so its old history keeps a plain token until that channel is reconnected. Temporal has its own database: say "encrypted in our database", not "nowhere stored plain".

## Our additions to upstream

| What | Why |
|---|---|
| Activities return tokens encrypted (`encryptTokens`, `encryptRefresh`) | Upstream still keeps plain tokens in Temporal's history; its commit calls that the second step |
| `YouTubeDataRepository` and the two Meta deletion lookups decrypt | Files or queries upstream does not have |
| The YouTube check for a shared Google login compares decrypted tokens | The same token is stored as a different value on every channel |
| `decryptReadable`, used by every repository read | One damaged token behaves like any bad token: the post fails with a message, and the channel can be disconnected or reconnected. Upstream throws |
| `PostsRepository.inTransaction` passes the service on | Ours, used by client approvals |
| `encryption/stored.tokens.ts` and `apps/backend/src/stored.tokens.ts` | The start check, `status` and the way back |
| No `aws-kms` provider | Needs a package we do not use. The next sync brings it |

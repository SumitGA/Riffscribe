# Admin section: setup

The admin page is `https://<host>/admin` (ADR-0015). It needs two things per environment; until
both are done, nobody can use it.

## 1. Cloudflare Access

Menu names as of Cloudflare's April 2026 dashboard.

Once per account:
1. **Zero Trust → Integrations → Identity providers → Add new identity provider → One-time
   PIN → Save** (new accounts no longer have it on).
2. **Zero Trust → Access controls → Policies → Add a policy**: name `operator`, action
   **Allow**, session 24 hours, rule **Include → Emails →** your email. **Save**. Never use an
   Include rule of "Login Methods → One-time PIN": that lets anyone with an email in.

Once per hostname, for every hostname that reaches the environment (production has two:
`riffscribe.sumitgautam.tech` and `riffscribeapp.com`; add each one to the same application
**before** routing the domain to the tunnel):
1. **Zero Trust → Access controls → Applications → Create new application → Self-hosted and
   private**.
2. **Add public hostname**: subdomain `riffscribe` (staging: `riffscribe-staging`), domain
   `sumitgautam.tech`, path `admin`. Use `admin`, not `admin/*`: the wildcard form doesn't cover
   `/admin` itself; `admin` covers `/admin` and everything under it, `/admin/api/...` included.
3. Name `Riffscribe admin (prod)` / `(staging)`; access policy `operator`; identity provider
   **One-time PIN** (optionally **Apply instant authentication**). **Create**.

Check from outside: `curl -s -o /dev/null -w "%{http_code}" https://<host>/admin/api/config`
gives 302 (to `*.cloudflareaccess.com`), while `/readyz` still gives 200.

## 2. Who is an admin

1. Open `https://<host>/admin`, pass Cloudflare, and sign in with your Riffscribe account.
2. The page says "This account isn't an admin" and shows your user ID (`user_...`).
3. On the VM, add it to `/srv/riffscribe/stack/.env`:
   ```
   ADMIN_USER_IDS=user_...
   ```
   (several IDs: comma-separated), then restart the API:
   `cd /srv/riffscribe/stack && docker compose up -d api`.
4. Reload the page.

Staging and production have different Clerk instances, so your user ID differs between them.

## 3. Plans: free, Pro and unlimited

In **Users**, each person has a plan badge and a picker to change it (ADR-0016):

- **Free**: 10 transcriptions a month, clips up to 5 minutes.
- **Pro**: the paid plan's limits, 100 transcriptions a month, clips up to 15 minutes, jobs ahead
  of free ones in the queue. Granting it here is for testers and goodwill; a store subscription
  gives it too (docs/billing.md).
- **Unlimited**: Pro without the monthly limit, granted here only.

Picking a plan asks for confirmation and an optional note for the audit log (e.g. "tester"). It
works for someone who signed up but never transcribed. Moving someone back to free counts the
transcriptions they made this month towards the free limit, so they may be blocked until next
month. **Admin actions** lists every change, newest first. The app shows "Unlimited plan" in the
Library and Account tabs; app builds from before the paywall show Pro as "Free plan" with the
right count.

The badge and the picker are the plan set here. A user with an active store subscription has
Pro whatever the badge says (unless the badge is unlimited); `GET /me` reports
`plan_source: store` for them. Subscriptions are not shown in this section yet (billing step 4).

## Failures

**Recent failures** on the dashboard lists the latest failed transcriptions: when, the step that
gave up, the reason (`invalid_input` is the user's audio, such as a clip over the plan's limit;
anything else is ours), what the user was told and the step's own error (hover for all of it).

The accounts in `ADMIN_USER_IDS` also get a push notification on their phones when a job fails
for a reason that isn't the user's audio (TD-55), at most 6 an hour. They need to be signed in to
the app on that phone, with notifications allowed.


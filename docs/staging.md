# Staging runbook

Staging (ADR-0010) is one VM in the home-lab OpenStack running the backend with docker compose,
reachable from the internet at `https://riffscribe-staging.sumitgautam.tech` through a
Cloudflare Tunnel, with Cloudflare R2 for audio and scores and an installable Android APK built
by EAS. This page goes from nothing to a working phone, then covers deploys, backups and
restores. Terraform and deploys run from a machine on the home LAN.

Secrets never go in the repo or in chat: they live in `~/.config/openstack/clouds.yaml` on your
machine and in `/srv/riffscribe/stack/.env` on the VM. Both are outside git.

## 1. One-time setup

### Cloudflare R2

1. In the Cloudflare dashboard, open **R2** and create a bucket `riffscribe-staging`
   (storage class *Standard*: the free tier only covers Standard).
2. **R2 > Manage API tokens > Create API token**: permission *Object Read & Write*, scoped
   to that bucket only. Keep the *Access Key ID*, the *Secret Access Key* and the S3 endpoint
   (`https://<account id>.r2.cloudflarestorage.com`) for the VM's `.env`.
3. **Billing > Billable Usage > Create budget alert** at $1 and $5. R2 has no spending cap;
   the alerts email you so a runaway bug is noticed.

No CORS rule is needed: the app uploads from native code, not from a browser.

### OpenStack access from your machine

The lab's public API endpoints (`dashboard.sumitgautam.tech:<port>`) sit behind Cloudflare's
proxy, which doesn't forward OpenStack's ports, so everything uses the internal endpoints over
the LAN. `~/.config/openstack/clouds.yaml` (mode 600) holds an application credential (Horizon:
*Identity > Application Credentials > Create*, then *Download clouds.yaml*) under two entries:
`openstack` as downloaded, and `homelab-lan`, the same credential with
`auth_url: http://192.168.0.250:5000` and `interface: internal`. Terraform uses `homelab-lan`.

```sh
uv tool install python-openstackclient          # once
openstack --os-cloud homelab-lan token issue    # works only from the LAN
```

### The VM (Terraform)

Each environment is a small root module (`infra/terraform/staging`, `infra/terraform/prod`)
calling the shared `infra/terraform/modules/riffscribe-vm`, with its own size, network and
state file. Staging: 2 vCPU / 3 GB / 40 GB on `10.20.0.0/24`; production: 4 vCPU / 6 GB /
40 GB on `10.30.0.0/24`. Both use image `ubuntu-24.04`, floating IPs from `public1` and SSH
from `192.168.0.0/24`.

Terraform keeps its state (what it created) in the private R2 bucket `riffscribe-tfstate`,
locked during each run (ADR-0018). Each machine that runs Terraform needs, once:

1. Cloudflare > R2 > *Manage API tokens* > *Create API token*: Object Read & Write, applied to
   the bucket `riffscribe-tfstate` only. Keep the secret in your password manager.
2. The token in `~/.aws/credentials` and the endpoint in `~/.aws/config` (they contain your
   account ID and secret, so they stay out of this repo):

   ```ini
   # ~/.aws/credentials
   [riffscribe-tfstate]
   aws_access_key_id = <access key id>
   aws_secret_access_key = <secret access key>

   # ~/.aws/config
   [profile riffscribe-tfstate]
   region = auto
   endpoint_url = https://<account id>.r2.cloudflarestorage.com
   ```

```sh
cd infra/terraform/staging
terraform init     # connects to the state in R2
terraform plan     # 13 to add: flavor, keypair, network, subnet, router, security group, VM, floating IP...
terraform apply
```

Staging's VM is switched off on purpose to free the lab's RAM; its state stays in R2 for when
it comes back. Don't `terraform apply` in `staging` until you want it running again: if the VM
was deleted rather than shut off, apply recreates it.

The outputs give the VM's LAN address and the SSH command. Before a risky change, keep a copy of
the state with `terraform state pull > state-<date>.json` (outside the repo). Wait for
cloud-init (2-4 minutes), then check:

```sh
ssh ubuntu@<lan ip> 'cloud-init status --wait && docker --version'
```

### Cloudflare Tunnel (public HTTPS)

The hostname is one level under the domain (`riffscribe-staging.sumitgautam.tech`), because
Cloudflare's free certificate covers `*.sumitgautam.tech` only; a name like
`api.riffscribe.sumitgautam.tech` would need Advanced Certificate Manager (paid).

1. Cloudflare dashboard (account level) > **Networking > Tunnels > Create a tunnel**, type
   *Cloudflared*, name `riffscribe-staging`. (First time: Zero Trust asks for a team name and
   plan; the Free plan is enough.)
2. On the install step, choose **Docker** and use the **copy button**: the token is masked on
   screen but copied in full. Keep only the string after `--token` (it starts with `eyJ`); it
   goes in the VM's `.env` as `TUNNEL_TOKEN`. Don't run the command: the stack runs
   `cloudflared` itself.
3. The wizard waits for a connector before *Continue* works. Leave it open, fill in the VM's
   `.env`, deploy (section 2), and it sees the stack's `cloudflared` connect.
4. **Routes > Add route > Published application:** subdomain `riffscribe-staging`, domain
   `sumitgautam.tech`, service URL **`http://caddy:80`**. Cloudflare creates the DNS record.

### The VM's `.env`

```sh
scp infra/stack/.env.example ubuntu@<lan ip>:/srv/riffscribe/stack/.env
ssh ubuntu@<lan ip>
nano /srv/riffscribe/stack/.env      # fill in every value; POSTGRES_PASSWORD: openssl rand -hex 24
chmod 600 /srv/riffscribe/stack/.env
```

### Container images

CI publishes `ghcr.io/sumitga/riffscribe-api` and `-worker` after every green push to `main`;
they are public, so the VM pulls them without logging in. (New GHCR packages can start out
private: *Your profile > Packages >* the package *> Package settings > Change visibility*.)

## 2. Deploy

```sh
make deploy ENV=staging             # the latest green commit on main
make deploy ENV=staging TAG=<sha>   # a specific commit (or a rollback)
```

It checks the VM's `.env`, copies the stack files and the public pages (`infra/site`: Caddy
serves `/terms`, `/privacy` and `/delete-account`, which the app and Google Play link to),
pulls that commit's images, runs migrations, restarts the services (waiting for health
checks), installs the backup jobs (nightly backup, monthly restore check), and finally checks `https://<STAGING_HOST>/readyz`
through the tunnel.

### Production: releases only

Production answers on two domains, through the same tunnel and the same Caddy:
`riffscribe.sumitgautam.tech` (what the app, both store listings, Clerk and RevenueCat use) and
`riffscribeapp.com` (bought 19 Dec 2026, live since then for new links). Caddy serves every
hostname the same way, so a new domain needs no stack change. It needs, in this order:

1. The domain added to the `Riffscribe admin (prod)` Access application with path `admin`
   (`docs/admin.md`). Do this **first**, so `/admin` is never reachable without Access.
2. A route on the `riffscribe-prod` tunnel (Networking > Tunnels > riffscribe-prod > Add route >
   Published application) with the same service as the existing route.
3. Check from outside: `/readyz` 200, `/metrics` 404, `/admin` and `/admin/api/config` 302 to
   `*.cloudflareaccess.com`.

Moving the app, the store listings and the RevenueCat webhook to the new domain is stage 2
(with the 1.2.0 store builds); the old domain then stays up for older installs. Clerk's sign-in
domain is stage 3, optional.

Production (ADR-0012) runs GitHub releases, never a bare commit:

1. Merge to `main`; CI publishes that commit's images; `make deploy ENV=staging` and try it.
2. Make a release from that commit: `gh release create v1.2.3 --target <sha> --generate-notes`
   (or GitHub > Releases > Draft a new release). The version matches the app's
   (`apps/mobile/app.json`).
3. `make deploy ENV=prod` deploys the latest release; `make deploy ENV=prod TAG=v1.2.2` deploys
   an older one (a rollback). The VM's `.env` records `RELEASE=` and the commit as `TAG=`.

The terms of use carry a version (`TERMS_VERSION` in `services/api/src/api/account.py`, the
same date as `infra/site/terms.html`). Changing the terms means a new version: every user
accepts again in the app before their next upload.

Useful on the VM (`cd /srv/riffscribe/stack`):

```sh
docker compose ps                     # what's running, and its health
docker compose logs -f api worker     # JSON logs, each line carrying job_id where relevant
docker compose exec api python -c "import urllib.request as u; print(u.urlopen('http://localhost:8000/metrics').read().decode())" | grep queue   # queue depth
```

## 3. The app

### Google sign-in for EAS builds

EAS signs the APK with its own key, and Google and Clerk only let sign-in through for keys they
know. The debug key you use locally is already registered; the EAS key needs the same:

1. `cd apps/mobile && npx eas-cli@latest credentials -p android`, choose the `staging`
   profile, and note the keystore's **SHA-1** and **SHA-256** fingerprints. (The first
   `eas build` creates the keystore if there isn't one yet.)
2. Google Cloud Console > *APIs & Services > Credentials*: create an **Android** OAuth client
   with package `com.sumitga.riffscribe` and the **SHA-1**.
3. Clerk dashboard > *Configure > Native applications* > Android: add the **SHA-256** next to
   the debug one.
4. The Google consent screen is in *Testing* mode: add every staging tester's Google account
   under *Audience > Test users*.

### Build-time values (EAS environment `preview`)

```sh
cd apps/mobile
npx eas-cli@latest env:create --environment preview --visibility plaintext \
  --name EXPO_PUBLIC_API_URL --value https://riffscribe-staging.sumitgautam.tech
npx eas-cli@latest env:create --environment preview --visibility plaintext \
  --name EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY --value <pk_test_... from apps/mobile/.env.local>
```

Then upload `google-services.json` in the dashboard: expo.dev > the project > *Environment
variables* > *Add* > name `GOOGLE_SERVICES_JSON`, type **file**, visibility **secret**,
environment **preview**. Both `EXPO_PUBLIC_*` values end up inside the app; neither is secret.

### Build and install

```sh
npx eas-cli@latest build -p android --profile staging
```

EAS prints a link and a QR code when the build finishes. Open it on the phone and install
(allow installs from the browser once). JavaScript-only changes can then skip the rebuild:

```sh
npx eas-cli@latest update --channel staging --environment preview --message "what changed"
```

Native changes (new native modules, app.json changes) need a new build. The `fingerprint`
runtime version makes sure an update only reaches builds it is compatible with.

## 4. Check it works

The end-to-end check runs the app's flow against staging. It needs real Clerk tokens for two
different test users, valid long enough for the run (session tokens last 60 seconds):

1. Clerk dashboard > *JWT templates* > *New template*, named `e2e`, lifetime 900 seconds.
2. Create two test users in the dashboard (*Users > Create user*). For each, start a session
   and get a token from Clerk's Backend API (creating sessions this way works on development
   instances, which staging uses), with your secret key in your shell only, never in a file
   in this repo:

   ```sh
   export CLERK_SECRET_KEY=sk_test_...        # from the Clerk dashboard; don't save it
   sid=$(curl -s -X POST https://api.clerk.com/v1/sessions \
     -H "Authorization: Bearer $CLERK_SECRET_KEY" -H "Content-Type: application/json" \
     -d '{"user_id": "<user id>"}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
   curl -s -X POST "https://api.clerk.com/v1/sessions/$sid/tokens/e2e" \
     -H "Authorization: Bearer $CLERK_SECRET_KEY" | python3 -c 'import json,sys; print(json.load(sys.stdin)["jwt"])'
   ```

3. Run it:

   ```sh
   make e2e-staging STAGING_URL=https://riffscribe-staging.sumitgautam.tech \
     E2E_TOKEN=<first user's jwt> E2E_OTHER_TOKEN=<second user's jwt>
   ```

The real acceptance test is the phone: sign in, record a take, get the push notification,
open the score, play your recording and the guitar sound, export a PDF.

## Troubleshooting

- **Outbound HTTPS from containers hangs at random** (push notifications failing with "The
  handshake operation timed out", while the VM itself is fine): the Docker network's MTU is
  larger than the VM's. `ip link` on the VM shows the right value (1442 in the lab); set
  `NETWORK_MTU` in `.env` to it, then `docker compose down` and deploy (an existing network
  keeps its MTU).
- **No push notifications at all:** `select count(*) from push_tokens` in Postgres. Zero
  means the phone never registered: Account > notifications shows why. Tokens but no
  notification: the worker logs `could not send push notifications` with the reason.

## 5. Backups and restore

Every night at 03:17 (VM time) `backup.sh` dumps Postgres in custom format to the VM's disk
and, only if that succeeded, uploads it to `r2://riffscribe-staging/backups/<UTC time>.dump`,
then deletes backups older than 14 days (never the newest). Its log is
`/srv/riffscribe/stack/backup.log`. Run it by hand with
`/srv/riffscribe/stack/backup.sh`.

On the 1st of each month at 04:17, `restore_check.sh` proves the newest backup restores
(ADR-0018). It downloads the dump from R2, restores it into a throwaway Postgres container
with no network, and compares every table's row count and the schema version with the live
database. It ends with `OK: <backup> restores` or `FAIL: <reason>`, and its log is
`/srv/riffscribe/stack/restore-check.log`. Run it by hand any time, for example after a
migration:

```sh
/srv/riffscribe/stack/restore_check.sh                       # the newest backup
/srv/riffscribe/stack/restore_check.sh backups/<time>.dump   # a chosen one
```

**Check-ins.** With `BACKUP_PING_URL` and `RESTORE_CHECK_PING_URL` set in the VM's `.env`, each
run calls its URL on success and `<url>/fail` on failure. Use two checks on Healthchecks.io
(free): the backup one with period 1 day and grace 2 hours, the restore one with period 31
days and grace 1 day. You get an email when a run fails, or when it doesn't run at all.

To restore for real (on the VM, `cd /srv/riffscribe/stack`):

```sh
r2() { docker compose run --rm -T --no-deps -v "$PWD/backup_to_r2.py:/backup_to_r2.py:ro" api python /backup_to_r2.py "$@"; }
r2 list                                              # pick a key, newest last
docker compose stop api worker                       # nothing writes during the restore
r2 download backups/<time>.dump > /srv/riffscribe/stack/restore.dump
docker compose exec -T postgres pg_restore -U riffscribe -d riffscribe --clean --if-exists < /srv/riffscribe/stack/restore.dump
docker compose start api worker && rm /srv/riffscribe/stack/restore.dump
```

Restore drills so far (production): 13 Dec 2026, 33 KB dump, restored in 6 s, all 10 tables
matching live.

Audio and scores live in R2, not in the database, so a restore brings back jobs, users and
score versions. The objects they point at are already there.

## Monitoring

UptimeRobot (free plan) checks production from outside the home lab every 5 minutes
(ADR-0012, ADR-0018): a *Keyword* monitor on `https://riffscribe.sumitgautam.tech/readyz`,
alerting when the keyword `ok` is **not** present. `/readyz` answers only when the tunnel,
Caddy, the API, Postgres and Valkey are all up. Matching on the keyword rather than on the
status code also catches Cloudflare's error pages. Alerts go by email and to the UptimeRobot
phone app. To test it, pause the monitor or point a copy at a path that doesn't exist.

Live since 19 Dec 2026: `Riffscribe API (readyz)` (Keyword, as above) and a plain HTTP monitor
on the home page (`https://riffscribe.sumitgautam.tech`), which shows the tunnel and Caddy are up
but not the API. Put the checked path in each monitor's name: the dashboard list shows names, not
URLs. A plain HTTP monitor sends `HEAD`, which `/readyz` answers with 405, so `/readyz` needs the
Keyword type (it sends `GET`).

## 6. Replacing the VM

The lab has no block storage, so Postgres lives on the VM's disk: R2 holds the audio, scores
and nightly database dumps. To rebuild the VM:

1. If the old VM still runs, take a fresh backup first: `ssh ubuntu@<lan ip> /srv/riffscribe/stack/backup.sh`.
2. `terraform apply -replace=openstack_compute_instance_v2.vm` (the floating IP stays the same).
3. Copy `.env` back, `make deploy-staging`, then restore the latest dump (section 5).

Changes since the last dump are lost (TD-29).

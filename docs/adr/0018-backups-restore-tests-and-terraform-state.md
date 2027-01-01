# ADR-0018: Backups that are tested, and Terraform state in R2

- Status: accepted
- Date: 2026-12-13
- Builds on: ADR-0002 (R2), ADR-0004 (OpenStack, Terraform), ADR-0010 (staging), ADR-0012
  (production in the home lab)

## Context

Production runs on one VM in the home lab (ADR-0012), with Postgres on the VM's own disk.
Since ADR-0010 a cron job has dumped Postgres to R2 every night and kept 14 days. Two
questions anyone reviewing this setup will ask had no good answer:

1. **Has a backup ever been restored?** No. A backup that has never been restored is only
   a hope: the dump could be empty or truncated, missing a table, or tied to a schema the
   restore can't create, and nobody would know until the day it was needed. The runbook's
   restore steps had a mistake in them (`cat TAG`; that file doesn't exist on the VM), which
   shows they had never been followed.
2. **Where is the Terraform state?** In a git-ignored file on the owner's Mac (TD-30). If that
   disk failed, Terraform would lose track of the production VM, its network and its floating
   IP. They would keep running, but every later change would mean importing 15 resources by
   hand or rebuilding. Nothing stopped two `terraform apply` runs at once from corrupting it.

Also, on 12 Dec 2026 the lab's mini PC switched off and production was down until the owner
happened to notice. ADR-0012 decided on an external uptime check, but none had been set up.

## Decision

### Database backups: nightly, off site, restore tested every month

- **Backup (unchanged):** at 03:17 UTC `backup.sh` runs `pg_dump --format=custom` on the VM. Only
  if that succeeds does it upload the dump to the environment's R2 bucket
  (`backups/<UTC time>.dump`). It then deletes dumps older than 14 days, but never the newest.
- **Restore test (new):** at 04:17 UTC on the 1st of each month, `restore_check.sh` downloads
  the newest dump **from R2** (the off-site copy, not a file on the VM). It restores the dump
  into a throwaway Postgres 16 container with no network, then compares every table's row
  count and the schema version (`alembic_version`) with the live database. The check fails if
  the restore errors, if the result has no tables, or if a live table is missing from it. The
  live database is only read. The container and the dump are deleted afterwards. Production
  data never leaves the VM, and the log holds only table names and numbers.
- **Alerts on silence:** both scripts can call a check-in URL (Healthchecks.io's free plan):
  `BACKUP_PING_URL` and `RESTORE_CHECK_PING_URL` in the VM's `.env`. They call it after a
  success and call `<url>/fail` after a failure. If a backup fails, or stops running at all
  (cron gone, VM off), the owner gets an email.
- **Uptime:** an external monitor (UptimeRobot, free plan) fetches `https://<host>/readyz`
  every 5 minutes. That endpoint answers only when the tunnel, Caddy, the API, Postgres and
  Valkey are all up. The monitor alerts by email and phone push. This is the check ADR-0012
  asked for. Live since 13 Dec 2026 as a plain HTTP check, and since 19 Dec 2026 as a Keyword
  monitor on `/readyz` (a second monitor watches the home page).

**First drill, 13 Dec 2026, production:** dump `backups/2026-12-13T031702Z.dump` (33 KB).
Download took 3 s, restore 3 s, 6 s in total. All 10 tables matched live row for row (23
users, 18 jobs, 108 stage runs, 19 score versions, 1 subscription), at schema version 0011.

### What we promise: recovery objectives

| | Target | Why that's acceptable now |
|---|---|---|
| **RPO** (data we can lose) | 24 hours of database changes | ~20 users, a few jobs a day. The audio is deleted after processing anyway, and scores are files in R2, not in Postgres. A user would lose at most a day's job records and edits. |
| **RTO**, database only (VM fine) | 15 minutes | The restore takes seconds. The rest is stopping the API and worker, then checking. |
| **RTO**, VM lost | 1-2 hours | `terraform apply`, wait for cloud-init, put `.env` back, `make deploy`, restore. Only the restore (6 s) is measured so far. A full VM rebuild drill would firm this up. |
| **RTO**, home lab lost | 1 day | Same steps on any OpenStack or a rented VM: the stack is docker compose and the data is in R2. |

### What is stored where, and what a loss costs

| Data | Primary copy | Backup | If lost |
|---|---|---|---|
| Users, jobs, score versions, subscriptions | Postgres on the VM | Nightly dump in R2, 14 days, restore tested monthly | Restore: up to 24 h lost |
| Scores, MIDI, MusicXML (artifacts) | R2 | None: R2 is the durable store (Cloudflare stores objects redundantly) | Deleted objects are gone. The app never deletes them except on account deletion. |
| Uploaded audio | R2, minutes only | None, deleted after processing by design (ADR-0009) | Nothing to lose |
| Subscriptions | RevenueCat and the stores | Our table is a copy (TD-47) | Re-synced from RevenueCat |
| Accounts and sign-in | Clerk | Clerk's | Clerk's responsibility |
| Secrets (each VM's `.env`) | The VM | The owner's password manager | Without a copy, every key has to be re-issued (Clerk, RevenueCat, tunnel, R2, PostHog) |
| Terraform state | R2 bucket `riffscribe-tfstate` | Can be rebuilt with `terraform import` (15 resources per environment) | An afternoon of imports. The infrastructure keeps running. |

### Terraform state: remote, locked, in R2

- Both root modules (`infra/terraform/prod`, `infra/terraform/staging`) use Terraform's `s3`
  backend on a dedicated, private R2 bucket, `riffscribe-tfstate`. Each has its own key
  (`prod/terraform.tfstate`, `staging/terraform.tfstate`).
- **Locking:** `use_lockfile = true` (Terraform 1.10+) writes a `.tflock` object with a
  conditional put, so a second run waits or fails instead of corrupting the state.
- **Credentials:** an R2 API token with Object Read & Write on that bucket only. It lives in the
  owner's `~/.aws/credentials` (profile `riffscribe-tfstate`), never in the repo. The bucket's
  endpoint (it contains the Cloudflare account ID) goes in `~/.aws/config`, so the public repo
  shows neither.
- **Migration, 13 Dec 2026:** both states copied with `terraform init -migrate-state`. The
  copies in R2 matched the local files resource for resource, and production's
  `terraform plan` showed no changes. The local files were then deleted.
- **Not in git:** the repo is public. Even private, state is a poor fit for git. Terraform
  writes every value it handles in plain text (today: addresses, IDs and security rules; one
  future database or token resource would put a secret into git history for good). Git can't
  lock, and a merge conflict in a state file has no safe resolution.
- **Why R2:** it's already the object store (ADR-0002), the bill is zero (a few KB and a
  handful of requests a month, inside the free tier), it's encrypted at rest, and it's
  reachable from any machine with the token, so losing the Mac loses nothing.

## Alternatives considered

- **Commit the state to git:** rejected for the reasons above.
- **Terraform Cloud / HCP:** free for small teams and has locking and history. But it's
  another account and vendor holding infrastructure details, and its free tier has changed
  more than once. Revisit if a team grows around this.
- **OpenTofu with client-side state encryption, committed to git:** would fix the secrecy
  problem, but not locking or merge conflicts, and it means switching tools.
- **A bucket on AWS S3:** native versioning and conditional writes, but a second cloud account
  and bill for 50 KB of data.
- **Managed Postgres with point-in-time recovery** (RPO of minutes): the right answer once
  there are paying customers in numbers (TD-32's trigger). Today it would cost more than the
  rest of the stack combined.
- **WAL archiving (pgBackRest or WAL-G to R2)** for an RPO of minutes on the VM: real
  operational work (archive monitoring, restore drills on base backup plus WAL). Not worth it
  at a few jobs a day. Revisit with the managed-database decision.

## Consequences

- A backup is now known to restore, every month, and a broken or missing backup alerts
  instead of waiting to be discovered. The numbers above can be quoted.
- Losing the owner's Mac no longer affects infrastructure management. Concurrent Terraform
  runs are locked.
- Running Terraform now needs the R2 token on the machine (one-time setup, `docs/staging.md`).
- Remaining risks, written down and accepted:
  - **Backups share a bucket and credentials with the app.** A leaked app token could delete
    them. The next step is an R2 bucket lock rule on `backups/` (retention shorter than the
    14-day prune), or a separate backup bucket with its own token.
  - **R2 is the only off-site copy**, in the same Cloudflare account as everything else. A
    second copy elsewhere (a monthly dump to another provider) is cheap if that ever matters.
  - **State history:** R2 has no object versioning that we rely on. A bad state write is
    repaired from `terraform state pull` copies or by import. The state is small enough that
    this is an hour's work, not a disaster.
  - **RPO of a day** stays until TD-32's trigger (paying customers) moves production off the
    home lab.

# Analytics events

Product analytics go to PostHog Cloud (EU) as described in ADR-0017. This file is the list of
every event and property we send. Code may only send what is listed here: add an event here
first, in the same PR as the code, and check that the privacy policy and the store privacy
labels still describe it.

## Rules

- Event names are `snake_case` verbs in the past tense (`job_submitted`), except PostHog's own
  (`$screen`, `Application Opened`).
- Users are identified by their Clerk user id (`distinct_id`). Before sign-in the library uses
  an anonymous id and merges it on `identify`.
- Never sent: email, name, song or take titles, file names, audio, score content, push tokens,
  IP addresses (discarded by the project setting), store receipts.
- Durations are seconds (`_s`) or milliseconds (`_ms`) as named; sizes are bytes.
- The app sends nothing until the user answers "Share usage data" with a yes (asked once, on
  the Library); a no, then or later in Account, also stops the server's events for that user.
- Only production sends: no key is set in development builds, staging or local runs.

## Every event

These properties come with every app event (set by the library or at start-up): `platform`
(`ios`, `android`), app version and build, over-the-air update id, OS version, device model,
`plan` (`free`, `pro`, `unlimited`).

## Screens

| Event | Properties | Sent by |
|---|---|---|
| `$screen` | `$screen_name`: route pattern (`/welcome`, `/sign-in`, `/(tabs)`, `/(tabs)/account`, `/new`, `/jobs/[id]`, `/pro`, `/acknowledgements`) | app |
| `Application Installed`, `Application Updated`, `Application Opened`, `Application Backgrounded` | the library's own | app |

## Onboarding

| Event | Properties | Sent by |
|---|---|---|
| `signed_in` | `method` (`email`, `google`, `apple`), `new_user` (bool) | app |
| `signed_out` | | app |
| `terms_accepted` | `terms_version` | app |
| `notification_permission` | `status` (`granted`, `denied`), `asked_from` (screen) | app |

## Making a transcription

| Event | Properties | Sent by |
|---|---|---|
| `recording_started` | `instrument` | app |
| `recording_finished` | `instrument`, `duration_s` | app |
| `file_picked` | `instrument`, `format` (file extension), `duration_s`, `size_bytes` | app |
| `upload_failed` | `reason` (`network`, `too_large`, `server`, `other`) | app |
| `job_submitted` | `instrument`, `duration_s`, `plan` | app |
| `quota_reached` | `plan`, `limit` (`monthly`, `duration`, `size`) | app |
| `progress_left` | `stage` (the stage running when the user left the progress screen) | app |
| `transcription_completed` | `instrument`, `total_s` (submitted to finished), `queued_s` (submitted to first stage started), one `<stage>_s` per stage, `cached` (bool), `pipeline_version` | server (worker) |
| `transcription_failed` | `instrument`, `stage`, `error_code` | server (worker) |

## Using a score

| Event | Properties | Sent by |
|---|---|---|
| `score_viewed` | `instrument`, `load_ms` (score screen opened to Play ready), `version` | app |
| `score_view_failed` | `error` (error class, no message text) | app |
| `sample_viewed` | `from` (`library`, `new_take`): the built-in sample score opened | app |
| `playback_started` | `source` (`recording`, `synth`) | app |
| `edit_started` | | app |
| `edit_saved` | `changes` (count) | app |
| `version_restored` | | app |
| `exported` | `format` (`pdf`, `guitar_pro`, `musicxml`, `midi`) | app |
| `push_opened` | `kind` (`job_finished`) | app |

## Pro

| Event | Properties | Sent by |
|---|---|---|
| `paywall_viewed` | `from` (`quota`, `account`, `new_take`, `other`) | app |
| `purchase_started` | `product` (`monthly`, `yearly`) | app |
| `purchase_completed` | `product` | app |
| `purchase_cancelled` | `product` | app |
| `purchase_failed` | `product`, `error` (RevenueCat error code) | app |
| `restore_tapped` | `found` (bool) | app |
| `redeem_code_opened` | | app ("Have a code?" on the Pro screen) |
| `subscription_started`, `subscription_renewed`, `subscription_cancelled`, `subscription_expired`, `subscription_refunded` | `store` (`app_store`, `play_store`, `promotional`), `product` (`monthly`, `yearly`, `other`), `environment` (always `production`: sandbox purchases are not sent) | server (billing webhook) |

## Account

| Event | Properties | Sent by |
|---|---|---|
| `analytics_opted_out` | | app (sent once, before sending stops) |

## Dashboards in PostHog

1. **Activation**: `signed_in` (new) to `terms_accepted` to `$screen` `/new` to `job_submitted`
   to `transcription_completed` to `score_viewed` to `playback_started` or `exported`.
2. **Retention**: weekly, by first `job_submitted`; share of users with a second
   `job_submitted`.
3. **Screens and features**: `$screen` by name; feature events per weekly active user.
4. **Performance**: `transcription_completed.total_s` and `score_viewed.load_ms` (median and
   95th percentile), `transcription_failed` and `score_view_failed` counts.
5. **Revenue**: `paywall_viewed` to `purchase_started` to `purchase_completed`, by `from`.
6. **Survey**: shown after a user leaves `/new` without `job_submitted`: "What were you hoping
   to do?"

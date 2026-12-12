# ADR-0017: Product analytics with PostHog

- Status: accepted (plan, 2026-12-10); built in steps (below)
- Date: 2026-12-10

## Context

`make stats` shows who signed up and how many transcriptions they made, but nothing about what
happens on the phone. In December 2026 it showed 27 accounts, 20 of which reached the upload
screen and 9 of which made a transcription, and almost nobody came back. We could not tell why
people stopped, which screens and features they used, or where the app is slow.

Requirements from the operator: track screens and features, see where users drop off, and see
where the app should perform better. The app is personal-use only (ADR-0009), there are no ads,
and the product is small enough that the cheapest, simplest option that works is preferred.

## Decision

**PostHog Cloud, EU region, Free plan.** Funnels, retention, paths, in-app surveys and error
tracking without building any of it. The React Native library (`posthog-react-native`, MIT) is
plain JavaScript; its native helpers are optional, so the app part ships as an over-the-air
update with the modules the app already has (`expo-file-system`, `expo-device`,
`expo-constants`, `react-native-svg`, `react-native-safe-area-context`).

Considered and rejected:

- **Self-hosted PostHog**: needs ClickHouse and Kafka, about 16 GB of RAM; the home lab has no
  room for it.
- **Firebase Analytics**: weaker funnels and retention, and the data feeds Google.
- **Mixpanel, Amplitude**: closed source, smaller free tiers, nothing PostHog lacks here.
- **Our own events table in Postgres**: every chart, funnel and retention view would have to
  be built by hand.

### What is collected

- **One typed list of events** (`docs/analytics.md`, mirrored in the app's
  `src/analytics/events.ts` and the platform package). Code can only send listed events with
  listed properties.
- **Screens by route pattern** (`/jobs/[id]`, never a real id), plus the library's app
  lifecycle events (installed, updated, opened, backgrounded).
- **Signed-in users are identified by their Clerk user id**, so retention and funnels work per
  person across the app and the server. Never an email, name, song title, file name, audio or
  score content.
- **Server events** for what the server knows best: transcription completed or failed (with
  stage timings) and the subscription lifecycle (from the RevenueCat webhook). Sent from
  `tabscribe_platform` with a small HTTP client to PostHog's capture endpoint, with a short
  timeout and errors logged and ignored: analytics never delays or fails a job or a webhook.

### Privacy

- PostHog's "Discard client IP data" is on; session replay is off.
- **The app asks first** (decided 2026-12-12): "Help improve Riffscribe?", once, on the
  Library after the welcome guide, with "Share usage data" and "No thanks". Before a yes the
  app has no PostHog client, so nothing is stored on the phone or sent. In the EU and UK an
  analytics identifier on the phone needs consent; asking everyone is simpler and more honest
  than guessing the country. The answer is saved on the phone and on the server
  (`users.analytics_opt_out`), and can be changed in Account ("Share usage data"). A no also
  stops the server's events for that user. The server's events need no phone storage, so
  until someone says no they are covered by the privacy policy.
- **Deleting an account deletes the person and their events in PostHog** (its bulk delete
  API, with a personal API key kept in the server's `.env`). PostHog removes events in the
  background, within a few days; a failure returns 502 so the app retries, as for Clerk.
- Development builds, staging and local runs have no key and send nothing.
- No advertising, no sharing with data brokers, no tracking across other companies' apps, so
  Apple's App Tracking Transparency prompt does not apply.
- The privacy policy gets a usage-data section with PostHog as a processor. App Store privacy
  label: Usage Data (Product Interaction) and Diagnostics, linked to the user, not used for
  tracking. Google Play Data safety: App interactions and Diagnostics, collected, not shared.

### Configuration

- App: `EXPO_PUBLIC_POSTHOG_KEY` (the public project token, write-only by design) and
  `EXPO_PUBLIC_POSTHOG_HOST` (`https://eu.i.posthog.com`), set in EAS for production only.
- Server: `POSTHOG_API_KEY` and `POSTHOG_HOST`; unset means analytics is off.

### Steps

1. This ADR, the event list (`docs/analytics.md`) and TD-52.
2. Server: the sender, the opt-out column (migration), events from the worker and the billing
   webhook. A server release.
3. App: the library, identify and reset on sign-in and sign-out, screen tracking, the events,
   the consent prompt and the Account switch. An over-the-air update for both platforms
   (TD-43), after step 4.
4. Legal: privacy policy, App Store privacy label, Play Data safety.
5. PostHog: dashboards (activation funnel, retention, screens and features, performance,
   revenue funnel) and a survey for people who leave the upload screen without uploading.

## Consequences

- We can see screens, features, drop-off, retention and app-side timings per person, and ask
  users why they leave.
- A third party (PostHog, EU) processes usage data; the privacy policy and store labels must
  stay in step with the event list. Adding an event means updating `docs/analytics.md` first.
- The Free plan keeps data for a year and has one project; moving to pay-as-you-go (with
  billing limits) is the path if either becomes a problem (TD-52).

import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import PostHog from 'posthog-react-native';

import { savedChoice, saveChoice, type Choice } from './consent';
import type { AppEvent, AppEvents } from './events';

export { productOf } from './events';
export type { AppEvent, AppEvents } from './events';

/**
 * Product analytics with PostHog (ADR-0017, docs/analytics.md).
 *
 * Nothing is collected until the user says yes to "Share usage data": before that there is no
 * client at all, so nothing is stored on the phone or sent. Production builds have the key
 * (EAS environment); development builds and tests don't, and send nothing either way.
 */
// Read as literal `process.env.EXPO_PUBLIC_*` so Expo inlines them at build time.
const key = (): string | null => process.env.EXPO_PUBLIC_POSTHOG_KEY?.trim() || null;
const host = (): string =>
  process.env.EXPO_PUBLIC_POSTHOG_HOST?.trim() || 'https://eu.i.posthog.com';

let client: PostHog | null = null;
let userId: string | null = null;

/** Whether this build can send analytics at all (a key is set). */
export function analyticsAvailable(): boolean {
  return key() !== null;
}

/** The answer saved on this phone, or null if the user hasn't been asked yet. */
export function usageDataChoice(): Choice | null {
  return savedChoice();
}

function start(): PostHog | null {
  const apiKey = key();
  if (client || !apiKey || savedChoice() !== 'granted') {
    return client;
  }
  client = new PostHog(apiKey, {
    host: host(),
    persistence: 'file',
    captureAppLifecycleEvents: true,
    enableSessionReplay: false,
    disableSurveys: true, // surveys come later (ADR-0017 step 5)
    personProfiles: 'identified_only',
    customAppProperties: (properties) => ({
      ...properties,
      $app_version: Constants.expoConfig?.version ?? properties.$app_version,
    }),
  });
  void client.register({ ota_update_id: Updates.updateId ?? 'embedded' });
  if (userId) {
    client.identify(userId);
  }
  return client;
}

/** Start sending if the user already said yes on this phone (app start). */
export function startAnalytics(): void {
  start();
}

/** The signed-in user (their Clerk id, never an email or name), or null when signed out. */
export function setAnalyticsUser(id: string | null, plan?: string): void {
  if (id === userId) {
    if (plan) {
      void client?.register({ plan });
    }
    return;
  }
  const previous = userId;
  userId = id;
  if (!client) {
    return;
  }
  if (id) {
    client.identify(id);
    if (plan) {
      void client.register({ plan });
    }
  } else if (previous) {
    client.reset(); // signed out: the next person on this phone starts fresh
  }
}

/** Record the user's answer; a yes starts sending, a no stops and forgets this phone's id. */
export async function setUsageDataChoice(choice: Choice): Promise<void> {
  if (choice === 'denied' && client) {
    client.capture('analytics_opted_out', {});
    await client.flush().catch(() => undefined);
    await client.optOut();
    client.reset();
    await client.shutdown().catch(() => undefined);
    client = null;
  }
  saveChoice(choice);
  if (choice === 'granted') {
    start();
  }
}

export function track<E extends AppEvent>(event: E, properties: AppEvents[E]): void {
  client?.capture(event, properties);
}

/** A screen view, by route pattern (`/jobs/[id]`), never with a real id in it. */
export function trackScreen(route: string): void {
  void client?.screen(route);
}

/** Send what's queued now (before deleting the account, for example). */
export async function flushAnalytics(): Promise<void> {
  await client?.flush().catch(() => undefined);
}

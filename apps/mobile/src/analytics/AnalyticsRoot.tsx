import { useUser } from '@clerk/expo';
import { useQuery } from '@tanstack/react-query';
import { usePathname, useSegments } from 'expo-router';
import { useEffect, useRef, useState } from 'react';

import type { Api } from '@/api/client';
import { useApi } from '@/api/provider';
import { hasSeenWelcome } from '@/welcome/seen';

import { ConsentSheet } from './ConsentSheet';
import {
  analyticsAvailable,
  setAnalyticsUser,
  setUsageDataChoice,
  startAnalytics,
  track,
  trackScreen,
  usageDataChoice,
} from './index';

/** Save an answer on this phone and on the server (which stops its own events on a no). */
export async function chooseUsageData(api: Api, share: boolean): Promise<void> {
  await setUsageDataChoice(share ? 'granted' : 'denied');
  await api
    .setUsageData(share)
    .catch((error: unknown) => console.warn("couldn't save the usage data choice", error));
}

/**
 * Starts analytics if the user already said yes, keeps the signed-in user and screen up to
 * date, and asks once, on the Library after the welcome guide (ADR-0017).
 */
export function AnalyticsRoot({ userId }: { userId: string | null }) {
  const api = useApi();
  const { user } = useUser();
  const segments = useSegments();
  const pathname = usePathname();
  const [choice, setChoice] = useState(usageDataChoice);
  const me = useQuery({ queryKey: ['me'], queryFn: api.me, enabled: !!userId });
  const plan = me.data?.plan;

  useEffect(() => startAnalytics(), []);

  // undefined until the first render: a session restored at launch is not a sign-in.
  const previousUser = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    setAnalyticsUser(userId, plan);
    if (previousUser.current === null && userId) {
      const provider = user?.externalAccounts[0]?.provider ?? '';
      const created = user?.createdAt?.getTime() ?? 0;
      track('signed_in', {
        method: provider.includes('google')
          ? 'google'
          : provider.includes('apple')
            ? 'apple'
            : user
              ? 'email'
              : 'other',
        new_user: Date.now() - created < 10 * 60 * 1000,
      });
    } else if (previousUser.current && !userId) {
      track('signed_out', {});
    }
    previousUser.current = userId;
  }, [userId, plan, user]);

  const route = `/${segments.join('/')}`;
  useEffect(() => trackScreen(route), [route]);

  const ask =
    analyticsAvailable() && !!userId && choice === null && pathname === '/' && hasSeenWelcome();
  if (!ask) {
    return null;
  }
  return (
    <ConsentSheet
      onAnswer={(share) => {
        setChoice(share ? 'granted' : 'denied');
        void chooseUsageData(api, share);
      }}
    />
  );
}

import { useQueryClient } from '@tanstack/react-query';
import { router, usePathname } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { useEffect, useRef } from 'react';

import { track } from '@/analytics';

import { jobIdOf } from './index';

// Notifications that arrive while the app is open still show as a banner.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

// Responses already acted on. A tap reaches us twice: through the listener, and again as the
// "last response" (which also re-runs the effect). Opening it twice stacked two job screens,
// which then raced to lay out the score viewer (the "alphaTab.txt already exists" error).
const handled = new Set<string>();

function responseKey(response: Notifications.NotificationResponse): string {
  return `${response.notification.request.identifier}:${response.notification.date}`;
}

/**
 * While signed in: tapping a "score ready" notification opens that job (also when it launched
 * the app) once, or refreshes it if it's already on screen; any job notification refreshes the
 * Library and that job.
 */
export function usePushResponses() {
  const queryClient = useQueryClient();
  const launchedBy = Notifications.useLastNotificationResponse();
  const pathname = usePathname();
  const current = useRef(pathname);
  useEffect(() => {
    current.current = pathname;
  }, [pathname]);

  useEffect(() => {
    const open = (response: Notifications.NotificationResponse | null | undefined) => {
      const jobId = jobIdOf(response);
      if (!response || !jobId || handled.has(responseKey(response))) {
        return;
      }
      handled.add(responseKey(response));
      track('push_opened', { kind: 'job_finished' });
      if (current.current === `/jobs/${jobId}`) {
        void queryClient.invalidateQueries({ queryKey: ['job', jobId] });
        return;
      }
      router.push({ pathname: '/jobs/[id]', params: { id: jobId } });
    };
    open(launchedBy);

    const tapped = Notifications.addNotificationResponseReceivedListener(open);
    const received = Notifications.addNotificationReceivedListener(() => {
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['job'] });
    });
    return () => {
      tapped.remove();
      received.remove();
    };
  }, [launchedBy, queryClient]);
}

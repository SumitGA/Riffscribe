import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react-native';
import { router, usePathname } from 'expo-router';
import * as Notifications from 'expo-notifications';
import type { ReactNode } from 'react';

import { usePushResponses } from '@/push/usePushResponses';

// Tapping "score ready" opens the job once (the demo bug: a tap reached the app twice and
// stacked two job screens, which raced to lay out the score viewer).

let mockTapped: ((response: Notifications.NotificationResponse) => void) | undefined;
let mockLast: Notifications.NotificationResponse | null = null;
jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  useLastNotificationResponse: () => mockLast,
  addNotificationResponseReceivedListener: (
    listener: (response: Notifications.NotificationResponse) => void,
  ) => {
    mockTapped = listener;
    return { remove: jest.fn() };
  },
  addNotificationReceivedListener: () => ({ remove: jest.fn() }),
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, usePathname: jest.fn() }));

let n = 0;
function tap(jobId: string): Notifications.NotificationResponse {
  n += 1;
  return {
    notification: {
      date: 1_000 + n,
      request: { identifier: `notification-${n}`, content: { data: { jobId } } },
    },
  } as unknown as Notifications.NotificationResponse;
}

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockLast = null;
  jest.mocked(usePathname).mockReturnValue('/');
});

describe('usePushResponses', () => {
  it('opens the job once, though the tap arrives twice', async () => {
    const hook = await renderHook(() => usePushResponses(), { wrapper });
    const response = tap('job-1');
    mockTapped?.(response);
    mockLast = response; // the same tap, now also the "last response"
    await hook.rerender({});
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith({ pathname: '/jobs/[id]', params: { id: 'job-1' } });
  });

  it("doesn't open a second copy of the job on screen", async () => {
    jest.mocked(usePathname).mockReturnValue('/jobs/job-2');
    await renderHook(() => usePushResponses(), { wrapper });
    mockTapped?.(tap('job-2'));
    expect(router.push).not.toHaveBeenCalled();
  });

  it('opens the job that launched the app', async () => {
    mockLast = tap('job-3');
    await renderHook(() => usePushResponses(), { wrapper });
    expect(router.push).toHaveBeenCalledWith({ pathname: '/jobs/[id]', params: { id: 'job-3' } });
  });
});

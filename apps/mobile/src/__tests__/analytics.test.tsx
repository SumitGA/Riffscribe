import { useUser } from '@clerk/expo';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { usePathname, useSegments } from 'expo-router';
import PostHog from 'posthog-react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import * as analytics from '@/analytics';
import { AnalyticsRoot } from '@/analytics/AnalyticsRoot';
import { useApi } from '@/api/provider';

// Product analytics (ADR-0017): nothing before a yes, the prompt shows once, and the answer
// reaches the server.

const mockClient = {
  capture: jest.fn(),
  screen: jest.fn(async () => {}),
  identify: jest.fn(),
  register: jest.fn(async () => {}),
  reset: jest.fn(),
  flush: jest.fn(async () => {}),
  optOut: jest.fn(async () => {}),
  shutdown: jest.fn(async () => {}),
};
jest.mock('posthog-react-native', () => jest.fn(() => mockClient));
jest.mock('expo-updates', () => ({ updateId: 'update-1' }));
let mockChoice: string | null = null;
jest.mock('@/analytics/consent', () => ({
  savedChoice: () => mockChoice,
  saveChoice: (choice: string) => {
    mockChoice = choice;
  },
}));
jest.mock('@/welcome/seen', () => ({ hasSeenWelcome: () => true }));
jest.mock('@clerk/expo', () => ({ useUser: jest.fn() }));
jest.mock('@/api/provider', () => ({ useApi: jest.fn() }));
jest.mock('expo-router', () => ({ usePathname: jest.fn(), useSegments: jest.fn() }));

const setUsageData = jest.fn(async () => {});

function withKey(value: string | undefined): void {
  if (value === undefined) {
    delete process.env.EXPO_PUBLIC_POSTHOG_KEY;
  } else {
    process.env.EXPO_PUBLIC_POSTHOG_KEY = value;
  }
}

beforeEach(async () => {
  // Leave no client or user behind from the previous test.
  withKey('phc_test');
  await analytics.setUsageDataChoice('denied');
  analytics.setAnalyticsUser(null);
  jest.clearAllMocks();
  mockChoice = null;
  jest.mocked(useUser).mockReturnValue({ user: null } as unknown as ReturnType<typeof useUser>);
  jest.mocked(useApi).mockReturnValue({
    me: async () => ({ plan: 'free' }),
    setUsageData,
  } as unknown as ReturnType<typeof useApi>);
  jest.mocked(usePathname).mockReturnValue('/');
  jest.mocked(useSegments).mockReturnValue(['(tabs)'] as never);
});

afterAll(() => withKey(undefined));

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};
function renderRoot(userId: string | null) {
  return render(
    <QueryClientProvider
      client={
        // gcTime Infinity: no cache-cleanup timer left running after the test.
        new QueryClient({
          defaultOptions: {
            queries: { retry: false, gcTime: Infinity },
            mutations: { gcTime: Infinity },
          },
        })
      }
    >
      <SafeAreaProvider initialMetrics={metrics}>
        <AnalyticsRoot userId={userId} />
      </SafeAreaProvider>
    </QueryClientProvider>,
  );
}

describe('analytics', () => {
  it('sends nothing and stores nothing before the user says yes', () => {
    analytics.startAnalytics();
    analytics.track('edit_started', {});
    analytics.trackScreen('/(tabs)');
    expect(PostHog).not.toHaveBeenCalled();
    expect(mockClient.capture).not.toHaveBeenCalled();
  });

  it('starts after a yes, to the EU host, without session replay', async () => {
    analytics.setAnalyticsUser('user_1', 'free');
    await analytics.setUsageDataChoice('granted');
    expect(PostHog).toHaveBeenCalledWith(
      'phc_test',
      expect.objectContaining({ host: 'https://eu.i.posthog.com', enableSessionReplay: false }),
    );
    expect(mockClient.identify).toHaveBeenCalledWith('user_1');
    analytics.track('exported', { format: 'pdf' });
    expect(mockClient.capture).toHaveBeenCalledWith('exported', { format: 'pdf' });
  });

  it('stops and forgets this phone on a no', async () => {
    await analytics.setUsageDataChoice('granted');
    await analytics.setUsageDataChoice('denied');
    expect(mockClient.capture).toHaveBeenCalledWith('analytics_opted_out', {});
    expect(mockClient.optOut).toHaveBeenCalled();
    expect(mockClient.reset).toHaveBeenCalled();
    mockClient.capture.mockClear();
    analytics.track('edit_started', {});
    expect(mockClient.capture).not.toHaveBeenCalled();
    expect(mockChoice).toBe('denied');
  });

  it('a build without a key never starts, even after a yes', async () => {
    withKey(undefined);
    expect(analytics.analyticsAvailable()).toBe(false);
    await analytics.setUsageDataChoice('granted');
    expect(PostHog).not.toHaveBeenCalled();
  });

  it('asks once on the Library and saves the answer on the server', async () => {
    await renderRoot('user_1');
    expect(screen.getByText('Help improve Riffscribe?')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'No thanks' }));
    expect(mockChoice).toBe('denied');
    expect(setUsageData).toHaveBeenCalledWith(false);
    expect(screen.queryByText('Help improve Riffscribe?')).toBeNull();
    expect(PostHog).not.toHaveBeenCalled();
  });

  it('a yes starts sending', async () => {
    await renderRoot('user_1');
    await fireEvent.press(screen.getByRole('button', { name: 'Share usage data' }));
    expect(setUsageData).toHaveBeenCalledWith(true);
    expect(PostHog).toHaveBeenCalled();
    expect(mockClient.identify).toHaveBeenCalledWith('user_1');
  });

  it("doesn't ask when signed out, away from the Library, or already answered", async () => {
    await renderRoot(null);
    expect(screen.queryByText('Help improve Riffscribe?')).toBeNull();

    jest.mocked(usePathname).mockReturnValue('/new');
    await renderRoot('user_1');
    expect(screen.queryByText('Help improve Riffscribe?')).toBeNull();

    jest.mocked(usePathname).mockReturnValue('/');
    mockChoice = 'granted';
    await renderRoot('user_1');
    expect(screen.queryByText('Help improve Riffscribe?')).toBeNull();
  });

  it('screens are recorded by route pattern', async () => {
    mockChoice = 'granted';
    jest.mocked(useSegments).mockReturnValue(['jobs', '[id]'] as never);
    await renderRoot('user_1');
    expect(mockClient.screen).toHaveBeenCalledWith('/jobs/[id]');
  });
});

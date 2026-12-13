import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Asset } from 'expo-asset';
import { router } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import Sample from '@/app/sample';
import { SAMPLE_BAR_STARTS_MS, SAMPLE_MUSICXML } from '@/sample/score';
import { ScoreView } from '@/score/ScoreView';

// The built-in sample: a bundled recording and its transcription, no server involved.

jest.mock('expo-asset', () => ({ Asset: { loadAsync: jest.fn() } }));
jest.mock('../../assets/sample/bossa-nova.m4a', () => 1);
jest.mock('expo-router', () => ({ router: { replace: jest.fn() } }));
jest.mock('@/score/ScoreView', () => ({ ScoreView: jest.fn(() => null) }));

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(Asset.loadAsync)
    .mockResolvedValue([{ localUri: 'file:///bundle/bossa-nova.m4a' }] as never);
});

describe('Sample', () => {
  it('shows the bundled score with its recording, credited', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    await render(
      <QueryClientProvider client={client}>
        <SafeAreaProvider initialMetrics={metrics}>
          <Sample />
        </SafeAreaProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/GuitarSet .* CC BY 4\.0/)).toBeTruthy();
    // The credit shows at once; the score only after the bundled recording has loaded.
    await waitFor(() =>
      expect(jest.mocked(ScoreView).mock.lastCall?.[0]).toMatchObject({
        musicXml: SAMPLE_MUSICXML,
        hasTab: true,
        take: { uri: 'file:///bundle/bossa-nova.m4a', barStartsMs: SAMPLE_BAR_STARTS_MS },
      }),
    );

    await fireEvent.press(screen.getByRole('button', { name: 'Make your own' }));
    expect(router.replace).toHaveBeenCalledWith('/new');
  });

  it('is a real guitar transcription with tab', () => {
    expect(SAMPLE_MUSICXML).toContain('<score-partwise');
    expect(SAMPLE_MUSICXML).toContain('TAB');
    expect(SAMPLE_BAR_STARTS_MS.length).toBeGreaterThan(5);
  });
});

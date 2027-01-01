import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Api } from '@/api/client';
import { useApi } from '@/api/provider';
import NewTake from '@/app/new';
import type { AudioClip } from '@/audio/clip';
import { levelFromDecibels, resample } from '@/audio/LevelBars';
import { pickAudioFile } from '@/audio/pickAudioFile';
import { startTranscription } from '@/jobs/transcribe';

const take: AudioClip = {
  uri: 'file:///cache/take.m4a',
  name: 'Recording.m4a',
  contentType: 'audio/mp4',
  sizeBytes: 71376,
  durationMs: 5200,
  waveform: [0.2, 0.6, 0.9, 0.4],
};

jest.mock('@/api/provider', () => ({ useApi: jest.fn() }));
let termsAccepted = true;
const acceptTerms = jest.fn(async () => {});
jest.mock('@/push', () => ({ askForPushOnce: jest.fn(async () => {}) }));
jest.mock('expo-router', () => ({ router: { replace: jest.fn(), push: jest.fn() } }));
let mockCanBuy = false;
jest.mock('@/billing', () => ({
  ...jest.requireActual<object>('@/billing'),
  billingAvailable: () => mockCanBuy,
}));
let usedThisMonth = 3;
let mockLongTake = false;
const mockTake = () => (mockLongTake ? { ...take, durationMs: 6 * 60 * 1000 } : take);
let mockPlayerSeconds = 5.2; // what the player measures once the clip is loaded
jest.mock('expo-audio', () => ({
  useAudioPlayer: () => ({ play: jest.fn(), pause: jest.fn(), seekTo: jest.fn() }),
  useAudioPlayerStatus: () => ({
    isLoaded: true,
    playing: false,
    currentTime: 0,
    duration: mockPlayerSeconds,
    didJustFinish: false,
  }),
}));
jest.mock('@/audio/pickAudioFile', () => ({ pickAudioFile: jest.fn() }));
// The recorder needs the microphone; here it hands over a finished take when pressed.
jest.mock('@/audio/Recorder', () => {
  const { Pressable, Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    Recorder: ({
      onRecorded,
      onImport,
    }: {
      onRecorded: (clip: AudioClip) => void;
      onImport: () => void;
    }) => (
      <>
        <Pressable accessibilityRole="button" onPress={() => onRecorded(mockTake())}>
          <Text>Finish recording</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={onImport}>
          <Text>Import a file</Text>
        </Pressable>
      </>
    ),
  };
});
// A picked file comes without a length (pickAudioFile.ts); only the player can tell.
const picked: AudioClip = {
  uri: 'file:///cache/song.m4a',
  name: 'song.m4a',
  contentType: 'audio/mp4',
  sizeBytes: 9_600_000,
};
jest.mock('@/jobs/transcribe', () => ({ startTranscription: jest.fn(), uploadFile: jest.fn() }));

beforeEach(() => {
  jest.clearAllMocks();
  termsAccepted = true;
  mockCanBuy = false;
  usedThisMonth = 3;
  mockLongTake = false;
  mockPlayerSeconds = 5.2;
  jest.mocked(useApi).mockReturnValue({
    me: async () => ({
      user_id: 'u',
      plan: 'free',
      plan_source: 'default',
      limits: { jobs_per_month: 10, max_clip_s: 300, max_upload_bytes: 67108864, priority: false },
      jobs_this_month: usedThisMonth,
      jobs_per_month: 10,
      terms_version: '2026-10-11',
      terms_accepted: termsAccepted,
    }),
    acceptTerms,
  } as unknown as Api);
  jest.mocked(startTranscription).mockResolvedValue({ id: 'job-1' } as never);
});

async function renderNewTake() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { gcTime: Infinity },
    },
  });
  const metrics = {
    frame: { x: 0, y: 0, width: 390, height: 844 },
    insets: { top: 0, left: 0, right: 0, bottom: 0 },
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <SafeAreaProvider initialMetrics={metrics}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </SafeAreaProvider>
  );
  await render(<NewTake />, { wrapper });
}

describe('NewTake', () => {
  it('sends the take with its name, instrument, tuning and capo', async () => {
    await renderNewTake();
    await fireEvent.press(screen.getByText('Standard tuning'));
    await fireEvent.press(screen.getByRole('radio', { name: /Drop D tuning/ }));
    await fireEvent.press(screen.getByText('No capo'));
    await fireEvent.press(screen.getByRole('radio', { name: 'Capo on fret 2' }));
    await fireEvent.press(screen.getByText('Finish recording'));

    expect(await screen.findByText(/7 remaining transcriptions/)).toBeTruthy();
    await fireEvent.changeText(screen.getByPlaceholderText('Guitar take'), '  Blues riff in A ');
    await fireEvent.press(screen.getByText('Transcribe'));

    expect(startTranscription).toHaveBeenCalledWith(
      expect.anything(),
      take,
      { instrument: 'guitar', tuning: 'drop_d', capo: 2, name: 'Blues riff in A' },
      expect.any(Function),
      expect.any(Function),
    );
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith({
        pathname: '/jobs/[id]',
        params: { id: 'job-1' },
      }),
    );
  });

  it('sends piano takes without guitar settings', async () => {
    await renderNewTake();
    await fireEvent.press(screen.getByRole('radio', { name: 'Piano' }));
    expect(screen.queryByText('Standard tuning')).toBeNull();
    await fireEvent.press(screen.getByText('Finish recording'));
    await screen.findByText(/remaining transcriptions/); // settled
    await fireEvent.press(screen.getByText('Transcribe'));

    expect(startTranscription).toHaveBeenCalledWith(
      expect.anything(),
      take,
      { instrument: 'piano', tuning: undefined, capo: undefined, name: undefined },
      expect.any(Function),
      expect.any(Function),
    );
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
  });
});

describe('NewTake, first upload', () => {
  it('asks to accept the terms first, then transcribes', async () => {
    termsAccepted = false;
    await renderNewTake();
    await fireEvent.press(screen.getByText('Finish recording'));
    await screen.findByText(/remaining transcriptions/); // settled
    await fireEvent.press(screen.getByText('Transcribe'));

    expect(startTranscription).not.toHaveBeenCalled();
    const agree = screen.getByRole('button', { name: 'Agree and transcribe' });
    await fireEvent.press(agree);
    expect(acceptTerms).not.toHaveBeenCalled(); // not before ticking the box

    await fireEvent.press(
      screen.getByRole('checkbox', { name: 'I agree to the Terms of Use and Privacy Policy' }),
    );
    await fireEvent.press(agree);
    await waitFor(() => expect(acceptTerms).toHaveBeenCalledWith('2026-10-11'));
    await waitFor(() => expect(startTranscription).toHaveBeenCalled());
  });
});

describe('level meter', () => {
  it('maps decibels to bar heights, with silence as a sliver', () => {
    expect(levelFromDecibels(0)).toBe(1);
    expect(levelFromDecibels(-30)).toBe(0.5);
    expect(levelFromDecibels(-90)).toBe(0.05);
    expect(levelFromDecibels(undefined)).toBe(0.05);
  });

  it('keeps the peaks when shrinking a waveform', () => {
    expect(resample([0.1, 0.9, 0.2, 0.3, 0.8, 0.1], 3)).toEqual([0.9, 0.3, 0.8]);
    expect(resample([0.5], 3)).toEqual([0.5]);
  });
});

describe('NewTake, plan limits', () => {
  it('stops before uploading when the month is used up, and offers Pro', async () => {
    usedThisMonth = 10;
    mockCanBuy = true;
    await renderNewTake();
    await fireEvent.press(screen.getByText('Finish recording'));
    expect(await screen.findByTestId('limit-message')).toHaveTextContent(
      /used all 10 transcriptions this month/,
    );
    await fireEvent.press(screen.getByText('Transcribe'));
    expect(startTranscription).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('See Pro'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/pro', params: { reason: 'limit' } });
  });

  it('says a take is too long for the plan, and offers Pro', async () => {
    mockLongTake = true;
    mockCanBuy = true;
    await renderNewTake();
    await fireEvent.press(screen.getByText('Finish recording'));
    expect(await screen.findByTestId('limit-message')).toHaveTextContent(/up to 5 min/);
    await fireEvent.press(screen.getByText('Transcribe'));
    expect(startTranscription).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('See Pro'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/pro', params: { reason: 'length' } });
  });

  it("stops a picked file over the plan's limit before uploading it", async () => {
    mockPlayerSeconds = 6 * 60;
    mockCanBuy = true;
    jest.mocked(pickAudioFile).mockResolvedValue({ kind: 'picked', clip: picked });
    await renderNewTake();
    await fireEvent.press(screen.getByText('Import a file'));
    expect(await screen.findByTestId('limit-message')).toHaveTextContent(/up to 5 min/);
    await fireEvent.press(screen.getByText('Transcribe'));
    expect(startTranscription).not.toHaveBeenCalled();
    expect(screen.getByText('See Pro')).toBeTruthy();
  });

  it('lets a picked file within the limit through', async () => {
    mockPlayerSeconds = 4 * 60;
    jest.mocked(pickAudioFile).mockResolvedValue({ kind: 'picked', clip: picked });
    await renderNewTake();
    await fireEvent.press(screen.getByText('Import a file'));
    await fireEvent.press(await screen.findByText('Transcribe'));
    expect(screen.queryByTestId('limit-message')).toBeNull();
    await waitFor(() => expect(startTranscription).toHaveBeenCalled());
  });

  it("offers no purchase in a build that can't sell Pro", async () => {
    usedThisMonth = 10;
    await renderNewTake();
    await fireEvent.press(screen.getByText('Finish recording'));
    await screen.findByTestId('limit-message');
    expect(screen.queryByText('See Pro')).toBeNull();
  });
});

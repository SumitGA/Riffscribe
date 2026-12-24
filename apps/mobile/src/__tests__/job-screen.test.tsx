import { Directory, File, Paths } from 'expo-file-system';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert } from 'react-native';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Api, Job } from '@/api/client';
import { useApi } from '@/api/provider';
import JobScreen from '@/app/jobs/[id]';
import { stageStates } from '@/jobs/status';

jest.mock('@/api/provider', () => ({ useApi: jest.fn() }));
// Renders the screen's header (title and buttons), so tests can press them.
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'job-1' }),
  router: { back: jest.fn(), replace: jest.fn(), push: jest.fn() },
  Stack: {
    Screen: ({
      options,
    }: {
      options: { headerTitle?: unknown; headerRight?: () => ReactNode };
    }) => (
      <>
        {typeof options.headerTitle === 'function' ? options.headerTitle() : null}
        {options.headerRight?.()}
      </>
    ),
  },
}));
jest.mock('@/billing', () => ({
  ...jest.requireActual<object>('@/billing'),
  billingAvailable: () => true,
}));
jest.mock('@/score/exports', () => ({ fileName: jest.fn() }));
jest.mock('@/score/ExportSheet', () => ({ ExportSheet: () => null }));
jest.mock('@/score/ScoreView', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    ScoreView: ({ musicXml, take }: { musicXml: string; take: unknown }) => (
      <Text testID="score">
        {musicXml}
        {take ? ` take=${JSON.stringify(take)}` : ''}
      </Text>
    ),
  };
});

const t = (s: number) => new Date(Date.UTC(2026, 9, 8, 5, 0, s)).toISOString();
const run = (
  stage: string,
  status: Job['stages'][number]['status'],
  start?: number,
  end?: number,
) => ({
  stage,
  status,
  attempts: 1,
  started_at: start === undefined ? null : t(start),
  finished_at: end === undefined ? null : t(end),
});
const job = (overrides: Partial<Job>): Job =>
  ({
    id: 'job-1',
    status: 'running',
    options: { instrument: 'guitar', tuning: 'standard', capo: 0 },
    created_at: t(0),
    submitted_at: t(0),
    finished_at: null,
    pipeline_version: null,
    error: null,
    stages: [],
    outputs: null,
    ...overrides,
  }) as Job;

const deleteJob = jest.fn(async () => {});
const renameJob = jest.fn(async (_id: string, name: string) =>
  job({ name: name.trim() || null, status: 'failed' }),
);

async function renderJob(data: Job) {
  jest.mocked(useApi).mockReturnValue({
    getJob: async () => data,
    me: async () => ({ plan: 'free' }),
    deleteJob,
    renameJob,
  } as unknown as Api);
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity, refetchInterval: false },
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
  await render(<JobScreen />, { wrapper });
}

describe('stageStates', () => {
  it('lists every stage, with timings for finished ones', () => {
    const states = stageStates({
      stages: [
        run('normalize', 'succeeded', 0, 2),
        run('separate', 'skipped', 2, 2),
        run('transcribe', 'running', 2),
      ],
    } as Job);
    expect(states.map((s) => s.state)).toEqual([
      'done',
      'skipped',
      'running',
      'waiting',
      'waiting',
      'waiting',
    ]);
    expect(states[0]?.seconds).toBe(2);
  });

  it('counts a cached stage as done', () => {
    expect(stageStates({ stages: [run('normalize', 'cached', 0, 0)] } as Job)[0]?.state).toBe(
      'done',
    );
  });
});

describe('JobScreen', () => {
  it('shows a running job stage by stage', async () => {
    await renderJob(
      job({ stages: [run('normalize', 'succeeded', 0, 1), run('transcribe', 'running', 1)] }),
    );
    expect(await screen.findByTestId('job-headline')).toHaveTextContent('Listening for notes…');
    expect(screen.getByText('17%')).toBeTruthy(); // 1 of 6 stages done
    expect(screen.getAllByTestId('stage-done')).toHaveLength(1);
    expect(screen.getAllByTestId('stage-running')).toHaveLength(1);
  });

  it('shows the score of a finished guitar job, with its tab', async () => {
    const get = (url: string) => ({ method: 'GET', url, headers: {}, expires_in_s: 900 });
    const fetchMock = jest.fn(
      async (url: string) => new Response(`<score-partwise from="${url}"/>`),
    );
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
    await renderJob(
      job({
        status: 'succeeded',
        outputs: {
          version: 1,
          musicxml: get('https://s3/score'),
          tab_musicxml: get('https://s3/tab'),
          midi: null,
          sync: null,
        },
      }),
    );
    expect(await screen.findByTestId('score')).toHaveTextContent(
      '<score-partwise from="https://s3/tab"/>',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("plays this phone's copy of the recording in step with the score", async () => {
    const dir = new Directory(Paths.document, 'takes');
    dir.create({ idempotent: true, intermediates: true });
    new File(dir, 'job-1.m4a').write('audio');
    const get = (url: string) => ({ method: 'GET', url, headers: {}, expires_in_s: 900 });
    globalThis.fetch = jest.fn(async (url: string) =>
      url === 'https://s3/sync'
        ? new Response(JSON.stringify({ bar_starts_ms: [0, 1860] }))
        : new Response('<score-partwise/>'),
    ) as unknown as typeof globalThis.fetch;
    await renderJob(
      job({
        id: 'job-1',
        status: 'succeeded',
        outputs: {
          version: 0,
          musicxml: get('https://s3/score'),
          tab_musicxml: null,
          midi: null,
          sync: get('https://s3/sync'),
        },
      }),
    );

    expect(await screen.findByTestId('score')).toHaveTextContent(
      `<score-partwise/> take={"uri":"${new File(dir, 'job-1.m4a').uri}","barStartsMs":[0,1860]}`,
    );
  });

  it("passes the bar timings without a recording when this phone doesn't have it", async () => {
    const get = (url: string) => ({ method: 'GET', url, headers: {}, expires_in_s: 900 });
    globalThis.fetch = jest.fn(async (url: string) =>
      url === 'https://s3/sync'
        ? new Response(JSON.stringify({ bar_starts_ms: [0, 1860] }))
        : new Response('<score-partwise/>'),
    ) as unknown as typeof globalThis.fetch;
    await renderJob(
      job({
        id: 'job-elsewhere',
        status: 'succeeded',
        outputs: {
          version: 0,
          musicxml: get('https://s3/score'),
          tab_musicxml: null,
          midi: null,
          sync: get('https://s3/sync'),
        },
      }),
    );

    expect(await screen.findByTestId('score')).toHaveTextContent(
      '<score-partwise/> take={"uri":null,"barStartsMs":[0,1860]}',
    );
  });

  it('shows why a job failed', async () => {
    await renderJob(
      job({
        status: 'failed',
        error: { code: 'invalid_input', message: 'The audio is longer than 5 minutes.' },
      }),
    );
    expect(await screen.findByText(/longer than 5 minutes/)).toBeTruthy();
  });

  it('offers a shorter recording or Pro when the clip was over the free limit', async () => {
    await renderJob(
      job({
        status: 'failed',
        error: {
          code: 'invalid_input',
          message:
            'This recording is longer than 5 minutes, the longest your plan takes. Trim it or choose a shorter one.',
        },
      }),
    );
    await fireEvent.press(await screen.findByText(/See Pro/));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/pro', params: { reason: 'length' } });
    await fireEvent.press(screen.getByText('Try a shorter recording'));
    expect(router.replace).toHaveBeenCalledWith('/new');
  });

  it('offers to try again after any other failure, without Pro', async () => {
    await renderJob(
      job({
        status: 'failed',
        error: { code: 'stage_failed', message: 'Something went wrong on our side.' },
      }),
    );
    await fireEvent.press(await screen.findByText('Try again'));
    expect(router.replace).toHaveBeenCalledWith('/new');
    expect(screen.queryByText(/See Pro/)).toBeNull();
  });

  it('deletes the job after the user confirms, then goes back', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    await renderJob(job({ name: 'Blues riff in A', status: 'failed' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete' }));

    expect(alert).toHaveBeenCalledWith(
      'Delete “Blues riff in A”?',
      expect.stringContaining('still counts'),
      expect.any(Array),
    );
    expect(deleteJob).not.toHaveBeenCalled();

    const confirm = alert.mock.calls[0]?.[2]?.find((button) => button.text === 'Delete');
    await act(async () => confirm?.onPress?.());
    expect(deleteJob).toHaveBeenCalledWith('job-1');
    expect(router.back).toHaveBeenCalled();
  });

  it('renames the job from its title', async () => {
    await renderJob(job({ name: 'Strummed0chords', status: 'failed' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Rename “Strummed0chords”' }));
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Strummed chords');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(renameJob).toHaveBeenCalledWith('job-1', 'Strummed chords');
    expect(await screen.findByRole('button', { name: 'Rename “Strummed chords”' })).toBeTruthy();
  });
});

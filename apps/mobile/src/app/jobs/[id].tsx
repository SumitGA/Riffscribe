import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Check, History, Pencil, PencilLine, Share2, Trash2, Undo2, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { CreateVersionRequest, Job } from '@/api/client';
import { useApi } from '@/api/provider';
import { findTake, forgetTake } from '@/audio/takes';
import { billingAvailable } from '@/billing';
import { RenameSheet } from '@/jobs/RenameSheet';
import { track } from '@/analytics';
import { formatWhen, isFinished, type StageState, stageStates } from '@/jobs/status';
import { AddNoteSheet } from '@/score/AddNoteSheet';
import { type Edit, type TappedBeat, type TappedNote, upsertEdit } from '@/score/edits';
import { ExportSheet } from '@/score/ExportSheet';
import { markScore, startScoreTimer } from '@/score/loadTimer';
import { NoteEditSheet } from '@/score/NoteEditSheet';
import { VersionsSheet } from '@/score/VersionsSheet';
import { type ExportFormat, fileName, shareBase64, shareDownload, sharePdf } from '@/score/exports';
import { type ScoreHandle, ScoreView, type Take } from '@/score/ScoreView';
import { colors, fonts, space } from '@/theme';
import { Button, Card, IconButton, Text } from '@/ui';
import { ProgressRing } from '@/ui/ProgressRing';

/** One transcription: its progress, live, then its score. */
export default function JobScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const api = useApi();
  const queryClient = useQueryClient();
  const [exporting, setExporting] = useState(false);
  const remove = useMutation({
    mutationFn: () => api.deleteJob(id),
    onSuccess: () => {
      forgetTake(id);
      queryClient.removeQueries({ queryKey: ['job', id] });
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      router.back();
    },
    onError: (error) => Alert.alert("Couldn't delete it", error.message),
  });
  const [renaming, setRenaming] = useState(false);
  const rename = useMutation({
    mutationFn: (name: string) => api.renameJob(id, name),
    onSuccess: (renamed) => {
      queryClient.setQueryData(['job', id], renamed);
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      setRenaming(false);
    },
  });
  const job = useQuery({
    queryKey: ['job', id],
    queryFn: () => api.getJob(id),
    // Poll every second while the worker runs it, so the score shows soon after it's done
    // (TD-44); stop once it's finished. The push notification also refreshes it.
    refetchInterval: (query) =>
      query.state.data && isFinished(query.state.data.status) ? false : 1000,
  });
  // Leaving while it's still being transcribed (the app says that's fine; how often do people?).
  const latest = useRef(job.data);
  useEffect(() => {
    latest.current = job.data;
  }, [job.data]);
  useEffect(
    () => () => {
      const last = latest.current;
      if (last && !isFinished(last.status)) {
        const running = last.stages.find((s) => s.status === 'running');
        track('progress_left', { stage: running?.stage ?? null });
      }
    },
    [],
  );

  if (job.isPending) {
    return <ActivityIndicator color={colors.accent} style={styles.loading} />;
  }
  if (job.isError) {
    return <Text style={styles.error}>{job.error.message}</Text>;
  }

  const instrument = job.data.options.instrument === 'guitar' ? 'Guitar' : 'Piano';
  const defaultTitle = `${instrument} take`;
  const title = job.data.name ?? defaultTitle;
  const confirmDelete = () =>
    Alert.alert(
      `Delete “${title}”?`,
      "This removes the score and the recording. It still counts towards this month's transcriptions.",
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => remove.mutate() },
      ],
    );
  const hasScore = job.data.outputs !== null;
  return (
    <SafeAreaView edges={['bottom']} style={styles.screen}>
      <Stack.Screen
        options={{
          // Tap the title to rename the transcription.
          headerTitle: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Rename “${title}”`}
              onPress={() => {
                rename.reset();
                setRenaming(true);
              }}
              style={styles.titleButton}
            >
              <Text style={styles.title} numberOfLines={1}>
                {title}
              </Text>
              <PencilLine color={colors.muted} size={16} />
            </Pressable>
          ),
          headerRight: () => (
            <View style={styles.headerActions}>
              {hasScore && (
                <IconButton label="Export and share" onPress={() => setExporting(true)}>
                  <Share2 color={colors.text} size={22} />
                </IconButton>
              )}
              <IconButton label="Delete" onPress={confirmDelete} disabled={remove.isPending}>
                {remove.isPending ? (
                  <ActivityIndicator color={colors.dangerText} />
                ) : (
                  <Trash2 color={colors.dangerText} size={22} />
                )}
              </IconButton>
            </View>
          ),
        }}
      />
      {renaming && (
        <RenameSheet
          name={job.data.name ?? ''}
          placeholder={defaultTitle}
          onSave={(name) => rename.mutate(name)}
          onClose={() => setRenaming(false)}
          busy={rename.isPending}
          error={rename.error?.message}
        />
      )}
      {job.data.outputs ? (
        <Score
          job={job.data}
          outputs={job.data.outputs}
          exporting={exporting}
          onCloseExport={() => setExporting(false)}
          title={title}
          subtitle={`${instrument} · ${formatWhen(job.data.created_at)}`}
        />
      ) : (
        <Progress job={job.data} />
      )}
    </SafeAreaView>
  );
}

function Progress({ job }: { job: Job }) {
  const stages = stageStates(job);
  const settled = stages.filter((s) => s.state === 'done' || s.state === 'skipped').length;
  const current = stages.find((s) => s.state === 'running');
  const failed = job.status === 'failed';
  const headline = failed
    ? "Couldn't transcribe this one"
    : job.status === 'queued' && !current
      ? 'Waiting for a free worker…'
      : `${current?.label ?? 'Starting'}…`;

  return (
    <ScrollView contentContainerStyle={styles.progress}>
      <View style={styles.hero}>
        <ProgressRing fraction={settled / stages.length}>
          <Text style={styles.percent}>
            {failed ? '–' : `${Math.round((100 * settled) / stages.length)}%`}
          </Text>
        </ProgressRing>
        <Text variant="heading" style={styles.headline} testID="job-headline">
          {headline}
        </Text>
        {!failed && (
          <Text variant="muted" style={styles.centered}>
            You can leave this screen: it keeps going, and your library shows when it&apos;s ready.
          </Text>
        )}
      </View>

      {job.error && (
        <Card style={styles.errorCard}>
          <Text style={styles.errorText}>
            {job.error.message ?? 'Something went wrong while transcribing.'}
          </Text>
        </Card>
      )}
      {failed && <FailedNextSteps tooLong={isTooLong(job)} />}

      <Card style={styles.steps}>
        {stages.map(({ label, state, seconds }) => (
          <View key={label} style={styles.step} testID={`stage-${state}`}>
            <StepMark state={state} />
            <Text
              style={[
                styles.stepLabel,
                state === 'running' && styles.stepCurrent,
                state === 'waiting' && styles.muted,
              ]}
            >
              {label}
            </Text>
            {seconds !== undefined && <Text variant="mono">{seconds.toFixed(1)} s</Text>}
          </View>
        ))}
      </Card>
    </ScrollView>
  );
}

/** The server measured the clip as longer than the plan allows (the worker's `user_message`). */
function isTooLong(job: Job): boolean {
  return job.error?.code === 'invalid_input' && /longer than/.test(job.error.message ?? '');
}

/** What to do after a failed transcription: try again, and for a clip over the free limit,
 * the plan that takes longer ones. */
function FailedNextSteps({ tooLong }: { tooLong: boolean }) {
  const api = useApi();
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  const offerPro = tooLong && me.data?.plan === 'free' && billingAvailable();
  return (
    <View style={styles.nextSteps}>
      {offerPro && (
        <Button
          title="See Pro: recordings up to 15 minutes"
          onPress={() => router.push({ pathname: '/pro', params: { reason: 'length' } })}
        />
      )}
      <Button
        title={tooLong ? 'Try a shorter recording' : 'Try again'}
        kind={offerPro ? 'secondary' : 'primary'}
        onPress={() => router.replace('/new')}
      />
    </View>
  );
}

function StepMark({ state }: { state: StageState }) {
  switch (state) {
    case 'done':
      return (
        <View style={[styles.mark, styles.markDone]}>
          <Check color={colors.background} size={16} strokeWidth={3} />
        </View>
      );
    case 'failed':
      return (
        <View style={[styles.mark, styles.markFailed]}>
          <X color={colors.background} size={16} strokeWidth={3} />
        </View>
      );
    case 'running':
      return <View style={[styles.mark, styles.markRunning]} />;
    default:
      return <View style={[styles.mark, styles.markWaiting]} />;
  }
}

/**
 * A finished job's score. Guitar jobs use the version with a TAB staff. Presigned links expire in
 * 15 minutes, but the score is fetched once per version and cached.
 */
function Score({
  job,
  outputs,
  exporting,
  onCloseExport,
  title,
  subtitle,
}: {
  job: Job;
  outputs: NonNullable<Job['outputs']>;
  exporting: boolean;
  onCloseExport: () => void;
  title: string;
  subtitle: string;
}) {
  const scoreView = useRef<ScoreHandle>(null);
  useEffect(() => startScoreTimer(), []); // before the queries below start fetching
  const api = useApi();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [edits, setEdits] = useState<Edit[]>([]);
  const [tapped, setTapped] = useState<TappedNote | null>(null);
  const [emptySpot, setEmptySpot] = useState<TappedBeat | null>(null);
  const [history, setHistory] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  useEffect(() => {
    if (!hint) {
      return;
    }
    const timer = setTimeout(() => setHint(null), 3000);
    return () => clearTimeout(timer);
  }, [hint]);
  // Save (ADR-0011): a new version, rendered by the worker; wait for it, then show it.
  // Restoring is a save too: no edits, starting from the chosen version's content.
  const save = useMutation({
    mutationFn: async (restore?: number) => {
      if (restore === undefined) {
        track('edit_saved', { changes: edits.length });
      } else {
        track('version_restored', {});
      }
      const created = await api.createVersion(job.id, {
        base_version: outputs.version,
        edits: restore === undefined ? (edits as CreateVersionRequest['edits']) : [],
        ...(restore === undefined ? {} : { from_version: restore }),
      });
      for (let waited = 0; waited < 60_000; waited += 1000) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const version = await api.getVersion(job.id, created.version);
        if (version.status !== 'pending') {
          return version;
        }
      }
      throw new Error('saving is taking longer than usual; check again in a moment');
    },
    onSuccess: (version) => {
      if (version.status === 'failed') {
        Alert.alert("Couldn't save", version.error_message ?? 'Something went wrong.');
        return;
      }
      setEdits([]);
      setEditing(false);
      void queryClient.invalidateQueries({ queryKey: ['job', job.id] });
      void queryClient.invalidateQueries({ queryKey: ['versions', job.id] });
    },
    onError: (error) => {
      Alert.alert("Couldn't save", error.message);
      void queryClient.invalidateQueries({ queryKey: ['job', job.id] }); // e.g. a newer version
    },
  });
  const source = outputs.tab_musicxml ?? outputs.musicxml;
  const guitar = job.options.instrument === 'guitar';
  const formats: ExportFormat[] = [
    'pdf',
    ...(guitar ? (['guitarPro'] as const) : []),
    'musicxml',
    ...(outputs.midi ? (['midi'] as const) : []),
  ];

  const onExport = async (format: ExportFormat) => {
    track('exported', { format: format === 'guitarPro' ? 'guitar_pro' : format });
    const name = fileName(title, format);
    const view = scoreView.current;
    switch (format) {
      case 'musicxml':
        return shareDownload(source, name, format);
      case 'midi':
        return outputs.midi ? shareDownload(outputs.midi, name, format) : undefined;
      case 'guitarPro':
        if (!view) throw new Error('the score is still loading');
        return shareBase64(await view.guitarPro(), name, format);
      case 'pdf':
        if (!view) throw new Error('the score is still loading');
        return sharePdf(await view.printable(), name);
    }
  };
  const musicXml = useQuery({
    queryKey: ['score', job.id, outputs.version],
    queryFn: async () => {
      const response = await fetch(source.url, { headers: source.headers });
      if (!response.ok) {
        throw new Error(`couldn't download the score (HTTP ${response.status})`);
      }
      const text = await response.text();
      markScore('scoreFetched');
      return text;
    },
    staleTime: Infinity,
  });
  // When each bar starts in the recording (sync.json): this phone's copy of the recording plays
  // in step with the score, and the synthesized sound keeps the same timing. Without the
  // recording, playback uses the synthesized sound; without the timings, at the score's tempo.
  const sync = outputs.sync;
  const take = useQuery({
    queryKey: ['take', job.id, outputs.version],
    queryFn: async (): Promise<Take | null> => {
      if (!sync) {
        return null;
      }
      const response = await fetch(sync.url, { headers: sync.headers });
      if (!response.ok) {
        return null;
      }
      const { bar_starts_ms } = (await response.json()) as { bar_starts_ms: number[] };
      markScore('syncFetched');
      return { uri: findTake(job.id)?.uri ?? null, barStartsMs: bar_starts_ms };
    },
    staleTime: Infinity,
  });

  return (
    <View style={styles.score}>
      <ExportSheet
        visible={exporting}
        formats={formats}
        onExport={onExport}
        onClose={onCloseExport}
      />
      {tapped && (
        <NoteEditSheet
          note={tapped}
          tuning={job.options.tuning ?? 'standard'}
          capo={job.options.capo ?? 0}
          onEdit={(edit) => setEdits((current) => upsertEdit(current, edit))}
          onClose={() => {
            setTapped(null);
            scoreView.current?.clearSelection();
          }}
        />
      )}
      {history && (
        <VersionsSheet
          jobId={job.id}
          current={outputs.version}
          onRestore={(version) => save.mutate(version)}
          onClose={() => setHistory(false)}
        />
      )}
      {emptySpot && (
        <AddNoteSheet
          beat={emptySpot}
          tuning={job.options.tuning ?? 'standard'}
          capo={job.options.capo ?? 0}
          onEdit={(edit) => setEdits((current) => upsertEdit(current, edit))}
          onClose={() => setEmptySpot(null)}
        />
      )}
      <View style={styles.editBar}>
        <Text variant="muted" style={styles.editInfo}>
          {editing
            ? (hint ??
              (edits.length
                ? `${edits.length} change${edits.length === 1 ? '' : 's'}, marked on the score · Save to apply`
                : 'Tap a note to change it, or a gap to add one'))
            : outputs.version > 0
              ? `${subtitle} · edited (version ${outputs.version})`
              : subtitle}
        </Text>
        {editing ? (
          <>
            <IconButton
              label="Undo the last change"
              disabled={!edits.length || save.isPending}
              onPress={() => setEdits((current) => current.slice(0, -1))}
            >
              <Undo2 color={edits.length ? colors.text : colors.muted} size={20} />
            </IconButton>
            <IconButton
              label="Stop editing without saving"
              disabled={save.isPending}
              onPress={() => {
                setEdits([]);
                setEditing(false);
              }}
            >
              <X color={colors.text} size={20} />
            </IconButton>
            <Button
              title="Save"
              disabled={!edits.length}
              loading={save.isPending}
              onPress={() => save.mutate(undefined)}
            />
          </>
        ) : (
          <>
            {save.isPending && <ActivityIndicator color={colors.accent} />}
            <IconButton label="Versions" onPress={() => setHistory(true)}>
              <History color={colors.text} size={20} />
            </IconButton>
            <IconButton
              label="Edit the score"
              onPress={() => {
                track('edit_started', {});
                setEditing(true);
              }}
            >
              <Pencil color={colors.text} size={20} />
            </IconButton>
          </>
        )}
      </View>
      {musicXml.isPending || take.isPending ? (
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      ) : musicXml.isError ? (
        <Text style={styles.error}>{musicXml.error.message}</Text>
      ) : (
        <ScoreView
          ref={scoreView}
          musicXml={musicXml.data}
          hasTab={outputs.tab_musicxml !== null}
          take={take.data ?? null}
          editing={editing}
          onNoteTap={setTapped}
          onBeatTap={setEmptySpot}
          onTapMissed={() => setHint('Tap right on a note, or on the staff to add one')}
          marks={edits}
          version={outputs.version}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  loading: { marginTop: 48 },
  error: { color: colors.dangerText, padding: space.xl },
  progress: { padding: space.xl, gap: space.xl },
  hero: { alignItems: 'center', gap: space.md, paddingVertical: space.lg },
  editBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.xl,
    paddingBottom: space.sm,
  },
  editInfo: { flex: 1 },
  percent: { fontFamily: fonts.monoBold, fontSize: 36 },
  headline: { fontSize: 22, textAlign: 'center' },
  centered: { textAlign: 'center', paddingHorizontal: space.lg, lineHeight: 20 },
  errorCard: { borderColor: colors.danger },
  nextSteps: { gap: space.sm },
  errorText: { color: colors.dangerText },
  steps: { paddingVertical: space.sm },
  step: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10 },
  stepLabel: { flex: 1 },
  stepCurrent: { fontFamily: fonts.bodySemiBold },
  muted: { color: colors.muted },
  mark: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markDone: { backgroundColor: colors.success },
  markFailed: { backgroundColor: colors.danger },
  markRunning: { borderWidth: 3, borderColor: colors.accent },
  markWaiting: { borderWidth: 2, borderColor: colors.faint },
  score: { flex: 1 },
  headerActions: { flexDirection: 'row' },
  titleButton: { flexDirection: 'row', alignItems: 'center', gap: space.xs, maxWidth: 220 },
  title: { fontFamily: fonts.display, fontSize: 18, flexShrink: 1 },
  subtitle: { textAlign: 'center', paddingBottom: space.md },
});

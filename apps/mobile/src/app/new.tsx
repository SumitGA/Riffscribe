import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { router } from 'expo-router';
import { ArrowRight, ChevronDown, FileAudio, Pause, Play } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { track } from '@/analytics';
import { ApiError, type Instrument, type Me, type Tuning } from '@/api/client';
import { useApi } from '@/api/provider';
import { type AudioClip, formatDuration, formatSize } from '@/audio/clip';
import { LevelBars } from '@/audio/LevelBars';
import { pickAudioFile } from '@/audio/pickAudioFile';
import { Recorder } from '@/audio/Recorder';
import { keepTake } from '@/audio/takes';
import { type Step, startTranscription, uploadFile } from '@/jobs/transcribe';
import { TermsSheet } from '@/legal/TermsSheet';
import { billingAvailable } from '@/billing';
import { hasMonthlyLimit, maxClipSeconds, minutes, monthlyLimit } from '@/billing/plan';
import { askForPushOnce } from '@/push';
import { colors, fonts, radius, space } from '@/theme';
import { Button, Card, Chip, IconButton, Row, Segmented, Text } from '@/ui';
import { OptionSheet } from '@/ui/OptionSheet';

const INSTRUMENTS: { value: Instrument; label: string }[] = [
  { value: 'guitar', label: 'Guitar' },
  { value: 'piano', label: 'Piano' },
];
const TUNINGS: { value: Tuning; label: string; detail: string }[] = [
  { value: 'standard', label: 'Standard tuning', detail: 'E A D G B E' },
  { value: 'drop_d', label: 'Drop D tuning', detail: 'D A D G B E' },
];
const CAPOS = Array.from({ length: 13 }, (_, fret) => ({
  value: fret,
  label: fret === 0 ? 'No capo' : `Capo on fret ${fret}`,
}));

function stepLabel(step: Step | null): string {
  switch (step?.step) {
    case 'uploading':
      return `Uploading ${Math.round(step.fraction * 100)}%`;
    case 'submitting':
      return 'Starting…';
    default:
      return 'Preparing…';
  }
}

/** New take: choose the instrument, record or import, review, then transcribe. */
export default function NewTake() {
  const api = useApi();
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  const [instrument, setInstrument] = useState<Instrument>('guitar');
  const [tuning, setTuning] = useState<Tuning>('standard');
  const [capo, setCapo] = useState(0);
  const [sheet, setSheet] = useState<'tuning' | 'capo' | null>(null);
  const [clip, setClip] = useState<AudioClip | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);

  const importFile = async () => {
    setPickError(null);
    const result = await pickAudioFile();
    if (result.kind === 'picked') {
      track('file_picked', {
        instrument,
        format: result.clip.name.split('.').pop()?.toLowerCase() ?? 'unknown',
        duration_s: result.clip.durationMs === undefined ? null : result.clip.durationMs / 1000,
        size_bytes: result.clip.sizeBytes,
      });
      setClip(result.clip);
    } else if (result.kind === 'unsupported') {
      setPickError(`${result.name} isn't a supported audio file (M4A, MP3, WAV, FLAC, OGG, AAC).`);
    }
  };

  const guitar = instrument === 'guitar';
  if (clip) {
    return (
      <Review
        clip={clip}
        instrument={instrument}
        tuning={guitar ? tuning : undefined}
        capo={guitar ? capo : undefined}
        onDiscard={() => setClip(null)}
      />
    );
  }

  return (
    <SafeAreaView edges={['bottom']} style={styles.screen}>
      <View style={styles.choices}>
        <Segmented
          label="Instrument"
          options={INSTRUMENTS}
          value={instrument}
          onChange={setInstrument}
        />
        {guitar && (
          <View style={styles.chips}>
            <Chip
              label={TUNINGS.find((t) => t.value === tuning)?.label ?? ''}
              trailing={<ChevronDown color={colors.text} size={14} />}
              onPress={() => setSheet('tuning')}
            />
            <Chip
              label={CAPOS[capo]?.label ?? ''}
              trailing={<ChevronDown color={colors.text} size={14} />}
              onPress={() => setSheet('capo')}
            />
          </View>
        )}
        <Text variant="muted" style={styles.hint}>
          A solo {guitar ? 'guitar' : 'piano'}, up to {minutes(maxClipSeconds(me.data))}. Songs with
          a band or singing aren’t supported yet.{' '}
          <Text
            style={styles.link}
            accessibilityRole="link"
            onPress={() => {
              track('sample_viewed', { from: 'new_take' });
              router.push('/sample');
            }}
          >
            See a sample
          </Text>
        </Text>
      </View>
      <Recorder
        onRecorded={(recorded) => {
          track('recording_finished', {
            instrument,
            duration_s: Math.round((recorded.durationMs ?? 0) / 100) / 10,
          });
          setClip(recorded);
        }}
        onStart={() => track('recording_started', { instrument })}
        onImport={importFile}
        maxMs={maxClipSeconds(me.data) * 1000}
      />
      {pickError && <Text style={styles.error}>{pickError}</Text>}

      <OptionSheet
        visible={sheet === 'tuning'}
        title="Tuning"
        options={TUNINGS}
        value={tuning}
        onChange={setTuning}
        onClose={() => setSheet(null)}
      />
      <OptionSheet
        visible={sheet === 'capo'}
        title="Capo"
        options={CAPOS}
        value={capo}
        onChange={setCapo}
        onClose={() => setSheet(null)}
      />
    </SafeAreaView>
  );
}

/**
 * Why this take can't be transcribed on the user's plan, if it can't: this month's
 * transcriptions are used up, or the recording is longer than the plan allows. Checked before
 * uploading (from `GET /me` and the clip's length) and again from the server's answer.
 */
function limitReached(
  me: Me | undefined,
  clip: AudioClip,
  error: Error | null,
): { reason: 'limit' | 'length'; message: string } | null {
  const maxS = maxClipSeconds(me);
  const monthly =
    (me && hasMonthlyLimit(me) && me.jobs_this_month >= monthlyLimit(me)) ||
    (error instanceof ApiError && error.status === 429 && /monthly limit/.test(error.message));
  if (monthly) {
    return {
      reason: 'limit',
      message: `You’ve used all ${me ? monthlyLimit(me) : ''} transcriptions this month.`,
    };
  }
  const tooLong = clip.durationMs !== undefined && clip.durationMs > maxS * 1000 + 1000;
  if (tooLong || (error instanceof ApiError && error.status === 413)) {
    return {
      reason: 'length',
      message: `Your plan takes recordings up to ${minutes(maxS)}. Trim it, or record a shorter take.`,
    };
  }
  return null;
}

/** Listen back, name it, and send it off. */
function Review({
  clip,
  instrument,
  tuning,
  capo,
  onDiscard,
}: {
  clip: AudioClip;
  instrument: Instrument;
  tuning?: Tuning;
  capo?: number;
  onDiscard: () => void;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  const player = useAudioPlayer(clip.uri);
  const playback = useAudioPlayerStatus(player);
  const [name, setName] = useState('');
  const [step, setStep] = useState<Step | null>(null);
  const label = instrument === 'guitar' ? 'Guitar' : 'Piano';

  const [termsOpen, setTermsOpen] = useState(false);
  const acceptTerms = useMutation({
    mutationFn: () => api.acceptTerms(me.data!.terms_version),
    onSuccess: () => {
      track('terms_accepted', { terms_version: me.data!.terms_version });
      setTermsOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['me'] });
      transcribe.mutate();
    },
  });

  const transcribe = useMutation({
    mutationFn: () =>
      startTranscription(
        api,
        clip,
        { instrument, tuning, capo, name: name.trim() || undefined },
        uploadFile,
        setStep,
      ),
    onSuccess: (job) => {
      track('job_submitted', {
        instrument,
        duration_s: clip.durationMs === undefined ? null : clip.durationMs / 1000,
        plan: me.data?.plan ?? 'unknown',
      });
      void keepTake(job.id, clip.uri); // so the score can play the real recording on this phone
      void queryClient.invalidateQueries({ queryKey: ['jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['me'] });
      router.replace({ pathname: '/jobs/[id]', params: { id: job.id } });
      // The moment a "score ready" notification helps: ask (once) to send one.
      void askForPushOnce(api);
    },
    onError: (error) => {
      if (error instanceof ApiError && (error.status === 429 || error.status === 413)) {
        return; // a plan limit, reported as quota_reached below
      }
      track('upload_failed', {
        reason:
          error instanceof ApiError
            ? error.status >= 500
              ? 'server'
              : 'other'
            : error instanceof TypeError
              ? 'network'
              : 'other',
      });
    },
  });

  const togglePlayback = () => {
    if (playback.playing) {
      player.pause();
    } else {
      if (playback.didJustFinish || playback.currentTime >= playback.duration) {
        void player.seekTo(0);
      }
      player.play();
    }
  };
  const progress = playback.duration > 0 ? playback.currentTime / playback.duration : 0;
  // Unlimited plans have no count to show.
  const remaining =
    me.data && hasMonthlyLimit(me.data)
      ? Math.max(0, monthlyLimit(me.data) - me.data.jobs_this_month)
      : undefined;
  // Picked files come without a length; the player knows it once loaded, so a clip over the
  // plan's limit is stopped here instead of after the upload (the 16 Dec 2026 failure).
  const measured =
    clip.durationMs ??
    (playback.isLoaded && playback.duration > 0 ? playback.duration * 1000 : undefined);
  const block = limitReached(me.data, { ...clip, durationMs: measured }, transcribe.error);
  const blockReason = block?.reason;
  useEffect(() => {
    if (blockReason) {
      track('quota_reached', {
        plan: me.data?.plan ?? 'unknown',
        limit: blockReason === 'limit' ? 'monthly' : 'duration',
      });
    }
    // Once per limit shown, not on every refetch of the plan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blockReason]);
  const offerPro = block !== null && me.data?.plan === 'free' && billingAvailable();

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.screen}
    >
      <ScrollView contentContainerStyle={styles.review} keyboardShouldPersistTaps="handled">
        <Card style={styles.player}>
          {clip.waveform && clip.waveform.length > 0 ? (
            <LevelBars levels={clip.waveform} count={52} height={88} progress={progress} />
          ) : (
            <View style={styles.file}>
              <FileAudio color={colors.accent} size={28} />
              <View style={styles.fileText}>
                <Text variant="label" numberOfLines={1}>
                  {clip.name}
                </Text>
                <Text variant="muted">{formatSize(clip.sizeBytes)}</Text>
              </View>
            </View>
          )}
          <View style={styles.transport}>
            <Text variant="mono">
              {formatDuration(playback.currentTime * 1000)} /{' '}
              {formatDuration((playback.duration || (clip.durationMs ?? 0) / 1000) * 1000)}
            </Text>
            <IconButton
              label={playback.playing ? 'Pause' : 'Play your take'}
              size={56}
              onPress={togglePlayback}
              style={styles.play}
            >
              {playback.playing ? (
                <Pause color={colors.background} fill={colors.background} size={22} />
              ) : (
                <Play color={colors.background} fill={colors.background} size={22} />
              )}
            </IconButton>
            <View style={styles.transportSpacer} />
          </View>
        </Card>

        <View style={styles.field}>
          <Text variant="muted" style={styles.fieldLabel} nativeID="take-name">
            Name
          </Text>
          <TextInput
            accessibilityLabelledBy="take-name"
            value={name}
            onChangeText={setName}
            placeholder={`${label} take`}
            placeholderTextColor={colors.faint}
            maxLength={120}
            returnKeyType="done"
            style={styles.input}
          />
        </View>

        <Card style={styles.summary}>
          <Row label="Instrument" last={tuning === undefined}>
            <Text variant="label">{label}</Text>
          </Row>
          {tuning !== undefined && (
            <>
              <Row label="Tuning">
                <Text variant="label">{TUNINGS.find((t) => t.value === tuning)?.label}</Text>
              </Row>
              <Row label="Capo" last>
                <Text variant="label">{capo ? `Fret ${capo}` : 'None'}</Text>
              </Row>
            </>
          )}
        </Card>
      </ScrollView>

      {termsOpen && (
        <TermsSheet
          busy={acceptTerms.isPending}
          error={acceptTerms.isError ? acceptTerms.error.message : null}
          onAgree={() => acceptTerms.mutate()}
          onClose={() => setTermsOpen(false)}
        />
      )}
      <SafeAreaView edges={['bottom']} style={styles.actions}>
        {block ? (
          <Text style={styles.error} testID="limit-message">
            {block.message}
          </Text>
        ) : (
          transcribe.isError && <Text style={styles.error}>{transcribe.error.message}</Text>
        )}
        {offerPro && (
          <Button
            title="See Pro"
            onPress={() => router.push({ pathname: '/pro', params: { reason: block.reason } })}
          />
        )}
        <Button
          title={transcribe.isPending ? stepLabel(step) : 'Transcribe'}
          icon={transcribe.isPending ? undefined : <ArrowRight color={colors.onAccent} size={20} />}
          kind={offerPro ? 'secondary' : 'primary'}
          loading={transcribe.isPending}
          disabled={transcribe.isPending || block !== null}
          onPress={() => {
            player.pause();
            if (me.data && !me.data.terms_accepted) {
              setTermsOpen(true); // the first upload: confirm the terms first
            } else {
              transcribe.mutate();
            }
          }}
        />
        <Button
          title="Record again"
          kind="secondary"
          disabled={transcribe.isPending}
          onPress={onDiscard}
        />
        {remaining !== undefined && (
          <Text variant="caption" style={styles.centered}>
            Uses 1 of your {remaining} remaining transcriptions this month
          </Text>
        )}
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  choices: { paddingHorizontal: space.xl, paddingTop: space.sm, gap: space.md },
  chips: { flexDirection: 'row', gap: space.sm },
  hint: { lineHeight: 20 },
  link: { color: colors.accent, textDecorationLine: 'underline' },
  error: { color: colors.dangerText, textAlign: 'center', paddingHorizontal: space.xl },
  review: { padding: space.xl, gap: space.xl },
  player: { padding: space.lg, gap: space.lg },
  file: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  fileText: { flex: 1, gap: 2 },
  transport: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  transportSpacer: { width: 80 },
  play: { backgroundColor: colors.text },
  field: { gap: space.sm },
  fieldLabel: { fontFamily: fonts.bodySemiBold },
  input: {
    height: 52,
    paddingHorizontal: space.lg,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    color: colors.text,
    fontFamily: fonts.body,
    fontSize: 16,
  },
  summary: { padding: 0 },
  actions: { paddingHorizontal: space.xl, paddingTop: space.sm, gap: 10 },
  centered: { textAlign: 'center', marginBottom: space.sm },
});

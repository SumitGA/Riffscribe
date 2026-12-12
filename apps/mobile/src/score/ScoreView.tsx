import { Pause, Play, Repeat, SkipBack, Timer } from 'lucide-react-native';
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Directory, File } from 'expo-file-system';
import WebView, { type WebViewMessageEvent } from 'react-native-webview';

import { formatDuration } from '@/audio/clip';
import { colors, fonts, radius, space } from '@/theme';
import { Button, IconButton, ProgressBar, Segmented, Text } from '@/ui';

import type { Edit, TappedBeat, TappedNote } from './edits';
import { track } from '@/analytics';

import { markScore, scoreMarks } from './loadTimer';
import { prepareViewer, type ViewerFiles } from './prepareViewer';
import {
  command,
  type PlaybackSource,
  type StaveProfile,
  type ViewerMessage,
  type ViewerTake,
} from './viewerPage';

const PROFILES: { value: StaveProfile; label: string }[] = [
  { value: 'score', label: 'Notation' },
  { value: 'tab', label: 'Tab' },
  { value: 'both', label: 'Both' },
];
/** Playback sources; the synth plays the score's own instrument (guitar scores have tab). */
const sourcesFor = (hasTab: boolean): { value: PlaybackSource; label: string }[] => [
  { value: 'recording', label: 'Your recording' },
  { value: 'synth', label: hasTab ? 'Guitar sound' : 'Piano sound' },
];
const SPEEDS = [1, 0.75, 0.5];

/**
 * The user's recording on this phone (null if it isn't on this phone), and when each bar starts
 * in it (sync.json), which also paces the synthesized sound.
 */
export type Take = { uri: string | null; barStartsMs: number[] };

/**
 * Sheet music and tab rendered by alphaTab from a MusicXML document, with native playback
 * controls. alphaTab is a web library, so it runs in a WebView on files bundled with the app;
 * nothing loads from the network (TD-24).
 */
/** What a screen can ask of a ScoreView beyond showing the score. */
export type ScoreHandle = {
  /** The score as a Guitar Pro 7 file, base64-encoded. */
  guitarPro: () => Promise<string>;
  /** A self-contained black-on-white HTML page of the whole score, to print to PDF. */
  printable: () => Promise<string>;
  /** Removes the highlight from the tapped note (its sheet closed). */
  clearSelection: () => void;
};

export function ScoreView({
  musicXml,
  hasTab,
  take = null,
  editing = false,
  onNoteTap,
  onBeatTap,
  onTapMissed,
  marks,
  version = 0,
  ref,
}: {
  musicXml: string;
  hasTab: boolean;
  /** Which score version this is (0: the transcription), for analytics. */
  version?: number;
  /** Plays this recording in step with the score instead of the synthesized sound. */
  take?: Take | null;
  /** Edit mode: tapping a note reports it through `onNoteTap` (ADR-0011). */
  editing?: boolean;
  onNoteTap?: (note: TappedNote) => void;
  onBeatTap?: (beat: TappedBeat) => void;
  /** A tap in edit mode that hit neither a note nor a beat. */
  onTapMissed?: () => void;
  /** Pending edits, marked on the score until saved or cancelled. */
  marks?: Edit[];
  ref?: Ref<ScoreHandle>;
}) {
  const webView = useRef<WebView>(null);
  // Exports in flight, by id: the page answers each with an `exported` or `exportFailed` message.
  const requests = useRef(
    new Map<number, { resolve: (data: string) => void; reject: (e: Error) => void }>(),
  );
  const nextId = useRef(1);
  const [files, setFiles] = useState<ViewerFiles | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Bumped by "Try again" to lay out the viewer afresh.
  const [attempt, setAttempt] = useState(0);
  const [profile, setProfile] = useState<StaveProfile>(hasTab ? 'both' : 'score');
  const [playerReady, setPlayerReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState({ currentMs: 0, endMs: 0 });
  const [speed, setSpeed] = useState(1);
  const [metronome, setMetronome] = useState(false);
  const [loop, setLoop] = useState(false);
  const [source, setSource] = useState<PlaybackSource>(take?.uri ? 'recording' : 'synth');
  const [pageTake, setPageTake] = useState<ViewerTake | null>(null);

  const run = (name: string, ...args: unknown[]) =>
    webView.current?.injectJavaScript(command(name, ...args));

  useImperativeHandle(ref, () => {
    const ask = (name: string) =>
      new Promise<string>((resolve, reject) => {
        const id = nextId.current++;
        requests.current.set(id, { resolve, reject });
        webView.current?.injectJavaScript(command(name, id));
      });
    return {
      guitarPro: () => ask('exportGuitarPro'),
      printable: () => ask('exportPrintable'),
      clearSelection: () => webView.current?.injectJavaScript(command('clearSelection')),
    };
  }, []);

  // Lay out the viewer's files; a take is copied next to the page, the only folder the WebView
  // may read. The take is fixed for the life of the view (the screen waits for it).
  useEffect(() => {
    const prepare = async () => {
      markScore('viewerMounted');
      const prepared = await prepareViewer();
      markScore('filesPrepared');
      if (take?.uri) {
        try {
          const file = await copyTake(take.uri, prepared.folder);
          setPageTake({ file, barStartsMs: take.barStartsMs });
        } catch (e) {
          console.warn("couldn't use the recording; playing the guitar sound", e);
          setPageTake({ file: null, barStartsMs: take.barStartsMs });
          setSource('synth');
        }
      } else if (take) {
        setPageTake({ file: null, barStartsMs: take.barStartsMs });
      }
      markScore('takeCopied');
      setFiles(prepared);
    };
    prepare().catch((e: unknown) => {
      track('score_view_failed', { error: errorKind(e) });
      setError(String(e));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  // Send the score once the page is up, and again if it changes.
  useEffect(() => {
    if (ready) {
      webView.current?.injectJavaScript(command('load', musicXml, profile, pageTake));
    }
    // The profile is applied separately (changeProfile); reloading the score isn't needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, musicXml]);

  const onMessage = (event: WebViewMessageEvent) => {
    const message = JSON.parse(event.nativeEvent.data) as ViewerMessage;
    switch (message.type) {
      case 'ready':
        markScore('pageReady');
        setReady(true);
        break;
      case 'playerReady':
        markScore('playerReady');
        setPlayerReady(true);
        track('score_viewed', {
          instrument: hasTab ? 'guitar' : 'piano',
          load_ms: scoreMarks().playerReady ?? null,
          version,
        });
        break;
      case 'timings':
        // One line per score opened: where the wait before Play went (docs/performance.md).
        console.info(
          'score load timings',
          JSON.stringify({ app: scoreMarks(), page: message.timing, source: message.source }),
        );
        break;
      case 'playing':
        if (message.playing && !playing) {
          track('playback_started', { source });
        }
        setPlaying(message.playing);
        break;
      case 'position':
        setPosition({ currentMs: message.currentMs, endMs: message.endMs });
        break;
      case 'error':
        track('score_view_failed', { error: errorKind(message.message) });
        setError(message.message);
        break;
      case 'noteTapped':
        onNoteTap?.(message.note);
        break;
      case 'beatTapped':
        onBeatTap?.(message.beat);
        break;
      case 'tapMissed':
        onTapMissed?.();
        break;
      case 'exported':
      case 'exportFailed': {
        const request = requests.current.get(message.id);
        requests.current.delete(message.id);
        if (message.type === 'exported') {
          request?.resolve(message.data);
        } else {
          request?.reject(new Error(message.message));
        }
        break;
      }
    }
  };

  useEffect(() => {
    if (ready) {
      webView.current?.injectJavaScript(command('setEditing', editing));
    }
  }, [ready, editing, musicXml]);

  useEffect(() => {
    if (ready && editing) {
      webView.current?.injectJavaScript(command('setMarks', marks ?? []));
    }
  }, [ready, editing, marks]);

  const changeProfile = (value: StaveProfile) => {
    setProfile(value);
    run('setProfile', value);
  };
  const changeSource = (value: PlaybackSource) => {
    // The page starts a fresh player, so playback settings start over too.
    setSource(value);
    setPlayerReady(false);
    setPlaying(false);
    setPosition({ currentMs: 0, endMs: 0 });
    setSpeed(1);
    setMetronome(false);
    setLoop(false);
    run('setSource', value);
  };
  const nextSpeed = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length] ?? 1;
    setSpeed(next);
    run('setSpeed', next);
  };

  if (error) {
    return (
      <View style={styles.failed}>
        <Text style={styles.error}>The score couldn&apos;t be shown.</Text>
        <Button
          title="Try again"
          kind="secondary"
          onPress={() => {
            setError(null);
            setReady(false);
            setPlayerReady(false);
            setFiles(null);
            setAttempt((n) => n + 1);
          }}
        />
        <Text variant="muted" style={styles.details}>
          {error}
        </Text>
      </View>
    );
  }
  return (
    <View style={styles.container}>
      {hasTab && (
        <View style={styles.profiles}>
          <Segmented
            label="Show"
            options={PROFILES}
            value={profile}
            onChange={changeProfile}
            emphasis="subtle"
          />
        </View>
      )}
      {pageTake?.file && (
        <View style={styles.profiles}>
          <Segmented
            label="Sound"
            options={sourcesFor(hasTab)}
            value={source}
            onChange={changeSource}
            emphasis="subtle"
          />
        </View>
      )}
      <View style={styles.paper}>
        {files ? (
          <WebView
            ref={webView}
            testID="score-view"
            source={{ uri: files.page }}
            originWhitelist={['*']}
            // The page loads alphaTab, its font and soundfont from its own folder (file://).
            allowFileAccess
            allowFileAccessFromFileURLs
            allowUniversalAccessFromFileURLs
            allowingReadAccessToURL={files.folder}
            mediaPlaybackRequiresUserAction={false}
            onMessage={onMessage}
            style={styles.webView}
          />
        ) : (
          <ActivityIndicator color={colors.accent} style={styles.loading} />
        )}
      </View>

      <View style={styles.transport}>
        <View style={styles.timeline}>
          <Text variant="mono">{formatDuration(position.currentMs)}</Text>
          <View style={styles.bar}>
            <ProgressBar
              fraction={position.endMs ? position.currentMs / position.endMs : 0}
              height={4}
            />
          </View>
          <Text variant="mono">{formatDuration(position.endMs)}</Text>
        </View>
        <View style={styles.buttons}>
          <IconButton
            label={loop ? 'Stop looping' : 'Loop'}
            accessibilityState={{ selected: loop }}
            onPress={() => {
              setLoop(!loop);
              run('setLoop', !loop);
            }}
          >
            <Repeat color={loop ? colors.accent : colors.muted} size={22} />
          </IconButton>
          <IconButton label="Back to the start" onPress={() => run('stop')} disabled={!playerReady}>
            <SkipBack color={colors.text} fill={colors.text} size={22} />
          </IconButton>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={playing ? 'Pause' : 'Play'}
            disabled={!playerReady}
            onPress={() => run('playPause')}
            style={({ pressed }) => [styles.play, (!playerReady || pressed) && styles.dimmed]}
          >
            {!playerReady ? (
              <ActivityIndicator color={colors.onAccent} />
            ) : playing ? (
              <Pause color={colors.onAccent} fill={colors.onAccent} size={26} />
            ) : (
              <Play color={colors.onAccent} fill={colors.onAccent} size={26} />
            )}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Playback speed ${Math.round(speed * 100)} percent`}
            onPress={nextSpeed}
            style={styles.speed}
          >
            <Text style={styles.speedText}>{Math.round(speed * 100)}%</Text>
          </Pressable>
          <IconButton
            label={metronome ? 'Metronome off' : 'Metronome on'}
            accessibilityState={{ selected: metronome }}
            onPress={() => {
              setMetronome(!metronome);
              run('setMetronome', !metronome);
            }}
          >
            <Timer color={metronome ? colors.accent : colors.muted} size={22} />
          </IconButton>
        </View>
      </View>
    </View>
  );
}

/** Copies the take into the viewer's folder as `take.<ext>` and returns that name. */
async function copyTake(uri: string, folder: string): Promise<string> {
  const source = new File(uri);
  const name = `take${source.extension || '.m4a'}`;
  const target = new File(new Directory(folder), name);
  await source.copy(target, { overwrite: true });
  return name;
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  profiles: { paddingHorizontal: space.xl, paddingBottom: space.md },
  paper: {
    flex: 1,
    marginHorizontal: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  webView: { backgroundColor: colors.surface },
  loading: { marginTop: 48 },
  failed: { padding: space.lg, gap: space.md },
  error: { color: colors.dangerText },
  details: { fontSize: 12 },
  transport: {
    paddingHorizontal: space.xl,
    paddingTop: space.md,
    paddingBottom: space.lg,
    gap: 10,
  },
  timeline: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  bar: { flex: 1 },
  buttons: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  play: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dimmed: { opacity: 0.6 },
  speed: {
    minWidth: 56,
    height: 44,
    paddingHorizontal: 10,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  speedText: { fontFamily: fonts.monoBold, fontSize: 13 },
});

/** The kind of error, never its text (which can hold file names): "UnexpectedException". */
function errorKind(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const kinds = text.match(/[A-Z][A-Za-z]*(Exception|Error)/g);
  return kinds?.[kinds.length - 1] ?? 'Error';
}

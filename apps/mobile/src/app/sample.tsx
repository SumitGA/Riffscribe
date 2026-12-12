import { useQuery } from '@tanstack/react-query';
import { Asset } from 'expo-asset';
import { router } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SAMPLE_BAR_STARTS_MS, SAMPLE_MUSICXML } from '@/sample/score';
import { ScoreView } from '@/score/ScoreView';
import { colors, space } from '@/theme';
import { Button, Text } from '@/ui';

/**
 * What Riffscribe makes from a recording, before making one: a 20-second guitar take and its
 * transcription, bundled with the app. No upload, no server, and it doesn't count towards the
 * monthly limit.
 */
export default function Sample() {
  const recording = useQuery({
    queryKey: ['sample-recording'],
    queryFn: async () => {
      const [asset] = await Asset.loadAsync(require('../../assets/sample/bossa-nova.m4a'));
      return asset?.localUri ?? null;
    },
    staleTime: Infinity,
  });

  return (
    <SafeAreaView edges={['bottom']} style={styles.screen}>
      <View style={styles.intro}>
        <Text variant="muted" style={styles.introText}>
          A 20-second solo guitar recording, as Riffscribe writes it out: chords, notation and tab.
          Press play to hear the recording follow the score.
        </Text>
      </View>
      {recording.isPending ? (
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      ) : (
        <ScoreView
          musicXml={SAMPLE_MUSICXML}
          hasTab
          take={{ uri: recording.data ?? null, barStartsMs: SAMPLE_BAR_STARTS_MS }}
        />
      )}
      <View style={styles.footer}>
        <Text variant="muted" style={styles.credit}>
          Recording from GuitarSet (Xi et al., 2018), CC BY 4.0.
        </Text>
        <Button title="Make your own" onPress={() => router.replace('/new')} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  intro: { paddingHorizontal: space.xl, paddingBottom: space.md },
  introText: { lineHeight: 20 },
  loading: { marginTop: 48 },
  footer: { paddingHorizontal: space.xl, paddingTop: space.md, gap: space.sm },
  credit: { fontSize: 12, textAlign: 'center' },
});

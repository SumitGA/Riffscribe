import { Linking, Modal, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { legalUrl } from '@/legal/links';
import { colors, radius, space } from '@/theme';
import { Button, Text } from '@/ui';

/**
 * "Help improve Riffscribe?" asked once (ADR-0017): nothing about how the app is used is
 * collected before a yes. Both answers are equally easy, and the choice can be changed in
 * Account at any time.
 */
export function ConsentSheet({ onAnswer }: { onAnswer: (share: boolean) => void }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible transparent animationType="slide" onRequestClose={() => onAnswer(false)}>
      <View style={styles.backdrop} />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + space.lg }]}>
        <Text variant="heading" accessibilityRole="header">
          Help improve Riffscribe?
        </Text>
        <Text style={styles.body}>
          Share which screens and features you use, how long things take to load, and any errors. It
          shows us where the app needs work.
        </Text>
        <Text style={styles.body}>
          Never your recordings, scores, song titles, name or email. You can change this in Account
          at any time.{' '}
          <Text style={styles.link} onPress={() => void Linking.openURL(legalUrl('privacy'))}>
            Privacy Policy
          </Text>
        </Text>
        <View style={styles.buttons}>
          <Button title="Share usage data" onPress={() => onAnswer(true)} />
          <Button title="No thanks" kind="secondary" onPress={() => onAnswer(false)} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.6)' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: 1,
    borderColor: colors.line,
    paddingTop: space.xl,
    paddingHorizontal: space.xl,
    gap: space.lg,
  },
  body: { color: colors.muted, lineHeight: 22 },
  link: { color: colors.accent, textDecorationLine: 'underline' },
  buttons: { gap: space.md },
});

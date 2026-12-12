import { useClerk, useUser } from '@clerk/expo';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Constants from 'expo-constants';
import { Link, router } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { analyticsAvailable, track, usageDataChoice } from '@/analytics';
import { chooseUsageData } from '@/analytics/AnalyticsRoot';
import { useApi } from '@/api/provider';
import { forgetAllTakes } from '@/audio/takes';
import {
  billingAvailable,
  manageSubscription,
  restore,
  STORE_ACCOUNT,
  STORE_NAME,
  stopBilling,
} from '@/billing';
import {
  hasMonthlyLimit,
  maxClipSeconds,
  minutes,
  monthlyLimit,
  planName,
  subscriptionLine,
} from '@/billing/plan';
import { deviceInfo, FEEDBACK_EMAIL, feedbackMailto } from '@/feedback';
import { disablePush, enablePush, pushState, turnOffPush } from '@/push';
import { colors, fonts, space } from '@/theme';
import { Button, Card, ProgressBar, Row, Text, Toggle } from '@/ui';

/** Who's signed in, their plan and this month's usage, Pro, and sign out. */
export default function Account() {
  const api = useApi();
  const { user } = useUser();
  const { signOut } = useClerk();
  const queryClient = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: api.me });
  const limited = hasMonthlyLimit(me.data);
  const subscription = me.data?.subscription ?? null;
  const fromStore = me.data?.plan_source === 'store';
  const canUpgrade = billingAvailable() && me.data?.plan === 'free';

  const email = user?.primaryEmailAddress?.emailAddress;
  const name = user?.fullName || email || 'Signed in';
  const provider = user?.externalAccounts[0]?.provider;
  const signedInWith = provider
    ? `Signed in with ${provider.charAt(0).toUpperCase()}${provider.slice(1)}`
    : email;

  const push = useQuery({ queryKey: ['push'], queryFn: pushState });
  const setPush = useMutation({
    mutationFn: async (on: boolean) =>
      on ? enablePush(api) : turnOffPush(api).then(() => 'off' as const),
    onSuccess: (state) => {
      if (state === 'denied') {
        Alert.alert(
          'Notifications are off',
          "Android is blocking notifications for Riffscribe. Turn them on in the phone's Settings > Apps > Riffscribe > Notifications.",
        );
      }
    },
    onError: (error) => Alert.alert("Couldn't turn on notifications", error.message),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ['push'] }),
  });

  // "Share usage data" (ADR-0017): this phone's answer where the build has analytics, else the
  // server's (which also covers its own events).
  const [sharing, setSharing] = useState(() =>
    analyticsAvailable() ? usageDataChoice() === 'granted' : null,
  );
  const shareUsageData = sharing ?? me.data?.share_usage_data ?? false;
  const onShareUsageData = (share: boolean) => {
    setSharing(share);
    void chooseUsageData(api, share);
  };

  // Deleting the account (a store requirement): everything on the server, then this phone's
  // copies of the recordings, then sign out. Safe to repeat if Clerk couldn't be reached.
  const deleteAccount = useMutation({
    mutationFn: () => api.deleteAccount(),
    onSuccess: async () => {
      forgetAllTakes();
      await disablePush(api).catch(() => {});
      await stopBilling();
      await signOut();
      queryClient.clear();
    },
    onError: (error) => Alert.alert("Couldn't delete your account", error.message),
  });
  // A store subscription isn't ours to cancel: it keeps billing until the user cancels it.
  const billingWarning =
    subscription?.will_renew && subscription.store !== 'promotional'
      ? `\n\nYour Pro subscription keeps renewing until you cancel it in ${STORE_NAME}. Cancel it there first.`
      : '';
  const confirmDelete = () =>
    Alert.alert(
      'Delete your account?',
      `This permanently deletes your account, every transcription and its versions, and the recordings kept on this phone. It can’t be undone.${billingWarning}`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => deleteAccount.mutate() },
      ],
    );

  // Re-attach the store account's Pro subscription (a new phone, or reinstalling the app).
  const restorePurchases = useMutation({
    mutationFn: async () => {
      await restore();
      await api.syncBilling().catch(() => {});
      return queryClient.fetchQuery({ queryKey: ['me'], queryFn: api.me, staleTime: 0 });
    },
    onSuccess: (updated) => {
      track('restore_tapped', { found: updated.plan_source === 'store' });
      Alert.alert(
        updated.plan_source === 'store' ? 'Pro restored' : 'Nothing to restore',
        updated.plan_source === 'store'
          ? 'Your subscription is on this account again.'
          : `No active Riffscribe Pro subscription was found for this ${STORE_ACCOUNT}.`,
      );
    },
    onError: (error) => Alert.alert('Couldn’t restore purchases', error.message),
  });

  const sendFeedback = () =>
    Linking.openURL(feedbackMailto(deviceInfo())).catch(() =>
      Alert.alert('No email app', `Write to us at ${FEEDBACK_EMAIL}.`),
    );

  const onSignOut = async () => {
    // Stop this device's notifications before the account changes hands.
    await disablePush(api).catch(() => {});
    await stopBilling();
    await signOut();
    queryClient.clear(); // the next user must not see this one's cached data
  };

  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text variant="title" accessibilityRole="header">
          Account
        </Text>

        <Card style={styles.profile}>
          <View style={styles.avatar}>
            <Text style={styles.initial}>{name.charAt(0).toUpperCase()}</Text>
          </View>
          <View style={styles.profileText}>
            <Text variant="label" testID="account-name">
              {name}
            </Text>
            {signedInWith && <Text variant="muted">{signedInWith}</Text>}
          </View>
        </Card>

        <Card style={styles.plan}>
          <View style={styles.planRow}>
            <Text variant="label" testID="plan-name">
              {planName(me.data)}
            </Text>
          </View>
          {limited && (
            <ProgressBar fraction={me.data ? me.data.jobs_this_month / monthlyLimit(me.data) : 0} />
          )}
          <Text variant="muted">
            {!me.data
              ? ' '
              : limited
                ? `${me.data.jobs_this_month} of ${monthlyLimit(me.data)} transcriptions this month · up to ${minutes(maxClipSeconds(me.data))} each`
                : `${me.data.jobs_this_month} transcriptions this month · no monthly limit · up to ${minutes(maxClipSeconds(me.data))} each`}
          </Text>
          {subscriptionLine(me.data) && (
            <Text
              variant="muted"
              testID="subscription"
              style={subscription?.active && subscription.billing_issue ? styles.warning : null}
            >
              {subscriptionLine(me.data)}
            </Text>
          )}
          {canUpgrade && (
            <Button
              title="Upgrade to Pro"
              onPress={() => router.push({ pathname: '/pro', params: { reason: 'account' } })}
            />
          )}
          {fromStore && subscription?.store !== 'promotional' && (
            <Button
              title="Manage subscription"
              kind="secondary"
              onPress={() =>
                manageSubscription().catch(() =>
                  Alert.alert('Couldn’t open the store', `Open ${STORE_NAME} > Subscriptions.`),
                )
              }
            />
          )}
        </Card>

        <Card style={styles.list}>
          {push.data && push.data !== 'unavailable' && (
            <Row label="Notify me when a score is ready">
              {push.data === 'denied' ? (
                <Text variant="muted">Blocked in Settings</Text>
              ) : (
                <Toggle
                  label="Notifications"
                  value={setPush.isPending ? !!setPush.variables : push.data === 'on'}
                  onChange={(on) => setPush.mutate(on)}
                />
              )}
            </Row>
          )}
          <Row label="Share usage data">
            <Toggle label="Share usage data" value={shareUsageData} onChange={onShareUsageData} />
          </Row>
          {billingAvailable() && (
            <Pressable
              accessibilityRole="button"
              onPress={() => restorePurchases.mutate()}
              disabled={restorePurchases.isPending}
            >
              <Row label="Restore purchases">
                <ChevronRight color={colors.muted} size={18} />
              </Row>
            </Pressable>
          )}
          <Row label="Appearance">
            <Text variant="muted">Dark</Text>
          </Row>
          <Row label="Version">
            <Text variant="mono">{Constants.expoConfig?.version ?? '–'}</Text>
          </Row>
          <Link href="/welcome" asChild>
            <Pressable accessibilityRole="link">
              <Row label="How Riffscribe works">
                <ChevronRight color={colors.muted} size={18} />
              </Row>
            </Pressable>
          </Link>
          <Pressable accessibilityRole="button" onPress={sendFeedback}>
            <Row label="Send feedback">
              <ChevronRight color={colors.muted} size={18} />
            </Row>
          </Pressable>
          <Link href="/acknowledgements" asChild>
            <Pressable accessibilityRole="link">
              <Row label="Acknowledgements" last>
                <ChevronRight color={colors.muted} size={18} />
              </Row>
            </Pressable>
          </Link>
        </Card>

        <Button title="Sign out" kind="secondary" onPress={onSignOut} />
        <Button
          title="Delete account"
          kind="danger"
          loading={deleteAccount.isPending}
          onPress={confirmDelete}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.xl, paddingTop: space.xxl, gap: space.lg },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initial: { fontFamily: fonts.display, fontSize: 20, color: colors.onAccent },
  profileText: { flex: 1, gap: 2 },
  plan: { gap: space.md },
  planRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  warning: { color: colors.accent },
  list: { padding: 0 },
});

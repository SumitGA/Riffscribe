import { Linking, Platform } from 'react-native';
import Purchases, {
  PACKAGE_TYPE,
  type PurchasesError,
  type PurchasesPackage,
} from 'react-native-purchases';

import { revenueCatKey } from '@/config';

/**
 * Store subscriptions through RevenueCat (ADR-0016). The app only buys and restores; what the
 * user owns is decided on the server (`GET /me`), which the app asks to re-check after each
 * purchase (`POST /me/billing/sync`). Purchases follow the account: RevenueCat's user ID is the
 * Clerk user ID.
 */

/** A Pro option the store offers, with its price as the store formats it. */
export type ProOption = {
  id: string;
  period: 'month' | 'year';
  price: string; // e.g. "A$4.99"
  perMonth: string | null; // the yearly price per month, e.g. "A$3.33"
  trial: string | null; // e.g. "1 week free", when the store offers a free trial
  pkg: PurchasesPackage;
};

// The account RevenueCat should act for: the signed-in Clerk user, or null when signed out.
let currentUser: string | null = null;

/** Whether this build can sell Pro (it has RevenueCat's key for this platform). */
export function billingAvailable(): boolean {
  return revenueCatKey() !== null;
}

/**
 * Make sure RevenueCat acts for the current user. The native SDK outlives JavaScript reloads
 * and can be configured already, possibly as an anonymous user; a purchase made then would be
 * an anonymous customer's, which the server can't match to the account.
 */
async function ensureUser(): Promise<void> {
  const apiKey = revenueCatKey();
  if (!apiKey || !currentUser) {
    return;
  }
  if (!(await Purchases.isConfigured())) {
    Purchases.configure({ apiKey, appUserID: currentUser });
    return;
  }
  if ((await Purchases.getAppUserID()) !== currentUser) {
    await Purchases.logIn(currentUser);
  }
}

/** Connect RevenueCat to the signed-in user. Safe to call on every render of the session. */
export async function startBilling(userId: string): Promise<void> {
  currentUser = userId;
  await ensureUser();
}

/** Disconnect the user (sign-out, account deletion): the next user starts clean. */
export async function stopBilling(): Promise<void> {
  const wasSignedIn = currentUser !== null;
  currentUser = null;
  if (!wasSignedIn || !revenueCatKey() || !(await Purchases.isConfigured())) {
    return;
  }
  try {
    await Purchases.logOut();
  } catch {
    // Already anonymous: nothing to do.
  }
}

function trialText(pkg: PurchasesPackage): string | null {
  const intro = pkg.product.introPrice;
  if (!intro || intro.price !== 0) {
    return null;
  }
  const unit = intro.periodUnit.toLowerCase();
  const n = intro.periodNumberOfUnits;
  return `${n} ${unit}${n === 1 ? '' : 's'} free`;
}

/** The current offering's monthly and yearly options; empty if the store has none. */
export async function proOptions(): Promise<ProOption[]> {
  await ensureUser();
  const offering = (await Purchases.getOfferings()).current;
  const options: ProOption[] = [];
  for (const pkg of offering?.availablePackages ?? []) {
    const period =
      pkg.packageType === PACKAGE_TYPE.MONTHLY
        ? 'month'
        : pkg.packageType === PACKAGE_TYPE.ANNUAL
          ? 'year'
          : null;
    if (!period) {
      continue;
    }
    options.push({
      id: pkg.identifier,
      period,
      price: pkg.product.priceString,
      perMonth: period === 'year' ? pkg.product.pricePerMonthString : null,
      trial: trialText(pkg),
      pkg,
    });
  }
  return options.sort((a, b) => (a.period === b.period ? 0 : a.period === 'month' ? -1 : 1));
}

function cancelled(error: unknown): boolean {
  return !!(error as Partial<PurchasesError> | null)?.userCancelled;
}

/** Buy an option in the store's own sheet. False if the user cancelled it. */
export async function buy(option: ProOption): Promise<boolean> {
  await ensureUser(); // the purchase must belong to the account, never an anonymous customer
  try {
    await Purchases.purchasePackage(option.pkg);
    return true;
  } catch (error) {
    if (cancelled(error)) {
      return false;
    }
    throw error;
  }
}

/** Restore Purchases: re-attach the store account's subscriptions to this user. */
export async function restore(): Promise<void> {
  await ensureUser();
  await Purchases.restorePurchases();
}

/**
 * Promo and offer codes, made in App Store Connect or the Play Console: Apple's own redemption
 * sheet on iOS, Google Play's redeem page on Android. A redeemed code arrives like a purchase
 * (the store, RevenueCat, our webhook); Restore purchases syncs it straight away.
 */
export const REDEEM_URL = 'https://play.google.com/redeem';

export async function redeemCode(): Promise<void> {
  await ensureUser();
  if (Platform.OS === 'ios') {
    await Purchases.presentCodeRedemptionSheet();
  } else {
    await Linking.openURL(REDEEM_URL);
  }
}

/** The store's own subscription settings, where the user changes or cancels. */
export const MANAGE_URL =
  Platform.OS === 'ios'
    ? 'https://apps.apple.com/account/subscriptions'
    : 'https://play.google.com/store/account/subscriptions?package=com.sumitga.riffscribe';

export function manageSubscription(): Promise<void> {
  return Linking.openURL(MANAGE_URL);
}

/** The store's name, for the wording users see. */
export const STORE_NAME = Platform.OS === 'ios' ? 'the App Store' : 'Google Play';
export const STORE_ACCOUNT = Platform.OS === 'ios' ? 'Apple Account' : 'Google Play account';

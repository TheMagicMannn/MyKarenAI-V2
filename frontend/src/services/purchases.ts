/**
 * Subscription / Purchases service.
 *
 * Strategy:
 *  - Native (iOS/Android) in a dev-build / production: use RevenueCat (`react-native-purchases`).
 *  - Expo Go: RevenueCat native module is NOT available — we detect that and fall back to
 *    a "Stripe-stub" path that shows a coming-soon message and uses the existing mock
 *    `/api/subscription/update` endpoint so the user can continue exercising premium flows.
 *  - Web: same Stripe-stub fallback (browser checkout will replace this once Stripe is wired).
 */
import { Platform, Alert, Linking } from 'react-native';
import Constants from 'expo-constants';
import { api } from '../api/client';

// Detect Expo Go runtime — RevenueCat native module is absent here.
const IS_EXPO_GO = Constants.appOwnership === 'expo';
const IS_WEB = Platform.OS === 'web';
const NATIVE_RC_AVAILABLE = !IS_WEB && !IS_EXPO_GO && (Platform.OS === 'ios' || Platform.OS === 'android');

// Lazy-load RC so `import` doesn't crash when the native module is missing in Expo Go.
let Purchases: any = null;
let purchasesLoaded = false;

function lazyLoadPurchases() {
  if (purchasesLoaded || !NATIVE_RC_AVAILABLE) return Purchases;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('react-native-purchases');
    Purchases = mod.default || mod;
    purchasesLoaded = true;
  } catch (e) {
    // Native module missing — running in Expo Go even though OS check passed.
    Purchases = null;
    purchasesLoaded = true;
  }
  return Purchases;
}

// API keys provided by user (RevenueCat dashboard → Project Settings → API Keys)
const RC_KEY_IOS = 'test_iOcyrwEjqYpFxaiXSoYdyJxAYLU';
const RC_KEY_ANDROID = 'test_iOcyrwEjqYpFxaiXSoYdyJxAYLU';

let rcConfigured = false;

export async function configurePurchases(appUserId?: string) {
  if (!NATIVE_RC_AVAILABLE) return false;
  const P = lazyLoadPurchases();
  if (!P) return false;
  try {
    if (P.LOG_LEVEL && typeof P.setLogLevel === 'function') {
      P.setLogLevel(P.LOG_LEVEL.WARN);
    }
    const apiKey = Platform.OS === 'ios' ? RC_KEY_IOS : RC_KEY_ANDROID;
    P.configure({ apiKey, appUserID: appUserId });
    rcConfigured = true;
    return true;
  } catch (e) {
    console.warn('[Purchases] configure failed', e);
    return false;
  }
}

export async function identifyUser(appUserId: string) {
  if (!NATIVE_RC_AVAILABLE || !rcConfigured) return;
  const P = lazyLoadPurchases();
  if (!P) return;
  try { await P.logIn(appUserId); } catch (e) { console.warn('[Purchases] logIn', e); }
}

export async function logOutPurchases() {
  if (!NATIVE_RC_AVAILABLE || !rcConfigured) return;
  const P = lazyLoadPurchases();
  if (!P) return;
  try { await P.logOut(); } catch {}
}

export type SubscriptionPlan = 'free' | 'consumer' | 'family';

export type Offering = {
  id: string;
  plan: SubscriptionPlan;
  title: string;
  price: string;          // "$9.99/mo"
  priceRaw?: number;      // 9.99
  description: string;
  // RC product reference (only present on native/dev-build)
  rcPackage?: any;
};

// Default UI offerings (used when RC isn't available — i.e. Expo Go / web).
const DEFAULT_OFFERINGS: Offering[] = [
  {
    id: 'consumer_monthly',
    plan: 'consumer',
    title: 'Consumer Plan',
    price: '$9.99/mo',
    priceRaw: 9.99,
    description: '10 letters/month, full Vault, OCR scanner, PDF export',
  },
  {
    id: 'family_monthly',
    plan: 'family',
    title: 'Family Plan',
    price: '$19.99/mo',
    priceRaw: 19.99,
    description: 'Unlimited letters, Custody Copilot, all Consumer features',
  },
];

export async function getOfferings(): Promise<Offering[]> {
  if (!NATIVE_RC_AVAILABLE) return DEFAULT_OFFERINGS;
  const P = lazyLoadPurchases();
  if (!P || !rcConfigured) return DEFAULT_OFFERINGS;
  try {
    const rc = await P.getOfferings();
    const current = rc?.current;
    if (!current?.availablePackages?.length) return DEFAULT_OFFERINGS;
    return current.availablePackages.map((pkg: any): Offering => {
      const planMatch = (pkg.product?.identifier || '').toLowerCase();
      const plan: SubscriptionPlan = planMatch.includes('family') ? 'family' : 'consumer';
      return {
        id: pkg.identifier,
        plan,
        title: pkg.product?.title || (plan === 'family' ? 'Family Plan' : 'Consumer Plan'),
        price: pkg.product?.priceString || '',
        priceRaw: pkg.product?.price,
        description: pkg.product?.description || '',
        rcPackage: pkg,
      };
    });
  } catch (e) {
    console.warn('[Purchases] getOfferings failed', e);
    return DEFAULT_OFFERINGS;
  }
}

/**
 * Purchase or upgrade. On native+dev build → RevenueCat IAP.
 * On Expo Go / web → falls back to dummy Stripe checkout (currently calls the
 * mock /api/subscription/update endpoint for parity).
 */
export async function purchasePlan(offering: Offering): Promise<{ success: boolean; via: 'revenuecat' | 'stripe-stub'; }> {
  // Native real purchase
  if (NATIVE_RC_AVAILABLE && offering.rcPackage) {
    const P = lazyLoadPurchases();
    if (P) {
      try {
        const { customerInfo } = await P.purchasePackage(offering.rcPackage);
        // Sync entitlements to backend
        const activeEntitlements = Object.keys(customerInfo?.entitlements?.active || {});
        await api.syncRevenueCat({
          rc_user_id: customerInfo?.originalAppUserId || '',
          active_entitlements: activeEntitlements,
          plan: offering.plan,
        });
        return { success: true, via: 'revenuecat' };
      } catch (e: any) {
        if (e?.userCancelled) return { success: false, via: 'revenuecat' };
        console.warn('[Purchases] purchase failed', e);
        throw new Error(e?.message || 'Purchase failed');
      }
    }
  }

  // Stripe fallback (currently DUMMY — calls mock endpoint, real Stripe TODO)
  try {
    const res = await api.stripeCheckoutSession({ plan: offering.plan, currency: 'usd' });
    if (res.url && res.url !== 'dummy') {
      // Real Stripe — open browser
      await Linking.openURL(res.url);
      return { success: true, via: 'stripe-stub' };
    }
    // Dummy path — call mock /subscription/update for now
    await api.updateSubscription(offering.plan);
    Alert.alert(
      'Subscription Activated (Test Mode)',
      `Your ${offering.title} is active for testing. Real billing (RevenueCat IAP / Stripe Checkout) is wired and will go live once Apple/Google products are configured + Stripe key is set.`
    );
    return { success: true, via: 'stripe-stub' };
  } catch (e: any) {
    throw new Error(e?.message || 'Could not complete purchase');
  }
}

/** Try to restore prior purchases. Native only — Stripe-stub no-op. */
export async function restorePurchases(): Promise<boolean> {
  if (!NATIVE_RC_AVAILABLE) {
    Alert.alert('Restore Purchases', 'Restore is only available on iOS / Android dev builds with RevenueCat.');
    return false;
  }
  const P = lazyLoadPurchases();
  if (!P) return false;
  try {
    const customerInfo = await P.restorePurchases();
    const activeEntitlements = Object.keys(customerInfo?.entitlements?.active || {});
    if (activeEntitlements.length) {
      await api.syncRevenueCat({
        rc_user_id: customerInfo?.originalAppUserId || '',
        active_entitlements: activeEntitlements,
        plan: activeEntitlements.includes('family') ? 'family' : 'consumer',
      });
      return true;
    }
    return false;
  } catch (e) {
    console.warn('[Purchases] restore failed', e);
    return false;
  }
}

export const PurchasesEnv = {
  isExpoGo: IS_EXPO_GO,
  isWeb: IS_WEB,
  rcAvailable: NATIVE_RC_AVAILABLE,
};

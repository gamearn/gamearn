import { Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';

// Using live Android AdMob unit IDs.
export const USE_TEST_ADS = false;

// Kept disabled until AdMob policy compliance for VP reward claims is confirmed.
export const ENABLE_REWARD_CLAIM_INTERSTITIAL = false;

export const ANDROID_AD_UNITS = {
  appId: 'ca-app-pub-2857679842539464~7839211507',
  banner: 'ca-app-pub-2857679842539464/6417899101',
  interstitial: 'ca-app-pub-2857679842539464/9118929111',
  native: 'ca-app-pub-2857679842539464/8601209310',
};

const IS_EXPO_GO = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

let _adsModule = null;
let _adsChecked = false;
let _initialized = false;
let _initPromise = null;

export function getGoogleMobileAds() {
  if (_adsChecked) return _adsModule;
  _adsChecked = true;
  if (Platform.OS !== 'android' || IS_EXPO_GO) {
    return null;
  }
  try {
    _adsModule = require('react-native-google-mobile-ads');
  } catch {
    _adsModule = null;
  }
  return _adsModule;
}

export function getBannerUnitId() {
  const mod = getGoogleMobileAds();
  if (!mod) return null;
  return USE_TEST_ADS ? mod.TestIds.BANNER : ANDROID_AD_UNITS.banner;
}

export function getInterstitialUnitId() {
  const mod = getGoogleMobileAds();
  if (!mod) return null;
  return USE_TEST_ADS ? mod.TestIds.INTERSTITIAL : ANDROID_AD_UNITS.interstitial;
}

export function getNativeUnitId() {
  const mod = getGoogleMobileAds();
  if (!mod) return null;
  return USE_TEST_ADS ? mod.TestIds.NATIVE : ANDROID_AD_UNITS.native;
}

export async function initAdMob() {
  const mod = getGoogleMobileAds();
  if (!mod) return false;
  if (_initialized) return true;
  if (_initPromise) return _initPromise;
  const mobileAds = mod.default || mod.MobileAds;
  if (typeof mobileAds !== 'function') return false;
  _initPromise = mobileAds()
    .initialize()
    .then(() => {
      _initialized = true;
      return true;
    })
    .catch(() => false);
  return _initPromise;
}

// ── After-Game Interstitial (frequency-capped) ───────────────────────────────
const INTERSTITIAL_COOLDOWN_MS = 45 * 1000; // At most 1 interstitial every 45 seconds
let _interstitialAd = null;
let _interstitialLoaded = false;
let _lastInterstitialShownAt = 0;
let _interstitialRetries = 0;
let _interstitialRetryTimer = null;

export async function preloadAfterGameInterstitial() {
  const mod = getGoogleMobileAds();
  const unitId = getInterstitialUnitId();
  if (!mod || !unitId) return;
  await initAdMob();
  if (_interstitialAd && _interstitialLoaded) return;
  if (_interstitialRetryTimer) {
    clearTimeout(_interstitialRetryTimer);
    _interstitialRetryTimer = null;
  }

  try {
    const ad = mod.InterstitialAd.createForAdRequest(unitId, {
      requestNonPersonalizedAdsOnly: false,
    });
    ad.addAdEventListener(mod.AdEventType.LOADED, () => {
      _interstitialLoaded = true;
      _interstitialRetries = 0;
    });
    ad.addAdEventListener(mod.AdEventType.ERROR, () => {
      _interstitialLoaded = false;
      _interstitialAd = null;
      if (_interstitialRetries < 3) {
        _interstitialRetries += 1;
        _interstitialRetryTimer = setTimeout(() => {
          preloadAfterGameInterstitial().catch(() => {});
        }, 15000);
      }
    });
    ad.addAdEventListener(mod.AdEventType.CLOSED, () => {
      _interstitialLoaded = false;
      _interstitialAd = null;
      _interstitialRetries = 0;
      preloadAfterGameInterstitial().catch(() => {});
    });
    _interstitialAd = ad;
    ad.load();
  } catch {
    _interstitialLoaded = false;
    _interstitialAd = null;
  }
}

export async function showAfterGameInterstitial() {
  const mod = getGoogleMobileAds();
  if (!mod) return false;
  const now = Date.now();
  if (now - _lastInterstitialShownAt < INTERSTITIAL_COOLDOWN_MS) {
    return false;
  }
  if (!_interstitialAd || !_interstitialLoaded) {
    preloadAfterGameInterstitial().catch(() => {});
    return false;
  }
  try {
    _lastInterstitialShownAt = now;
    await _interstitialAd.show();
    return true;
  } catch {
    _interstitialLoaded = false;
    _interstitialAd = null;
    preloadAfterGameInterstitial().catch(() => {});
    return false;
  }
}

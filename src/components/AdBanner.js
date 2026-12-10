import React, { useEffect, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { getGoogleMobileAds, getBannerUnitId, initAdMob } from '../services/admob';

export default function AdBanner({ style }) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const mod = getGoogleMobileAds();
  const unitId = getBannerUnitId();

  useEffect(() => {
    let active = true;
    if (!mod || !unitId) return undefined;
    initAdMob().then((ok) => {
      if (active && ok) setReady(true);
    });
    return () => {
      active = false;
    };
  }, [mod, unitId]);

  if (!mod || !unitId || !ready || failed) {
    return null;
  }

  const { BannerAd, BannerAdSize } = mod;
  const size = BannerAdSize.ANCHORED_ADAPTIVE_BANNER || BannerAdSize.BANNER;

  return (
    <View style={[styles.container, style]}>
      <BannerAd
        unitId={unitId}
        size={size}
        requestOptions={{ requestNonPersonalizedAdsOnly: true }}
        onAdFailedToLoad={() => setFailed(true)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
    paddingVertical: 2,
  },
});

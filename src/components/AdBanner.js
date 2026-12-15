import React, { useEffect, useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { getGoogleMobileAds, getBannerUnitId, initAdMob } from '../services/admob';

export default function AdBanner({ style }) {
  const [ready, setReady] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const retryTimerRef = useRef(null);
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
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, [mod, unitId]);

  if (!mod || !unitId || !ready || hidden) {
    return null;
  }

  const { BannerAd, BannerAdSize } = mod;
  const size = BannerAdSize.ANCHORED_ADAPTIVE_BANNER || BannerAdSize.BANNER;

  const handleFailed = () => {
    setHidden(true);
    if (retryCount < 4) {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = setTimeout(() => {
        setRetryCount((c) => c + 1);
        setHidden(false);
      }, 15000);
    }
  };

  return (
    <View style={[styles.container, style]}>
      <BannerAd
        key={`banner-${retryCount}`}
        unitId={unitId}
        size={size}
        requestOptions={{ requestNonPersonalizedAdsOnly: false }}
        onAdLoaded={() => setHidden(false)}
        onAdFailedToLoad={handleFailed}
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

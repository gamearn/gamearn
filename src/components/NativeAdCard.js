import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Image, StyleSheet } from 'react-native';
import { getGoogleMobileAds, getNativeUnitId, initAdMob } from '../services/admob';

export default function NativeAdCard({ style }) {
  const [nativeAd, setNativeAd] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const retryTimerRef = useRef(null);
  const mod = getGoogleMobileAds();
  const unitId = getNativeUnitId();

  useEffect(() => {
    let mounted = true;
    let loadedAd = null;
    if (!mod || !unitId) return undefined;

    (async () => {
      const ok = await initAdMob();
      if (!ok || !mounted) return;
      try {
        const ad = await mod.NativeAd.createForAdRequest(unitId, {
          requestNonPersonalizedAdsOnly: false,
        });
        if (!mounted) {
          ad?.destroy?.();
          return;
        }
        loadedAd = ad;
        setNativeAd(ad);
      } catch {
        if (mounted) {
          setNativeAd(null);
          if (attempt < 4) {
            retryTimerRef.current = setTimeout(() => {
              if (mounted) setAttempt((a) => a + 1);
            }, 15000);
          }
        }
      }
    })();

    return () => {
      mounted = false;
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      loadedAd?.destroy?.();
    };
  }, [mod, unitId, attempt]);

  if (!mod || !nativeAd) {
    return null;
  }

  const { NativeAdView, NativeAsset, NativeAssetType, NativeMediaView } = mod;

  return (
    <View style={[styles.outer, style]}>
      <NativeAdView nativeAd={nativeAd} style={styles.card}>
        <View style={styles.badgeRow}>
          <View style={styles.adBadge}>
            <Text style={styles.adBadgeText}>AD</Text>
          </View>
          {nativeAd.advertiser ? (
            <NativeAsset assetType={NativeAssetType.ADVERTISER}>
              <Text style={styles.advertiser} numberOfLines={1}>
                {nativeAd.advertiser}
              </Text>
            </NativeAsset>
          ) : (
            <Text style={styles.advertiser}>Sponsored</Text>
          )}
        </View>

        <View style={styles.headerRow}>
          {nativeAd.icon?.url ? (
            <NativeAsset assetType={NativeAssetType.ICON}>
              <Image source={{ uri: nativeAd.icon.url }} style={styles.icon} />
            </NativeAsset>
          ) : null}
          <View style={styles.titleWrap}>
            <NativeAsset assetType={NativeAssetType.HEADLINE}>
              <Text style={styles.headline} numberOfLines={2}>
                {nativeAd.headline}
              </Text>
            </NativeAsset>
            {nativeAd.body ? (
              <NativeAsset assetType={NativeAssetType.BODY}>
                <Text style={styles.body} numberOfLines={2}>
                  {nativeAd.body}
                </Text>
              </NativeAsset>
            ) : null}
          </View>
        </View>

        {nativeAd.mediaContent ? (
          <NativeMediaView style={styles.media} resizeMode="cover" />
        ) : null}

        {nativeAd.callToAction ? (
          <NativeAsset assetType={NativeAssetType.CALL_TO_ACTION}>
            <View style={styles.ctaBtn}>
              <Text style={styles.ctaText}>{nativeAd.callToAction}</Text>
            </View>
          </NativeAsset>
        ) : null}
      </NativeAdView>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    width: '100%',
    marginVertical: 10,
  },
  card: {
    width: '100%',
    backgroundColor: 'rgba(15, 23, 42, 0.92)',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.22)',
    padding: 12,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
    gap: 8,
  },
  adBadge: {
    backgroundColor: 'rgba(245, 158, 11, 0.2)',
    borderColor: 'rgba(245, 158, 11, 0.5)',
    borderWidth: 1,
    borderRadius: 5,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  adBadgeText: {
    color: '#FBBF24',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  advertiser: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '600',
    flex: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  icon: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  titleWrap: {
    flex: 1,
  },
  headline: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '800',
  },
  body: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 2,
  },
  media: {
    width: '100%',
    height: 140,
    borderRadius: 12,
    marginTop: 10,
    overflow: 'hidden',
  },
  ctaBtn: {
    marginTop: 10,
    backgroundColor: '#00E5FF',
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaText: {
    color: '#061224',
    fontSize: 13,
    fontWeight: '800',
  },
});

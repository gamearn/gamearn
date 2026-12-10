import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Alert, ActivityIndicator, TextInput, Linking, Modal, KeyboardAvoidingView, Platform } from 'react-native';
import { Swords, Settings, ArrowLeft, Wallet, Cpu, Users, Layers, Star, Lock } from 'lucide-react-native';
import ActiveMatchBanner from '../../components/ActiveMatchBanner';
import BrandLogo from '../../components/BrandLogo';
import GAButton from '../../components/GAButton';
import GACard from '../../components/GACard';
import AdBanner from '../../components/AdBanner';
import NativeAdCard from '../../components/NativeAdCard';
import { preloadAfterGameInterstitial } from '../../services/admob';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { matchmaking } from '../../services/api';
import { GamearnSocket } from '../../services/gamearnSocket';
import { valuePointsFromKobo, valuePointsFromNaira, koboToN, naira, nairaToKobo } from '../../config/appConfig';

// Custom stakes: backend caps entry fees at 500000 kobo.
const MIN_AMOUNT_N = 50;
const MAX_AMOUNT_N = 5000;
const QUICK_AMOUNTS = [100, 500, 2000, 5000];

function parseAmount(raw) {
  const n = Number(String(raw || '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
}

const GAME_TYPE = { whot: 'whot', ludo: 'ludo', ayo: 'ayo', draft: 'draughts' };

export default function GameLobbyScreen({ route, navigation }) {
  const { theme, isDark } = useTheme();
  const { userProfile } = useAuth();

  const { gameId = 'whot', gameName = 'Whot Naija', targetScreen = 'WhotGame', setupTarget = 'GameSetup' } = route.params || {};
  const gameType = GAME_TYPE[gameId] || GAME_TYPE.whot;

  const [amountText, setAmountText] = useState('500');
  const [isSearching, setIsSearching] = useState(false);
  const [queueLen, setQueueLen] = useState(0);
  const sockRef = useRef(null);
  const queuedRef = useRef(false); // true while we sit in the server's matchmaking queue

  const [selectedTimer, setSelectedTimer] = useState('2m');
  const [tokenCount, setTokenCount] = useState(4);
  const [playerCount, setPlayerCount] = useState(gameId === 'whot' ? 3 : 4);
  const [playOption, setPlayOption] = useState('continuous');
  const [playerColor, setPlayerColor] = useState('white');
  const [cardCount, setCardCount] = useState(6);
  const [enableSpecialCards, setEnableSpecialCards] = useState(true);
  const [specialCards, setSpecialCards] = useState({
    1: true,
    2: true,
    5: true,
    8: true,
    14: true,
    20: true,
  });
  const [seedCount, setSeedCount] = useState(4);
  const [showDevGateModal, setShowDevGateModal] = useState(false);
  const [devCodeInput, setDevCodeInput] = useState('');
  const [devCodeError, setDevCodeError] = useState('');

  const nulled = [1, 2, 5, 8, 14]
    .filter((num) => specialCards[num] === false)
    .map(String);
  const removed = specialCards[20] === false ? ['20'] : [];

  const isLudo = gameType === 'ludo' || targetScreen === 'LudoGame' || gameName.toLowerCase().includes('ludo');
  const isDraft = gameType === 'draughts' || gameType === 'draft' || targetScreen === 'DraughtsGame' || gameName.toLowerCase().includes('draft') || gameName.toLowerCase().includes('dráfù');
  const isWhot = gameType === 'whot' || targetScreen === 'WhotGame' || gameName.toLowerCase().includes('whot');
  const isAyo = gameType === 'ayo' || targetScreen === 'AyoGame' || gameName.toLowerCase().includes('ayo');

  const amountN = parseAmount(amountText);
  const selectedFee = nairaToKobo(amountN);
  const amountValid = amountN >= MIN_AMOUNT_N && amountN <= MAX_AMOUNT_N;
  const balanceNaira = Number(userProfile?.walletBalance ?? userProfile?.valuePoints ?? 0);
  const balanceKobo = Math.round(balanceNaira * 100);

  const handleBack = () => {
    navigation.navigate('MainTabs');
  };

  // Leave the server queue if we joined it and were not matched. Without this a
  // player who gives up stays queued, and the next searcher is paired with them.
  const leaveQueue = () => {
    if (!queuedRef.current) return;
    queuedRef.current = false;
    matchmaking.leave(gameType).catch(() => { });
  };

  const cleanup = () => {
    setIsSearching(false);
    setQueueLen(0);
    sockRef.current?.disconnect();
    sockRef.current = null;
  };

  useEffect(() => {
    preloadAfterGameInterstitial().catch(() => { });
    return () => { leaveQueue(); cleanup(); };
  }, []);

  const navigateToMatch = (p) => {
    sockRef.current?.disconnect();
    sockRef.current = null;
    setIsSearching(false);
    navigation.navigate(targetScreen, {
      mode: 'multiplayer',
      gameId,
      roomId: p.roomId,
      entryFee: p.entryFee,
      prizePool: p.prizePool,
      opponent: p.opponent,
      timer: selectedTimer,
      tokenCount,
      playerCount,
      tokens: tokenCount,
      players: playerCount,
      playerColor,
      option: playOption,
      cardCount,
      enableSpecialCards,
      specialCards,
      nulled,
      removed,
      seedCount,
    });
  };

  const joinQueue = async (fee) => {
    try {
      const res = await matchmaking.join({
        gameType,
        entryFee: fee,
        rated: true,
        playerCount: 2,
      });
      if (res?.status === 'already_in_room' && res.roomId) {
        navigateToMatch({ roomId: res.roomId, entryFee: fee, prizePool: 0, opponent: null });
        return true;
      }
      queuedRef.current = true;
      if (res) setQueueLen(res.position || 0);
      return true;
    } catch (err) {
      queuedRef.current = false;
      cleanup();
      Alert.alert('Matchmaking failed', err?.message || 'Could not join the queue.');
      return false;
    }
  };

  const buildChallengeMatchOptions = () => ({
    timer: selectedTimer,
    tokenCount,
    playerCount,
    tokens: tokenCount,
    players: playerCount,
    option: playOption,
    playerColor,
    cardCount,
    cards: cardCount,
    startCards: cardCount,
    startingCards: cardCount,
    enableSpecialCards,
    specialCards,
    nulled,
    removed,
    seedCount,
  });

  const handleOpenChallengeHub = () => {
    setDevCodeInput('');
    setDevCodeError('');
    setShowDevGateModal(true);
  };

  const handleUnlockChallengeHub = () => {
    if (devCodeInput.trim() !== 'gamearn3011') {
      setDevCodeError('Invalid testing code. Developer access only.');
      return;
    }
    setShowDevGateModal(false);
    setDevCodeInput('');
    setDevCodeError('');
    navigation.navigate('ChallengeHub', {
      gameType,
      tab: 'create',
      matchOptions: buildChallengeMatchOptions(),
    });
  };

  const handlePlayVsOba = () => {
    navigation.navigate(targetScreen, {
      stake: 0,
      vsOba: true,
      timer: selectedTimer,
      tokenCount,
      playerCount,
      tokens: tokenCount,
      players: playerCount,
      option: playOption,
      playerColor,
      cardCount,
      cards: cardCount,
      startCards: cardCount,
      startingCards: cardCount,
      enableSpecialCards,
      specialCards,
      nulled,
      removed,
      seedCount,
      gameId,
      gameName,
      resetKey: Date.now(),
    });
  };

  const handleQuickMatch = () => {
    if (!userProfile) {
      Alert.alert('Sign in required', 'Create an account to play quick matches.', [
        { text: 'OK', onPress: () => navigation.navigate('Login') },
      ]);
      return;
    }

    setIsSearching(true);
    setQueueLen(1);

    let matchHandled = false;

    const launchMatch = (p = null) => {
      if (matchHandled) return;
      matchHandled = true;
      if (p && p.roomId) {
        queuedRef.current = false; // the server already took us out of the queue
      } else {
        leaveQueue();
      }
      cleanup();
      setIsSearching(false);

      if (p && p.roomId) {
        navigateToMatch(p);
      } else {
        navigation.navigate(targetScreen, {
          stake: 0,
          vsOba: true,
          timer: selectedTimer,
          tokenCount,
          playerCount,
          tokens: tokenCount,
          players: playerCount,
          option: playOption,
          playerColor,
          cardCount,
          cards: cardCount,
          startCards: cardCount,
          startingCards: cardCount,
          enableSpecialCards,
          specialCards,
          nulled,
          removed,
          seedCount,
          gameId,
          gameName,
          isQuickMatch: true,
          resetKey: Date.now(),
        });
      }
    };

    // The server pairs you with a real player, or fills the match with a bot,
    // after about 12s. Only fall back to local practice if that never arrives.
    const fallbackTimer = setTimeout(() => {
      launchMatch();
    }, 20000);

    try {
      const sock = new GamearnSocket({
        onConnected: () => {
          joinQueue(0).then((ok) => {
            if (!ok) {
              // joinQueue already showed the error and reset the UI.
              clearTimeout(fallbackTimer);
              matchHandled = true;
            }
          });
        },
        onMatchFound: (p) => {
          clearTimeout(fallbackTimer);
          launchMatch(p);
        },
        onError: (_msg) => {
          clearTimeout(fallbackTimer);
          launchMatch();
        },
      });
      sockRef.current = sock;
      sock.connect().catch(() => {
        clearTimeout(fallbackTimer);
        launchMatch();
      });
    } catch (_err) {
      clearTimeout(fallbackTimer);
      launchMatch();
    }
  };

  const cancelSearch = () => {
    matchmaking.leave(gameType).catch(() => { });
    cleanup();
  };

  const startPractice = () => {
    if (!userProfile) {
      Alert.alert('Sign in required', 'Create an account to play practice games.');
      return;
    }
    navigation.navigate(targetScreen, {
      mode: 'practice',
      gameId,
      timer: selectedTimer,
      tokenCount,
      playerCount,
      tokens: tokenCount,
      players: playerCount,
      playerColor,
      cardCount,
      enableSpecialCards,
      specialCards,
      nulled,
      removed,
      seedCount,
    });
  };

  const openDeposit = () => {
    if (!userProfile) {
      Alert.alert('Sign in required', 'Create an account to top up.');
      return;
    }
    // navigation.navigate('BuyValuePoints');
    Linking.openURL('https://www.gamearn.app').catch(() => {});
  };

  return (
    <ScrollView contentContainerStyle={[styles.container, { backgroundColor: theme.bg }]}>
      <TouchableOpacity onPress={handleBack} style={styles.backBtn}>
        <ArrowLeft size={24} color={theme.textPrimary} />
      </TouchableOpacity>

      <View style={styles.header}>
        <BrandLogo size={48} variant="icon" />
        <Text style={[styles.title, { color: theme.textPrimary }]}>{gameName}</Text>
        <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
          Configure match settings below and play vs Oba or challenge a player
        </Text>
      </View>

      {/* Rejoin Unfinished Match Banner for this game */}
      <ActiveMatchBanner navigation={navigation} gameId={gameId} style={{ marginHorizontal: 0, marginTop: 0, marginBottom: 16 }} />

      {/* Acquired points */}
      <View style={styles.walletRow}>
        <Wallet size={18} color={theme.accent} />
        <Text style={[styles.walletText, { color: theme.textPrimary }]}>
          Acquired Value Points: {valuePointsFromNaira(balanceNaira).toLocaleString()} VP
        </Text>
      </View>

      <NativeAdCard style={{ marginTop: 0, marginBottom: 14 }} />

      {/* INLINE CUSTOM SETUP CARD SECTION */}
      <View style={styles.inlineSetupCard}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <View style={styles.inlineSetupHeader}>
            <Settings size={18} color="#00E5FF" />
            <Text style={styles.inlineSetupTitle}>{isWhot ? 'Game Setup' : 'Match Settings'}</Text>
          </View>
        </View>

        {/* Non-Whot Turn Timer Selector */}
        {!isWhot && (
          <View style={styles.setupFieldBlock}>
            <Text style={styles.setupFieldLabel}>Turn Timer: <Text style={{ color: '#00E5FF', fontWeight: '900' }}>{selectedTimer === '2m' ? '2 min' : selectedTimer}</Text></Text>
            <View style={styles.pillsRow}>
              {['30s', '1m', '2m', '3m'].map((t) => (
                <TouchableOpacity
                  key={t}
                  onPress={() => setSelectedTimer(t)}
                  style={[styles.pillBtn, selectedTimer === t && styles.pillBtnActiveCyan]}
                >
                  <Text style={[styles.pillBtnText, selectedTimer === t && styles.pillBtnTextActive]}>{t}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        {/* Ludo Specific Inline Setup */}
        {isLudo && (
          <>
            <View style={styles.setupFieldBlock}>
              <Text style={styles.setupFieldLabel}>Players Selection: <Text style={{ color: '#00E5FF', fontWeight: '900' }}>{playerCount} Players</Text></Text>
              <View style={styles.pillsRow}>
                {[2, 4].map((num) => (
                  <TouchableOpacity
                    key={num}
                    onPress={() => setPlayerCount(num)}
                    style={[styles.pillBtn, playerCount === num && styles.pillBtnActiveCyan, { flex: 1 }]}
                  >
                    <Text style={[styles.pillBtnText, playerCount === num && styles.pillBtnTextActive]}>👥 {num} Players</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            <View style={styles.setupFieldBlock}>
              <Text style={styles.setupFieldLabel}>Tokens per Player: <Text style={{ color: '#FFB800', fontWeight: '900' }}>{tokenCount} Token{tokenCount > 1 ? 's' : ''}</Text></Text>
              <View style={styles.pillsRow}>
                {[1, 2, 3, 4].map((num) => (
                  <TouchableOpacity
                    key={num}
                    onPress={() => setTokenCount(num)}
                    style={[styles.pillBtn, tokenCount === num && styles.pillBtnActiveYellow]}
                  >
                    <Text style={[styles.pillBtnText, tokenCount === num && styles.pillBtnTextActiveDark]}>{num}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          </>
        )}

        {/* Draft Specific Inline Setup - coin toss decides */}
        {isDraft && (
          <View style={styles.setupFieldBlock}>
            <Text style={styles.setupFieldLabel}>Board Side & 1st Turn: <Text style={{ color: '#F59E0B', fontWeight: '900' }}>🪙 Coin Toss</Text></Text>
            <View style={{ marginTop: 8, padding: 12, borderRadius: 10, backgroundColor: 'rgba(245, 158, 11, 0.12)', borderWidth: 1, borderColor: 'rgba(245, 158, 11, 0.3)' }}>
              <Text style={{ color: '#F59E0B', fontWeight: '800', fontSize: 13, textAlign: 'center' }}>
                🪙 Pre-match coin toss decides who takes which side and who moves first!
              </Text>
            </View>
          </View>
        )}

        {/* Whot Complete Game Setup (Moved from WhotSetupScreen) */}
        {isWhot && (
          <View style={{ gap: 18 }}>
            {/* Players Selection */}
            <View style={styles.setupFieldBlock}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Users size={16} color="#00E5FF" />
                <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '800' }}>Players Selection</Text>
              </View>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
                {[2, 3, 4, 5].map((num) => (
                  <TouchableOpacity
                    key={num}
                    activeOpacity={0.85}
                    onPress={() => setPlayerCount(num)}
                    style={[
                      styles.pillBtn,
                      { flex: 1, paddingVertical: 12 },
                      playerCount === num && styles.pillBtnActiveCyan,
                    ]}
                  >
                    <Text style={[styles.pillBtnText, playerCount === num && styles.pillBtnTextActive]}>
                      {num}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            {/* Play Options */}
            <View style={styles.setupFieldBlock}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Layers size={16} color="#00E5FF" />
                <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '800' }}>Play Options</Text>
              </View>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
                <TouchableOpacity
                  activeOpacity={0.85}
                  onPress={() => setPlayOption('continuous')}
                  style={[
                    styles.pillBtn,
                    { flex: 1, paddingVertical: 12 },
                    playOption === 'continuous' && styles.pillBtnActiveCyan,
                  ]}
                >
                  <Text style={[styles.pillBtnText, playOption === 'continuous' && styles.pillBtnTextActive]}>
                    Continuous
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.85}
                  onPress={() => setPlayOption('finish')}
                  style={[
                    styles.pillBtn,
                    { flex: 1, paddingVertical: 12 },
                    playOption === 'finish' && styles.pillBtnActiveCyan,
                  ]}
                >
                  <Text style={[styles.pillBtnText, playOption === 'finish' && styles.pillBtnTextActive]}>
                    Finish and count
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Starting Cards Slider */}
            <View style={styles.setupFieldBlock}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Layers size={16} color="#00E5FF" />
                  <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '800' }}>Starting Cards</Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Text style={{ color: '#64748B', fontSize: 12, fontWeight: '600' }}>Cards per player </Text>
                  <Text style={{ color: '#00E5FF', fontSize: 15, fontWeight: '900' }}>{cardCount}</Text>
                </View>
              </View>

              <View style={{ paddingHorizontal: 8, paddingTop: 10, paddingBottom: 4, position: 'relative' }}>
                <View style={{ height: 4, backgroundColor: 'rgba(255, 255, 255, 0.12)', borderRadius: 2, position: 'absolute', top: 18, left: 18, right: 18 }} />
                <View
                  style={{
                    height: 4,
                    backgroundColor: '#00E5FF',
                    borderRadius: 2,
                    position: 'absolute',
                    top: 18,
                    left: 18,
                    width: `${Math.max(0, Math.min(100, ((cardCount - 3) / 5) * 100))}%`,
                  }}
                />
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  {[3, 4, 5, 6, 7, 8].map((val) => (
                    <TouchableOpacity
                      key={val}
                      onPress={() => setCardCount(val)}
                      style={{ alignItems: 'center', width: 36 }}
                    >
                      <View
                        style={[
                          {
                            width: 18,
                            height: 18,
                            borderRadius: 9,
                            backgroundColor: '#1E293B',
                            borderWidth: 2,
                            borderColor: 'rgba(255, 255, 255, 0.25)',
                            marginBottom: 6,
                          },
                          cardCount === val && {
                            backgroundColor: '#00E5FF',
                            borderColor: '#FFFFFF',
                            transform: [{ scale: 1.2 }],
                          },
                        ]}
                      />
                      <Text
                        style={[
                          { color: '#64748B', fontSize: 12, fontWeight: '700' },
                          cardCount === val && { color: '#00E5FF', fontWeight: '900' },
                        ]}
                      >
                        {val}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            </View>

            {/* Turn Timer Slider */}
            <View style={styles.setupFieldBlock}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '800' }}>Turn Timer</Text>
                <Text style={{ color: '#00E5FF', fontSize: 15, fontWeight: '900' }}>{selectedTimer}</Text>
              </View>

              <View style={{ paddingHorizontal: 8, paddingTop: 10, paddingBottom: 4, position: 'relative' }}>
                <View style={{ height: 4, backgroundColor: 'rgba(255, 255, 255, 0.12)', borderRadius: 2, position: 'absolute', top: 18, left: 18, right: 18 }} />
                <View
                  style={{
                    height: 4,
                    backgroundColor: '#00E5FF',
                    borderRadius: 2,
                    position: 'absolute',
                    top: 18,
                    left: 18,
                    width: `${selectedTimer === '30s' ? 0 : selectedTimer === '1m' ? 33 : selectedTimer === '2m' ? 66 : 100}%`,
                  }}
                />
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  {['30s', '1m', '2m', '3m'].map((tVal) => (
                    <TouchableOpacity
                      key={tVal}
                      onPress={() => setSelectedTimer(tVal)}
                      style={{ alignItems: 'center', width: 36 }}
                    >
                      <View
                        style={[
                          {
                            width: 18,
                            height: 18,
                            borderRadius: 9,
                            backgroundColor: '#1E293B',
                            borderWidth: 2,
                            borderColor: 'rgba(255, 255, 255, 0.25)',
                            marginBottom: 6,
                          },
                          selectedTimer === tVal && {
                            backgroundColor: '#00E5FF',
                            borderColor: '#FFFFFF',
                            transform: [{ scale: 1.2 }],
                          },
                        ]}
                      />
                      <Text
                        style={[
                          { color: '#64748B', fontSize: 12, fontWeight: '700' },
                          selectedTimer === tVal && { color: '#00E5FF', fontWeight: '900' },
                        ]}
                      >
                        {tVal}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            </View>

            {/* Special Cards Rules */}
            <View style={{ marginTop: 4 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Star size={16} color="#FF5500" />
                  <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 14 }}>Special Cards Rules</Text>
                </View>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <TouchableOpacity
                    onPress={() => setSpecialCards({ 1: true, 2: true, 5: true, 8: true, 14: true, 20: true })}
                    style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.08)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' }}
                  >
                    <Text style={{ color: '#00E5FF', fontSize: 11, fontWeight: '800' }}>All ON</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setSpecialCards({ 1: false, 2: false, 5: false, 8: false, 14: false, 20: false })}
                    style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.08)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' }}
                  >
                    <Text style={{ color: '#00E5FF', fontSize: 11, fontWeight: '800' }}>All OFF</Text>
                  </TouchableOpacity>
                </View>
              </View>

              <Text style={{ color: '#94A3B8', fontSize: 11, lineHeight: 15, marginBottom: 8 }}>
                Turning off a card turns it into a normal card (e.g. 2 has no pick 2). Turning off Whot 20 removes it completely from the deck for both players and Oba.
              </Text>

              {/* Tabulated Special Card Rules */}
              <View style={styles.tableWrap}>
                <View style={styles.tableHeaderRow}>
                  <Text style={[styles.tableColHeader, { width: 62 }]}>CARD #</Text>
                  <Text style={[styles.tableColHeader, { flex: 1, paddingHorizontal: 6 }]}>SPECIAL RULE</Text>
                  <Text style={[styles.tableColHeader, { width: 96, textAlign: 'center' }]}>CONTROL</Text>
                </View>

                {[
                  { num: 1, name: 'Hold On', desc: 'Plays again immediately' },
                  { num: 2, name: 'Pick Two', desc: 'Next player draws 2 cards' },
                  { num: 5, name: 'Pick Three', desc: 'Next player draws 3 cards' },
                  { num: 8, name: 'Suspension', desc: 'Next player skips turn' },
                  { num: 14, name: 'General Market', desc: 'All opponents draw 1 card' },
                  { num: 20, name: 'Whot 20', desc: 'Wildcard (OFF removes from game)' },
                ].map((item, idx, arr) => {
                  const isEnabled = specialCards[item.num] !== false;
                  const isLast = idx === arr.length - 1;
                  return (
                    <View
                      key={item.num}
                      style={[
                        styles.tableRow,
                        isLast && { borderBottomWidth: 0 },
                        !isEnabled && { backgroundColor: 'rgba(239, 68, 68, 0.04)' },
                      ]}
                    >
                      <View style={{ width: 62, flexDirection: 'row', alignItems: 'center' }}>
                        <View style={[styles.tableCardBadge, !isEnabled && styles.tableCardBadgeDisabled]}>
                          <Text style={[styles.tableCardBadgeText, !isEnabled && { color: '#64748B' }]}>
                            {item.num}
                          </Text>
                        </View>
                      </View>

                      <View style={{ flex: 1, paddingHorizontal: 6 }}>
                        <Text style={[styles.tableCardName, !isEnabled && { color: '#94A3B8' }]}>
                          {item.name}
                        </Text>
                        <Text style={[styles.tableCardDesc, !isEnabled && { color: '#EF4444' }]}>
                          {isEnabled
                            ? item.desc
                            : item.num === 20
                            ? '🚫 Removed from deck'
                            : '⚪ Normal card (No effect)'}
                        </Text>
                      </View>

                      <View style={{ width: 96, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
                        <View style={styles.toggleSegmentContainer}>
                          <TouchableOpacity
                            activeOpacity={0.8}
                            onPress={() => setSpecialCards((prev) => ({ ...prev, [item.num]: true }))}
                            style={[
                              styles.toggleSegmentBtn,
                              isEnabled && styles.toggleSegmentBtnOn,
                            ]}
                          >
                            <Text style={[styles.toggleSegmentText, isEnabled && styles.toggleSegmentTextActive]}>
                              ON
                            </Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            activeOpacity={0.8}
                            onPress={() => setSpecialCards((prev) => ({ ...prev, [item.num]: false }))}
                            style={[
                              styles.toggleSegmentBtn,
                              !isEnabled && styles.toggleSegmentBtnOff,
                            ]}
                          >
                            <Text style={[styles.toggleSegmentText, !isEnabled && styles.toggleSegmentTextActive]}>
                              OFF
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    </View>
                  );
                })}
              </View>
            </View>
          </View>
        )}

        {/* Ayo Specific Inline Setup */}
        {isAyo && (
          <View style={styles.setupFieldBlock}>
            <Text style={styles.setupFieldLabel}>Seeds per Pit: <Text style={{ color: '#00E5FF', fontWeight: '900' }}>{seedCount} Seeds</Text></Text>
            <View style={styles.pillsRow}>
              {[3, 4, 5].map((num) => (
                <TouchableOpacity
                  key={num}
                  onPress={() => setSeedCount(num)}
                  style={[styles.pillBtn, seedCount === num && styles.pillBtnActiveCyan, { flex: 1 }]}
                >
                  <Text style={[styles.pillBtnText, seedCount === num && styles.pillBtnTextActive]}>🌰 {num} Seeds</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}
      </View>

      {/* Button 1: Play vs Oba */}
      <GAButton
        title="Play vs Oba 👑"
        onPress={handlePlayVsOba}
        variant="secondary"
        icon={<Cpu size={20} color={theme.primary} />}
        style={{ marginTop: 24 }}
      />

      {!isSearching ? (
        <>
          {/* Opens the developer testing gate before entering Challenge Hub. */}
          <GAButton
            title="Challenge a Player 🎯"
            onPress={handleOpenChallengeHub}
            variant="outline"
            icon={<Users size={20} color="#FFF" />}
            style={{ marginTop: 12 }}
          />
        </>
      ) : (
        <View style={styles.searchBox}>
          <ActivityIndicator size="large" color={theme.primary} />
          <Text style={[styles.searchText, { color: theme.textPrimary }]}>Searching for an opponent…</Text>
          {queueLen > 0 && (
            <Text style={[styles.searchSub, { color: theme.textSecondary }]}>Queue position: #{queueLen}</Text>
          )}
          <TouchableOpacity onPress={cancelSearch} style={[styles.cancelBtn, { borderColor: theme.danger || '#FF3B30' }]}>
            <Text style={[styles.cancelText, { color: theme.danger || '#FF3B30' }]}>Cancel Search</Text>
          </TouchableOpacity>
        </View>
      )}

      <Modal
        visible={showDevGateModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowDevGateModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.devModalOverlay}
        >
          <View style={[styles.devModalCard, { backgroundColor: theme.cardBg || '#111827', borderColor: theme.cardBorder || 'rgba(255,255,255,0.14)' }]}>
            <View style={styles.devModalIconWrap}>
              <Lock size={26} color="#F59E0B" />
            </View>
            <Text style={[styles.devModalTitle, { color: theme.textPrimary || '#FFFFFF' }]}>
              Development Under Testing
            </Text>
            <Text style={[styles.devModalBody, { color: theme.textSecondary || '#94A3B8' }]}>
              Challenge a Player is currently under testing. Enter the developer testing code to continue.
            </Text>

            <TextInput
              style={[
                styles.devModalInput,
                {
                  color: theme.textPrimary || '#FFFFFF',
                  backgroundColor: theme.inputBg || 'rgba(255,255,255,0.06)',
                  borderColor: devCodeError ? '#EF4444' : (theme.inputBorder || 'rgba(255,255,255,0.18)'),
                },
              ]}
              value={devCodeInput}
              onChangeText={(t) => {
                setDevCodeInput(t);
                if (devCodeError) setDevCodeError('');
              }}
              placeholder="Enter testing code"
              placeholderTextColor={theme.textMuted || '#64748B'}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              returnKeyType="done"
              onSubmitEditing={handleUnlockChallengeHub}
            />

            {!!devCodeError && (
              <Text style={styles.devModalError}>{devCodeError}</Text>
            )}

            <View style={styles.devModalActions}>
              <TouchableOpacity
                onPress={() => setShowDevGateModal(false)}
                style={[styles.devModalCancelBtn, { borderColor: theme.cardBorder || 'rgba(255,255,255,0.18)' }]}
              >
                <Text style={[styles.devModalCancelText, { color: theme.textSecondary || '#CBD5E1' }]}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleUnlockChallengeHub}
                style={styles.devModalUnlockBtn}
              >
                <Text style={styles.devModalUnlockText}>Unlock</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
      <AdBanner style={{ marginTop: 14 }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    padding: 24,
    paddingTop: 65,
  },
  backBtn: {
    marginBottom: 16,
  },
  header: {
    alignItems: 'center',
    marginBottom: 20,
  },
  title: {
    fontSize: 26,
    fontWeight: '800',
    marginTop: 12,
  },
  subtitle: {
    fontSize: 14,
    marginTop: 4,
    textAlign: 'center',
  },
  walletRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.25)',
    backgroundColor: 'rgba(0, 229, 255, 0.06)',
    marginBottom: 16,
  },
  walletText: {
    flex: 1,
    fontSize: 15,
    fontWeight: '800',
  },
  walletAction: {
    fontSize: 13,
    fontWeight: '800',
  },
  setupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 24,
  },
  setupRowText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 14,
  },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1.5,
    paddingHorizontal: 14,
    marginBottom: 8,
  },
  amountPrefix: {
    fontSize: 20,
    fontWeight: '900',
    marginRight: 6,
  },
  amountInput: {
    flex: 1,
    fontSize: 20,
    fontWeight: '800',
    paddingVertical: 12,
  },
  amountHint: {
    fontSize: 12,
    marginBottom: 10,
  },
  quickRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 16,
  },
  quickChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1.5,
  },
  quickChipText: {
    fontWeight: '800',
    fontSize: 13,
  },
  summaryCard: {
    gap: 10,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  note: {
    fontSize: 11,
    lineHeight: 16,
    marginTop: 4,
  },
  searchBox: {
    marginTop: 24,
    alignItems: 'center',
    paddingVertical: 12,
    gap: 10,
  },
  searchText: {
    fontSize: 16,
    fontWeight: '700',
  },
  searchSub: {
    fontSize: 13,
  },
  cancelBtn: {
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1.5,
  },
  cancelText: {
    fontWeight: '800',
    fontSize: 14,
  },
  practiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 18,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.2)',
  },
  inlineSetupCard: {
    backgroundColor: 'rgba(15, 25, 45, 0.75)',
    borderWidth: 1.5,
    borderColor: 'rgba(0, 229, 255, 0.25)',
    borderRadius: 20,
    padding: 16,
    marginBottom: 24,
    gap: 16,
  },
  inlineSetupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.08)',
    paddingBottom: 10,
  },
  inlineSetupTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  setupFieldBlock: {
    gap: 8,
  },
  setupFieldLabel: {
    color: '#94A3B8',
    fontSize: 13,
    fontWeight: '700',
  },
  pillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pillBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillBtnActiveCyan: {
    backgroundColor: '#00E5FF',
    borderColor: '#00E5FF',
    shadowColor: '#00E5FF',
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 4,
  },
  pillBtnActiveYellow: {
    backgroundColor: '#FFB800',
    borderColor: '#FFB800',
    shadowColor: '#FFB800',
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 4,
  },
  pillBtnText: {
    color: '#94A3B8',
    fontSize: 13,
    fontWeight: '700',
  },
  pillBtnTextActive: {
    color: '#070C1B',
    fontWeight: '900',
  },
  pillBtnTextActiveDark: {
    color: '#070C1B',
    fontWeight: '900',
  },
  toggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 6,
    padding: 10,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  tableWrap: {
    marginTop: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    backgroundColor: 'rgba(10, 16, 32, 0.85)',
    overflow: 'hidden',
  },
  tableHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.1)',
  },
  tableColHeader: {
    color: '#00E5FF',
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.06)',
  },
  tableCardBadge: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: 'rgba(0, 229, 255, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tableCardBadgeDisabled: {
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  tableCardBadgeText: {
    color: '#00E5FF',
    fontSize: 14,
    fontWeight: '900',
  },
  tableCardName: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  tableCardDesc: {
    color: '#00E5FF',
    fontSize: 10,
    fontWeight: '600',
    marginTop: 2,
  },
  toggleSegmentContainer: {
    flexDirection: 'row',
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    borderRadius: 8,
    padding: 2,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  toggleSegmentBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 40,
  },
  toggleSegmentBtnOn: {
    backgroundColor: '#10B981',
  },
  toggleSegmentBtnOff: {
    backgroundColor: '#EF4444',
  },
  toggleSegmentText: {
    color: '#64748B',
    fontSize: 10,
    fontWeight: '900',
  },
  toggleSegmentTextActive: {
    color: '#FFFFFF',
  },
  devModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  devModalCard: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 20,
    borderWidth: 1,
    padding: 22,
    alignItems: 'center',
  },
  devModalIconWrap: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  devModalTitle: {
    fontSize: 19,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 8,
  },
  devModalBody: {
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 16,
  },
  devModalInput: {
    width: '100%',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    fontWeight: '600',
  },
  devModalError: {
    width: '100%',
    color: '#EF4444',
    fontSize: 12.5,
    fontWeight: '600',
    marginTop: 8,
  },
  devModalActions: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
    marginTop: 18,
  },
  devModalCancelBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  devModalCancelText: {
    fontSize: 14,
    fontWeight: '700',
  },
  devModalUnlockBtn: {
    flex: 1,
    backgroundColor: '#F59E0B',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  devModalUnlockText: {
    color: '#0B1120',
    fontSize: 14,
    fontWeight: '800',
  },
});

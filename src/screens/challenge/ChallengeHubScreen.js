import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  RefreshControl,
  TextInput,
  Platform,
  Image,
  Share,
  KeyboardAvoidingView,
  useWindowDimensions,
} from 'react-native';
import { ArrowLeft, Swords, Check, Trophy, RefreshCw, Users, User, Info, Gamepad2, Target, Dices, Clock, Share2, X } from 'lucide-react-native';
import { LinearGradient } from 'expo-linear-gradient';
import BrandLogo from '../../components/BrandLogo';
import GAButton from '../../components/GAButton';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { challenges } from '../../services/api';
import { GamearnSocket } from '../../services/gamearnSocket';
import { resolveAvatarSource } from '../../utils/avatarPresets';
import { watchChallenges } from '../../utils/challengeWatcher';
import { challengeLink } from '../../config/appConfig';

// gameType -> how to navigate into that game's screen. gameId mirrors the
// GameLobbyScreen convention ('draft' -> draughts) so setup params match.
const GAME_BY_TYPE = {
  whot: { gameId: 'whot', targetScreen: 'WhotGame', name: 'Whot Naija', image: require('../../../assets/games/whot_3d.jpg') },
  ludo: { gameId: 'ludo', targetScreen: 'LudoGame', name: 'Ludo', image: require('../../../assets/games/ludo_3d.jpg') },
  ayo: { gameId: 'ayo', targetScreen: 'AyoGame', name: 'Ayò', image: require('../../../assets/games/ayo_3d.jpg') },
  draughts: { gameId: 'draft', targetScreen: 'DraughtsGame', name: 'Dráfù', image: require('../../../assets/games/draughts_3d.jpg') },
};

// Matches the server's challenge lifetime; only used if it sends no secondsLeft.
const CHALLENGE_TTL_SECONDS = 90;
// Accepted challenges stay visible briefly so a missed push/socket can be recovered.
const CHALLENGE_REJOIN_WINDOW_MS = CHALLENGE_TTL_SECONDS * 1000;

// The deadline is set from the server's "seconds left", so a wrong phone clock
// does not change the countdown.
const withDeadline = (c) => {
  const acceptedAtMs = c.acceptedAt ? Date.parse(c.acceptedAt) : null;
  return {
    ...c,
    expiresAt: c.secondsLeft != null
      ? Date.now() + c.secondsLeft * 1000
      : Date.parse(c.createdAt) + CHALLENGE_TTL_SECONDS * 1000,
    // Accepted challenges linger briefly so a creator can rejoin after a missed push.
    rejoinUntil: acceptedAtMs ? acceptedAtMs + CHALLENGE_REJOIN_WINDOW_MS : null,
  };
};

const isLive = (c) => {
  if (c.status === 'open') return !(c.expiresAt <= Date.now());
  if (c.status === 'accepted') return !!(c.rejoinUntil && c.rejoinUntil > Date.now());
  return false;
};

const formatRemaining = (expiresAt) => {
  const left = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)) || 0;
  return `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
};

// Only the settings that apply to this challenge's game.
const describeSettings = (ch) => {
  const o = ch.options || {};
  const byGame = {
    ludo: [o.playerCount && `${o.playerCount} Players`, o.tokenCount && `${o.tokenCount} Tokens`],
    whot: [o.cardCount && `${o.cardCount} Cards`],
    ayo: [o.seedCount && `${o.seedCount} Seeds`],
  };
  return [o.timer, ...(byGame[ch.gameType] || [])].filter(Boolean).join(' • ');
};

export default function ChallengeHubScreen({ route, navigation }) {
  const { theme, isDark } = useTheme();
  const { user, userProfile } = useAuth();
  const uid = user?.uid;

  // Set when the player arrives from a specific game's lobby: the hub then
  // shows only that game instead of asking again.
  const lockedGameType = GAME_BY_TYPE[route.params?.gameType] ? route.params.gameType : null;
  const routeGameType = lockedGameType || 'whot';
  const lobbyMatchOptions = route.params?.matchOptions || null;

  const [tab, setTab] = useState(['open', 'mine', 'create'].includes(route.params?.tab) ? route.params.tab : 'open'); // open | mine | create
  const [openList, setOpenList] = useState([]);
  const [mineList, setMineList] = useState([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const [createGameType, setCreateGameType] = useState(routeGameType);
  const [creating, setCreating] = useState(false);
  const [opponentUsername, setOpponentUsername] = useState('');
  const [challengeMode, setChallengeMode] = useState('open');
  const usernameInputRef = useRef(null);
  const scrollViewRef = useRef(null);
  const { width: screenWidth } = useWindowDimensions();
  const isNarrow = screenWidth < 360;
  const uiScale = Math.min(1.08, Math.max(0.84, screenWidth / 390));

  const sockRef = useRef(null);
  // Set when the player arrives from a shared challenge link.
  const focusId = route.params?.challengeId;

  // Redraw every second so countdowns move and expired challenges drop off.
  const [, setTick] = useState(0);
  useEffect(() => {
    const ticker = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(ticker);
  }, []);
  const liveOpen = openList.filter(isLive);
  const liveMine = mineList.filter(isLive);

  // Normalize the many shapes a list endpoint can return after apiClient has
  // already unwrapped the { success, data } envelope.
  const normalizeList = (value) => {
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') {
      for (const key of ['challenges', 'data', 'items', 'list', 'open', 'mine']) {
        if (Array.isArray(value[key])) return value[key];
      }
    }
    return [];
  };

  const loadAll = useCallback(async (showError = false) => {
    const [openRes, mineRes] = await Promise.allSettled([challenges.list(lockedGameType), challenges.my()]);

    const openOk = openRes.status === 'fulfilled';
    const mineOk = mineRes.status === 'fulfilled';
    if (openOk) setOpenList(normalizeList(openRes.value).map(withDeadline));
    if (mineOk) {
      const mine = normalizeList(mineRes.value).map(withDeadline);
      // My Challenges shows my open/live challenges, plus recently accepted ones
      // (rejoin window) so a creator who missed the push/socket can still get in.
      const visible = mine.filter(
        (c) =>
          (c.status === 'open' && c.creatorUid === uid) ||
          (c.status === 'accepted' && (c.creatorUid === uid || c.acceptedUid === uid)),
      );
      watchChallenges(visible);
      setMineList(lockedGameType ? visible.filter((c) => c.gameType === lockedGameType) : visible);
    }

    if (!openOk || !mineOk) {
      const reason = !openOk
        ? openRes.reason?.message || 'Could not load open challenges'
        : mineRes.reason?.message || 'Could not load your challenges';
      setLoadError(reason);
      if (showError) Alert.alert('Could not load challenges', reason);
    } else {
      setLoadError(null);
    }
  }, [lockedGameType, uid]);

  // A notification tap while the hub is already open only changes params.
  useEffect(() => {
    const t = route.params?.tab;
    if (['open', 'mine', 'create'].includes(t)) setTab(t);
    if (route.params?.refresh) loadAll();
  }, [route.params?.tab, route.params?.refresh, loadAll]);

  useEffect(() => {
    setLoading(true);
    loadAll().finally(() => setLoading(false));
    // Note: load failures are shown via the error banner (loadError state).

    const sock = new GamearnSocket({
      onConnected: () => { },
      onChallengeCreated: () => loadAll(),
      onChallengeAccepted: () => {
        loadAll();
      },
      // Someone sent me a direct request: refresh and tell me.
      onChallengeRequest: (p) => {
        loadAll();
        setTab('open');
        Alert.alert('Challenge request', `${p?.creatorName || 'A player'} wants to play you at ${GAME_BY_TYPE[p?.gameType]?.name || 'a game'}. Accept or decline it in the Open tab.`);
      },
      onMatchFound: (p) => {
        // Another player accepted MY challenge -> jump straight into the room
        // using the exact same game rules configured in Play vs Oba.
        sockRef.current?.disconnect();
        sockRef.current = null;
        joinRoom(p);
      },
      onError: () => { },
    });
    sockRef.current = sock;
    sock.connect();
    return () => {
      sockRef.current?.disconnect();
      sockRef.current = null;
    };
  }, [loadAll, navigation]);

  // The watcher sends us here when my challenge has been accepted.
  const join = route.params?.join;
  useEffect(() => {
    if (!join) return;
    navigation.setParams({ join: undefined });
    joinRoom(join);
  }, [join?.roomId]);

  const handleBack = () => {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.navigate('MainTabs');
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await loadAll();
    setRefreshing(false);
  };

  const joinRoom = (p) => {
    const mapped = GAME_BY_TYPE[p.gameType];
    if (!mapped) {
      Alert.alert('Unsupported game', 'This challenge is for a game that is not available yet.');
      return;
    }
    const opts = { ...(lobbyMatchOptions || {}), ...(p.options || {}) };
    const cardCount = opts.cardCount ?? opts.cards ?? opts.startCards ?? opts.startingCards ?? 6;
    const tokenCount = opts.tokenCount ?? opts.tokens ?? 4;
    const playerCount = opts.playerCount ?? opts.players ?? 2;
    navigation.navigate(mapped.targetScreen, {
      mode: 'multiplayer',
      gameId: mapped.gameId,
      roomId: p.roomId,
      entryFee: 0,
      prizePool: 0,
      opponent: p.opponent,
      timer: opts.timer || '2m',
      aiDifficulty: opts.aiDifficulty || 'auto',
      tokenCount,
      tokens: tokenCount,
      playerCount,
      players: playerCount,
      option: opts.option || 'continuous',
      playerColor: opts.playerColor || 'white',
      cardCount,
      cards: cardCount,
      startCards: cardCount,
      startingCards: cardCount,
      enableSpecialCards: opts.enableSpecialCards ?? true,
      specialCards: opts.specialCards,
      nulled: opts.nulled,
      removed: opts.removed,
      seedCount: opts.seedCount ?? 4,
    });
  };

  const acceptChallenge = async (ch) => {
    setBusyId(ch.id);
    try {
      const res = await challenges.accept(ch.id);
      const payload = res?.data ?? res;
      const room = payload?.room ?? payload;
      const matchPayload = payload?.payload ?? payload;
      joinRoom({
        gameType: matchPayload?.gameType ?? ch.gameType,
        roomId: matchPayload?.roomId ?? room?.roomId,
        entryFee: 0,
        prizePool: 0,
        opponent: matchPayload?.opponent ?? null,
        options: ch.options,
      });
    } catch (err) {
      Alert.alert('Accept failed', err?.message || 'Could not accept the challenge.');
    } finally {
      setBusyId(null);
    }
  };

  const declineChallenge = async (ch) => {
    setBusyId(ch.id);
    try {
      await challenges.decline(ch.id);
      await loadAll();
    } catch (err) {
      Alert.alert('Decline failed', err?.message || 'Could not decline the challenge.');
    } finally {
      setBusyId(null);
    }
  };

  const cancelChallenge = async (ch) => {
    setBusyId(ch.id);
    try {
      await challenges.cancel(ch.id);
      setMineList((prev) => prev.filter((c) => c.id !== ch.id));
      await loadAll();
    } catch (err) {
      loadAll();
      Alert.alert('Cancel failed', err?.message || 'Could not cancel the challenge.');
    } finally {
      setBusyId(null);
    }
  };

  const handleShareInvite = async (ch, mapped) => {
    const game = mapped?.name || 'a game';
    // ?ref carries the invite code through to the store link.
    const code = String(userProfile?.username || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const link = challengeLink(ch.id, code);
    try {
      await Share.share({
        message: ch.isDirect
          ? `I've challenged you to ${game} on Gamearn. Open Challenges in the app to accept: ${link}`
          : `I've posted an open ${game} challenge on Gamearn. Open Challenges in the app to play me: ${link}`,
      });
    } catch (err) {
      Alert.alert('Share failed', err?.message || 'Could not open the share sheet.');
    }
  };

  const create = async () => {
    if (!userProfile) {
      Alert.alert('Sign in required', 'Create an account to issue challenges.', [
        { text: 'OK', onPress: () => navigation.navigate('Login') },
      ]);
      return;
    }
    const targetName = opponentUsername.trim().replace(/^@+/, '');
    if (opponentUsername.trim() && targetName.length < 2) {
      Alert.alert('Check the username', 'Enter the full username of the player you want to challenge, or clear the field to post an open challenge.');
      return;
    }
    setCreating(true);
    try {
      const res = await challenges.create({
        gameType: createGameType,
        entryFeeKobo: 0,
        opponentUsername: targetName || undefined,
        options: {
          timer: '2m',
          aiDifficulty: 'auto',
          tokenCount: 4,
          playerColor: 'white',
          cardCount: 6,
          enableSpecialCards: true,
          option: 'continuous',
          seedCount: 4,
          ...(lobbyMatchOptions || {}),
        },
      });
      // Optimistically insert the returned challenge so it appears immediately
      // even if the subsequent GET fails.
      const created = res?.data ?? res;
      if (created?.id) {
        watchChallenges([withDeadline(created)]);
        setMineList((prev) => [withDeadline(created), ...prev.filter((c) => c.id !== created.id)]);
      }
      if (targetName) {
        Alert.alert('Request Sent', `Your ${GAME_BY_TYPE[createGameType].name} request was sent to @${targetName}. You will be taken into the room when they accept.`);
      } else {
        Alert.alert('Challenge Created', `${GAME_BY_TYPE[createGameType].name} challenge is open for 90 seconds. Every player has been notified.`);
      }
      setOpponentUsername('');
      setTab('mine');
      loadAll();
    } catch (err) {
      Alert.alert('Create failed', err?.message || 'Could not create the challenge.');
    } finally {
      setCreating(false);
    }
  };

  const renderOpenItem = (ch) => {
    const mapped = GAME_BY_TYPE[ch.gameType];
    const isEnded = ['ended', 'completed', 'finished'].includes(String(ch.status).toLowerCase());
    const isAccepted = ch.status === 'accepted';
    const settingsSummary = describeSettings(ch);

    return (
      <LinearGradient
        key={ch.id}
        colors={['#131736', '#0E122B', '#1A1233']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.incomingCard}
      >
        {mapped?.image ? (
          <Image source={mapped.image} style={styles.incomingTopGameImg} resizeMode="cover" />
        ) : null}

        <View style={styles.incomingTitleRow}>
          <View style={styles.incomingSparkLeft} />
          <Text style={styles.incomingTitle}>
            {ch.isDirect ? "You've been\nchallenged!" : 'Open Challenge'}
          </Text>
          <View style={styles.incomingSparkRight} />
        </View>

        <View style={styles.incomingAvatarRing}>
          <Image
            source={resolveAvatarSource(ch.creatorAvatar || ch.creatorAvatarUrl)}
            style={styles.incomingAvatarImg}
          />
        </View>

        <Text style={styles.incomingChallengerName}>
          {ch.creatorDisplayName || ch.creatorUsername || 'A player'}
        </Text>

        <View style={styles.incomingGamePill}>
          {mapped?.image ? (
            <Image source={mapped.image} style={styles.gameThumbSmall} resizeMode="cover" />
          ) : (
            <Swords size={20} color="#22D3EE" />
          )}
          <View style={{ flex: 1 }}>
            <Text style={styles.gamePillTitle}>{mapped?.name || ch.gameType}</Text>
            {!!settingsSummary && (
              <Text style={styles.gamePillSub}>{settingsSummary}</Text>
            )}
          </View>
        </View>

        {isEnded ? (
          <View style={styles.endedBanner}>
            <Text style={styles.endedBannerText}>🔒 CHALLENGE ENDED</Text>
          </View>
        ) : isAccepted ? (
          <View style={styles.acceptedBanner}>
            <Text style={styles.acceptedBannerText}>⚔️ CHALLENGE ACCEPTED</Text>
          </View>
        ) : (
          <>
            <View style={styles.respondRingOuter}>
              <View style={styles.respondRingInner}>
                <Text style={styles.respondRingLabel}>
                  {ch.isDirect ? 'Respond in' : 'Expires in'}
                </Text>
                <Text style={styles.respondRingTime}>{formatRemaining(ch.expiresAt)}</Text>
              </View>
            </View>

            <TouchableOpacity
              activeOpacity={0.88}
              onPress={() => acceptChallenge(ch)}
              disabled={busyId !== null}
              style={styles.acceptPillShadow}
            >
              <LinearGradient
                colors={['#38BDF8', '#22D3EE', '#06B6D4']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.acceptPillBtn}
              >
                {busyId === ch.id ? (
                  <ActivityIndicator color="#082F49" size="small" />
                ) : (
                  <>
                    <Check size={19} color="#082F49" strokeWidth={3} />
                    <Text style={styles.acceptPillText}>Accept</Text>
                  </>
                )}
              </LinearGradient>
            </TouchableOpacity>
          </>
        )}

        {!isEnded && !isAccepted && ch.isDirect && (
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => declineChallenge(ch)}
            disabled={busyId !== null}
            style={styles.declinePillBtn}
          >
            <X size={18} color="#E2E8F0" strokeWidth={2.5} />
            <Text style={styles.declinePillText}>Decline</Text>
          </TouchableOpacity>
        )}
      </LinearGradient>
    );
  };

  const renderMineItem = (ch) => {
    const mapped = GAME_BY_TYPE[ch.gameType];
    const isAccepted = ch.status === 'accepted';
    const isOpen = ch.status === 'open';
    const isEnded = ['ended', 'completed', 'finished'].includes(String(ch.status).toLowerCase());

    const settingsSummary = describeSettings(ch);

    if (isOpen) {
      return (
        <LinearGradient
          key={ch.id}
          colors={['#070D1F', '#091A2B', '#0A1024']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.waitingCard}
        >
          <Text style={styles.waitingTopHeader}>Challenge Sent</Text>

          <View style={styles.matchupZone}>
            <View style={styles.matchupRingOuter}>
              <View style={styles.matchupRingInner} />
            </View>
            <View style={styles.matchupAvatarsRow}>
              <View style={styles.matchupAvatarGlow}>
                <Image
                  source={resolveAvatarSource(userProfile?.avatar)}
                  style={styles.matchupAvatarImg}
                />
              </View>
              <View style={styles.matchupDotsRow}>
                <View style={styles.matchupDot} />
                <View style={styles.matchupDot} />
                <View style={styles.matchupDot} />
              </View>
              <View style={[styles.matchupAvatarGlow, styles.matchupUnknownCircle]}>
                <User size={24} color="#94A3B8" />
                <Text style={styles.matchupQuestion}>?</Text>
              </View>
            </View>
          </View>

          <Text style={styles.waitingTitle}>Waiting for opponent</Text>
          <Text style={styles.waitingSub}>
            {ch.isDirect
              ? `Your challenge was sent to ${ch.targetUsername ? `@${ch.targetUsername}` : (ch.targetDisplayName || 'the player')} and is awaiting acceptance.`
              : 'Your challenge is live and awaiting an opponent to accept.'}
          </Text>

          <View style={styles.waitingGamePill}>
            {mapped?.image ? (
              <Image source={mapped.image} style={styles.gameThumbLarge} resizeMode="cover" />
            ) : (
              <Swords size={22} color="#22D3EE" />
            )}
            <View style={{ flex: 1 }}>
              <Text style={styles.gamePillTitle}>{mapped?.name || ch.gameType}</Text>
              {!!settingsSummary && (
                <Text style={styles.gamePillSub}>{settingsSummary}</Text>
              )}
            </View>
          </View>

          <View style={styles.timeWaitingPill}>
            <Clock size={22} color="#E2E8F0" />
            <View style={{ alignItems: 'center' }}>
              <Text style={styles.timeWaitingLabel}>Expires in</Text>
              <Text style={styles.timeWaitingVal}>{formatRemaining(ch.expiresAt)}</Text>
            </View>
          </View>

          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => handleShareInvite(ch, mapped)}
            style={styles.shareInviteBtn}
          >
            <Share2 size={17} color="#E2E8F0" />
            <Text style={styles.shareInviteText}>Share Invite</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => cancelChallenge(ch)}
            disabled={busyId === ch.id}
            style={styles.waitingCancelLink}
          >
            {busyId === ch.id ? (
              <ActivityIndicator size="small" color="#94A3B8" />
            ) : (
              <Text style={styles.waitingCancelText}>Cancel Challenge</Text>
            )}
          </TouchableOpacity>
        </LinearGradient>
      );
    }

    const label = isEnded
      ? '🔒 Challenge Ended'
      : isAccepted
        ? `⚔️ Challenge Accepted by ${ch.acceptedDisplayName || 'a player'}`
        : ch.status === 'declined'
          ? `Declined by ${ch.targetUsername ? `@${ch.targetUsername}` : (ch.targetDisplayName || 'the player')}`
          : 'Cancelled';

    const labelColor = isEnded ? theme.textMuted : isAccepted ? theme.success : theme.textMuted;

    return (
      <View key={ch.id} style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.inputBorder }]}>
        <View style={styles.cardHeader}>
          <View style={styles.cardTitleLeft}>
            <Swords size={16} color={theme.accent} />
            <Text style={[styles.cardTitle, { color: theme.textPrimary }]}>
              {mapped?.name || ch.gameType}
            </Text>
          </View>
        </View>
        <Text style={[styles.cardSub, { color: labelColor, fontWeight: '700' }]}>{label}</Text>
        {!!settingsSummary && (
          <Text style={[styles.cardSub, { color: '#00E5FF', fontWeight: '700', marginTop: 2 }]}>
            ⚙️ {settingsSummary}
          </Text>
        )}
        <Text style={[styles.cardSub, { color: theme.textSecondary }]}>
          Created {new Date(ch.createdAt).toLocaleDateString()}
        </Text>
        {isAccepted && ch.roomId && !isEnded && (
          <GAButton
            title="Join Match"
            onPress={() =>
              joinRoom({
                gameType: ch.gameType,
                roomId: ch.roomId,
                entryFee: 0,
                prizePool: 0,
                opponent: { displayName: ch.acceptedDisplayName || 'Your opponent' },
                options: ch.options,
              })
            }
            icon={<Trophy size={18} color="#FFF" />}
            style={styles.cardBtn}
          />
        )}
      </View>
    );
  };

  const renderCreate = () => {
    const isOpenMode = challengeMode === 'open' && !opponentUsername.trim();
    const isSpecificMode = !isOpenMode;
    const activeGame = GAME_BY_TYPE[lockedGameType || createGameType] || GAME_BY_TYPE.whot;

    return (
      <LinearGradient
        colors={['#121138', '#0F1336', '#1B1139']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.createShell, { padding: Math.round(15 * uiScale) }]}
      >
        {/* Hero Header matching mockup */}
        <View style={styles.heroRow}>
          <LinearGradient
            colors={['#9333EA', '#5B21B6']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[
              styles.heroTargetBadge,
              {
                width: Math.round(44 * uiScale),
                height: Math.round(44 * uiScale),
                borderRadius: Math.round(22 * uiScale),
              },
            ]}
          >
            <Target size={Math.round(24 * uiScale)} color="#FBBF24" />
          </LinearGradient>
          <View style={{ flex: 1 }}>
            <Text style={[styles.heroTitle, { fontSize: Math.round(20 * uiScale) }]} numberOfLines={1} adjustsFontSizeToFit>
              Challenge a <Text style={styles.heroTitleAccent}>Player</Text>
            </Text>
            <Text style={[styles.heroSub, { fontSize: Math.round(12 * uiScale) }]}>
              Choose how you want to play this match.
            </Text>
          </View>
          <View style={styles.heroRightCluster}>
            {activeGame?.image ? (
              <Image
                source={activeGame.image}
                style={{ width: Math.round(42 * uiScale), height: Math.round(32 * uiScale), borderRadius: 8 }}
                resizeMode="cover"
              />
            ) : (
              <>
                <Dices size={Math.round(20 * uiScale)} color="#E2E8F0" />
                <Swords size={Math.round(16 * uiScale)} color="#F472B6" style={{ marginLeft: -4, marginTop: 4 }} />
              </>
            )}
          </View>
        </View>

        {/* Compact Game Selector */}
        {lockedGameType ? (
          <View style={styles.lockedGameRow}>
            <Text style={[styles.createGamePillTextActive, { fontSize: Math.round(12.5 * uiScale) }]}>
              🎮 {GAME_BY_TYPE[lockedGameType].name}
            </Text>
          </View>
        ) : (
          <View style={styles.gameSelectorRow}>
            {Object.keys(GAME_BY_TYPE).map((gt) => {
              const selected = createGameType === gt;
              return (
                <TouchableOpacity
                  key={gt}
                  activeOpacity={0.85}
                  onPress={() => setCreateGameType(gt)}
                  style={[
                    styles.createGamePill,
                    selected && styles.createGamePillActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.createGamePillText,
                      { fontSize: Math.round(12 * uiScale) },
                      selected && styles.createGamePillTextActive,
                    ]}
                  >
                    {GAME_BY_TYPE[gt].name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {/* Two-Card Mode Selector: Open Challenge vs Specific Player */}
        <View style={[styles.modeCardsRow, isNarrow && { flexDirection: 'column' }]}>
          <TouchableOpacity
            activeOpacity={0.88}
            onPress={() => {
              setChallengeMode('open');
              setOpponentUsername('');
            }}
            style={[
              styles.modeCard,
              isOpenMode ? styles.modeCardOpenActive : styles.modeCardInactive,
            ]}
          >
            <View
              style={[
                styles.modeIconCircle,
                { width: Math.round(32 * uiScale), height: Math.round(32 * uiScale), borderRadius: Math.round(16 * uiScale) },
                isOpenMode ? styles.modeIconCircleCyan : styles.modeIconCircleMuted,
              ]}
            >
              <Users size={Math.round(17 * uiScale)} color={isOpenMode ? '#22D3EE' : '#E2E8F0'} />
            </View>
            <View style={styles.modeCardBody}>
              <Text style={[styles.modeCardTitle, { fontSize: Math.round(13 * uiScale) }]}>Open Challenge</Text>
              <Text style={[styles.modeCardSub, { fontSize: Math.round(10.5 * uiScale), lineHeight: Math.round(14 * uiScale) }]}>
                Let any player accept your challenge.
              </Text>
            </View>
            <View
              style={[
                styles.modeRadio,
                isOpenMode ? styles.modeRadioChecked : styles.modeRadioUnchecked,
              ]}
            >
              {isOpenMode && <Check size={12} color="#FFFFFF" strokeWidth={3} />}
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.88}
            onPress={() => {
              setChallengeMode('specific');
              setTimeout(() => usernameInputRef.current?.focus(), 60);
            }}
            style={[
              styles.modeCard,
              isSpecificMode ? styles.modeCardOpenActive : styles.modeCardInactive,
            ]}
          >
            <View
              style={[
                styles.modeIconCircle,
                { width: Math.round(32 * uiScale), height: Math.round(32 * uiScale), borderRadius: Math.round(16 * uiScale) },
                isSpecificMode ? styles.modeIconCircleCyan : styles.modeIconCircleMuted,
              ]}
            >
              <User size={Math.round(17 * uiScale)} color={isSpecificMode ? '#22D3EE' : '#E2E8F0'} />
            </View>
            <View style={styles.modeCardBody}>
              <Text style={[styles.modeCardTitle, { fontSize: Math.round(13 * uiScale) }]}>Specific Player</Text>
              <Text style={[styles.modeCardSub, { fontSize: Math.round(10.5 * uiScale), lineHeight: Math.round(14 * uiScale) }]}>
                Challenge a particular player by username.
              </Text>
            </View>
            <View
              style={[
                styles.modeRadio,
                isSpecificMode ? styles.modeRadioChecked : styles.modeRadioUnchecked,
              ]}
            >
              {isSpecificMode && <Check size={12} color="#FFFFFF" strokeWidth={3} />}
            </View>
          </TouchableOpacity>
        </View>

        {/* Info Banner */}
        <View style={styles.infoBanner}>
          <View style={styles.infoIconBadge}>
            <Info size={Math.round(17 * uiScale)} color="#22D3EE" />
          </View>
          <Text style={[styles.infoBannerText, { fontSize: Math.round(11.5 * uiScale), lineHeight: Math.round(16 * uiScale) }]}>
            Select <Text style={styles.infoBannerHighlight}>Open Challenge</Text> to play with any available player, or choose <Text style={styles.infoBannerHighlight}>Specific Player</Text> and enter the player’s username below.
          </Text>
        </View>

        {/* Enter Username (Optional) */}
        <View style={styles.usernameHeaderRow}>
          <User size={Math.round(15 * uiScale)} color="#E2E8F0" />
          <Text style={[styles.usernameLabel, { fontSize: Math.round(13.5 * uiScale) }]}>
            Enter Username <Text style={styles.usernameOptional}>(Optional)</Text>
          </Text>
        </View>
        <View
          style={[
            styles.usernameInputBox,
            isSpecificMode && styles.usernameInputBoxFocused,
          ]}
        >
          <Text style={[styles.usernameAtPrefix, { fontSize: Math.round(17 * uiScale) }]}>@</Text>
          <TextInput
            ref={usernameInputRef}
            value={opponentUsername}
            onChangeText={(val) => {
              setOpponentUsername(val);
              if (val.trim()) setChallengeMode('specific');
            }}
            onFocus={() => {
              setTimeout(() => {
                scrollViewRef.current?.scrollTo({ y: isNarrow ? 260 : 180, animated: true });
              }, 160);
            }}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="Enter player's username (e.g. @GamePro)"
            placeholderTextColor="#94A3B8"
            style={[styles.usernameInputField, { fontSize: Math.round(13.5 * uiScale) }]}
          />
        </View>

        {/* Good to Know Card */}
        <View style={styles.goodToKnowCard}>
          <View style={styles.goodToKnowIconCircle}>
            <Gamepad2 size={Math.round(22 * uiScale)} color="#A78BFA" />
          </View>
          <View style={styles.goodToKnowDivider} />
          <View style={styles.goodToKnowBody}>
            <Text style={[styles.goodToKnowTitle, { fontSize: Math.round(14 * uiScale) }]}>Good to Know</Text>
            {[
              'Challenges are free to create and play.',
              'No entry fee, no stake, and no prize pool.',
              'Open challenges expire after 90 seconds.',
              'Your match starts once a player accepts and you both join the room.',
            ].map((item, idx) => (
              <View key={idx} style={styles.goodToKnowRow}>
                <Check size={13} color="#10B981" strokeWidth={3} style={{ marginTop: 2 }} />
                <Text style={[styles.goodToKnowItemText, { fontSize: Math.round(11.5 * uiScale), lineHeight: Math.round(16 * uiScale) }]}>{item}</Text>
              </View>
            ))}
          </View>
        </View>

        {/* Primary Orange/Gold Gradient Button */}
        <TouchableOpacity
          activeOpacity={0.88}
          onPress={create}
          disabled={creating}
          style={styles.createCtaShadow}
        >
          <LinearGradient
            colors={['#FBBF24', '#F59E0B', '#EA580C']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.createCtaGradient}
          >
            {creating ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <>
                <Swords size={Math.round(20 * uiScale)} color="#FFFFFF" />
                <Text style={[styles.createCtaText, { fontSize: Math.round(16.5 * uiScale) }]}>
                  {opponentUsername.trim() ? 'Send Challenge Request' : 'Create Challenge'}
                </Text>
              </>
            )}
          </LinearGradient>
        </TouchableOpacity>
      </LinearGradient>
    );
  };

  const renderEmpty = (msg) => (
    <View style={styles.emptyBox}>
      <Text style={[styles.emptyText, { color: theme.textMuted }]}>{msg}</Text>
    </View>
  );

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={handleBack} style={styles.backBtn}>
          <ArrowLeft size={24} color={theme.textPrimary} />
        </TouchableOpacity>
        <BrandLogo size={36} variant="icon" />
        <Text style={[styles.title, { color: theme.textPrimary }]}>Challenges</Text>
        <TouchableOpacity onPress={onRefresh} style={styles.refreshBtn} disabled={refreshing}>
          {refreshing ? (
            <ActivityIndicator size="small" color={theme.accent} />
          ) : (
            <RefreshCw size={20} color={theme.accent} />
          )}
        </TouchableOpacity>
      </View>

      <View style={styles.tabs}>
        {[
          { key: 'open', label: 'Open' },
          { key: 'mine', label: 'My Challenges' },
          { key: 'create', label: 'Create' },
        ].map((t) => {
          const active = tab === t.key;
          return (
            <TouchableOpacity
              key={t.key}
              onPress={() => setTab(t.key)}
              style={[styles.tab, active && { backgroundColor: theme.primary }]}
            >
              <Text style={[styles.tabText, { color: active ? '#fff' : theme.textSecondary }]}>{t.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {!!loadError && (
        <TouchableOpacity onPress={() => loadAll(true)} style={[styles.errorBanner, { backgroundColor: theme.danger || '#FF3B30' }]}>
          <Text style={styles.errorBannerText}>⚠️ {loadError} — tap to retry</Text>
        </TouchableOpacity>
      )}

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={theme.primary} />
        </View>
      ) : (
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          keyboardVerticalOffset={Platform.OS === 'ios' ? 20 : 0}
        >
          <ScrollView
            ref={scrollViewRef}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            automaticallyAdjustKeyboardInsets={true}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[
              styles.content,
              { paddingHorizontal: isNarrow ? 14 : 18, paddingBottom: 140 },
            ]}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          >
            {tab === 'open' && focusId && !loading && !refreshing && !loadError &&
              !liveOpen.some((c) => c.id === focusId) && (
                <Text style={[styles.cardSub, { color: theme.textSecondary }]}>
                  The challenge from that link is no longer available.
                </Text>
              )}

            {tab === 'open' &&
              (liveOpen.length === 0
                ? renderEmpty('No open challenges right now. Create one and every player will be notified.')
                : [...liveOpen]
                    .sort((a, b) => (b.id === focusId) - (a.id === focusId))
                    .map(renderOpenItem))}

            {tab === 'mine' &&
              (liveMine.length === 0
                ? renderEmpty('You have not created or accepted any challenges yet.')
                : liveMine.map(renderMineItem))}

            {tab === 'create' && renderCreate()}
          </ScrollView>
        </KeyboardAvoidingView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingTop: 60,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingBottom: 14,
  },
  backBtn: {
    padding: 4,
  },
  refreshBtn: {
    marginLeft: 'auto',
    padding: 6,
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
    marginLeft: 4,
  },
  tabs: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    gap: 8,
    marginBottom: 12,
  },
  tab: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 20,
  },
  tabText: {
    fontWeight: '700',
    fontSize: 13,
  },
  content: {
    padding: 20,
    gap: 12,
  },
  card: {
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    gap: 8,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cardTitleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '800',
  },
  cardAmount: {
    fontSize: 18,
    fontWeight: '900',
  },
  cardSub: {
    fontSize: 13,
  },
  cardBtn: {
    marginTop: 8,
  },
  cancelLink: {
    alignItems: 'center',
    paddingVertical: 8,
    marginTop: 4,
  },
  cancelText: {
    fontWeight: '800',
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    marginTop: 8,
    marginBottom: 10,
  },
  tierGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 16,
  },
  gameChip: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1.5,
  },
  gameChipText: {
    fontWeight: '800',
    fontSize: 13,
  },
  freeRow: {
    flexDirection: 'row',
    marginBottom: 12,
  },
  freeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1.5,
  },
  freeChipText: {
    fontWeight: '700',
    fontSize: 13,
  },
  amountCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 16,
  },
  freeNote: {
    fontSize: 13,
    flex: 1,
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
  stakeCard: {
    width: '30%',
    padding: 14,
    borderRadius: 14,
    borderWidth: 2,
    alignItems: 'center',
    gap: 4,
  },
  tierName: {
    fontSize: 13,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  tierAmount: {
    fontSize: 16,
    fontWeight: '900',
  },
  tierFee: {
    fontSize: 11,
  },
  summaryCard: {
    gap: 10,
    padding: 16,
    borderRadius: 16,
    backgroundColor: 'rgba(0, 229, 255, 0.05)',
    borderWidth: 1,
    borderColor: 'rgba(0, 229, 255, 0.2)',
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
  errorBanner: {
    marginHorizontal: 20,
    marginBottom: 10,
    padding: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  errorBannerText: {
    color: '#FFF',
    fontWeight: '700',
    fontSize: 13,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  emptyBox: {
    padding: 32,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 14,
    textAlign: 'center',
  },
  endedBanner: {
    marginTop: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    alignItems: 'center',
  },
  endedBannerText: {
    color: '#94A3B8',
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  acceptedBanner: {
    marginTop: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.4)',
    alignItems: 'center',
  },
  acceptedBannerText: {
    color: '#10B981',
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  createShell: {
    borderRadius: 22,
    padding: 16,
    gap: 14,
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.28)',
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  heroTargetBadge: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'rgba(251, 191, 36, 0.55)',
  },
  heroTitle: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '900',
    letterSpacing: -0.3,
  },
  heroTitleAccent: {
    color: '#FBBF24',
  },
  heroSub: {
    color: '#CBD5E1',
    fontSize: 12.5,
    marginTop: 2,
  },
  heroRightCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  gameSelectorRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  lockedGameRow: {
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(8, 51, 68, 0.8)',
    borderWidth: 1,
    borderColor: '#22D3EE',
  },
  createGamePill: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: 'rgba(26, 27, 65, 0.85)',
    borderWidth: 1.5,
    borderColor: 'rgba(148, 163, 184, 0.22)',
  },
  createGamePillActive: {
    backgroundColor: 'rgba(8, 51, 68, 0.8)',
    borderColor: '#22D3EE',
  },
  createGamePillText: {
    color: '#94A3B8',
    fontSize: 12.5,
    fontWeight: '800',
  },
  createGamePillTextActive: {
    color: '#22D3EE',
  },
  modeCardsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  modeCard: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 16,
  },
  modeCardOpenActive: {
    backgroundColor: 'rgba(8, 51, 68, 0.72)',
    borderWidth: 2,
    borderColor: '#22D3EE',
  },
  modeCardInactive: {
    backgroundColor: 'rgba(26, 27, 65, 0.85)',
    borderWidth: 1.5,
    borderColor: 'rgba(148, 163, 184, 0.25)',
  },
  modeIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeIconCircleCyan: {
    backgroundColor: 'rgba(34, 211, 238, 0.18)',
  },
  modeIconCircleMuted: {
    backgroundColor: 'rgba(148, 163, 184, 0.16)',
  },
  modeCardBody: {
    flex: 1,
  },
  modeCardTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  modeCardSub: {
    color: '#CBD5E1',
    fontSize: 10.5,
    lineHeight: 14,
    marginTop: 2,
  },
  modeRadio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeRadioChecked: {
    backgroundColor: '#22D3EE',
    borderWidth: 1.5,
    borderColor: '#22D3EE',
  },
  modeRadioUnchecked: {
    borderWidth: 1.5,
    borderColor: '#94A3B8',
    backgroundColor: 'transparent',
  },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 16,
    backgroundColor: 'rgba(28, 31, 74, 0.9)',
    borderWidth: 1,
    borderColor: 'rgba(129, 140, 248, 0.28)',
  },
  infoIconBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(34, 211, 238, 0.14)',
  },
  infoBannerText: {
    flex: 1,
    color: '#E2E8F0',
    fontSize: 12,
    lineHeight: 17,
  },
  infoBannerHighlight: {
    color: '#FBBF24',
    fontWeight: '800',
  },
  usernameHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  usernameLabel: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  usernameOptional: {
    color: '#94A3B8',
    fontWeight: '600',
  },
  usernameInputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: 'rgba(148, 163, 184, 0.28)',
    backgroundColor: 'rgba(22, 24, 58, 0.92)',
    paddingHorizontal: 14,
  },
  usernameInputBoxFocused: {
    borderColor: '#22D3EE',
  },
  usernameAtPrefix: {
    color: '#E2E8F0',
    fontSize: 18,
    fontWeight: '800',
    marginRight: 8,
  },
  usernameInputField: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
    paddingVertical: 13,
  },
  goodToKnowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 15,
    borderRadius: 18,
    backgroundColor: 'rgba(30, 26, 68, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(167, 139, 250, 0.28)',
  },
  goodToKnowIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(139, 92, 246, 0.18)',
  },
  goodToKnowDivider: {
    width: 1,
    alignSelf: 'stretch',
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  goodToKnowBody: {
    flex: 1,
    gap: 5,
  },
  goodToKnowTitle: {
    color: '#FBBF24',
    fontSize: 14.5,
    fontWeight: '800',
    marginBottom: 2,
  },
  goodToKnowRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  goodToKnowItemText: {
    flex: 1,
    color: '#E2E8F0',
    fontSize: 12,
    lineHeight: 16,
  },
  createCtaShadow: {
    marginTop: 4,
    borderRadius: 28,
    shadowColor: '#F59E0B',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 6,
  },
  createCtaGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 16,
    borderRadius: 28,
  },
  createCtaText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '900',
    letterSpacing: 0.2,
  },
  // Waiting for Opponent (Challenge Sent) card
  waitingCard: {
    borderRadius: 24,
    paddingVertical: 22,
    paddingHorizontal: 18,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: 'rgba(34, 211, 238, 0.25)',
    gap: 14,
  },
  waitingTopHeader: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
  },
  matchupZone: {
    width: '100%',
    height: 140,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  matchupRingOuter: {
    position: 'absolute',
    width: 140,
    height: 140,
    borderRadius: 70,
    borderWidth: 1.5,
    borderColor: 'rgba(34, 211, 238, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  matchupRingInner: {
    width: 100,
    height: 100,
    borderRadius: 50,
    borderWidth: 1,
    borderColor: 'rgba(34, 211, 238, 0.35)',
    backgroundColor: 'rgba(34, 211, 238, 0.05)',
  },
  matchupAvatarsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
  },
  matchupAvatarGlow: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 2.5,
    borderColor: '#22D3EE',
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    shadowColor: '#22D3EE',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.45,
    shadowRadius: 12,
    elevation: 6,
  },
  matchupAvatarImg: {
    width: '100%',
    height: '100%',
    borderRadius: 38,
  },
  matchupUnknownCircle: {
    backgroundColor: 'rgba(30, 41, 59, 0.85)',
  },
  matchupQuestion: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '900',
    marginTop: -6,
  },
  matchupDotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  matchupDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#22D3EE',
  },
  waitingTitle: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '900',
    textAlign: 'center',
  },
  waitingSub: {
    color: '#CBD5E1',
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    paddingHorizontal: 10,
  },
  waitingGamePill: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 16,
    backgroundColor: 'rgba(15, 23, 42, 0.78)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.2)',
  },
  gameThumbLarge: {
    width: 56,
    height: 44,
    borderRadius: 10,
  },
  gameThumbSmall: {
    width: 44,
    height: 36,
    borderRadius: 9,
  },
  gamePillTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  gamePillSub: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 2,
  },
  timeWaitingPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 28,
    borderRadius: 32,
    backgroundColor: 'rgba(8, 51, 68, 0.68)',
    borderWidth: 1.5,
    borderColor: 'rgba(34, 211, 238, 0.5)',
    shadowColor: '#22D3EE',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.3,
    shadowRadius: 10,
    elevation: 4,
  },
  timeWaitingLabel: {
    color: '#CBD5E1',
    fontSize: 11,
    fontWeight: '600',
  },
  timeWaitingVal: {
    color: '#FFFFFF',
    fontSize: 21,
    fontWeight: '900',
    letterSpacing: 1,
  },
  shareInviteBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 26,
    backgroundColor: 'rgba(8, 51, 68, 0.45)',
    borderWidth: 1.5,
    borderColor: 'rgba(34, 211, 238, 0.45)',
  },
  shareInviteText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  waitingCancelLink: {
    paddingVertical: 6,
  },
  waitingCancelText: {
    color: '#CBD5E1',
    fontSize: 14,
    fontWeight: '700',
  },
  // Incoming Challenge card
  incomingCard: {
    borderRadius: 24,
    paddingVertical: 20,
    paddingHorizontal: 18,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: 'rgba(148, 163, 184, 0.24)',
    gap: 12,
  },
  incomingTopGameImg: {
    width: 78,
    height: 46,
    borderRadius: 12,
  },
  incomingTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  incomingSparkLeft: {
    width: 14,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#F59E0B',
    transform: [{ rotate: '25deg' }],
  },
  incomingSparkRight: {
    width: 14,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#F59E0B',
    transform: [{ rotate: '-25deg' }],
  },
  incomingTitle: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '900',
    textAlign: 'center',
    lineHeight: 26,
  },
  incomingAvatarRing: {
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 2.5,
    borderColor: '#F59E0B',
    overflow: 'hidden',
    backgroundColor: '#312E81',
  },
  incomingAvatarImg: {
    width: '100%',
    height: '100%',
    borderRadius: 36,
  },
  incomingChallengerName: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  incomingGamePill: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.2)',
  },
  respondRingOuter: {
    width: 92,
    height: 92,
    borderRadius: 46,
    borderWidth: 4,
    borderColor: '#F59E0B',
    borderTopColor: 'rgba(148, 163, 184, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 4,
  },
  respondRingInner: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  respondRingLabel: {
    color: '#CBD5E1',
    fontSize: 10.5,
    fontWeight: '600',
  },
  respondRingTime: {
    color: '#FFFFFF',
    fontSize: 19,
    fontWeight: '900',
    marginTop: 1,
  },
  acceptPillShadow: {
    width: '100%',
    borderRadius: 28,
    shadowColor: '#22D3EE',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 5,
  },
  acceptPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 28,
  },
  acceptPillText: {
    color: '#082F49',
    fontSize: 16,
    fontWeight: '900',
  },
  declinePillBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 28,
    borderWidth: 1.5,
    borderColor: 'rgba(148, 163, 184, 0.32)',
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
  },
  declinePillText: {
    color: '#E2E8F0',
    fontSize: 15,
    fontWeight: '700',
  },
});

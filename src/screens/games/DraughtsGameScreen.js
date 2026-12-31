import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View, TouchableOpacity } from 'react-native';
import { ArrowLeft } from 'lucide-react-native';
import { CheckersScreen } from '../../games/checkers/CheckersScreen';
import { useServerGame } from '../../games/useServerGame';
import { draughtsSnapshotToRemote, engineMoveToServer } from '../../games/checkers/draughtsAdapter';
import { useAuth } from '../../context/AuthContext';
import { setActiveMatch, clearActiveMatch } from '../../utils/activeMatch';
import CoinTossModal from '../../components/CoinTossModal';
import AdBanner from '../../components/AdBanner';

export default function DraughtsGameScreen({ route, navigation }) {
  const { roomId, aiDifficulty = 'auto', playerColor = 'white' } = route.params || {};
  const mode = route.params?.mode === 'multiplayer' ? 'multiplayer' : 'practice';
  const stake = route.params?.stake || 250;
  const timer = route.params?.timer || '2m';
  const isRejoin = !!route.params?.isRejoin;

  const { user, userProfile } = useAuth();
  const uid = user?.uid;

  const isMultiplayer = mode === 'multiplayer' && !!roomId;
  const isPractice = !isMultiplayer;
  // Only live rooms connect to the server. Bot practice runs on-device using
  // the local CheckersEngine and AI with no /practice/* calls.
  const effectiveUid = isMultiplayer ? (uid || null) : null;
  const remoteMode = isMultiplayer;

  useEffect(() => {
    if (!isRejoin) {
      clearActiveMatch();
    }
    setActiveMatch({
      gameId: 'draft',
      gameName: 'Dráfù Game',
      targetScreen: 'DraughtsGame',
      params: route.params,
    });
  }, [isRejoin]);

  const chosenColor = route.params?.playerColor || playerColor || 'white';
  // Offline practice uses the local coin toss/colour; live rooms follow the
  // server's authoritative seat assignment.
  const [effectiveColor, setEffectiveColor] = useState(chosenColor || 'white');
  const [firstPlayer, setFirstPlayer] = useState('player');

  // Live rooms only: the socket owns the authoritative board, turn clock and
  // every accepted move. Practice is offline and leaves this hook idle.
  const session = useServerGame({
    gameType: 'draughts',
    roomId: isMultiplayer ? roomId : null,
    uid: effectiveUid,
  });

  const snapshot = session.snapshot;
  // The practice server seats the anonymous human at index 0 and the bot at 1;
  // live rooms seat us by uid. Resolve "my seat" once and reuse it for turn,
  // winner and opponent checks so anonymous practice still scores correctly.
  const mySeatIndex = useMemo(() => {
    if (!snapshot?.players) return -1;
    if (effectiveUid != null) {
      const idx = snapshot.players.findIndex((p) => p.uid === effectiveUid);
      if (idx >= 0) return idx;
    }
    const humanIndices = snapshot.humanPlayerIndices;
    if (isPractice && Array.isArray(humanIndices) && humanIndices.length === 1) return humanIndices[0];
    if (isPractice) {
      const nonBot = snapshot.players.findIndex((p) => !String(p.uid || '').startsWith('bot_'));
      if (nonBot >= 0) return nonBot;
    }
    return -1;
  }, [snapshot?.players, snapshot?.humanPlayerIndices, effectiveUid, isPractice]);
  const mySeatUid = mySeatIndex >= 0 ? snapshot?.players?.[mySeatIndex]?.uid : null;
  const remote = useMemo(
    () => (remoteMode ? draughtsSnapshotToRemote(snapshot, mySeatUid, isPractice) : null),
    [remoteMode, snapshot, mySeatUid, isPractice],
  );

  const navigateResult = (won) => {
    const opponent = (snapshot?.players || []).find((p) => p.uid !== mySeatUid);
    const vsBot = isPractice || !isMultiplayer || !!opponent?.uid?.startsWith('bot_');
    const serverWinner = isMultiplayer && snapshot ? (snapshot.winner ?? null) : undefined;
    const winnerUid = serverWinner !== undefined
      ? serverWinner
      : won === true
        ? (effectiveUid || uid || 'you')
        : won == null ? null : (opponent?.uid || 'bot_oba');
    const isWinner = won === true;
    const isDraw = won == null;
    navigation.replace('GameResult', {
      serverConfirmed: isMultiplayer,
      winnerUid,
      viewerUid: effectiveUid || uid || 'you',
      isWinner,
      isDraw,
      completionReason: snapshot?.completionReason || 'normal',
      myScore: null,
      opponentScore: null,
      opponentName: vsBot ? 'Oba 👑' : opponent?.username || opponent?.displayName || 'Opponent',
      gameId: 'draft',
      gameName: 'Dráfù Game',
      targetScreen: 'DraughtsGame',
      matchId: isMultiplayer
        ? (session?.sessionId || roomId || snapshot?.roomId || snapshot?.sessionId || null)
        : `offline_draft_${uid || 'anon'}_${Date.now()}`,
      stake: isMultiplayer ? stake : 0,
      matchSettings: { ...route.params, mode, playerColor: chosenColor, timer },
    });
  };

  const navigateResultRef = useRef(navigateResult);
  navigateResultRef.current = navigateResult;

  const handleLocalWin = (won) => {
    // Live results come only from the server.
    if (isMultiplayer || navigated.current) return;
    navigated.current = true;
    setTimeout(() => navigateResultRef.current(won), 800);
  };

  const navigated = useRef(false);
  useEffect(() => {
    if (!isMultiplayer || snapshot?.status !== 'completed' || navigated.current) return;
    navigated.current = true;
    const winnerUid = snapshot?.winner;
    const timerId = setTimeout(() => navigateResultRef.current(winnerUid != null && winnerUid === effectiveUid ? true : winnerUid == null ? null : false), 800);
    return () => clearTimeout(timerId);
  }, [isMultiplayer, snapshot?.status, snapshot?.winner, effectiveUid]);

  const handleBack = () => {
    navigation.navigate('GameLobby', {
      gameId: 'draft',
      gameName: 'Draft',
      targetScreen: 'DraughtsGame',
    });
  };

  const liveStatus =
    session.status === 'connecting'
      ? 'Connecting…'
      : session.status === 'playing'
        ? isPractice
          ? 'Practice · vs CPU'
          : 'Live match'
        : session.status === 'completed'
          ? snapshot?.winner === uid
            ? 'You won'
            : 'Match over'
          : session.status === 'aborted'
            ? 'Ended'
            : session.status === 'error'
              ? 'Connection failed'
              : 'Connecting…';

  const opponentEntry = (snapshot?.players || []).find((p) => p.uid !== mySeatUid);
  const opponentIsBot = isPractice || !!opponentEntry?.uid?.startsWith('bot_');
  const liveName = opponentIsBot
    ? 'Oba 👑'
    : opponentEntry?.username || opponentEntry?.displayName || 'Live opponent';

  const [showCoinToss, setShowCoinToss] = useState(!isRejoin);

  // Live rooms use the server-decided coin toss so both clients agree on seat
  // order; offline practice flips locally and applies the colour/first player.
  const tossSeat = snapshot?.coinToss?.winnerIndex ?? (snapshot ? 0 : null);
  const serverTossWinner = isMultiplayer && snapshot
    ? (mySeatIndex === tossSeat ? 0 : 1)
    : null;

  const handleCoinTossComplete = (winnerIdx, winnerPlayer) => {
    setShowCoinToss(false);
    if (!isMultiplayer) {
      const obaWon = winnerIdx === 1 || !!winnerPlayer?.isAi;
      setFirstPlayer(obaWon ? 'oba' : 'player');
      setEffectiveColor(obaWon ? 'black' : 'white');
    } else {
      setFirstPlayer(mySeatIndex === 0 ? 'player' : 'oba');
    }
  };

  const myName = userProfile?.username || userProfile?.displayName || 'You';
  const draftPlayers = useMemo(
    () => [
      { id: 0, name: myName, isUser: true },
      { id: 1, name: liveName, isAi: true },
    ],
    [myName, liveName],
  );

  // Live colour follows the server's seat colour (seat 0 = black) so both
  // clients see the same assignment. Offline practice uses the local choice.
  const myDisplayColor = isMultiplayer
    ? (remote?.seatColors?.[mySeatIndex] === 'white' ? 'white' : 'black')
    : effectiveColor;

  return (
    <View style={styles.container}>
      <CheckersScreen
        stake={stake}
        opponentName={isMultiplayer ? liveName : 'Oba 👑'}
        timer={timer}
        playerColor={myDisplayColor}
        humanColor={myDisplayColor}
        aiDifficulty={aiDifficulty}
        secondsRemaining={isMultiplayer ? session.secondsRemaining : undefined}
        isRemote={isMultiplayer && !!remote}
        remote={remote}
        paused={showCoinToss || (isMultiplayer && !remote)}
        firstPlayer={firstPlayer}
        isRejoin={isRejoin}
        onRemoteMove={(move) => session.move(engineMoveToServer(move))}
        onWin={handleLocalWin}
        onSurrender={() => session.control('surrender')}
        onBack={handleBack}
      />
      <CoinTossModal
        visible={showCoinToss}
        players={draftPlayers}
        initialWinnerIndex={serverTossWinner}
        gameName="Dráfù Game"
        onComplete={handleCoinTossComplete}
      />

      {isMultiplayer && (
        <View style={styles.liveBar} pointerEvents="none">
          <Text style={styles.liveTitle}>Dráfù — Live</Text>
          <Text style={styles.liveName}>{liveName}</Text>
          <Text style={styles.liveStatus}>{liveStatus}</Text>
        </View>
      )}

      {isMultiplayer && remote && (session.status === 'connecting' || (!!session.error && !session.error.toLowerCase().includes('path') && !session.error.toLowerCase().includes('capture') && !session.error.toLowerCase().includes('invalid') && !session.error.toLowerCase().includes('move'))) && (
        <View style={styles.banner} pointerEvents="none">
          <Text style={styles.bannerText}>
            {session.status === 'connecting' ? 'Syncing turn…' : session.error}
          </Text>
        </View>
      )}

      {isPractice && (
        <View style={styles.noticeBanner} pointerEvents="none">
          <Text style={styles.noticeText}>Practice · vs Oba 👑</Text>
        </View>
      )}

      {isMultiplayer && !remote && (
        <View style={styles.overlay}>
          <TouchableOpacity style={styles.overlayBackBtn} activeOpacity={0.8} onPress={handleBack} accessibilityLabel="Back to Dashboard">
            <ArrowLeft size={22} color="#FFFFFF" />
          </TouchableOpacity>
          {!session.error && <ActivityIndicator size="large" color="#00E5FF" />}
          <Text style={styles.overlayText}>
            {session.error || 'Joining live room…'}
          </Text>
          {!!session.error && (
            <TouchableOpacity style={styles.retryBtn} onPress={session.retry} accessibilityRole="button">
              <Text style={styles.retryText}>Try again</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      <AdBanner />
    </View>
  );
}

const styles = StyleSheet.create({
  overlayBackBtn: {
    position: 'absolute',
    top: 52,
    left: 20,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 50,
  },
  retryBtn: {
    marginTop: 18,
    paddingHorizontal: 22,
    paddingVertical: 10,
    borderRadius: 22,
    backgroundColor: '#10B981',
  },
  retryText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 14,
  },
  container: {
    flex: 1,
    backgroundColor: '#061019',
  },
  liveBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingTop: 52,
    paddingBottom: 10,
    paddingHorizontal: 16,
    backgroundColor: '#10075d',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(0, 229, 255, 0.3)',
    zIndex: 20,
  },
  liveTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  liveName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#00E5FF',
    marginTop: 2,
  },
  liveStatus: {
    fontSize: 11,
    fontWeight: '700',
    color: '#00E5FF',
    marginTop: 2,
  },
  banner: {
    position: 'absolute',
    top: 140,
    left: 24,
    right: 24,
    backgroundColor: 'rgba(0, 0, 0, 0.82)',
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 16,
    alignItems: 'center',
    zIndex: 25,
  },
  bannerText: {
    color: '#ffd224',
    fontSize: 14,
    fontWeight: '800',
    textAlign: 'center',
  },
  noticeBanner: {
    position: 'absolute',
    bottom: 48,
    left: 24,
    right: 24,
    backgroundColor: 'rgba(0, 0, 0, 0.82)',
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 16,
    alignItems: 'center',
    zIndex: 25,
  },
  noticeText: {
    color: '#00E5FF',
    fontSize: 14,
    fontWeight: '800',
    textAlign: 'center',
  },
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 40,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(6, 16, 25, 0.9)',
  },
  overlayText: {
    marginTop: 14,
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});

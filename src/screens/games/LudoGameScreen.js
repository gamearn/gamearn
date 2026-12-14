import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, Text, ActivityIndicator, TouchableOpacity } from 'react-native';
import { ArrowLeft } from 'lucide-react-native';
import LudoScreen from '../../games/ludo/LudoScreen';
import AdBanner from '../../components/AdBanner';
import { useServerGame } from '../../games/useServerGame';
import { useAuth } from '../../context/AuthContext';
import { ludoViewModel, diceValueForMove } from '../../games/ludo/serverAdapter';
import { setActiveMatch, clearActiveMatch } from '../../utils/activeMatch';
import CoinTossModal from '../../components/CoinTossModal';

export default function LudoGameScreen({ route, navigation }) {
  const { user, userProfile } = useAuth();
  const params = route.params || {};
  const isRejoin = !!params.isRejoin;
  const mode = params.mode === 'multiplayer' ? 'multiplayer' : 'practice';
  const multiplayer = mode === 'multiplayer' && !!params.roomId;
  const roomId = multiplayer ? params.roomId || null : null;
  const uid = user?.uid || null;
  const stake = params.stake || 0;
  const playerCount = Math.max(2, Math.min(4, Number(params.players || params.playerCount || 2)));
  const tokenCount = Math.max(1, Math.min(4, Number(params.tokens || params.tokenCount || 4)));
  const diceCount = params.diceCount || 2;
  const timer = params.timer || '2m';

  const [showCoinToss, setShowCoinToss] = useState(!isRejoin);

  useEffect(() => {
    if (!isRejoin) {
      clearActiveMatch();
    }
    setActiveMatch({
      gameId: 'ludo',
      gameName: 'Ludo',
      targetScreen: 'LudoGame',
      params: route.params,
    });
  }, [isRejoin]);

  const options = useMemo(
    () => ({ playerCount, diceCount, tokenCount, timer }),
    [playerCount, diceCount, tokenCount, timer],
  );

  // Practice and live rooms both run through the server: practice uses the
  // REST practice endpoints with uid null (backend practice_anon), live rooms
  // use the socket under the signed-in uid. No local engine or bot decides
  // any move, roll or turn in either mode.
  const session = useServerGame({
    gameType: 'ludo',
    roomId,
    uid: multiplayer ? uid : null,
    options,
  });

  const myName = userProfile?.username || userProfile?.displayName || 'You';

  const snapshot = session.snapshot;

  // Resolve our seat uid from the server snapshot. Live rooms seat us by the
  // signed-in uid; practice seats the anonymous human and reports it via
  // humanPlayerIndices, so turn/winner checks must use the server's uid.
  const selfUid = useMemo(() => {
    if (multiplayer) return uid;
    const players = snapshot?.players || [];
    const humanIdx = Array.isArray(snapshot?.humanPlayerIndices) ? snapshot.humanPlayerIndices[0] : undefined;
    if (humanIdx != null && players[humanIdx]) return players[humanIdx].uid;
    const nonBot = players.find((p) => !String(p.uid || '').startsWith('bot_'));
    return nonBot?.uid || 'practice_anon';
  }, [multiplayer, uid, snapshot?.players, snapshot?.humanPlayerIndices]);
  const mySeatIndex = useMemo(() => {
    const players = snapshot?.players || [];
    const idx = players.findIndex((p) => p.uid === selfUid);
    return idx >= 0 ? idx : 0;
  }, [snapshot?.players, selfUid]);

  const viewModel = useMemo(
    () => (snapshot ? ludoViewModel(snapshot, selfUid) : null),
    [snapshot, selfUid],
  );

  // The server fixes seat order at game start (seat 0 moves first); capture
  // that first-seen starting seat for the display-only coin toss so both
  // clients in a challenge agree on the toss winner.
  const tossSeatRef = useRef(null);
  if (snapshot && tossSeatRef.current == null) {
    tossSeatRef.current = snapshot.coinToss?.winnerIndex ?? snapshot.currentPlayerIndex ?? 0;
  }
  const tossWinnerIndex = tossSeatRef.current;

  const ludoPlayers = useMemo(() => {
    if (snapshot?.players && snapshot.players.length > 0) {
      return snapshot.players.map((p, idx) => ({
        id: idx,
        name: p.uid === selfUid ? `${myName} (You)` : (p.displayName || p.name || (idx === 1 ? 'Oba 👑' : `Player ${idx + 1}`)),
        isUser: p.uid === selfUid,
        isAi: p.uid !== selfUid,
      }));
    }
    const players = [{ id: 0, name: `${myName} (You)`, isUser: true }];
    for (let i = 1; i < playerCount; i++) {
      players.push({ id: i, name: i === 1 ? 'Oba 👑' : `Player ${i + 1}`, isAi: true });
    }
    return players;
  }, [snapshot?.players, selfUid, myName, playerCount]);

  const navigated = useRef(false);
  useEffect(() => {
    if (snapshot?.status !== 'completed' || navigated.current) return;
    const timerId = setTimeout(() => {
      if (navigated.current) return;
      navigated.current = true;
      const opponent = snapshot.players?.find((p) => p.uid !== selfUid);
      navigation.replace('GameResult', {
        serverConfirmed: multiplayer,
        isWinner: snapshot.winner === selfUid,
        isDraw: snapshot.winner == null,
        completionReason: snapshot.completionReason || 'normal',
        myScore: null,
        opponentScore: null,
        opponentName:
          typeof opponent?.uid === 'string' && opponent.uid.indexOf('bot') === 0
            ? 'Oba 👑'
            : opponent?.username || opponent?.displayName || 'Oba 👑',
        gameId: 'ludo',
        gameName: 'Ludo',
        targetScreen: 'LudoGame',
        matchId: session?.sessionId || roomId || snapshot?.roomId || snapshot?.sessionId || null,
        stake: multiplayer ? stake : 0,
        matchSettings: { ...params, mode, playerCount, tokenCount, diceCount, timer },
      });
    }, 800);
    return () => clearTimeout(timerId);
  }, [snapshot, selfUid, navigation, multiplayer, stake, mode, params, playerCount, tokenCount, diceCount, timer, roomId, session.sessionId]);

  const handleBack = () => {
    navigation.navigate('GameLobby', {
      gameId: 'ludo',
      gameName: 'Ludo',
      targetScreen: 'LudoGame',
    });
  };

  const handleRoll = () => {
    session.move({ action: 'roll_dice' });
  };

  const handleMove = (pieceId, value) => {
    const diceValue = value ?? diceValueForMove(viewModel, pieceId);
    if (diceValue == null) return;
    session.move({ pieceId, diceValue });
  };

  const canAct = session.canMove && !showCoinToss && mySeatIndex >= 0;

  return (
    <View style={styles.container}>
      <View style={{ flex: 1 }}>
        {viewModel ? (
          <LudoScreen
            viewModel={viewModel}
            isRemote
            userProfile={userProfile}
            status={session.status}
            secondsRemaining={session.secondsRemaining}
            error={session.error}
            canMove={canAct}
            pending={session.pending}
            paused={showCoinToss}
            onRoll={handleRoll}
            onMove={handleMove}
            onBack={handleBack}
          />
        ) : (
          <View style={styles.overlay}>
            <TouchableOpacity style={styles.overlayBackBtn} activeOpacity={0.8} onPress={handleBack} accessibilityLabel="Back to Dashboard">
              <ArrowLeft size={22} color="#FFFFFF" />
            </TouchableOpacity>
            {session.status !== 'error' && <ActivityIndicator size="large" color="#00E5FF" />}
            <Text style={styles.overlayText}>
              {session.status === 'error'
                ? `Could not reach the game server. ${session.error || ''}`
                : multiplayer ? 'Joining live room…' : 'Starting practice game…'}
            </Text>
            {session.status === 'error' && (
              <TouchableOpacity
                style={styles.retryBtn}
                onPress={multiplayer ? session.retry : session.restart}
                accessibilityRole="button"
              >
                <Text style={styles.retryText}>Try again</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        <CoinTossModal
          visible={showCoinToss && !!snapshot}
          players={ludoPlayers}
          gameName="Lúùdò Game"
          initialWinnerIndex={tossWinnerIndex}
          onComplete={() => setShowCoinToss(false)}
        />
      </View>
      <AdBanner />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0B113A' },
  overlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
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
  overlayText: {
    marginTop: 16,
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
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
});

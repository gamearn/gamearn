import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, Text, ActivityIndicator, TouchableOpacity } from 'react-native';
import { ArrowLeft } from 'lucide-react-native';
import { AyoScreen } from '../../games/ayo/AyoScreen';
import { AyoScreen as AyoOfflineScreen } from '../../games/ayo/AyoOfflineScreen';
import { useAuth } from '../../context/AuthContext';
import { useServerGame } from '../../games/useServerGame';
import { ayoView } from '../../games/ayo/ayoPresentation';
import { setActiveMatch, clearActiveMatch } from '../../utils/activeMatch';
import CoinTossModal from '../../components/CoinTossModal';
import AdBanner from '../../components/AdBanner';

const STATUS_TEXT = {
  idle: '',
  joining: 'Joining room…',
  waiting: 'Waiting for opponent…',
  connecting: 'Reconnecting…',
  completed: 'Match over',
  playing: 'Live match',
  game_over: 'Match over',
  aborted: 'Match cancelled',
  error: 'Connection error',
};

export default function AyoGameScreen({ route, navigation }) {
  const { user, userProfile } = useAuth();
  const params = route.params || {};
  const isMultiplayer = params.mode === 'multiplayer' && !!params.roomId;
  const isPractice = !isMultiplayer;
  const isRejoin = !!params.isRejoin;
  const timer = params.timer || '2m';

  useEffect(() => {
    if (!isRejoin) {
      clearActiveMatch();
    }
    setActiveMatch({
      gameId: 'ayo',
      gameName: 'Ayò Ọ̀pọ́n',
      targetScreen: 'AyoGame',
      params: route.params,
    });
  }, [isRejoin]);

  const uid = user?.uid;
  // Only live rooms use the server socket; bot practice runs offline on-device.
  const session = useServerGame({
    gameType: 'ayo',
    roomId: isMultiplayer ? params.roomId : null,
    uid,
  });
  const snapshot = session.snapshot;
  const view = useMemo(() => (isMultiplayer && snapshot ? ayoView(snapshot, uid) : null), [isMultiplayer, snapshot, uid]);
  const [showCoinToss, setShowCoinToss] = useState(!isRejoin);
  const [firstPlayer, setFirstPlayer] = useState(1);
  const finished = useRef(false);

  const myName = userProfile?.username || userProfile?.displayName || 'You';
  const opponentDisplayName = isMultiplayer
    ? (view?.opponentName || 'Live opponent')
    : 'Oba 👑';

  const ayoPlayers = useMemo(
    () => [
      { id: 0, name: myName, isUser: true },
      { id: 1, name: opponentDisplayName, isAi: !isMultiplayer },
    ],
    [myName, opponentDisplayName, isMultiplayer],
  );

  // In live rooms the server tosses the coin; in offline practice the modal
  // picks the starter locally and hands it to the local engine.
  const tossSeat = snapshot?.coinToss?.winnerIndex;
  const tossWinner = isMultiplayer && view
    ? (tossSeat != null
      ? (tossSeat === view.playerIndex ? 0 : 1)
      : (view.activePlayer === 1 ? 0 : 1))
    : null;

  // Leave for the result screen once the last server move has been drawn. A
  // forfeit arrives as session.result even if the board never changed.
  const completed = isMultiplayer && (session.status === 'completed' || snapshot?.status === 'completed');
  useEffect(() => {
    if (!completed || !view || session.queue.length || finished.current) return undefined;
    const timerId = setTimeout(() => {
      if (finished.current) return;
      finished.current = true;
      clearActiveMatch();
      // Read the latest server winner inside the timer so a late game_over
      // cannot be overwritten by a stale closure.
      const winner = session.result ? session.result.winner : snapshot.winner;
      navigation.replace('GameResult', {
        serverConfirmed: true,
        winnerUid: winner ?? null,
        viewerUid: session.resolvedUid || uid,
        isWinner: winner != null && winner === (session.resolvedUid || uid),
        isDraw: winner == null,
        completionReason: snapshot.completionReason || 'normal',
        myScore: view.scores[0],
        opponentScore: view.scores[1],
        opponentName: opponentDisplayName,
        gameId: 'ayo',
        gameName: 'Ayò Ọ̀pọ́n',
        targetScreen: 'AyoGame',
        matchId: session.sessionId || params.roomId || null,
        stake: params.stake || 250,
        matchSettings: {
          ...route.params,
          mode: 'multiplayer',
          timer,
        },
      });
    }, 800);
    return () => clearTimeout(timerId);
  }, [completed, session.queue.length, session.result, snapshot?.winner, session.resolvedUid, uid, view, opponentDisplayName, navigation, params, route.params, timer]);

  const handleCoinTossComplete = (winnerIdx) => {
    if (!isMultiplayer) setFirstPlayer(winnerIdx === 1 ? 2 : 1);
    setShowCoinToss(false);
  };

  const handleOfflineWin = (won = true, finalScores = null) => {
    if (finished.current) return;
    finished.current = true;
    clearActiveMatch();
    setTimeout(() => {
      navigation.replace('GameResult', {
        serverConfirmed: false,
        winnerUid: won === null ? null : (won === true ? (uid || 'you') : 'bot_oba'),
        viewerUid: uid || 'you',
        isWinner: won === true,
        isDraw: won === null,
        completionReason: 'normal',
        myScore: finalScores ? finalScores[0] : (won === true ? 28 : 20),
        opponentScore: finalScores ? finalScores[1] : (won === true ? 20 : 28),
        opponentName: 'Oba 👑',
        gameId: 'ayo',
        gameName: 'Ayò Ọ̀pọ́n',
        targetScreen: 'AyoGame',
        matchId: `offline_ayo_${uid || 'anon'}_${Date.now()}`,
        stake: 0,
        matchSettings: {
          ...route.params,
          mode: 'practice',
          timer,
        },
      });
    }, 800);
  };

  const handleBack = () => {
    navigation.navigate('GameLobby', {
      gameId: 'ayo',
      gameName: 'Ayò Ọ̀pọ́n',
      targetScreen: 'AyoGame',
    });
  };

  return (
    <View style={styles.container}>
      {isMultiplayer ? (
        view ? (
          <AyoScreen
            session={session}
            uid={uid}
            selfName={myName}
            onBack={handleBack}
          />
        ) : (
          <View style={styles.overlay}>
            <TouchableOpacity style={styles.overlayBackBtn} activeOpacity={0.8} onPress={handleBack} accessibilityLabel="Back to Dashboard">
              <ArrowLeft size={22} color="#FFFFFF" />
            </TouchableOpacity>
            {session.status !== 'error' && <ActivityIndicator size="large" color="#10B981" />}
            <Text style={styles.overlayText}>{session.error || 'Connecting to the game server…'}</Text>
            {session.status === 'error' && (
              <TouchableOpacity onPress={session.retry} accessibilityRole="button">
                <Text style={styles.overlayText}>Try again</Text>
              </TouchableOpacity>
            )}
          </View>
        )
      ) : (
        <AyoOfflineScreen
          timer={timer}
          seedCount={params.seedCount || 4}
          aiDifficulty={params.aiDifficulty || 'auto'}
          opponentName="Oba 👑"
          firstPlayer={firstPlayer}
          paused={showCoinToss}
          isRejoin={isRejoin}
          onWin={handleOfflineWin}
          onBack={handleBack}
        />
      )}

      <CoinTossModal
        visible={showCoinToss && (isPractice || !!view)}
        players={ayoPlayers}
        initialWinnerIndex={tossWinner}
        gameName="Ayò Ọ̀pọ́n"
        onComplete={handleCoinTossComplete}
      />

      {isPractice && (
        <View style={styles.practiceBar} pointerEvents="none">
          <Text style={styles.practiceTitle}>Ayò Ọ̀pọ́n — Practice</Text>
          <Text style={styles.practiceSub}>vs Oba 👑 · FREE</Text>
        </View>
      )}

      {isMultiplayer && (
        <View style={styles.liveBar} pointerEvents="none">
          <Text style={styles.liveTitle}>Ayò Ọ̀pọ́n — Live</Text>
          <Text style={styles.liveOpp}>{opponentDisplayName}</Text>
          <Text style={styles.liveStatus}>{STATUS_TEXT[session.status] || session.status}</Text>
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
  container: {
    flex: 1,
    backgroundColor: '#03271d',
  },
  practiceBar: {
    position: 'absolute',
    top: 4,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginHorizontal: 10,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.4)',
    backgroundColor: 'rgba(4, 48, 31, 0.9)',
    zIndex: 20,
  },
  practiceTitle: {
    color: '#34D399',
    fontSize: 12,
    fontWeight: '900',
  },
  practiceSub: {
    color: '#A7F3D0',
    fontSize: 11,
    fontWeight: '700',
  },
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 30,
    backgroundColor: 'rgba(3, 39, 29, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  overlayText: {
    marginTop: 16,
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  liveBar: {
    position: 'absolute',
    top: 4,
    flexDirection: 'row',
    alignSelf: 'center',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginHorizontal: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#00E5FF',
    backgroundColor: 'rgba(16, 7, 93, 0.9)',
    zIndex: 20,
  },
  liveTitle: {
    color: '#00E5FF',
    fontSize: 12,
    fontWeight: '900',
  },
  liveOpp: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  liveStatus: {
    color: '#7DD3FC',
    fontSize: 11,
    fontWeight: '600',
  },
});

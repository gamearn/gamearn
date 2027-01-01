import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, Text, ActivityIndicator, TouchableOpacity } from 'react-native';
import { ArrowLeft } from 'lucide-react-native';
import LudoScreen from '../../games/ludo/LudoScreen';
import AdBanner from '../../components/AdBanner';
import { useServerGame } from '../../games/useServerGame';
import { useAuth } from '../../context/AuthContext';
import { ludoViewModel, diceValueForMove } from '../../games/ludo/serverAdapter';
import {
  computeLegalMovesForPlayer,
  applyMoveToSnapshot,
  nextTurn,
} from '../../games/ludo/offlineEngine';
import { setActiveMatch, clearActiveMatch } from '../../utils/activeMatch';
import { getBotLossStreak, botMercyLevel, chooseLudoBotMove } from '../../utils/botMercy';
import CoinTossModal from '../../components/CoinTossModal';

export default function LudoGameScreen({ route, navigation }) {
  const { user, userProfile } = useAuth();
  const params = route.params || {};
  const isRejoin = !!params.isRejoin;
  const mode = params.mode === 'multiplayer' ? 'multiplayer' : 'practice';
  const multiplayer = mode === 'multiplayer' && !!params.roomId;
  const roomId = multiplayer ? params.roomId || null : null;
  const uid = user?.uid || 'practice_user';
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

  // Only connect to remote socket when in a live multiplayer room; practice runs 100% locally in 0ms
  const session = useServerGame({
    gameType: 'ludo',
    roomId: multiplayer ? roomId : null,
    uid: multiplayer ? uid : null,
  });

  const myName = userProfile?.username || userProfile?.displayName || 'You';

  const createInitialLocalSnapshot = useCallback(() => {
    // Clockwise seating around the board: 0 (Red Top-Left) -> 3 (Green Top-Right) -> 2 (Blue Bottom-Right) -> 1 (Yellow Bottom-Left)
    const colorMap = playerCount === 2 ? [0, 2] : [0, 3, 2, 1];
    const players = [
      {
        uid,
        displayName: `${myName} (You)`,
        color: colorMap[0],
        colorIdx: colorMap[0],
        pieces: Array.from({ length: tokenCount }, () => ({
          position: -1,
          inHomeStretch: false,
          homePosition: 0,
          completed: false,
          colorIdx: colorMap[0],
        })),
      },
    ];
    for (let i = 1; i < playerCount; i++) {
      const cIdx = colorMap[i] ?? i;
      players.push({
        uid: `bot_practice_${i}`,
        displayName: i === 1 ? 'Oba 👑' : `Oba ${i + 1} 👑`,
        color: cIdx,
        colorIdx: cIdx,
        pieces: Array.from({ length: tokenCount }, () => ({
          position: -1,
          inHomeStretch: false,
          homePosition: 0,
          completed: false,
          colorIdx: cIdx,
        })),
      });
    }
    return {
      players,
      status: 'playing',
      currentPlayerIndex: 0,
      currentPlayerUid: uid,
      diceRolled: false,
      diceValue: null,
      diceValues: [],
      rolledDice: [],
      legalPieceIds: [],
      legalMoves: [],
      mustPass: false,
      winner: null,
      coinToss: { winnerIndex: 0 },
      presentationEvents: [],
      eventSequence: 0,
      lastAnimSteps: 0,
    };
  }, [uid, myName, playerCount, tokenCount]);

  const [localState, setLocalState] = useState(() => createInitialLocalSnapshot());
  const [botLossStreak, setBotLossStreak] = useState(0);
  const mercyLevel = botMercyLevel(botLossStreak);

  useEffect(() => {
    setLocalState(createInitialLocalSnapshot());
  }, [createInitialLocalSnapshot, params.resetKey]);

  useEffect(() => {
    if (multiplayer) return undefined;
    let alive = true;
    getBotLossStreak('ludo', user?.uid).then((streak) => {
      if (alive) setBotLossStreak(streak);
    });
    return () => { alive = false; };
  }, [multiplayer, user?.uid, params.resetKey]);



  // Bot turn automation in local practice mode (waits for slow step-by-step token animation to complete)
  useEffect(() => {
    if (multiplayer || showCoinToss || localState.status !== 'playing') return;
    const pIdx = localState.currentPlayerIndex || 0;
    if (pIdx === 0) return; // Human turn

    const botPlayer = localState.players[pIdx];
    if (!botPlayer) return;
    const colorIdx = botPlayer.colorIdx ?? pIdx;
    const prevMoveDurationMs = Math.max(0, (localState.lastAnimSteps || 0) * 480);

    if (!localState.diceRolled) {
      const waitBeforeRoll = Math.max(750, prevMoveDurationMs + 500);
      const t = setTimeout(() => {
        const d1 = 1 + Math.floor(Math.random() * 6);
        const d2 = 1 + Math.floor(Math.random() * 6);
        const roll = diceCount === 1 ? [d1] : [d1, d2];
        const moves = computeLegalMovesForPlayer(botPlayer, colorIdx, roll);
        setLocalState((prev) => ({
          ...prev,
          diceRolled: true,
          diceValues: roll,
          rolledDice: roll,
          botRoll: roll,
          botName: mercyLevel > 0 ? `${botPlayer.displayName} (taking it easy)` : botPlayer.displayName,
          botPhase: 'rolled',
          legalMoves: moves,
          legalPieceIds: [...new Set(moves.map((m) => m.pieceId))],
          mustPass: moves.length === 0,
          lastAnimSteps: 0,
        }));
      }, waitBeforeRoll);
      return () => clearTimeout(t);
    }

    if (localState.mustPass || (localState.legalMoves || []).length === 0) {
      const t = setTimeout(() => {
        setLocalState((prev) => {
          const { nextIdx, sixStreak } = nextTurn(prev, pIdx);
          return {
            ...prev,
            sixStreak,
            currentPlayerIndex: nextIdx,
            currentPlayerUid: prev.players[nextIdx].uid,
            diceRolled: false,
            diceValues: [],
            legalMoves: [],
            legalPieceIds: [],
            mustPass: false,
            botPhase: nextIdx > 0 ? 'rolling' : null,
            lastAnimSteps: 0,
          };
        });
      }, 950);
      return () => clearTimeout(t);
    }

    const waitBeforeMove = Math.max(900, prevMoveDurationMs + 450);
    const t = setTimeout(() => {
      setLocalState((prev) => {
        const moves = prev.legalMoves || [];
        if (!moves.length) return prev;
        // Always choose from the computed legal moves. After consecutive losses,
        // pick from the weaker legal moves so the bot eases up without cheating.
        const chosen = chooseLudoBotMove(moves, prev.players, pIdx, mercyLevel);
        if (!chosen) return prev;
        return applyMoveToSnapshot(prev, chosen.pieceId, chosen.diceValue);
      });
    }, waitBeforeMove);
    return () => clearTimeout(t);
  }, [multiplayer, showCoinToss, localState, diceCount, applyMoveToSnapshot, mercyLevel]);

  // Auto-pass for human player when no legal moves after rolling
  useEffect(() => {
    if (multiplayer || showCoinToss || localState.status !== 'playing') return;
    if (localState.currentPlayerIndex === 0 && localState.diceRolled && localState.mustPass) {
      const t = setTimeout(() => {
        setLocalState((prev) => {
          const { nextIdx, sixStreak } = nextTurn(prev, 0);
          return {
            ...prev,
            sixStreak,
            currentPlayerIndex: nextIdx,
            currentPlayerUid: prev.players[nextIdx].uid,
            diceRolled: false,
            diceValues: [],
            legalMoves: [],
            legalPieceIds: [],
            mustPass: false,
            botPhase: nextIdx > 0 ? 'rolling' : null,
          };
        });
      }, 1100);
      return () => clearTimeout(t);
    }
  }, [multiplayer, showCoinToss, localState.status, localState.currentPlayerIndex, localState.diceRolled, localState.mustPass]);

  const activeSnapshot = multiplayer ? (session.snapshot || session.localState || localState) : localState;
  const viewModel = useMemo(() => ludoViewModel(activeSnapshot, uid), [activeSnapshot, uid]);

  const ludoPlayers = useMemo(() => {
    if (activeSnapshot?.players && activeSnapshot.players.length > 0) {
      return activeSnapshot.players.map((p, idx) => ({
        id: idx,
        name: p.uid === uid ? `${myName} (You)` : (p.displayName || p.name || (idx === 1 ? 'Oba 👑' : `Player ${idx + 1}`)),
        isUser: p.uid === uid,
        isAi: p.uid !== uid,
      }));
    }
    const players = [{ id: 0, name: `${myName} (You)`, isUser: true }];
    for (let i = 1; i < playerCount; i++) {
      players.push({ id: i, name: i === 1 ? 'Oba 👑' : `Player ${i + 1}`, isAi: true });
    }
    return players;
  }, [activeSnapshot?.players, uid, myName, playerCount]);

  const navigated = useRef(false);
  useEffect(() => {
    if (activeSnapshot?.status !== 'completed' || navigated.current) return;
    const timerId = setTimeout(() => {
      if (navigated.current) return;
      navigated.current = true;
      const opponent = activeSnapshot.players?.find((p) => p.uid !== uid);
      navigation.replace('GameResult', {
        serverConfirmed: multiplayer,
        winnerUid: activeSnapshot.winner ?? null,
        viewerUid: uid,
        isWinner: activeSnapshot.winner === uid,
        isDraw: activeSnapshot.winner == null,
        completionReason: activeSnapshot.completionReason || 'normal',
        myScore: null,
        opponentScore: null,
        opponentName:
          typeof opponent?.uid === 'string' && opponent.uid.indexOf('bot') === 0
            ? 'Oba 👑'
            : opponent?.username || opponent?.displayName || 'Oba 👑',
        gameId: 'ludo',
        gameName: 'Ludo',
        targetScreen: 'LudoGame',
        matchId: multiplayer
          ? (session?.sessionId || roomId || activeSnapshot?.roomId || activeSnapshot?.sessionId || null)
          : `offline_ludo_${uid || 'anon'}_${Date.now()}`,
        stake: multiplayer ? stake : 0,
        matchSettings: { ...params, mode, playerCount, tokenCount, diceCount, timer },
      });
    }, 800);
    return () => clearTimeout(timerId);
  }, [activeSnapshot, uid, navigation, multiplayer, stake, mode, params, playerCount, tokenCount, diceCount, timer]);

  const handleBack = () => {
    navigation.navigate('GameLobby', {
      gameId: 'ludo',
      gameName: 'Ludo',
      targetScreen: 'LudoGame',
    });
  };

  const handleRoll = () => {
    if (multiplayer && session.snapshot) {
      session.move({ action: 'roll_dice' });
      return;
    }
    setLocalState((prev) => {
      if (prev.currentPlayerIndex !== 0 || prev.diceRolled) return prev;
      const human = prev.players[0];
      const colorIdx = human.colorIdx ?? 0;
      const d1 = 1 + Math.floor(Math.random() * 6);
      const d2 = 1 + Math.floor(Math.random() * 6);
      const roll = diceCount === 1 ? [d1] : [d1, d2];
      const moves = computeLegalMovesForPlayer(human, colorIdx, roll);
      return {
        ...prev,
        diceRolled: true,
        diceValues: roll,
        rolledDice: roll,
        legalMoves: moves,
        legalPieceIds: [...new Set(moves.map((m) => m.pieceId))],
        mustPass: moves.length === 0,
      };
    });
  };

  const handleMove = (pieceId, value) => {
    const diceValue = value ?? diceValueForMove(viewModel, pieceId);
    if (diceValue == null) return;
    if (multiplayer && session.snapshot) {
      session.move({ pieceId, diceValue });
      return;
    }
    setLocalState((prev) => applyMoveToSnapshot(prev, pieceId, diceValue));
  };

  const handleCoinTossComplete = (winnerIdx) => {
    setShowCoinToss(false);
    if (!multiplayer && typeof winnerIdx === 'number' && winnerIdx > 0 && winnerIdx < playerCount) {
      setLocalState((prev) => ({
        ...prev,
        currentPlayerIndex: winnerIdx,
        currentPlayerUid: prev.players[winnerIdx]?.uid || prev.currentPlayerUid,
        botPhase: 'rolling',
      }));
    }
  };

  const canAct = multiplayer
    ? (session.canMove && !showCoinToss)
    : (!showCoinToss && viewModel?.isMyTurn && activeSnapshot?.status === 'playing');

  return (
    <View style={styles.container}>
      <View style={{ flex: 1 }}>
        {viewModel ? (
          <LudoScreen
            viewModel={viewModel}
            isRemote
            userProfile={userProfile}
            status={multiplayer ? session.status : (activeSnapshot?.status || 'playing')}
            secondsRemaining={multiplayer ? session.secondsRemaining : null}
            error={multiplayer ? session.error : ''}
            canMove={canAct}
            pending={multiplayer ? session.pending : false}
            paused={showCoinToss}
            onRoll={handleRoll}
            onMove={handleMove}
            onBack={handleBack}
          />
        ) : null}

        <CoinTossModal
          visible={showCoinToss}
          players={ludoPlayers}
          gameName="Lúùdò Game"
          initialWinnerIndex={activeSnapshot?.coinToss?.winnerIndex}
          onComplete={handleCoinTossComplete}
        />
      </View>
      <AdBanner />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0B113A' },
});

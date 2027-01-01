import { START_RING } from './serverAdapter';

// Local offline Ludo engine for bot practice. Move rules and the capture house
// rule mirror the server (Backend_manager/src/validators/ludo.js): landing on an
// opponent's token sends it back to its yard and immediately completes the
// capturing token.

export function computeStepOutcome(piece, colorIdx, steps) {
  if (!piece || piece.completed) return null;
  const startPos = START_RING[colorIdx] ?? 0;
  if (piece.position == null || piece.position < 0) {
    if (steps === 6) {
      return {
        position: startPos,
        inHomeStretch: false,
        homePosition: 0,
        completed: false,
        colorIdx,
        action: 'enter',
      };
    }
    return null;
  }
  if (piece.inHomeStretch) {
    const nextHome = (piece.homePosition || 1) + steps;
    if (nextHome > 6) return null;
    return {
      position: piece.position,
      inHomeStretch: nextHome < 6,
      homePosition: nextHome,
      completed: nextHome === 6,
      colorIdx,
      action: nextHome === 6 ? 'home' : 'advance',
    };
  }
  const dist = (piece.position - startPos + 52) % 52;
  const newDist = dist + steps;
  if (newDist <= 50) {
    return {
      position: (startPos + newDist) % 52,
      inHomeStretch: false,
      homePosition: 0,
      completed: false,
      colorIdx,
      action: 'advance',
    };
  }
  const homePos = newDist - 50;
  if (homePos > 6) return null;
  return {
    position: piece.position,
    inHomeStretch: homePos < 6,
    homePosition: homePos,
    completed: homePos === 6,
    colorIdx,
    action: homePos === 6 ? 'home' : 'advance',
  };
}

export function buildMovementSteps(piece, colorIdx, steps) {
  if (!piece || piece.completed) return [];
  const startPos = START_RING[colorIdx] ?? 0;
  if (piece.position == null || piece.position < 0) {
    if (steps === 6) {
      return [
        {
          position: startPos,
          inHomeStretch: false,
          homePosition: 0,
          completed: false,
          colorIdx,
        },
      ];
    }
    return [];
  }
  const progress = piece.inHomeStretch
    ? 50 + (piece.homePosition || 1)
    : (piece.position - startPos + 52) % 52;
  return Array.from({ length: steps }, (_, idx) => {
    const nextDist = progress + idx + 1;
    const homePos = Math.max(0, nextDist - 50);
    return {
      position: homePos > 0 ? piece.position : (startPos + nextDist) % 52,
      inHomeStretch: homePos > 0 && homePos < 6,
      homePosition: homePos,
      completed: homePos === 6,
      colorIdx,
    };
  });
}

export function computeLegalMovesForPlayer(player, colorIdx, diceValues) {
  if (!player || !Array.isArray(player.pieces) || !Array.isArray(diceValues) || !diceValues.length) {
    return [];
  }
  const candidateValues = [...new Set([
    ...diceValues,
    ...(diceValues.length === 2 ? [diceValues[0] + diceValues[1]] : []),
  ])];
  const moves = [];
  player.pieces.forEach((piece, pieceId) => {
    candidateValues.forEach((val) => {
      // Only a single 6 (not 3+3=6) can bring a piece out of the yard
      if ((piece.position == null || piece.position < 0) && !diceValues.includes(6)) {
        return;
      }
      const next = computeStepOutcome(piece, colorIdx, val);
      if (next) {
        moves.push({ pieceId, diceValue: val, next });
      }
    });
  });
  return moves;
}

// Same rule as the server: only a double six (a six with one die) earns another
// roll, and a third in a row earns nothing.
export function nextTurn(prev, pIdx) {
  const six = !!prev.rolledDice?.length && prev.rolledDice.every((d) => d === 6);
  const sixStreak = six ? (prev.sixStreak || 0) + 1 : 0;
  const again = six && sixStreak < 3;
  return {
    nextIdx: again ? pIdx : (pIdx + 1) % prev.players.length,
    sixStreak: again ? sixStreak : 0,
  };
}

export function applyMoveToSnapshot(prev, pieceId, usedValue) {
  const pIdx = prev.currentPlayerIndex || 0;
  const currentPlayer = prev.players[pIdx];
  if (!currentPlayer) return prev;
  const colorIdx = currentPlayer.colorIdx ?? pIdx;
  const piece = currentPlayer.pieces[pieceId];
  const outcome = computeStepOutcome(piece, colorIdx, usedValue);
  if (!outcome) return prev;

  const stepFrames = buildMovementSteps(piece, colorIdx, usedValue);
  const nextEventSeq = (prev.eventSequence || 0) + 1;
  const nextPresentationEvents = [
    ...(prev.presentationEvents || []).slice(-30),
    {
      id: nextEventSeq,
      type: 'move',
      playerUid: currentPlayer.uid,
      pieceId,
      beforePlayers: prev.players.map((pl) => ({
        ...pl,
        pieces: pl.pieces.map((pc) => ({ ...pc })),
      })),
      steps: stepFrames,
    },
  ];

  const newPlayers = prev.players.map((pl) => ({
    ...pl,
    pieces: pl.pieces.map((pc) => ({ ...pc })),
  }));

  const movedPiece = {
    position: outcome.position,
    inHomeStretch: outcome.inHomeStretch,
    homePosition: outcome.homePosition,
    completed: outcome.completed,
    colorIdx,
  };
  newPlayers[pIdx].pieces[pieceId] = movedPiece;

  // Check captures on track: whenever a token meets an opponent token in the same box,
  // the opponent goes back to its yard and the capturing token finishes home (server house rule).
  let captured = false;
  if (!movedPiece.inHomeStretch && movedPiece.position >= 0) {
    newPlayers.forEach((otherPl, otherIdx) => {
      if (otherIdx === pIdx) return;
      otherPl.pieces.forEach((otherPc, otherPcIdx) => {
        if (!otherPc.completed && !otherPc.inHomeStretch && otherPc.position === movedPiece.position) {
          newPlayers[otherIdx].pieces[otherPcIdx] = {
            ...otherPc,
            position: -1,
            inHomeStretch: false,
            homePosition: 0,
            completed: false,
          };
          captured = true;
        }
      });
    });
    if (captured) {
      Object.assign(movedPiece, {
        inHomeStretch: true,
        homePosition: 6,
        completed: true,
      });
      newPlayers[pIdx].pieces[pieceId] = movedPiece;
    }
  }

  // Check if current player won
  const allHome = newPlayers[pIdx].pieces.every((pc) => pc.completed);
  if (allHome) {
    return {
      ...prev,
      players: newPlayers,
      status: 'completed',
      winner: currentPlayer.uid,
      diceValues: [],
      legalMoves: [],
      legalPieceIds: [],
      presentationEvents: nextPresentationEvents,
      eventSequence: nextEventSeq,
      lastAnimSteps: stepFrames.length,
    };
  }

  // Consume dice value(s) from this single roll
  let remainingDice = [...(prev.diceValues || [])];
  const directIdx = remainingDice.indexOf(usedValue);
  if (directIdx !== -1) {
    remainingDice.splice(directIdx, 1);
  } else if (remainingDice.length === 2 && remainingDice[0] + remainingDice[1] === usedValue) {
    remainingDice = [];
  } else {
    remainingDice.shift();
  }

  if (remainingDice.length > 0) {
    const nextLegal = computeLegalMovesForPlayer(newPlayers[pIdx], colorIdx, remainingDice);
    if (nextLegal.length > 0) {
      return {
        ...prev,
        players: newPlayers,
        diceValues: remainingDice,
        legalMoves: nextLegal,
        legalPieceIds: [...new Set(nextLegal.map((m) => m.pieceId))],
        mustPass: false,
        lastBotAction: pIdx > 0 ? { action: outcome.action, capture: captured, diceValue: usedValue } : prev.lastBotAction,
        presentationEvents: nextPresentationEvents,
        eventSequence: nextEventSeq,
        lastAnimSteps: stepFrames.length,
      };
    }
  }

  const { nextIdx, sixStreak } = nextTurn(prev, pIdx);
  return {
    ...prev,
    sixStreak,
    rolledDice: nextIdx === pIdx ? [] : prev.rolledDice,
    players: newPlayers,
    currentPlayerIndex: nextIdx,
    currentPlayerUid: newPlayers[nextIdx].uid,
    diceRolled: false,
    diceValues: [],
    legalMoves: [],
    legalPieceIds: [],
    mustPass: false,
    botPhase: nextIdx > 0 ? 'rolling' : null,
    botName: nextIdx > 0 ? newPlayers[nextIdx].displayName : null,
    presentationEvents: nextPresentationEvents,
    eventSequence: nextEventSeq,
    lastAnimSteps: stepFrames.length,
  };
}

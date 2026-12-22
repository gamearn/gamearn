import AsyncStorage from '@react-native-async-storage/async-storage';

// Consecutive offline losses against a game's bot. Kept per user + game so a
// rough patch eases the bot up without touching online multiplayer or stats.
const STREAK_KEY = (gameId, uid) => `@gamearn_bot_loss_streak_${gameId}_${uid || 'anon'}`;

// 2 consecutive losses -> mild mercy, 3+ -> strong mercy.
export const BOT_MERCY_LOSS_THRESHOLD = 2;

export async function getBotLossStreak(gameId, uid) {
  try {
    const raw = await AsyncStorage.getItem(STREAK_KEY(gameId, uid));
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  } catch {
    return 0;
  }
}

/**
 * Update the consecutive-loss counter after an offline bot match.
 * Wins reset it; draws leave it unchanged. Returns the new streak.
 */
export async function recordBotMatchResult(gameId, uid, { isWinner, isDraw } = {}) {
  if (isDraw) return getBotLossStreak(gameId, uid);
  const previous = await getBotLossStreak(gameId, uid);
  const streak = isWinner ? 0 : previous + 1;
  try {
    await AsyncStorage.setItem(STREAK_KEY(gameId, uid), String(streak));
  } catch {
    // Storage unavailable: mercy simply stays at its current level.
  }
  return streak;
}

export function botMercyLevel(lossStreak) {
  const streak = Number(lossStreak) || 0;
  if (streak >= 3) return 2;
  if (streak >= BOT_MERCY_LOSS_THRESHOLD) return 1;
  return 0;
}

function scoreLudoBotMove(move, players, moverIndex) {
  const next = move.next || {};
  let score = (next.inHomeStretch ? (next.homePosition || 0) * 5 : 0)
    + (next.action === 'home' ? 150 : 0)
    + (next.action === 'enter' ? 40 : 0)
    + (next.completed ? 100 : 0);

  // A capture immediately completes the capturing token on the server, so it
  // is by far the strongest move an opponent can make.
  if (!next.inHomeStretch && next.position >= 0 && Array.isArray(players)) {
    const captures = players.some((pl, idx) => idx !== moverIndex
      && Array.isArray(pl?.pieces)
      && pl.pieces.some((pc) => !pc.completed && !pc.inHomeStretch && pc.position === next.position));
    if (captures) score += 500;
  }
  return score;
}

/**
 * Pick a strictly legal move from `moves` (the screen's computed legal moves).
 * Mercy 0 keeps the original bot preference; higher mercy picks from the
 * weakest legal options so the bot plays softer without inventing illegal moves.
 */
export function chooseLudoBotMove(moves, players, moverIndex, mercyLevel = 0) {
  if (!Array.isArray(moves) || !moves.length) return null;
  if (mercyLevel <= 0) {
    const enterMove = moves.find((m) => m.next?.action === 'enter');
    const homeMove = moves.find((m) => m.next?.action === 'home');
    return enterMove || homeMove || moves[0];
  }
  const ranked = moves
    .map((move) => ({ move, score: scoreLudoBotMove(move, players, moverIndex) }))
    .sort((a, b) => a.score - b.score);
  const fraction = mercyLevel >= 2 ? 0.25 : 0.5;
  const poolSize = Math.max(1, Math.ceil(ranked.length * fraction));
  const pool = ranked.slice(0, poolSize).map((entry) => entry.move);
  return pool[Math.floor(Math.random() * pool.length)];
}

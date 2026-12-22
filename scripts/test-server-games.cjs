const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const babel = require('@babel/core');
const root = path.join(__dirname, '..');

function load(relative, mocks = {}) {
  const { code } = babel.transformFileSync(path.join(root, relative), {
    configFile: false, babelrc: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', code)((id) => {
    if (!(id in mocks)) throw new Error(`Unexpected dependency: ${id}`);
    return mocks[id];
  }, module, module.exports);
  return module.exports;
}
const presentation = load('src/games/ayo/ayoPresentation.js');
const whotAdapter = load('src/games/whot/serverAdapter.js', {
  './whotGameEngine': { SHAPE_COLORS: {}, parseTimerSec: (s) => (s === '30s' ? 30 : s === '1m' ? 60 : s === '3m' ? 180 : 120) },
});
const draughtsAdapter = load('src/games/checkers/draughtsAdapter.js');
const checkersEngine = load('src/games/checkers/CheckersEngine.js');
const ludoEngine = load('src/games/ludo/ludoGameEngine.js');
const ludoAdapter = load('src/games/ludo/serverAdapter.js', {
  './ludoGameEngine': ludoEngine,
});
const ludoOffline = load('src/games/ludo/offlineEngine.js', {
  './serverAdapter': ludoAdapter,
});
const memoryStorage = new Map();
const botMercy = load('src/utils/botMercy.js', {
  '@react-native-async-storage/async-storage': {
    getItem: async (key) => (memoryStorage.has(key) ? memoryStorage.get(key) : null),
    setItem: async (key, value) => { memoryStorage.set(key, String(value)); },
  },
});

const players = [{ uid: 'first', displayName: 'First' }, { uid: 'second', displayName: 'Second' }];
const snapshot = (extra = {}) => ({ players, board: Array(12).fill(4), stores: [0, 0], turnCount: 0, stateVersion: 0, currentPlayerUid: 'first', currentPlayerIndex: 0, status: 'playing', winner: null, ...extra });

test('Ayo rotates both server seats and round-trips every selectable pit', () => {
  const state = snapshot({ board: Array.from({ length: 12 }, (_, index) => index) });
  players.forEach((player, seat) => {
    const view = presentation.ayoView(state, player.uid);
    assert.equal(view.playerIndex, seat);
    for (let index = 0; index < 12; index++) assert.equal(view.pits[index], presentation.serverPitIndex(index, seat));
    // Own pits are artwork 0-5, in server order, so both seats sow the same way.
    assert.deepEqual([...view.pits.slice(0, 6)], Array.from({ length: 6 }, (_, i) => seat * 6 + i));
    assert.equal(view.activePlayer, seat === 0 ? 1 : 2);
  });
  assert.throws(() => presentation.ayoView(state, 'stranger'));
});

test('Ayo queues every server move, ignores duplicate/old acknowledgments, resyncs without replay', () => {
  const { receiveAyoSnapshot: receive, initialAyoSession } = presentation;
  let model = receive(initialAyoSession, snapshot(), true);
  model = { ...model, queue: [] };
  const first = snapshot({ turnCount: 1, currentPlayerUid: 'second' });
  const second = snapshot({ turnCount: 2 });
  model = receive(model, first);
  model = receive(model, second);
  assert.equal(model.queue.length, 2);
  assert.ok(model.queue.every((entry) => entry.animate));
  assert.equal(receive(model, first), model);
  assert.equal(receive(model, second), model);
  model = receive(model, snapshot({ turnCount: 2, status: 'completed' }));
  assert.equal(model.queue.at(-1).animate, false);
  assert.equal(receive(model, second), model);
  model = receive(model, second, true);
  assert.equal(model.queue.length, 1);
  assert.equal(model.queue[0].animate, false);
});

test('Ayo accepts a server skip at the same revision and preserves server draw scores', () => {
  let model = presentation.receiveAyoSnapshot(presentation.initialAyoSession, snapshot({ turnCount: 1, currentPlayerUid: 'second' }), true);
  model = presentation.receiveAyoSnapshot(model, snapshot({ turnCount: 1 }));
  assert.equal(model.snapshot.currentPlayerUid, 'first');
  const view = presentation.ayoView(snapshot({ status: 'completed', finalScores: { player0: 24, player1: 24 } }), 'second');
  assert.equal(view.statusMessage, 'Draw');
  assert.deepEqual(view.scores, [24, 24]);
});

test('Whot socket state hides opponent hands and renders the server turn seat', () => {
  const gameState = {
    players: [
      { uid: 'me', displayName: 'Me', hand: [{ number: 1, shape: 'circle' }, { number: 20, shape: 'whot' }] },
      { uid: 'foe', displayName: 'Foe', hand: 5 },
    ],
    topCard: { number: 3, shape: 'star' },
    pendingShape: 'square',
    currentPlayerIndex: 1,
    deckSize: 9,
    status: 'playing',
  };
  const view = whotAdapter.socketStateToEngine(gameState, 'me', { selfName: 'Me' });
  assert.equal(view.players[0].name, 'Me');
  assert.equal(view.players[0].hand.length, 2);
  assert.equal(view.players[0].hand[0].value, 1);
  assert.equal(view.players[0].hand[0].shape, 'circle');
  assert.equal(view.players[1].hand.length, 5); // opponent count only, no leaked cards
  // Placeholders are opaque objects, never undefined holes: consumers that
  // read .id/.value/.shape or run array callbacks must not crash.
  assert.ok(view.players[1].hand.every((c) => c && typeof c === 'object' && c.hidden === true));
  assert.equal(view.players[1].hand.findIndex((c) => c.id === 'nope'), -1);
  assert.equal(view.activePlayerIndex, 1);
  assert.equal(view.requestedShape, 'square');
  assert.equal(view.drawPile.length, 9);
  assert.equal(view.gameStatus, 'playing');
  assert.equal(view.winner, null);
});

test('Whot adapter marks the human and bot winner without leaking the losing hand', () => {
  const base = {
    players: [
      { uid: 'me', displayName: 'Me', hand: [] },
      { uid: 'foe', displayName: 'Foe', hand: 3 },
    ],
    topCard: { number: 1, shape: 'circle' },
    currentPlayerIndex: 0,
    deckSize: 0,
  };
  const win = whotAdapter.socketStateToEngine({ ...base, status: 'completed', winner: 'me' }, 'me');
  assert.equal(win.gameStatus, 'game_over');
  assert.equal(win.winner, win.players[0]);
  const loss = whotAdapter.socketStateToEngine({ ...base, status: 'completed', winner: 'foe' }, 'me');
  assert.equal(loss.winner, loss.players[1]);
});

test('Whot practice snapshot builds the human hand and counts the bot hand', () => {
  const data = {
    players: [
      { uid: 'me', displayName: 'Me', handSize: 2 },
      { uid: 'bot_practice_1', displayName: 'Gamearn Bot', handSize: 4 },
    ],
    playerHand: [{ number: 5, shape: 'cross' }],
    topCard: { number: 2, shape: 'square' },
    currentPlayerIndex: 1,
    currentPlayerUid: 'bot_practice_1',
    deckSize: 7,
    status: 'playing',
  };
  const view = whotAdapter.practiceSnapshotToEngine(data, { selfUid: 'me', selfName: 'Me' });
  assert.equal(view.players[0].hand.length, 1);
  assert.equal(view.players[0].hand[0].value, 5);
  assert.equal(view.players[1].hand.length, 4);
  assert.equal(view.players[1].name, 'Gamearn Bot');
  assert.equal(view.activePlayerIndex, 1);
  assert.equal(view.drawPile.length, 7);
});

test('Whot anonymous practice resolves the server-seated human (square 2 endgame)', () => {
  // Signed-out practice: client uid is null, server seats practice_anon and
  // reports humanPlayerIndices. The adapter must exclude the human from the
  // opponents and keep every hand entry drawable/safe on the last card.
  const data = {
    players: [
      { uid: 'practice_anon', displayName: 'Player', handSize: 1 },
      { uid: 'bot_practice_1', displayName: 'Gamearn Bot', handSize: 3 },
    ],
    humanPlayerIndices: [0],
    playerHand: [{ number: 2, shape: 'square' }],
    topCard: { number: 5, shape: 'square' },
    currentPlayerIndex: 0,
    currentPlayerUid: 'practice_anon',
    deckSize: 4,
    status: 'playing',
  };
  const view = whotAdapter.practiceSnapshotToEngine(data, { selfUid: null, selfName: 'You' });
  assert.equal(view.selfUid, 'practice_anon');
  assert.equal(view.players.length, 2);
  assert.equal(view.players[0].hand.length, 1);
  assert.equal(view.players[0].hand[0].value, 2);
  assert.equal(view.players[0].hand[0].shape, 'square');
  assert.equal(view.players[1].hand.length, 3);
  assert.ok(view.players[1].hand.every((c) => c && typeof c === 'object'));
  assert.equal(view.activePlayerIndex, 0);
  // Simulate the screen's tap path on the last card without throwing.
  const humanHand = view.players[0].hand;
  const card = humanHand.find((c) => c && c.id === humanHand[0].id);
  assert.ok(card && card.value === 2 && card.shape === 'square');
  assert.equal(humanHand.findIndex((c) => c && c.id === card.id), 0);
});

test('WhotGameScreen runs bot practice offline and live rooms on the server', () => {
  const screen = fs.readFileSync(path.join(root, 'src', 'screens', 'games', 'WhotGameScreen.js'), 'utf8');
  assert.ok(screen.includes('const remoteMode = multiplayer && !!params.roomId;'));
  assert.ok(screen.includes('<WhotScreen'));
  assert.ok(screen.includes('offline_whot_'));
  const whotScreen = fs.readFileSync(path.join(root, 'src', 'games', 'whot', 'WhotScreen.js'), 'utf8');
  assert.ok(whotScreen.includes('getAiMove'));
  assert.ok(!whotScreen.includes('reduceStateOnTurnTimeout'));
  const hook = fs.readFileSync(path.join(root, 'src', 'games', 'useServerGame.js'), 'utf8');
  assert.ok(!hook.includes('practice['));
});

test('Whot adapter strictly preserves match settings: custom cards and turn timer', () => {
  const data = {
    players: [
      { uid: 'me', displayName: 'Me', handSize: 4 },
      { uid: 'bot_practice_1', displayName: 'Oba', handSize: 4 },
    ],
    playerHand: [
      { number: 5, shape: 'cross' },
      { number: 7, shape: 'star' },
      { number: 1, shape: 'circle' },
      { number: 4, shape: 'triangle' },
    ],
    topCard: { number: 2, shape: 'square' },
    currentPlayerIndex: 0,
    deckSize: 31,
    status: 'playing',
  };
  const view = whotAdapter.practiceSnapshotToEngine(data, {
    selfUid: 'me',
    selfName: 'Me',
    timer: '30s',
    startCards: 4,
    secondsRemaining: 28,
  });
  assert.equal(view.players[0].hand.length, 4);
  assert.equal(view.players[1].hand.length, 4);
  assert.equal(view.turnTimerSeconds, 30);
  assert.equal(view.secondsRemaining, 28);

  const socketData = {
    players: [
      { uid: 'me', displayName: 'Me', hand: [{ number: 1, shape: 'circle' }] },
      { uid: 'other', displayName: 'Other', hand: 5 },
    ],
    topCard: { number: 8, shape: 'star' },
    currentPlayerIndex: 0,
    deckSize: 25,
    status: 'playing',
  };
  const sockView = whotAdapter.socketStateToEngine(socketData, 'me', {
    timer: '3m',
    startCards: 5,
    secondsRemaining: 175,
  });
  assert.equal(sockView.players[1].hand.length, 5);
  assert.equal(sockView.turnTimerSeconds, 180);
  assert.equal(sockView.secondsRemaining, 175);
});

test('Draughts maps server piece codes onto the engine board', () => {
  const flat = Array(64).fill(0);
  flat[0] = 1;  // P1 man (top)    -> engine white man
  flat[9] = 2;  // P1 king         -> engine white king
  flat[54] = 3; // P2 man (bottom) -> engine black man
  flat[63] = 4; // P2 king         -> engine black king
  const board = draughtsAdapter.serverBoardToEngine(flat);
  assert.deepEqual(board[0], { side: 'white', king: false });
  assert.deepEqual(board[9], { side: 'white', king: true });
  assert.deepEqual(board[54], { side: 'black', king: false });
  assert.deepEqual(board[63], { side: 'black', king: true });
  assert.equal(board[5], null);
});

test('Draughts remote descriptor tracks seats, turns and the authoritative winner', () => {
  const state = {
    players: [{ uid: 'top', displayName: 'Top' }, { uid: 'bottom', displayName: 'Bottom' }],
    board: Array(64).fill(0),
    currentPlayerIndex: 1,
    status: 'playing',
    winner: null,
  };
  const view = draughtsAdapter.draughtsSnapshotToRemote(state, 'bottom');
  assert.equal(view.humanSide, 'black');
  assert.equal(view.turn, 'black');
  assert.equal(view.canMove, true);
  assert.equal(view.gameOver, false);
  const other = draughtsAdapter.draughtsSnapshotToRemote(state, 'top');
  assert.equal(other.humanSide, 'white');
  assert.equal(other.canMove, false);
  const done = draughtsAdapter.draughtsSnapshotToRemote({ ...state, status: 'completed', winner: 'top' }, 'bottom');
  assert.equal(done.gameOver, true);
  assert.equal(done.winnerSide, 'white');
  assert.equal(done.canMove, false);
  assert.equal(draughtsAdapter.draughtsSnapshotToRemote(null, 'top'), null);
});

test('Draughts converts engine moves (with multi-captures) to server coordinates', () => {
  assert.deepEqual(draughtsAdapter.engineMoveToServer({ from: 40, to: 24, captures: [33, 51] }), {
    fromRow: 5, fromCol: 0, toRow: 3, toCol: 0,
    captures: [{ row: 4, col: 1 }, { row: 6, col: 3 }],
  });
  assert.deepEqual(draughtsAdapter.engineMoveToServer({ from: 17, to: 26, captures: [] }), {
    fromRow: 2, fromCol: 1, toRow: 3, toCol: 2, captures: undefined,
  });
});

test('Draughts CheckersEngine checkGameEnd correctly resolves wins for player or Oba', () => {
  // Board with only black pieces (white has 0 pieces) -> black wins
  const onlyBlack = Array(64).fill(null);
  onlyBlack[1] = { side: 'black', king: false };
  assert.deepEqual(checkersEngine.checkGameEnd(onlyBlack, 'white'), { isOver: true, winner: 'black' });

  // Board with only white pieces (black has 0 pieces) -> white wins
  const onlyWhite = Array(64).fill(null);
  onlyWhite[62] = { side: 'white', king: false };
  assert.deepEqual(checkersEngine.checkGameEnd(onlyWhite, 'black'), { isOver: true, winner: 'white' });
});

test('Whot GameOver detection accurately identifies Oba win when bot hand empties', () => {
  const state = {
    players: [
      { uid: 'human_uid', displayName: 'Player', handSize: 3 },
      { uid: 'bot_oba', displayName: 'Oba 👑', handSize: 0 },
    ],
    playerHand: [{ shape: 'circle', number: 5 }],
    botCardCount: 0,
    topCard: { shape: 'circle', number: 2 },
    status: 'completed',
    winner: 'bot_oba',
  };
  const view = whotAdapter.practiceSnapshotToEngine(state, { selfUid: 'human_uid', vsOba: true });
  assert.equal(view.gameStatus, 'game_over');
  assert.equal(view.winner.name, 'Oba 👑');
  assert.equal(view.winner.id, 1);
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

// Deterministic hook runner: exercises the production transport hook with
// controlled REST/socket responses, no live credentials or native runtime.
function sessionHarness({ gameType = 'ayo', roomId = null, uid = 'first', start = snapshot() } = {}) {
  const cells = [];
  let cursor = 0, dirty = true, effects = [], current;
  const depsChanged = (a, b) => !a || !b || a.length !== b.length || a.some((value, i) => !Object.is(value, b[i]));
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in cells)) cells[index] = typeof initial === 'function' ? initial() : initial;
      return [cells[index], (next) => { cells[index] = typeof next === 'function' ? next(cells[index]) : next; dirty = true; }];
    },
    useRef(initial) { const index = cursor++; return cells[index] ||= { current: initial }; },
    useCallback(fn, deps) { const index = cursor++; if (depsChanged(cells[index]?.deps, deps)) cells[index] = { deps, fn }; return cells[index].fn; },
    useEffect(fn, deps) {
      const index = cursor++;
      if (depsChanged(cells[index]?.deps, deps)) {
        const old = cells[index];
        cells[index] = { deps };
        effects.push(() => { old?.cleanup?.(); cells[index].cleanup = fn(); });
      }
    },
  };
  const moveReply = deferred();
  let serverState = start;
  const calls = [];
  const api = {
    start: async () => ({ ...start, sessionId: 'practice-session' }),
    state: async () => { calls.push(['state']); return serverState; },
    move: (...args) => { calls.push(['move', ...args]); return moveReply.promise; },
    roll: (...args) => { calls.push(['roll', ...args]); return moveReply.promise; },
  };
  const handlers = {};
  const socket = {
    connected: false,
    on: (event, callback) => { handlers[event] = callback; },
    connect() { this.connected = true; handlers.connect(); },
    timeout() { return this; },
    emit(event, payload, callback) {
      calls.push([event, payload]);
      if (event === 'join_room') callback(null, { success: true, data: { gameState: serverState, status: serverState.status } });
      else if (event === 'make_move') moveReply.promise.then((reply) => callback(null, { success: true, data: reply }), (err) => callback(err));
    },
    removeAllListeners() { Object.keys(handlers).forEach((key) => delete handlers[key]); },
    disconnect() { this.connected = false; },
  };
  const { useServerGame } = load('src/games/useServerGame.js', {
    react, 'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
    'socket.io-client': { io: () => socket }, '../config/appConfig': { NODE_API_BASE: 'https://example.invalid' },
    '../services/firebase': { getIdToken: async () => 'test-token' },
    '../services/api': { practice: { [gameType]: api }, practiceControl: (...args) => { calls.push(['control', ...args]); return moveReply.promise; } }, './ayo/ayoPresentation': presentation,
  });
  async function flush() {
    for (let i = 0; i < 20; i++) {
      if (dirty) {
        dirty = false; cursor = 0;
        current = useServerGame({ gameType, roomId, uid });
        const pending = effects; effects = []; pending.forEach((effect) => effect());
      }
      await Promise.resolve();
    }
    return current;
  }
  return { flush, calls, socket, handlers, moveReply, state: () => current,
    server: (state) => { serverState = state; },
    unmount: () => cells.forEach((cell) => cell?.cleanup?.()),
  };
}

test('bot practice (no roomId) keeps the server transport completely idle', async () => {
  for (const gameType of ['ayo', 'whot', 'draughts', 'ludo']) {
    const h = sessionHarness({ gameType, roomId: null });
    const state = await h.flush();
    assert.equal(state.status, 'idle');
    assert.equal(state.canMove, false);
    assert.equal(h.socket.connected, false);
    assert.equal(h.calls.length, 0);
    state.move({ pitIndex: 0 });
    state.control('undo');
    await h.flush();
    assert.equal(h.calls.length, 0);
    h.unmount();
  }
});

for (const gameType of ['ayo', 'whot', 'draughts']) {
  test(`${gameType} live rooms wait for the server, suppress duplicate taps, never apply a local move`, async () => {
    const h = sessionHarness({ gameType, roomId: 'room' });
    let state = await h.flush();
    if (state.update) { state.complete(state.update.id); state = await h.flush(); }
    assert.equal(state.canMove, true);
    const move = gameType === 'ayo' ? { pitIndex: 0 } : { sample: true };
    const before = state.snapshot;
    state.move(move); state.move(move);
    state = await h.flush();
    assert.equal(state.pending, true);
    assert.equal(state.snapshot, before);
    assert.equal(state.canMove, false);
    assert.equal(h.calls.filter(([type]) => type === 'make_move').length, 1);
    h.moveReply.resolve({ newGameState: snapshot({ turnCount: 1, stateVersion: 1, currentPlayerUid: 'second' }) });
    state = await h.flush();
    assert.equal(state.snapshot.currentPlayerUid, 'second');
    assert.equal(state.canMove, false);
    h.unmount();
  });
}

test('multiplayer respects the second seat, reconnects, and never replays a timed-out move', async () => {
  const h = sessionHarness({ roomId: 'room', uid: 'second' });
  let state = await h.flush();
  state.complete(state.update.id); state = await h.flush();
  assert.equal(state.canMove, false);
  const next = snapshot({ currentPlayerUid: 'second', turnCount: 1, stateVersion: 1 });
  h.handlers.move_made({ gameState: next });
  state = await h.flush();
  assert.equal(state.canMove, false); // animation still queued
  state.complete(state.update.id); state = await h.flush();
  assert.equal(state.canMove, true);
  state.move({ pitIndex: 6 });
  h.server(snapshot({ turnCount: 2, stateVersion: 2 }));
  h.moveReply.reject(new Error('Timeout'));
  state = await h.flush();
  assert.equal(state.snapshot.turnCount, 2);
  assert.equal(state.canMove, false);
  assert.equal(h.calls.filter(([event]) => event === 'make_move').length, 1);
  assert.equal(state.update.animate, false);
  h.handlers.disconnect(); state = await h.flush();
  assert.equal(state.canMove, false);
  h.unmount();
  assert.equal(h.socket.connected, false);
});

test('completed multiplayer cannot be overwritten by a late playing snapshot', async () => {
  const h = sessionHarness({ gameType: 'whot', roomId: 'room' });
  await h.flush();
  h.handlers.game_over({ winner: 'first', gameState: snapshot({ status: 'completed', stateVersion: 2 }) });
  h.handlers.move_made({ gameState: snapshot({ stateVersion: 1 }) });
  const state = await h.flush();
  assert.equal(state.snapshot.status, 'completed');
  assert.equal(state.canMove, false);
  h.unmount();
});


test('server clock compensates phone skew, counts down and blocks expired input', async () => {
  const originalNow = Date.now;
  let time = 1000000;
  Date.now = () => time;
  const h = sessionHarness({ gameType: 'whot', roomId: 'room', start: snapshot({ serverTime: time + 3600000, turnDeadline: time + 3600000 + 30000 }) });
  try {
    let state = await h.flush();
    assert.equal(state.secondsRemaining, 30);
    assert.equal(state.canMove, true);
    time += 11000;
    await new Promise(resolve => setTimeout(resolve, 275));
    state = await h.flush();
    assert.equal(state.secondsRemaining, 19);
    time += 19000;
    await new Promise(resolve => setTimeout(resolve, 275));
    state = await h.flush();
    assert.equal(state.secondsRemaining, 0);
    assert.equal(state.canMove, false);
    state.move({ sample: true });
    assert.equal(h.calls.filter(([event]) => event === 'move').length, 0);
  } finally { h.unmount(); Date.now = originalNow; }
});




test('live rooms never send practice control requests', async () => {
  const h = sessionHarness({ roomId: 'room' });
  const state = await h.flush();
  state.control('undo');
  assert.equal(h.calls.filter(([type]) => type === 'control').length, 0);
  h.unmount();
});

test('Whot pile exhaustion ends the game with checkup evaluation', () => {
  const state = {
    players: [
      { uid: 'me', hand: [{ number: 2, shape: 'circle' }] },
      { uid: 'foe', hand: 3 },
    ],
    deckSize: 0,
    status: 'playing',
    winner: null,
  };
  const view = whotAdapter.socketStateToEngine(state, 'me');
  assert.equal(view.gameStatus, 'game_over');
  assert.ok(view.winner);
});

test('Whot vs Oba strictly shows Oba and player, while multiplayer shows usernames', () => {
  const vsObaState = {
    players: [
      { uid: 'me', username: 'Champion', displayName: 'Champ Full' },
      { uid: 'bot_oba', displayName: 'Bot Oba' },
    ],
    deckSize: 5,
    status: 'playing',
  };
  const obaView = whotAdapter.socketStateToEngine(vsObaState, 'me', { vsOba: true });
  assert.equal(obaView.players.length, 2);
  assert.equal(obaView.players[0].name, 'Champion');
  assert.equal(obaView.players[1].name, 'Oba 👑');

  const multiState = {
    players: [
      { uid: 'me', username: 'GamerOne', displayName: 'John Doe' },
      { uid: 'p2', username: 'ProShooter', displayName: 'Jane Smith' },
    ],
    deckSize: 5,
    status: 'playing',
  };
  const multiView = whotAdapter.socketStateToEngine(multiState, 'me');
  assert.equal(multiView.players[0].name, 'GamerOne');
  assert.equal(multiView.players[1].name, 'ProShooter');
});

test('Draughts remote descriptor exposes server legalMoves and forcedCapture', () => {
  const state = {
    players: [{ uid: 'top', displayName: 'Top' }, { uid: 'bottom', displayName: 'Bottom' }],
    board: Array(64).fill(0),
    currentPlayerIndex: 0,
    status: 'playing',
    winner: null,
    legalMoves: [{ fromRow: 2, fromCol: 1, toRow: 4, toCol: 3 }],
    forcedCapture: { row: 2, col: 1 },
  };
  const view = draughtsAdapter.draughtsSnapshotToRemote(state, 'top');
  assert.equal(view.legalMoves.length, 1);
  assert.deepEqual(view.legalMoves[0], {
    from: 17,
    to: 35,
    captures: [26],
    path: [17, 35],
  });
  assert.equal(view.forcedCapture, 17);
});

test('CheckersEngine supports player freedom with captures and simple moves', () => {
  // Setup board where white at 17 can jump black at 26 landing at 35,
  // and another white piece at 1 has only a simple move.
  const board = Array(64).fill(null);
  board[17] = { side: 'white', king: false };
  board[26] = { side: 'black', king: false };
  board[1] = { side: 'white', king: false };

  const captures = checkersEngine.getAllCaptureMoves(board, 'white');
  assert.equal(captures.length, 1);
  assert.equal(captures[0].from, 17);
  assert.equal(captures[0].to, 35);
  assert.deepEqual(captures[0].captures, [26]);

  // Player has move freedom: piece at 1 can still be selected and moved even when a jump is available
  const movesFor1 = checkersEngine.getLegalMovesForSquare(board, 'white', 1);
  assert.ok(movesFor1.length > 0);

  // Legal moves for piece at 17 includes the jump
  const movesFor17 = checkersEngine.getLegalMovesForSquare(board, 'white', 17);
  assert.ok(movesFor17.some((m) => m.to === 35 && m.captures.length > 0));
});

test('Ludo diceValueForMove returns matching legal move diceValue or fallback', () => {
  const vmWithMoves = {
    legalMoves: [
      { pieceId: 0, diceValue: 6 },
      { pieceId: 1, diceValue: 4 },
    ],
    dice: [6, 4],
  };
  assert.equal(ludoAdapter.diceValueForMove(vmWithMoves, 0), 6);
  assert.equal(ludoAdapter.diceValueForMove(vmWithMoves, 1), 4);
  assert.equal(ludoAdapter.diceValueForMove(vmWithMoves, 2), 6); // fallback to dice[0]

  const vmNoMoves = { legalMoves: [], dice: [] };
  assert.equal(ludoAdapter.diceValueForMove(vmNoMoves, 0), null);
});

test('Ludo 4-player layout separates 2 players above and 2 players below board', () => {
  const fourPlayersSnapshot = {
    players: [
      { uid: 'human', displayName: 'Player 1', pieces: [{ position: -1, colorIdx: 0 }] },
      { uid: 'bot_2', displayName: 'Oba 2', pieces: [{ position: -1, colorIdx: 1 }] },
      { uid: 'bot_3', displayName: 'Oba 3', pieces: [{ position: -1, colorIdx: 2 }] },
      { uid: 'bot_4', displayName: 'Oba 4', pieces: [{ position: -1, colorIdx: 3 }] },
    ],
    currentPlayerIndex: 0,
    currentPlayerUid: 'human',
    diceValues: [6],
    diceRolled: true,
    status: 'playing',
  };

  const vm = ludoAdapter.ludoViewModel(fourPlayersSnapshot, 'human');
  assert.equal(vm.players.length, 4);

  // 4-player layout: 2 above the board, 2 below the board
  const isFourPlayer = vm.players.length === 4;
  assert.equal(isFourPlayer, true);

  const topPlayers = [vm.players[0], vm.players[3]].filter(Boolean);
  const bottomPlayers = [vm.players[1], vm.players[2]].filter(Boolean);

  assert.equal(topPlayers.length, 2);
  assert.equal(bottomPlayers.length, 2);

  // Top players match Top-Left (Red) and Top-Right (Green) quadrants
  assert.equal(topPlayers[0].pieces[0].colorIdx, 0); // Red
  assert.equal(topPlayers[1].pieces[0].colorIdx, 3); // Green

  // Bottom players match Bottom-Left (Yellow) and Bottom-Right (Blue) quadrants
  assert.equal(bottomPlayers[0].pieces[0].colorIdx, 1); // Yellow
  assert.equal(bottomPlayers[1].pieces[0].colorIdx, 2); // Blue
});

test('Ludo start star coordinates match color tile star positions on 15x15 board', () => {
  // Track entry squares, clockwise from Red at (6,1).
  const startCoords = [
    ludoEngine.MAIN_TRACK[0],  // Red
    ludoEngine.MAIN_TRACK[13], // Green
    ludoEngine.MAIN_TRACK[26], // Blue
    ludoEngine.MAIN_TRACK[39], // Yellow
  ];

  assert.deepEqual(startCoords[0], { r: 6, c: 1 });
  assert.deepEqual(startCoords[1], { r: 1, c: 8 });
  assert.deepEqual(startCoords[2], { r: 8, c: 13 });
  assert.deepEqual(startCoords[3], { r: 13, c: 6 });
});

test('Ludo rules: entering, capturing and reaching home', () => {
  const fs = require('fs');
  const validator = require(path.join(root, '..', 'Backend_manager', 'src', 'validators', 'ludo.js'));
  const gs = validator.initLudoGame('test_rules_room', [
    { uid: 'u1', displayName: 'Player 1' },
    { uid: 'u2', displayName: 'Player 2' },
  ]);

  // Extra turns are decided by the server's ludoEngine, not by this validator.
  // Test 1: Rolling a 6 enters from the yard
  const enterMove = validator.validateLudoMove({ pieceId: 0, diceValue: 6 }, gs, 'u1');
  assert.equal(enterMove.action, 'enter');

  // Test 2: Moving onto an opponent on a non-safe square captures
  gs.players[1].pieces[0] = { position: 10, inHomeStretch: false, homePosition: 0, completed: false, colorIdx: 2 };
  gs.players[0].pieces[0] = { position: 6, inHomeStretch: false, homePosition: 0, completed: false, colorIdx: 0 };
  const captureMove = validator.validateLudoMove({ pieceId: 0, diceValue: 4 }, gs, 'u1');
  assert.equal(captureMove.action, 'move');
  assert.ok(captureMove.capture);

  // Test 4: Reaching home
  gs.players[0].pieces[0] = { position: 55, inHomeStretch: true, homePosition: 5, completed: false, colorIdx: 0 };
  const homeMove = validator.validateLudoMove({ pieceId: 0, diceValue: 1 }, gs, 'u1');
  assert.equal(homeMove.action, 'reach_home');
  assert.equal(homeMove.isHome, true);

  // Test 5: Verify SafeAreaView is imported from react-native-safe-area-context, not react-native
  const ludoScreenCode = fs.readFileSync(path.join(root, 'src', 'games', 'ludo', 'LudoScreen.js'), 'utf8');
  assert.ok(ludoScreenCode.includes("from 'react-native-safe-area-context'"));
  assert.ok(!ludoScreenCode.match(/SafeAreaView[\s\S]*from ['"]react-native['"]/));
});

// Open rule question: the board marks star squares as safe, but the server's
// checkCapture ignores them. Drop `todo` once the rule is decided.
test('Ludo star squares protect a token from capture', { todo: 'server does not enforce safe squares' }, () => {
  const validator = require(path.join(root, '..', 'Backend_manager', 'src', 'validators', 'ludo.js'));
  const gs = validator.initLudoGame('test_safe_room', [{ uid: 'u1' }, { uid: 'u2' }]);
  gs.players[1].pieces[0] = { position: 8, inHomeStretch: false, homePosition: 0, completed: false, colorIdx: 2 };
  gs.players[0].pieces[0] = { position: 4, inHomeStretch: false, homePosition: 0, completed: false, colorIdx: 0 };
  assert.equal(validator.validateLudoMove({ pieceId: 0, diceValue: 4 }, gs, 'u1').capture, null);
});

test('Draughts CheckersEngine Oba AI returns valid moves promptly for white and black', () => {
  const board = checkersEngine.initialBoardState();
  const start = Date.now();
  const whiteMove = checkersEngine.getBestAIMove(board, 'white', 'hard');
  const elapsedWhite = Date.now() - start;
  assert.ok(whiteMove && whiteMove.from !== undefined && whiteMove.to !== undefined);
  assert.ok(elapsedWhite < 200, `Oba white move should take < 200ms, took ${elapsedWhite}ms`);

  const nextBoard = checkersEngine.applyMove(board, whiteMove);
  const startBlack = Date.now();
  const blackMove = checkersEngine.getBestAIMove(nextBoard, 'black', 'hard');
  const elapsedBlack = Date.now() - startBlack;
  assert.ok(blackMove && blackMove.from !== undefined && blackMove.to !== undefined);
  assert.ok(elapsedBlack < 200, `Oba black move should take < 200ms, took ${elapsedBlack}ms`);
});

test('DraughtsGameScreen runs bot practice offline and live rooms server-authoritative', () => {
  const code = fs.readFileSync(path.join(root, 'src', 'screens', 'games', 'DraughtsGameScreen.js'), 'utf8');
  // Only live rooms connect to the server; practice uses CheckersScreen's local engine/AI.
  assert.ok(code.includes("const effectiveUid = isMultiplayer ? (uid || null) : null;"));
  assert.ok(code.includes('const remoteMode = isMultiplayer;'));
  assert.ok(code.includes('isRemote={isMultiplayer && !!remote}'));
  assert.ok(code.includes('onWin={handleLocalWin}'));
  assert.ok(code.includes('offline_draft_'));
  // Live coin toss reflects the server's seat decision, not a local flip.
  assert.ok(code.includes('initialWinnerIndex={serverTossWinner}'));
  assert.ok(code.includes('navigateResultRef.current'));
});

test('useServerGame is live-room-only and never calls /practice/* endpoints', () => {
  const code = fs.readFileSync(path.join(root, 'src', 'games', 'useServerGame.js'), 'utf8');
  assert.ok(code.includes('if (!roomId) {'));
  assert.ok(code.includes("if (!uid) { setError('Sign in to play.'); setStatus('error'); return undefined; }"));
  assert.ok(code.includes('model.snapshot?.currentPlayerUid === uid'));
  assert.ok(!code.includes('practice['));
  assert.ok(!code.includes('practiceControl'));
});

test('CheckersScreen remote mode offers server-declared moves first', () => {
  const code = fs.readFileSync(path.join(root, 'src', 'games', 'checkers', 'CheckersScreen.js'), 'utf8');
  // The server is authoritative for legality in remote mode: the picker must
  // prefer remote.legalMoves and only fall back to engine moves when the
  // server snapshot declared none.
  assert.ok(code.includes('const movesFor = (pieceIndex) => {'));
  assert.ok(code.includes('remote.legalMoves'));
  assert.ok(code.includes('if (serverMoves.length > 0) return serverMoves;'));
});

test('LudoGameScreen practice runs locally with bots while live rooms stay server-authoritative', () => {
  const code = fs.readFileSync(path.join(root, 'src', 'screens', 'games', 'LudoGameScreen.js'), 'utf8');
  // Practice uses the local engine, dice and bot turns; live uses the socket.
  assert.ok(code.includes("gameType: 'ludo'"));
  assert.ok(code.includes('roomId: multiplayer ? roomId : null'));
  assert.ok(code.includes('uid: multiplayer ? uid : null'));
  assert.ok(code.includes('setLocalState'));
  assert.ok(code.includes('createInitialLocalSnapshot'));
  assert.ok(code.includes('Math.random() * 6'));
  assert.ok(code.includes('offline_ludo_'));
  assert.ok(code.includes('session.move({ action: \'roll_dice\' })'));
});

test('Offline Ludo capture sends the opponent to the yard and finishes the capturing token', () => {
  const p0Pieces = [
    { position: 6, inHomeStretch: false, homePosition: 0, completed: false, colorIdx: 0 },
    { position: -1, inHomeStretch: false, homePosition: 0, completed: false, colorIdx: 0 },
  ];
  const p1Pieces = [
    { position: 10, inHomeStretch: false, homePosition: 0, completed: false, colorIdx: 2 },
    { position: -1, inHomeStretch: false, homePosition: 0, completed: false, colorIdx: 2 },
  ];
  const snapshot = {
    players: [
      { uid: 'me', displayName: 'Me (You)', colorIdx: 0, pieces: p0Pieces },
      { uid: 'bot_practice_1', displayName: 'Oba 👑', colorIdx: 2, pieces: p1Pieces },
    ],
    currentPlayerIndex: 0,
    currentPlayerUid: 'me',
    diceValues: [4],
    diceRolled: true,
    status: 'playing',
    winner: null,
    presentationEvents: [],
    eventSequence: 0,
  };

  const next = ludoOffline.applyMoveToSnapshot(snapshot, 0, 4);
  assert.equal(next.players[1].pieces[0].position, -1);
  assert.equal(next.players[1].pieces[0].inHomeStretch, false);
  assert.equal(next.players[1].pieces[0].completed, false);
  assert.equal(next.players[0].pieces[0].inHomeStretch, true);
  assert.equal(next.players[0].pieces[0].homePosition, 6);
  assert.equal(next.players[0].pieces[0].completed, true);
  assert.equal(next.status, 'playing');

  // Same capture when the capturing token is the player's last unfinished token wins the match.
  const winSnapshot = {
    ...snapshot,
    players: [
      {
        uid: 'me',
        displayName: 'Me (You)',
        colorIdx: 0,
        pieces: [
          { position: 6, inHomeStretch: false, homePosition: 0, completed: false, colorIdx: 0 },
          { position: -1, inHomeStretch: true, homePosition: 6, completed: true, colorIdx: 0 },
        ],
      },
      { uid: 'bot_practice_1', displayName: 'Oba 👑', colorIdx: 2, pieces: p1Pieces },
    ],
  };
  const won = ludoOffline.applyMoveToSnapshot(winSnapshot, 0, 4);
  assert.equal(won.status, 'completed');
  assert.equal(won.winner, 'me');
});

test('Bot mercy activates after 2-3 offline losses and only ever selects legal moves', async () => {
  assert.equal(botMercy.botMercyLevel(0), 0);
  assert.equal(botMercy.botMercyLevel(1), 0);
  assert.equal(botMercy.botMercyLevel(2), 1);
  assert.equal(botMercy.botMercyLevel(5), 2);

  assert.equal(await botMercy.recordBotMatchResult('ludo', 'u1', { isWinner: false }), 1);
  assert.equal(await botMercy.recordBotMatchResult('ludo', 'u1', { isDraw: true }), 1);
  assert.equal(await botMercy.recordBotMatchResult('ludo', 'u1', { isWinner: false }), 2);
  assert.equal(await botMercy.getBotLossStreak('ludo', 'u1'), 2);
  assert.equal(await botMercy.recordBotMatchResult('ludo', 'u1', { isWinner: true }), 0);

  const players = [
    {
      uid: 'me',
      pieces: [
        { position: -1, inHomeStretch: false, homePosition: 0, completed: false, colorIdx: 0 },
        { position: 8, inHomeStretch: false, homePosition: 0, completed: false, colorIdx: 0 },
      ],
    },
    {
      uid: 'bot_practice_1',
      colorIdx: 2,
      pieces: [
        { position: 6, inHomeStretch: false, homePosition: 0, completed: false, colorIdx: 2 },
        { position: 20, inHomeStretch: false, homePosition: 0, completed: false, colorIdx: 2 },
      ],
    },
  ];
  // Bot at 26 (its own start) rolling 4 can capture the human at 30, or make a plain move.
  players[1].pieces[0].position = 26;
  players[0].pieces[1].position = 30;
  const moves = ludoOffline.computeLegalMovesForPlayer(players[1], 2, [4]);
  assert.equal(moves.length, 2);
  for (const level of [0, 1, 2]) {
    for (let i = 0; i < 30; i++) {
      const chosen = botMercy.chooseLudoBotMove(moves, players, 1, level);
      assert.ok(moves.includes(chosen), 'mercy bot must never invent an illegal move');
    }
  }
  const softer = botMercy.chooseLudoBotMove(moves, players, 1, 2);
  assert.notEqual(softer.pieceId, 0, 'strong mercy avoids the capture when a weaker legal move exists');
});

test('AyoGameScreen practice uses the offline board while live rooms stay server-authoritative', () => {
  const code = fs.readFileSync(path.join(root, 'src/screens/games/AyoGameScreen.js'), 'utf8')
    .replace(/\\/g, '/');
  assert.ok(code.includes('<AyoOfflineScreen'));
  assert.ok(code.includes('isMultiplayer ? params.roomId : null'));
  assert.ok(code.includes('<AyoScreen'));
  assert.ok(code.includes('offline_ayo_'));
  const offline = fs.readFileSync(path.join(root, 'src/games/ayo/AyoOfflineScreen.js'), 'utf8');
  assert.ok(offline.includes('getAyoAiMove'));
  assert.ok(offline.includes('updateActiveMatchState'));
});

test('signup OTP failures are surfaced instead of silently falling back to local codes', () => {
  const auth = fs.readFileSync(path.join(root, 'src', 'context', 'AuthContext.js'), 'utf8');
  // Undelivered server mail must be an explicit error, never a fake success.
  assert.ok(auth.includes("if (res?.delivered === false)"));
  assert.ok(auth.includes('We could not send the verification email.'));
  // The old locally-generated fallback code path must stay gone.
  assert.ok(!auth.includes('@gamearn_signup_otp_') || auth.includes('removeItem(`@gamearn_signup_otp_'));
  assert.ok(!auth.includes('Math.random() * 900000'));
  const screen = fs.readFileSync(path.join(root, 'src', 'screens', 'auth', 'EmailVerificationScreen.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(screen.includes('await sendEmailOtp(email);\n      setTimer(119);'));
});

test('startup auth waits for JS+native settle and splash guards the login flash', () => {
  const firebase = fs.readFileSync(path.join(root, 'src', 'services', 'firebase.js'), 'utf8');
  assert.ok(firebase.includes("if (!u && (!jsSettled || !nativeSettled)) return;"));
  const splash = fs.readFileSync(path.join(root, 'src', 'screens', 'auth', 'SplashScreen.js'), 'utf8');
  assert.ok(splash.includes('if (!user && getCurrentUser()'));
  assert.ok(splash.includes("navigation.replace('Login')"));
});

test('username chosen at signup is persisted through register and profile updates', () => {
  const auth = fs.readFileSync(path.join(root, 'src', 'context', 'AuthContext.js'), 'utf8');
  assert.ok(auth.includes('username: cleanUsername,'));
  assert.ok(auth.includes("...(updates.username ? { username: String(updates.username).trim().toLowerCase() } : {})"));
  assert.ok(auth.includes("const username = me?.username || cached?.username"));
});

test('formatElapsed guards null, numeric, ISO and garbage timestamps', () => {
  const code = fs.readFileSync(path.join(root, 'src', 'screens', 'challenge', 'ChallengeHubScreen.js'), 'utf8');
  assert.ok(code.includes("if (!createdAt) return '00:00';"));
  assert.ok(code.includes('Number.isFinite(startMs)'));
  // Exercise the same logic shape used by the screen for representative inputs.
  const formatElapsed = (createdAt) => {
    if (!createdAt) return '00:00';
    let startMs;
    if (typeof createdAt === 'number') startMs = createdAt;
    else if (typeof createdAt === 'string' && /^\d+$/.test(createdAt.trim())) startMs = Number(createdAt.trim());
    else startMs = Date.parse(createdAt);
    if (!Number.isFinite(startMs) || Number.isNaN(startMs)) return '00:00';
    const diffSec = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
    const hours = Math.floor(diffSec / 3600);
    const minutes = Math.floor((diffSec % 3600) / 60);
    const seconds = diffSec % 60;
    const mm = String(minutes).padStart(2, '0');
    const ss = String(seconds).padStart(2, '0');
    return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
  };
  assert.equal(formatElapsed(null), '00:00');
  assert.equal(formatElapsed(undefined), '00:00');
  assert.equal(formatElapsed('not-a-date'), '00:00');
  assert.equal(formatElapsed({}), '00:00');
  assert.match(formatElapsed(Date.now() - 65000), /^\d{2}:\d{2}$/);
  assert.match(formatElapsed(String(Date.now() - 65000)), /^\d{2}:\d{2}$/);
  assert.match(formatElapsed(new Date(Date.now() - 65000).toISOString()), /^\d{2}:\d{2}$/);
});


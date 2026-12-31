import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { io } from 'socket.io-client';
import { NODE_API_BASE } from '../config/appConfig';
import { getIdToken } from '../services/firebase';
import { initialAyoSession, receiveAyoSnapshot } from './ayo/ayoPresentation';

// Live multiplayer rooms only. Bot/practice matches run 100% offline on the
// device using the local game engines and AI, so this hook never opens a
// practice REST session or talks to /practice/* endpoints.
export function useServerGame({ gameType, roomId, uid }) {
  const [model, setModel] = useState(initialAyoSession);
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const controller = useRef(null);
  const [chats, setChats] = useState([]);
  const busy = useRef(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    // No roomId means an offline bot match: leave the hook completely idle.
    if (!roomId) {
      setStatus('idle');
      setError('');
      setPending(false);
      setResult(null);
      setChats([]);
      setModel(initialAyoSession);
      controller.current = null;
      return undefined;
    }
    if (!uid) { setError('Sign in to play.'); setStatus('error'); return undefined; }
    let alive = true;
    let socket;
    let recovering = false;
    busy.current = false;
    setPending(false);
    setModel(initialAyoSession);
    setStatus('connecting');
    setError('');
    setResult(null);
    setChats([]);
    const receive = (snapshot, reset = false, poll = false, receivedAt = Date.now()) => {
      if (!alive || !snapshot?.players) return;
      snapshot = {
        ...snapshot,
        sessionId: snapshot.sessionId || roomId || null,
        clockOffset: (snapshot.serverTime || receivedAt) - receivedAt,
      };
      setModel((old) => {
        if (poll && snapshot.stateVersion != null && snapshot.stateVersion === old.snapshot?.stateVersion) return old;
        if (!reset && old.snapshot?.status === 'completed' && snapshot.status !== 'completed') return old;
        if (snapshot.stateVersion != null && old.snapshot?.stateVersion > snapshot.stateVersion) return old;
        return gameType === 'ayo' ? receiveAyoSnapshot(old, snapshot, reset) : { ...old, snapshot, queue: [] };
      });
    };
    const request = (event, payload) => new Promise((resolve, reject) => {
      if (!socket?.connected) { reject(new Error('Connection lost. Reconnect before playing.')); return; }
      // Do not buffer or retry moves: a timed-out move may already be accepted.
      socket.timeout(15000).emit(event, payload, (timeout, response) => {
        if (timeout) reject(new Error('Request timed out. Reconnecting to the game.'));
        else if (!response?.success) reject(new Error(response?.error?.message || 'Move rejected.'));
        else resolve(response.data);
      });
    });
    const fail = (err) => {
      if (!alive) return;
      setError(err?.message || 'Game service unavailable.');
      setStatus('error');
    };
    const sync = async () => {
      if (!alive || recovering || !roomId) return;
      recovering = true;
      setStatus('connecting');
      try {
        const room = await request('join_room', { roomId });
        if (!alive) return;
        receive(room.gameState, true);
        setStatus(room.status);
        if (alive) setError('');
      } catch (err) { fail(err); }
      finally { recovering = false; }
    };
    // Re-reads the last server board, undoing a move the screen drew early.
    const redraw = () => setModel((old) => (old.snapshot ? { ...old, snapshot: { ...old.snapshot } } : old));
    const move = async (moveData) => {
      if (busy.current || recovering) { redraw(); return; }
      busy.current = true;
      setPending(true);
      setError('');
      try {
        const reply = await request('make_move', { move: moveData });
        receive(reply.isGameOver ? { ...reply.newGameState, status: 'completed', winner: reply.winner } : reply.newGameState);
        if (alive && reply.isGameOver) {
          setStatus('completed');
          setResult((old) => old || { winner: reply.winner });
        }
      } catch (err) {
        redraw();
        await sync();
        if (alive) setError(err?.message || 'Move error');
      } finally {
        if (alive) { busy.current = false; setPending(false); }
      }
    };
    controller.current = {
      move,
      sync,
      control: (action) => (action === 'surrender'
        ? request('surrender', {}).catch((err) => { if (alive) setError(err.message); })
        : undefined),
      chat: (message) => request('chat_message', { roomId, message }).catch((err) => { if (alive) setError(err.message); }),
    };
    socket = io(NODE_API_BASE, {
      autoConnect: false,
      transports: ['websocket', 'polling'],
      auth: async (done) => {
        try { const token = await getIdToken(true); done({ token }); }
        catch (err) { fail(err); done({ token: null }); }
      },
    });
    socket.on('connect', sync);
    socket.on('disconnect', () => { if (alive) setStatus('connecting'); });
    socket.on('connect_error', fail);
    socket.on('match_started', (data) => { receive(data.gameState, true); if (alive) setStatus('playing'); });
    socket.on('chat_message', (message) => { if (alive) setChats((old) => [...old.slice(-99), message]); });
    socket.on('move_made', (data) => receive(data.gameState));
    socket.on('game_state_sync', (data) => { receive(data.gameState, true); if (alive) setStatus(data.status || 'playing'); });
    socket.on('game_over', (data) => {
      receive(data.gameState);
      if (alive) { setResult(data); setStatus('completed'); }
    });
    socket.on('match_aborted', (data) => { if (alive) { setStatus('aborted'); setError(data?.message || 'Match cancelled.'); } });
    socket.on('opponent_disconnected', () => { if (alive) setError('Opponent disconnected. Waiting for the server.'); });
    socket.on('opponent_reconnected', () => { if (alive) setError(''); });
    socket.on('disconnected_by_server', (data) => fail(new Error(data?.reason || 'Disconnected by server.')));
    socket.connect();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !busy.current) sync();
    });
    return () => {
      alive = false;
      controller.current = null;
      socket?.removeAllListeners();
      socket?.disconnect();
      subscription.remove();
    };
  }, [gameType, roomId, uid, attempt]);

  const complete = useCallback((id) => {
    setModel((old) => ({ ...old, queue: old.queue.filter((entry) => entry.id !== id) }));
  }, []);
  const secondsRemaining = model.snapshot?.turnDeadline && model.snapshot?.status === 'playing'
    ? Math.max(0, Math.ceil((model.snapshot.turnDeadline - now - (model.snapshot.clockOffset || 0)) / 1000)) : null;
  const canMove = status === 'playing' && secondsRemaining !== 0 && !pending && !model.queue.length
    && model.snapshot?.status === 'playing' && model.snapshot?.currentPlayerUid === uid;
  return {
    ...model, sessionId: model.snapshot?.sessionId || roomId || null, secondsRemaining, chats, update: model.queue[0],
    status, error, pending, canMove, resolvedUid: uid, result,
    complete,
    control: (action) => controller.current?.control(action),
    move: (moveData) => { if (canMove) controller.current?.move(moveData); },
    sendChat: (message) => controller.current?.chat(message),
    retry: () => controller.current?.sync(),
    restart: () => setAttempt((n) => n + 1),
  };
}

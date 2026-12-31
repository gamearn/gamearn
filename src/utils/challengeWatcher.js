// Takes a challenge creator into the room once someone accepts, whichever
// screen they are on. Polls only while one of their challenges is waiting, so it
// still works when a socket event is missed (e.g. the app was in the background).
import { challenges } from '../services/api';

const waiting = new Map(); // challenge id -> time to stop watching

export const watchChallenges = (list) => {
  list
    .filter((c) => c?.id && c.status === 'open')
    .forEach((c) => waiting.set(c.id, (c.expiresAt || Date.now() + 90000) + 15000));
};

export const startChallengeWatcher = (uid, navigationRef) => {
  let busy = false;
  const check = async () => {
    waiting.forEach((until, id) => { if (until < Date.now()) waiting.delete(id); });
    if (busy || !waiting.size) return;
    busy = true;
    try {
      const res = await challenges.my();
      const list = [res, res?.data, res?.data?.challenges, res?.challenges].find(Array.isArray) || [];
      const match = list.find(
        (c) => waiting.has(c.id) && c.status === 'accepted' && c.creatorUid === uid && c.roomId,
      );
      const nav = navigationRef.current;
      const route = nav?.getCurrentRoute?.();
      // Never pull someone out of a game they are already playing.
      if (match && route && !/Game$/.test(route.name)) {
        waiting.delete(match.id);
        nav.navigate('ChallengeHub', {
          join: {
            gameType: match.gameType,
            roomId: match.roomId,
            options: match.options,
            opponent: { displayName: match.acceptedDisplayName || 'Your opponent' },
          },
        });
      } else if (match && route?.params?.roomId === match.roomId) {
        waiting.delete(match.id);
      }
    } catch {
      // Offline or signed out: try again on the next tick.
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(check, 4000);
  return () => clearInterval(timer);
};

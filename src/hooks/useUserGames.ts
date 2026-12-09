import { useCallback, useSyncExternalStore } from "react";
import {
  getUserGamesSnapshot,
  refreshUserGames,
  scheduleUserGamesRefresh,
  subscribeUserGames,
  syncUserGamesFromCache,
} from "../stores/userGamesStore";

export function useUserGames() {
  const snapshot = useSyncExternalStore(
    subscribeUserGames,
    getUserGamesSnapshot,
    getUserGamesSnapshot,
  );

  const refresh = useCallback(() => {
    void refreshUserGames();
  }, []);

  const scheduleRefresh = useCallback(() => {
    scheduleUserGamesRefresh();
  }, []);

  const syncFromCache = useCallback(() => {
    syncUserGamesFromCache();
  }, []);

  return {
    games: snapshot.games,
    isLoading: snapshot.isLoading,
    refresh,
    scheduleRefresh,
    syncFromCache,
  };
}

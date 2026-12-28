import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { useAuthStatus } from "@/hooks/use-auth-status";
import { loginPath } from "@/lib/api";
import { askUntilAnswered, retryDelay } from "@/lib/ask-until-answered";
import { queryKeys } from "@/lib/query-keys";

/**
 * Keeps the app in touch with the server. While signed in it subscribes to
 * the refresh events; an EventSource left alone retries a 401 forever, so on
 * any error this closes the stream, asks whether the session still exists,
 * and either goes to /login or reopens. Everything is refetched after a
 * reopen, since events sent in between are lost.
 *
 * It also recovers a first load that never got an auth status, for every
 * route that waits on one.
 *
 * `reconnecting` turns true at the second unanswered question in a row, so a
 * passing hiccup, such as a device waking up, is not announced.
 */
export function useLiveRefresh(): { reconnecting: boolean } {
  const queryClient = useQueryClient();
  const status = useAuthStatus();
  const signedIn = status.data?.authenticated === true;
  const firstLoadFailed = status.isLoadingError;
  const [reconnecting, setReconnecting] = useState(false);

  useEffect(() => {
    if (!firstLoadFailed) return;
    return askUntilAnswered({
      startAfterMs: retryDelay(0),
      onAnswer: (latest) => queryClient.setQueryData(queryKeys.authStatus, latest),
    });
  }, [queryClient, firstLoadFailed]);

  useEffect(() => {
    if (!signedIn) return;
    let source: EventSource | null = null;
    let stopAsking: (() => void) | undefined;
    let reopenTimer: ReturnType<typeof setTimeout> | undefined;
    let reopens = 0;
    let missedEvents = false;

    const refreshQueries = () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.appState });
      void queryClient.invalidateQueries({ queryKey: queryKeys.allActivities });
      void queryClient.invalidateQueries({ queryKey: queryKeys.settings });
      void queryClient.invalidateQueries({ queryKey: queryKeys.hevyQueue });
      void queryClient.invalidateQueries({ queryKey: queryKeys.hevyTools });
    };

    const handleError = () => {
      source?.close();
      missedEvents = true;
      stopAsking = askUntilAnswered({
        onFailure: (failures) => setReconnecting(failures > 1),
        onAnswer: (latest, failures) => {
          if (!latest.authenticated) {
            const { pathname, search } = window.location;
            window.location.assign(loginPath(`${pathname}${search}`));
            return;
          }
          setReconnecting(false);
          queryClient.setQueryData(queryKeys.authStatus, latest);
          if (failures > 0) {
            connect();
            return;
          }
          // The server answers but the stream does not hold: pause here
          // instead, or the two would chase each other without a break.
          reopenTimer = setTimeout(connect, retryDelay(reopens));
          reopens += 1;
        },
      });
    };

    function connect() {
      source = new EventSource("/api/events");
      source.addEventListener("open", () => {
        reopens = 0;
        if (!missedEvents) return;
        missedEvents = false;
        void queryClient.invalidateQueries();
      });
      source.addEventListener("refresh", refreshQueries);
      source.addEventListener("error", handleError);
    }

    connect();
    return () => {
      stopAsking?.();
      clearTimeout(reopenTimer);
      source?.close();
      setReconnecting(false);
    };
  }, [queryClient, signedIn]);

  return { reconnecting };
}

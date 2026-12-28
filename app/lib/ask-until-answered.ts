import { getAuthStatus, type AuthStatus } from "@/lib/auth-api";

const MAX_RETRY_DELAY_MS = 30_000;
/** A server that accepts the connection but never replies would stall the retries. */
const ANSWER_TIMEOUT_MS = 10_000;

export function retryDelay(attempt: number) {
  return Math.min(1000 * 2 ** attempt, MAX_RETRY_DELAY_MS);
}

/**
 * Asks the server for the auth status until it answers, pausing longer after
 * each failure. Only one request or pause is ever outstanding; coming back
 * online or to the tab cuts a pause short. Returns a function that stops it.
 *
 * It bypasses the query cache on purpose: a failure recorded there would
 * mark the session the app already knows about as an error.
 */
export function askUntilAnswered({
  startAfterMs = 0,
  onAnswer,
  onFailure,
}: {
  startAfterMs?: number;
  onAnswer: (status: AuthStatus, failures: number) => void;
  onFailure?: (failures: number) => void;
}): () => void {
  let failures = 0;
  let pause: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const stop = () => {
    stopped = true;
    clearTimeout(pause);
    window.removeEventListener("online", askEarly);
    document.removeEventListener("visibilitychange", askEarly);
  };

  const ask = async () => {
    clearTimeout(pause);
    pause = undefined;
    const answer = await getAuthStatus(AbortSignal.timeout(ANSWER_TIMEOUT_MS)).catch(() => null);
    if (stopped) return;
    if (answer) {
      stop();
      onAnswer(answer, failures);
      return;
    }
    pause = setTimeout(ask, retryDelay(failures));
    failures += 1;
    onFailure?.(failures);
  };

  function askEarly() {
    if (pause !== undefined && document.visibilityState === "visible") void ask();
  }

  window.addEventListener("online", askEarly);
  document.addEventListener("visibilitychange", askEarly);
  if (startAfterMs > 0) pause = setTimeout(ask, startAfterMs);
  else void ask();
  return stop;
}

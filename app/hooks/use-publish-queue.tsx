import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore, type ReactNode } from "react";
import { toast } from "sonner";

import { UndoCountdown } from "@/components/undo-countdown";
import {
  invalidateActivityQueries,
  toastActionError,
  toastActionResult,
} from "@/hooks/use-activity-actions";
import {
  ApiError,
  cancelPublish,
  getPublishBatch,
  schedulePublishActivities,
  schedulePublishActivity,
  type Activity,
  type PublishPhase,
  type PublishScheduled,
} from "@/lib/api";

const BATCH_POLL_MS = 1000;

export type { PublishPhase };

export type PublishTarget = Pick<Activity, "garminActivityId" | "title">;

type QueuedPublish = {
  key: number;
  activityIds: readonly number[];
  phase: PublishPhase;
  cancel: () => void;
};

let queue: readonly QueuedPublish[] = [];
let phases: ReadonlyMap<number, PublishPhase> = new Map();
let nextKey = 0;
const listeners = new Set<() => void>();

function setQueue(next: readonly QueuedPublish[]) {
  queue = next;
  phases = new Map(
    next.flatMap((entry) => entry.activityIds.map((id) => [id, entry.phase] as const)),
  );
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getPhases() {
  return phases;
}

function toastNotPublished() {
  toast("Not published", { description: "Nothing was sent to Strava." });
}

async function cancelled(activityIds: readonly number[]) {
  try {
    await cancelPublish(activityIds);
    return true;
  } catch {
    return false;
  }
}

function asError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * Publishing is the one action that changes the owner's Strava account, so it
 * never fires on the click itself. The click asks the server to schedule it;
 * the server holds it for the undo window and then sends it, so locking the
 * phone or closing the tab no longer loses a publish the owner confirmed.
 * This page only mirrors that: an Undo toast with a countdown, then the
 * outcome it reads back. The detail overlay closes on Publish, so the toast is
 * the only place that says what is being published and offers Undo. The queue
 * lives at module scope rather than in a component so it outlives that overlay,
 * and the list and a reopened overlay agree on which rows are mid-publish.
 */
async function queuePublish(
  queryClient: QueryClient,
  activities: readonly PublishTarget[],
  schedule: () => Promise<PublishScheduled>,
) {
  const key = nextKey++;
  const toastId = `publish-${key}`;
  const activityIds = activities.map((activity) => activity.garminActivityId);
  const label = publishingLabel(activities);
  const toastFailure = (cause: unknown) => {
    const error = asError(cause);
    const title = activities.length === 1 ? activities[0].title : undefined;
    toastActionError(error, title && !error.message.includes(title) ? title : undefined);
  };
  let scheduled: PublishScheduled | null = null;
  let undoRequested = false;
  let undoing = false;
  let settled = false;
  let sendTimer: number | undefined = undefined;
  let pollTimer: number | undefined;

  const setPhase = (phase: PublishPhase) =>
    setQueue(queue.map((entry) => (entry.key === key ? { ...entry, phase } : entry)));

  // The refetch lands before the entry goes, so the rows never fall back to
  // the server state this page last read (still "waiting") in between.
  const settle = async (report: () => void) => {
    if (settled) {
      return;
    }
    settled = true;
    window.clearTimeout(sendTimer);
    window.clearTimeout(pollTimer);
    toast.dismiss(toastId);
    report();
    await invalidateActivityQueries(queryClient);
    setQueue(queue.filter((entry) => entry.key !== key));
  };

  const poll = async (batchId: string) => {
    if (settled) {
      return;
    }
    try {
      const batch = await getPublishBatch(batchId);
      if (batch.state === "done") {
        await settle(() => {
          if (batch.error) {
            toastFailure(batch.error);
          } else if (batch.result) {
            toastActionResult(batch.result);
          }
        });
        return;
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        await settle(toastNotPublished);
        return;
      }
    }
    pollTimer = window.setTimeout(() => void poll(batchId), BATCH_POLL_MS);
  };

  const isSending = () => queue.find((entry) => entry.key === key)?.phase === "sending";

  const startSending = (batchId: string) => {
    if (settled || isSending()) {
      return;
    }
    window.clearTimeout(sendTimer);
    toast.loading(label, {
      id: toastId,
      description: undefined,
      action: undefined,
    });
    setPhase("sending");
    void poll(batchId);
  };

  const cancel = async () => {
    if (settled || undoing || queue.find((entry) => entry.key === key)?.phase !== "waiting") {
      return;
    }
    if (scheduled === null) {
      undoRequested = true;
      return;
    }
    undoing = true;
    try {
      await cancelPublish(activityIds);
      await settle(toastNotPublished);
    } catch (error) {
      undoing = false;
      toastFailure(error);
      if (error instanceof ApiError && error.status === 409) {
        startSending(scheduled.batchId);
      }
    }
  };

  const toastUndo = (description: ReactNode) =>
    toast(label, {
      id: toastId,
      duration: Infinity,
      // Closing the toast would read as "cancel" but leave the publish queued;
      // Undo is the one way out, so the toast offers nothing else.
      closeButton: false,
      dismissible: false,
      description,
      action: {
        label: "Undo",
        onClick: (event) => {
          // The toast stays up until the server confirms the undo.
          event.preventDefault();
          void cancel();
        },
      },
    });

  setQueue([...queue, { key, activityIds, phase: "waiting", cancel: () => void cancel() }]);
  // Up before the server answers: the overlay has closed, so until then a slow
  // connection would show neither what is happening nor a way to stop it.
  toastUndo("Sends shortly");

  try {
    scheduled = await schedule();
  } catch (error) {
    // No answer is not a refusal: the server may have scheduled it, so an Undo
    // pressed meanwhile is still sent.
    const undone =
      undoRequested && !(error instanceof ApiError) && (await cancelled(activityIds));
    await settle(() => (undone ? toastNotPublished() : toastFailure(error)));
    return;
  }
  const { batchId, remainingMs, undoWindowMs } = scheduled;
  const deadline = Date.now() + remainingMs;
  if (undoRequested) {
    await cancel();
    // A failed undo leaves the publish going ahead, so it is followed below.
    if (settled || isSending()) {
      return;
    }
  }

  if (undoWindowMs === 0) {
    startSending(batchId);
    return;
  }
  sendTimer = window.setTimeout(() => startSending(batchId), deadline - Date.now());
  toastUndo(<UndoCountdown deadline={deadline} windowMs={undoWindowMs} />);
}

/**
 * Undo for a publish this page did not start (another device, or this page
 * before a reload): the server state still shows it waiting.
 */
async function undoServerPublish(queryClient: QueryClient, activityId: number) {
  try {
    await cancelPublish([activityId]);
    toastNotPublished();
  } catch (error) {
    toastActionError(asError(error));
  } finally {
    await invalidateActivityQueries(queryClient);
  }
}

function publishingLabel(activities: readonly PublishTarget[]) {
  const what = activities.length === 1 ? activities[0].title : activities.length;
  return `Publishing ${what} to Strava…`;
}

export function usePublishQueue() {
  const queryClient = useQueryClient();
  const queued = useSyncExternalStore(subscribe, getPhases, getPhases);
  const publishOne = useCallback(
    (activity: PublishTarget) =>
      void queuePublish(queryClient, [activity], () =>
        schedulePublishActivity(activity.garminActivityId),
      ),
    [queryClient],
  );
  const publishMany = useCallback(
    (activities: readonly PublishTarget[]) =>
      void queuePublish(queryClient, activities, () =>
        schedulePublishActivities(activities.map((activity) => activity.garminActivityId)),
      ),
    [queryClient],
  );
  const undo = useCallback(
    (activityId: number) => {
      const local = queue.find((entry) => entry.activityIds.includes(activityId));
      if (local) {
        local.cancel();
      } else {
        void undoServerPublish(queryClient, activityId);
      }
    },
    [queryClient],
  );
  return { queued, publishOne, publishMany, undo };
}

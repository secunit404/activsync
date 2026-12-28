import type { ActivityView } from "@/lib/activity-view";
import type { Activity, HevyWait, PollIntervals } from "@/lib/api";

function withinMinutes(minutes: number): string {
  return minutes <= 1 ? "within a minute" : `within ${minutes} min`;
}

/**
 * One line on what a status (or filter) means for the owner. Pending names
 * the Strava check interval when it is known, since that is when it goes out.
 * While the Strava connection is broken it promises nothing, and leaves saying
 * so to the banner and the note beside Publish.
 */
export function statusDescription(
  view: ActivityView,
  intervals?: PollIntervals,
  stravaBroken = false,
): string {
  switch (view) {
    case "review":
      return "Held for review, or removed from Strava after publishing.";
    case "pending":
      if (stravaBroken) {
        return "Waiting to publish.";
      }
      return intervals
        ? `Publishes to Strava automatically, usually ${withinMinutes(intervals.stravaMinutes)}.`
        : "Publishes to Strava automatically at the next check.";
    case "held":
      return "Held for your review. Nothing reaches Strava until you publish.";
    case "missing":
      return "Removed from Strava after publishing. Republish or exclude.";
    case "published":
      return "On Strava, uploaded by ActivSync or already there.";
    case "excluded":
      return "Kept off Strava until you restore it.";
    case "all":
      return "Every activity synced from Garmin.";
  }
}

/**
 * Why a row is waiting on the owner, short enough for one truncated line
 * under its status. Null for statuses that need nothing from them.
 */
export function waitingReason(activity: Pick<Activity, "publishStatus" | "holdReason">): string | null {
  if (activity.publishStatus === "missing") {
    return "Removed from Strava after publishing";
  }
  if (activity.publishStatus !== "held") {
    return null;
  }
  switch (activity.holdReason ?? "category") {
    case "category":
      return "Auto-sync is off for this type";
    case "backlog":
      return "Older activity found after a reconnect";
    default:
      return "Waiting for your review";
  }
}

/**
 * The list's reason line, kept for the surprising cases only: a category
 * hold is what the owner configured, so it is left to the detail header.
 */
export function rowReason(activity: Pick<Activity, "publishStatus" | "holdReason">): string | null {
  const surprising =
    activity.publishStatus === "missing" ||
    (activity.publishStatus === "held" && activity.holdReason === "backlog");
  return surprising ? waitingReason(activity) : null;
}

export type HevyPublishBlock = Exclude<HevyWait, "check">;

/** Why Hevy keeps Publish disabled, or null when it does not. */
export function hevyPublishBlock(activity: Pick<Activity, "hevyWait">): HevyPublishBlock | null {
  return activity.hevyWait === "check" ? null : activity.hevyWait;
}

const HEVY_BLOCK_LINES: Record<HevyPublishBlock, string> = {
  decision: "Waiting for you to choose how to apply its Hevy workout.",
  mapping: "Waiting for its Hevy exercises to be mapped.",
  problem: "Its Hevy workout could not be synced.",
  syncing: "Waiting for its Hevy workout to finish syncing.",
};

/**
 * The detail header's line: why it waits, or what its status means. What to
 * do about a Hevy block is left to the note beside Publish.
 */
export function activityExplanation(
  activity: Pick<Activity, "publishStatus" | "holdReason" | "hevyWait">,
  intervals?: PollIntervals,
  stravaBroken = false,
): string {
  const hevyBlock = hevyPublishBlock(activity);
  if (hevyBlock) {
    return HEVY_BLOCK_LINES[hevyBlock];
  }
  if (activity.publishStatus === "held") {
    return waitingReason(activity) ?? statusDescription("held", intervals);
  }
  if (activity.hevyWait === "check" && !stravaBroken) {
    return "Waiting for Hevy to be checked for a matching workout.";
  }
  return statusDescription(activity.publishStatus, intervals, stravaBroken);
}

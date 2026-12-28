import { expect, test } from "vitest";

import {
  activityExplanation,
  hevyPublishBlock,
  rowReason,
  statusDescription,
  waitingReason,
} from "./activity-status";

test("a held row from before hold reasons were stored reads as a category hold", () => {
  expect(waitingReason({ publishStatus: "held", holdReason: null })).toBe(
    "Auto-sync is off for this type",
  );
});

test("statuses that need nothing from the owner have no waiting reason", () => {
  for (const publishStatus of ["pending", "published", "excluded"] as const) {
    expect(waitingReason({ publishStatus, holdReason: null })).toBeNull();
  }
});

test("pending names the Strava check interval when it is known", () => {
  expect(statusDescription("pending")).toBe("Publishes to Strava automatically at the next check.");
  expect(statusDescription("pending", { garminMinutes: 20, stravaMinutes: 1 })).toBe(
    "Publishes to Strava automatically, usually within a minute.",
  );
  expect(statusDescription("pending", { garminMinutes: 20, stravaMinutes: 10 })).toBe(
    "Publishes to Strava automatically, usually within 10 min.",
  );
});

test("pending promises nothing while Strava is disconnected", () => {
  const intervals = { garminMinutes: 20, stravaMinutes: 10 };
  expect(statusDescription("pending", intervals, true)).toBe(
    "Waiting to publish.",
  );
  expect(activityExplanation({ publishStatus: "pending", holdReason: null, hevyWait: null }, intervals, true)).toBe(
    "Waiting to publish.",
  );
});

test("the detail line prefers the hold reason over the generic held description", () => {
  expect(activityExplanation({ publishStatus: "held", holdReason: "backlog", hevyWait: null })).toBe(
    "Older activity found after a reconnect",
  );
  expect(activityExplanation({ publishStatus: "excluded", holdReason: null, hevyWait: null })).toBe(
    "Kept off Strava until you restore it.",
  );
});

test("list rows only explain the surprising waits", () => {
  expect(rowReason({ publishStatus: "held", holdReason: "category" })).toBeNull();
  expect(rowReason({ publishStatus: "held", holdReason: null })).toBeNull();
  expect(rowReason({ publishStatus: "held", holdReason: "backlog" })).toBe(
    "Older activity found after a reconnect",
  );
  expect(rowReason({ publishStatus: "missing", holdReason: null })).toBe(
    "Removed from Strava after publishing",
  );
  expect(rowReason({ publishStatus: "pending", holdReason: null })).toBeNull();
});

test("an activity waiting on Hevy names that instead of promising to publish", () => {
  const intervals = { garminMinutes: 20, stravaMinutes: 5 };
  for (const [hevyWait, line] of [
    ["decision", "Waiting for you to choose how to apply its Hevy workout."],
    ["mapping", "Waiting for its Hevy exercises to be mapped."],
    ["problem", "Its Hevy workout could not be synced."],
    ["syncing", "Waiting for its Hevy workout to finish syncing."],
    ["check", "Waiting for Hevy to be checked for a matching workout."],
  ] as const) {
    expect(
      activityExplanation({ publishStatus: "pending", holdReason: null, hevyWait }, intervals),
    ).toBe(line);
  }
});

test("a Hevy workout that blocks Publish comes before why the activity is held", () => {
  expect(
    activityExplanation({ publishStatus: "held", holdReason: "category", hevyWait: "decision" }),
  ).toBe("Waiting for you to choose how to apply its Hevy workout.");
});

test("only the wait for a Hevy check leaves Publish open", () => {
  expect(hevyPublishBlock({ hevyWait: "check" })).toBeNull();
  expect(hevyPublishBlock({ hevyWait: null })).toBeNull();
  for (const hevyWait of ["decision", "mapping", "problem", "syncing"] as const) {
    expect(hevyPublishBlock({ hevyWait })).toBe(hevyWait);
  }
});

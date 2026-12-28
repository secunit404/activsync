import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";

import type { Activity, AppState } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import ActivityDetail from "./activity-detail";

const PUBLISH_UNDO_WINDOW_MS = 5000;

const {
  editActivity,
  schedulePublishActivity,
  cancelPublish,
  getPublishBatch,
  excludeActivity,
  restoreActivity,
  getAppState,
} = vi.hoisted(() => ({
  editActivity: vi.fn(),
  schedulePublishActivity: vi.fn(),
  cancelPublish: vi.fn(),
  getPublishBatch: vi.fn(),
  excludeActivity: vi.fn(),
  restoreActivity: vi.fn(),
  getAppState: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    editActivity,
    schedulePublishActivity,
    cancelPublish,
    getPublishBatch,
    excludeActivity,
    restoreActivity,
    getAppState,
  };
});

const baseDetail: Activity["detail"] = {
  description: "",
  distance: "",
  duration: "",
  movingTime: "",
  elapsedTime: "",
  pace: "",
  speed: "",
  elevGain: "",
  elevLoss: "",
  calories: "",
  avgHr: "",
  maxHr: "",
  avgPower: "",
  maxPower: "",
  normPower: "",
  aerobicTe: "",
  anaerobicTe: "",
  trainingLoad: "",
  avgCadence: "",
  maxCadence: "",
  totalSets: "",
  totalReps: "",
  totalVolume: "",
};

const fixture: Activity = {
  garminActivityId: 12345,
  activityType: "running",
  title: "Morning run",
  description: "Easy shakeout along the river loop.",
  startTime: "2026-07-21 06:42:00",
  publishStatus: "pending",
  stravaActivityId: null,
  holdReason: null,
  startDateDisplay: "21 Jul",
  startMonthYearDisplay: "July 2026",
  startClockDisplay: "06:42",
  garminUrl: "https://connect.garmin.com/modern/activity/12345",
  stravaUrl: null,
  hevyBadge: null,
  hevyWait: null,
  publishScheduledAt: null,
  publishPhase: null,
  detail: { ...baseDetail, distance: "10.2 km", duration: "52:14", avgHr: "156 bpm" },
};

const appStateFixture: AppState = {
  name: "ActivSync",
  version: "0.1.0",
  release: true,
  development: true,
  setup: { complete: true, step: null },
  connections: {
    garmin: { connected: true, status: "Connected", meta: "", email: "athlete@example.com" },
    strava: { connected: true, status: "Connected", meta: "" },
    broken: [],
  },
  hevy: { enabled: false, connected: false, status: "" },
  catchUpReport: null,
  update: { latest: null, available: false, repoUrl: "", releaseUrl: "" },
  reviewCount: 0,
  pollIntervals: { garminMinutes: 20, stravaMinutes: 5 },
};

getAppState.mockResolvedValue(appStateFixture);

beforeEach(() => {
  schedulePublishActivity.mockReset().mockResolvedValue({
    batchId: "batch",
    publishScheduledAt: "2026-07-19T12:00:05+00:00",
    remainingMs: PUBLISH_UNDO_WINDOW_MS,
    undoWindowMs: PUBLISH_UNDO_WINDOW_MS,
  });
  cancelPublish.mockReset().mockResolvedValue({ message: "Nothing was sent to Strava." });
  getPublishBatch.mockReset().mockResolvedValue({
    batchId: "batch",
    state: "done",
    remainingMs: 0,
    result: {
      message: "Published Morning run to Strava",
      severity: "success",
      publishedCount: 0,
      failedCount: 0,
      blockedCount: 0,
    },
    error: null,
  });
});

function renderDetail(
  activity: Activity | null,
  {
    edit = false,
    activities = activity ? [activity] : [],
    broken = [] as AppState["connections"]["broken"],
    listSearch = "",
  }: {
    edit?: boolean;
    activities?: Activity[];
    broken?: AppState["connections"]["broken"];
    listSearch?: string;
  } = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setQueryData(queryKeys.appState, {
    ...appStateFixture,
    connections: { ...appStateFixture.connections, broken },
  });

  const id = activity?.garminActivityId ?? 999;
  const search = new URLSearchParams(listSearch);
  if (edit) {
    search.set("edit", "1");
  }
  const initialPath = `/${id}${search.size > 0 ? `?${search}` : ""}`;

  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <Outlet context={activities} />,
        children: [
          { index: true, element: <div>List</div> },
          { path: ":id", element: <ActivityDetail /> },
        ],
      },
    ],
    { initialEntries: [initialPath] },
  );

  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  return { router, client };
}

test.each([
  [{ publishStatus: "held", holdReason: "category" }, "HELD", "Auto-sync is off for this type"],
  [{ publishStatus: "held", holdReason: "backlog" }, "HELD", "Older activity found after a reconnect"],
  [
    { publishStatus: "missing", holdReason: null },
    "MISSING",
    "Removed from Strava after publishing. Republish or exclude.",
  ],
  [
    { publishStatus: "pending", holdReason: null },
    "PENDING",
    "Publishes to Strava automatically, usually within 5 min.",
  ],
] as const)("the header shows the status and what it means (%o)", (status, pill, line) => {
  renderDetail({ ...fixture, ...status });
  const header = screen.getByTestId("activity-status-line");
  expect(within(header).getByText(pill)).toBeInTheDocument();
  expect(header).toHaveTextContent(line);
  expect(screen.getByRole("dialog")).toHaveAccessibleDescription(expect.stringContaining(line));
});

test("unpublished activity warns that edits reach Garmin only", () => {
  renderDetail({ ...fixture, publishStatus: "pending" }, { edit: true });
  expect(screen.getByRole("status")).toHaveTextContent(/Garmin only/i);
});

test("published activity says edits reach both services", () => {
  renderDetail({ ...fixture, publishStatus: "published" }, { edit: true });
  expect(screen.getByRole("status")).toHaveTextContent(/Garmin and Strava/i);
});

test("closing the overlay returns to the list", async () => {
  const { router } = renderDetail(fixture, {});
  await userEvent.keyboard("{Escape}");
  expect(router.state.location.pathname).toBe("/");
});

test("closing the overlay returns to the same filtered list", async () => {
  const { router } = renderDetail(fixture, { listSearch: "status=all&page=2" });
  await userEvent.keyboard("{Escape}");
  expect(router.state.location.pathname).toBe("/");
  expect(router.state.location.search).toBe("?status=all&page=2");
});

test("entering edit mode keeps the list's filter in the URL", async () => {
  const { router } = renderDetail(fixture, { listSearch: "status=held" });
  await userEvent.click(screen.getAllByRole("button", { name: "Edit" })[0]);
  expect(router.state.location.search).toBe("?status=held&edit=1");
});

test("renders the stat grid, description and Garmin link in view mode", () => {
  renderDetail(fixture);
  expect(screen.getByText("10.2 km")).toBeInTheDocument();
  expect(screen.getByText("Easy shakeout along the river loop.")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "View on Garmin" })).toHaveAttribute(
    "href",
    fixture.garminUrl,
  );
});

test("preserves the description's saved line breaks", () => {
  const multilineDescription = [
    "🏋️ Afternoon workout 💪",
    "",
    "Chest Fly (Machine): 3 sets - 57.5kg × 9",
    "Lat Pulldown (Cable): 3 sets - 50.0kg × 9",
  ].join("\n");
  renderDetail({ ...fixture, description: multilineDescription });

  const description = screen.getByText("Description").nextElementSibling;
  expect(description?.textContent).toBe(multilineDescription);
  expect(description).toHaveClass("whitespace-pre-wrap", "break-words");
});

test("does not render a Strava link when stravaUrl is null", () => {
  renderDetail(fixture);
  expect(screen.queryByRole("link", { name: /Strava/ })).not.toBeInTheDocument();
});

test("renders a View on Strava link once the activity is published", () => {
  renderDetail({ ...fixture, publishStatus: "published", stravaUrl: "https://strava.com/activities/1" });
  const link = screen.getByRole("link", { name: "View on Strava" });
  expect(link).toHaveAttribute("href", "https://strava.com/activities/1");
  expect(link).toHaveClass("font-bold");
});

test("an id not present in the current list shows a real not-found message, not a blank overlay", () => {
  renderDetail(null, { activities: [] });
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(screen.getByText(/is not in the current list/i)).toBeInTheDocument();
});

test("an activity that drops out of the list closes the overlay instead of saying not found", async () => {
  const next: Activity = { ...fixture, garminActivityId: 222, title: "Evening ride" };
  let setActivities: (items: Activity[]) => void = () => {};
  function ListHost() {
    const [items, setItems] = useState<Activity[]>([fixture, next]);
    setActivities = setItems;
    return <Outlet context={items} />;
  }
  const router = createMemoryRouter(
    [
      {
        path: "/",
        element: <ListHost />,
        children: [
          { index: true, element: <div>List</div> },
          { path: ":id", element: <ActivityDetail /> },
        ],
      },
    ],
    { initialEntries: ["/12345?status=review"] },
  );
  const client = new QueryClient();
  client.setQueryData(queryKeys.appState, appStateFixture);
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  expect(screen.getByRole("dialog", { name: "Morning run" })).toBeInTheDocument();

  act(() => setActivities([next]));

  await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  expect(router.state.location.search).toBe("?status=review");
  expect(screen.queryByText(/is not in the current list/i)).not.toBeInTheDocument();
});

test("Save stays disabled until a field changes, and re-disables when reverted", async () => {
  renderDetail(fixture, { edit: true });
  const saveButton = screen.getByRole("button", { name: "Save changes" });
  expect(saveButton).toBeDisabled();

  const titleInput = screen.getByLabelText("Title");
  await userEvent.type(titleInput, "!");
  expect(saveButton).not.toBeDisabled();

  await userEvent.type(titleInput, "{Backspace}");
  expect(saveButton).toBeDisabled();
});

test("saving calls editActivity with the edited fields and returns to view mode", async () => {
  editActivity.mockResolvedValue({
    message: "Saved changes to Morning run",
    severity: "success",
    publishedCount: 0,
    failedCount: 0,
    blockedCount: 0,
  });
  const { router } = renderDetail(fixture, { edit: true });

  await userEvent.type(screen.getByLabelText("Title"), "!");
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() => expect(editActivity).toHaveBeenCalledWith(12345, "Morning run!", fixture.description));
  await waitFor(() => expect(router.state.location.search).toBe(""));
});

test("clicking Edit switches to edit mode via the ?edit=1 search param", async () => {
  const { router } = renderDetail(fixture);
  await userEvent.click(screen.getAllByRole("button", { name: "Edit" })[0]);
  expect(router.state.location.search).toBe("?edit=1");
  expect(screen.getByLabelText("Title")).toBeInTheDocument();
});

test("shows Restore instead of Exclude for an excluded activity, and no Publish button", () => {
  renderDetail({ ...fixture, publishStatus: "excluded" });
  expect(screen.getAllByRole("button", { name: "Restore" }).length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: "Exclude" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Publish/ })).not.toBeInTheDocument();
});

test("a published activity only offers Edit, no Publish or Exclude", () => {
  renderDetail({ ...fixture, publishStatus: "published" });
  expect(screen.getAllByRole("button", { name: "Edit" }).length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: "Exclude" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Publish/ })).not.toBeInTheDocument();
});

test("disables Publish when Strava is disconnected, and says how to fix it", () => {
  renderDetail(fixture, { broken: ["strava"] });
  for (const button of screen.getAllByRole("button", { name: /Publish/ })) {
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription("Reconnect Strava to publish.");
  }
  expect(screen.getByRole("link", { name: "Reconnect Strava" })).toHaveAttribute(
    "href",
    "/settings#connections",
  );
  expect(screen.getByTestId("activity-status-line")).toHaveTextContent(
    "PENDINGWaiting to publish.",
  );
});

test.each([
  [
    "decision",
    "Waiting for you to choose how to apply its Hevy workout.",
    "Review the Hevy match to publish.",
    "Review the Hevy match",
  ],
  [
    "mapping",
    "Waiting for its Hevy exercises to be mapped.",
    "Map the exercises to publish.",
    "Map the exercises",
  ],
  [
    "problem",
    "Its Hevy workout could not be synced.",
    "Fix the Hevy sync to publish.",
    "Fix the Hevy sync",
  ],
  [
    "syncing",
    "Waiting for its Hevy workout to finish syncing.",
    "You can publish once the sync finishes.",
    null,
  ],
] as const)(
  "an activity blocked by Hevy (%s) says why and disables Publish",
  (hevyWait, line, note, link) => {
    renderDetail({ ...fixture, hevyWait });
    expect(screen.getByTestId("activity-status-line")).toHaveTextContent(`PENDING${line}`);
    for (const button of screen.getAllByRole("button", { name: /Publish/ })) {
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription(note);
    }
    if (link) {
      expect(screen.getByRole("link", { name: link })).toHaveAttribute("href", "/hevy");
    } else {
      expect(screen.queryByRole("link", { name: /Hevy|sync/ })).not.toBeInTheDocument();
    }
    for (const button of screen.getAllByRole("button", { name: "Exclude" })) {
      expect(button).toBeEnabled();
    }
  },
);

test("an activity waiting for a Hevy check promises no time and can be published now", () => {
  renderDetail({ ...fixture, hevyWait: "check" });
  expect(screen.getByTestId("activity-status-line")).toHaveTextContent(
    "PENDINGWaiting for Hevy to be checked for a matching workout.",
  );
  for (const button of screen.getAllByRole("button", { name: /Publish/ })) {
    expect(button).toBeEnabled();
    expect(button).not.toHaveAccessibleDescription();
  }
});

test("with Strava disconnected too, the line gives the Hevy reason and the note the Strava one", () => {
  renderDetail({ ...fixture, hevyWait: "decision" }, { broken: ["strava"] });
  expect(screen.getByTestId("activity-status-line")).toHaveTextContent(
    "Waiting for you to choose how to apply its Hevy workout.",
  );
  for (const button of screen.getAllByRole("button", { name: /Publish/ })) {
    expect(button).toHaveAccessibleDescription("Reconnect Strava to publish.");
  }
  expect(screen.queryByRole("link", { name: /Hevy/ })).not.toBeInTheDocument();
});

test("a connected Strava shows no reconnect line", () => {
  renderDetail(fixture);
  expect(screen.queryByRole("link", { name: "Reconnect Strava" })).not.toBeInTheDocument();
});

test("publishing schedules it on the server and closes back to the same filtered list", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { router } = renderDetail(fixture, { listSearch: "status=all&page=2" });
    await user.click(screen.getAllByRole("button", { name: /Publish/ })[0]);

    expect(schedulePublishActivity).toHaveBeenCalledWith(12345);
    expect(router.state.location.pathname).toBe("/");
    expect(router.state.location.search).toBe("?status=all&page=2");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(getPublishBatch).not.toHaveBeenCalled();

    await act(() => vi.advanceTimersByTimeAsync(PUBLISH_UNDO_WINDOW_MS));

    expect(getPublishBatch).toHaveBeenCalledWith("batch");
  } finally {
    vi.useRealTimers();
  }
});

test("reopening an activity that is still waiting offers Undo publish, which cancels on the server", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { router } = renderDetail(fixture);
    await user.click(screen.getAllByRole("button", { name: /Publish/ })[0]);
    await act(() => router.navigate("/12345"));
    for (const button of screen.getAllByRole("button", { name: "Exclude" })) {
      expect(button).toBeDisabled();
    }
    await user.click(screen.getAllByRole("button", { name: "Undo publish" })[0]);

    await act(() => vi.advanceTimersByTimeAsync(PUBLISH_UNDO_WINDOW_MS * 2));

    expect(cancelPublish).toHaveBeenCalledWith([12345]);
    expect(getPublishBatch).not.toHaveBeenCalled();
    expect(screen.getAllByRole("button", { name: "Publish to Strava" }).length).toBeGreaterThan(0);
  } finally {
    vi.useRealTimers();
  }
});

test("a publish waiting on the server, started elsewhere, shows PUBLISHING… and Undo publish", async () => {
  const waiting = {
    ...fixture,
    publishScheduledAt: "2026-07-19T12:00:05+00:00",
    publishPhase: "waiting" as const,
  };
  renderDetail(waiting);

  expect(screen.getByTestId("activity-status-line")).toHaveTextContent("PUBLISHING…");
  expect(screen.getByRole("status")).toHaveTextContent(/Publishing to Strava shortly/);
  await userEvent.click(screen.getAllByRole("button", { name: "Undo publish" })[0]);

  expect(cancelPublish).toHaveBeenCalledWith([12345]);
});

test("a publish the server is already sending offers no undo", () => {
  renderDetail({
    ...fixture,
    publishScheduledAt: "2026-07-19T12:00:05+00:00",
    publishPhase: "sending",
  });

  expect(screen.getByTestId("activity-status-line")).toHaveTextContent("PUBLISHING…");
  expect(screen.queryByRole("button", { name: "Undo publish" })).not.toBeInTheDocument();
  for (const button of screen.getAllByRole("button", { name: /Publishing…/ })) {
    expect(button).toBeDisabled();
  }
});

test("headings step down from the dialog title without skipping a level", () => {
  renderDetail(fixture);
  const levels = within(screen.getByRole("dialog"))
    .getAllByRole("heading")
    .map((heading) => Number(heading.tagName.slice(1)));
  expect(levels).toEqual([2, 3]);
  expect(screen.getByRole("heading", { name: "Description", level: 3 })).toBeInTheDocument();
});

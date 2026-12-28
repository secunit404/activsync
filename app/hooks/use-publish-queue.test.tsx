import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import { ApiError, type PublishBatch, type PublishScheduled } from "@/lib/api";
import { usePublishQueue } from "./use-publish-queue";

const PUBLISH_UNDO_WINDOW_MS = 5000;

const { schedulePublishActivity, schedulePublishActivities, cancelPublish, getPublishBatch } =
  vi.hoisted(() => ({
    schedulePublishActivity: vi.fn(),
    schedulePublishActivities: vi.fn(),
    cancelPublish: vi.fn(),
    getPublishBatch: vi.fn(),
  }));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    schedulePublishActivity,
    schedulePublishActivities,
    cancelPublish,
    getPublishBatch,
  };
});

function scheduled(batchId: string): PublishScheduled {
  return {
    batchId,
    publishScheduledAt: "2026-07-19T12:00:05+00:00",
    remainingMs: PUBLISH_UNDO_WINDOW_MS,
    undoWindowMs: PUBLISH_UNDO_WINDOW_MS,
  };
}

const hike = { garminActivityId: 1, title: "Mountain hike" };
const ride = { garminActivityId: 2, title: "Saturday ride" };
const swim = { garminActivityId: 3, title: "Pool intervals" };
const run = { garminActivityId: 7, title: "Morning run" };

const publishedTwo = {
  message: "Published 2 activities to Strava",
  severity: "success" as const,
  publishedCount: 2,
  failedCount: 0,
  blockedCount: 0,
};

function done(batchId: string, overrides: Partial<PublishBatch> = {}): PublishBatch {
  return { batchId, state: "done", remainingMs: 0, result: publishedTwo, error: null, ...overrides };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  schedulePublishActivity.mockReset().mockResolvedValue(scheduled("one"));
  schedulePublishActivities.mockReset().mockResolvedValue(scheduled("many"));
  cancelPublish.mockReset().mockResolvedValue({ message: "Nothing was sent to Strava." });
  getPublishBatch.mockReset().mockImplementation((batchId: string) => Promise.resolve(done(batchId)));
});

afterEach(async () => {
  await act(() => vi.runOnlyPendingTimersAsync());
  vi.useRealTimers();
});

function renderQueue() {
  const queryClient = new QueryClient();
  render(<Toaster />);
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return renderHook(() => usePublishQueue(), { wrapper });
}

test("a bulk publish is scheduled on the server at once and reports the outcome after the window", async () => {
  const { result } = renderQueue();

  act(() => result.current.publishMany([hike, ride]));

  expect(await screen.findByText("Publishing 2 to Strava…")).toBeInTheDocument();
  expect(schedulePublishActivities).toHaveBeenCalledWith([1, 2]);
  expect(result.current.queued.get(1)).toBe("waiting");
  expect(screen.getByText("Sends in 5 seconds unless you undo.")).toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(PUBLISH_UNDO_WINDOW_MS - 100));
  expect(getPublishBatch).not.toHaveBeenCalled();

  await act(() => vi.advanceTimersByTimeAsync(100));

  expect(getPublishBatch).toHaveBeenCalledWith("many");
  expect(await screen.findByText("Published 2 activities to Strava")).toBeInTheDocument();
  expect(result.current.queued.size).toBe(0);
});

test("a zero undo window skips the Undo toast and goes straight to sending", async () => {
  schedulePublishActivity.mockResolvedValue({
    ...scheduled("one"),
    remainingMs: 0,
    undoWindowMs: 0,
  });
  const { result } = renderQueue();

  act(() => result.current.publishOne(run));
  await act(() => vi.advanceTimersByTimeAsync(0));

  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  expect(getPublishBatch).toHaveBeenCalledWith("one");
  expect(await screen.findByText("Published 2 activities to Strava")).toBeInTheDocument();
  expect(result.current.queued.size).toBe(0);
});

test("the countdown uses the undo window the server applied", async () => {
  schedulePublishActivity.mockResolvedValue({ ...scheduled("one"), undoWindowMs: 10000 });
  const { result } = renderQueue();

  act(() => result.current.publishOne(run));
  await screen.findByRole("button", { name: "Undo" });

  expect(screen.getByText("Sends in 10 seconds unless you undo.")).toBeInTheDocument();
});

test("a single publish names the activity and schedules through the single-activity endpoint", async () => {
  const { result } = renderQueue();

  act(() => result.current.publishOne(run));

  expect(await screen.findByText("Publishing Morning run to Strava…")).toBeInTheDocument();
  expect(schedulePublishActivity).toHaveBeenCalledWith(7);
  expect(schedulePublishActivities).not.toHaveBeenCalled();
});

test("Undo in the toast cancels the publish on the server", async () => {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const { result } = renderQueue();

  act(() => result.current.publishOne(run));
  await user.click(await screen.findByRole("button", { name: "Undo" }));
  await act(() => vi.advanceTimersByTimeAsync(PUBLISH_UNDO_WINDOW_MS * 2));

  expect(cancelPublish).toHaveBeenCalledWith([7]);
  expect(getPublishBatch).not.toHaveBeenCalled();
  expect(await screen.findByText("Not published")).toBeInTheDocument();
  expect(result.current.queued.size).toBe(0);
});

test("Undo is there before the server answers, and is sent once it has", async () => {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  let answer: (value: PublishScheduled) => void = () => {};
  schedulePublishActivity.mockReturnValue(
    new Promise<PublishScheduled>((resolve) => {
      answer = resolve;
    }),
  );
  const { result } = renderQueue();

  act(() => result.current.publishOne(run));
  expect(await screen.findByText("Publishing Morning run to Strava…")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Undo" }));
  expect(cancelPublish).not.toHaveBeenCalled();
  await act(async () => answer(scheduled("one")));

  expect(cancelPublish).toHaveBeenCalledWith([7]);
  expect(await screen.findByText("Not published")).toBeInTheDocument();
  expect(result.current.queued.size).toBe(0);
});

test("an early Undo that fails still follows the publish to its outcome", async () => {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  let answer: (value: PublishScheduled) => void = () => {};
  schedulePublishActivity.mockReturnValue(
    new Promise<PublishScheduled>((resolve) => {
      answer = resolve;
    }),
  );
  cancelPublish.mockRejectedValue(new TypeError("Failed to fetch"));
  const { result } = renderQueue();

  act(() => result.current.publishOne(run));
  await user.click(await screen.findByRole("button", { name: "Undo" }));
  await act(async () => answer(scheduled("one")));
  expect(await screen.findByText("Failed to fetch")).toBeInTheDocument();
  expect(screen.getByText("Sends in 5 seconds unless you undo.")).toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(PUBLISH_UNDO_WINDOW_MS));

  expect(await screen.findByText("Published 2 activities to Strava")).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.queryByText("Publishing Morning run to Strava…")).not.toBeInTheDocument(),
  );
  expect(result.current.queued.size).toBe(0);
});

test("an early Undo is still sent when the schedule request gets no answer", async () => {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  let drop: (error: Error) => void = () => {};
  schedulePublishActivity.mockReturnValue(
    new Promise<PublishScheduled>((_, reject) => {
      drop = reject;
    }),
  );
  const { result } = renderQueue();

  act(() => result.current.publishOne(run));
  await user.click(await screen.findByRole("button", { name: "Undo" }));
  await act(async () => drop(new TypeError("Failed to fetch")));

  expect(cancelPublish).toHaveBeenCalledWith([7]);
  expect(await screen.findByText("Not published")).toBeInTheDocument();
  expect(result.current.queued.size).toBe(0);
});

test("an error that already names the activity does not name it twice", async () => {
  getPublishBatch.mockResolvedValue(
    done("one", {
      result: null,
      error: "Morning run was no longer publishable, so nothing was sent.",
    }),
  );
  const { result } = renderQueue();

  act(() => result.current.publishOne(run));
  await act(() => vi.advanceTimersByTimeAsync(PUBLISH_UNDO_WINDOW_MS));

  await screen.findByText("Morning run was no longer publishable, so nothing was sent.");
  expect(screen.queryByText("Morning run")).not.toBeInTheDocument();
});

test("a bulk publish of one row names it, like a publish from the detail view", async () => {
  const { result } = renderQueue();

  act(() => result.current.publishMany([ride]));

  expect(await screen.findByText("Publishing Saturday ride to Strava…")).toBeInTheDocument();
  expect(schedulePublishActivities).toHaveBeenCalledWith([2]);
});

test("undo by activity id cancels only the batch holding that activity", async () => {
  const { result } = renderQueue();

  act(() => {
    result.current.publishMany([hike, ride]);
    result.current.publishOne(swim);
  });
  await act(() => vi.advanceTimersByTimeAsync(10));
  act(() => result.current.undo(2));
  await act(() => vi.advanceTimersByTimeAsync(PUBLISH_UNDO_WINDOW_MS));

  expect(cancelPublish).toHaveBeenCalledTimes(1);
  expect(cancelPublish).toHaveBeenCalledWith([1, 2]);
  expect(getPublishBatch).toHaveBeenCalledWith("one");
  expect(getPublishBatch).not.toHaveBeenCalledWith("many");
});

test("Undo pressed before the server answered cancels as soon as it does", async () => {
  let resolveSchedule: (value: PublishScheduled) => void = () => {};
  schedulePublishActivity.mockReturnValue(new Promise((r) => (resolveSchedule = r)));
  const { result } = renderQueue();

  act(() => result.current.publishOne(run));
  expect(result.current.queued.get(7)).toBe("waiting");
  act(() => result.current.undo(7));
  await act(async () => resolveSchedule(scheduled("one")));

  expect(cancelPublish).toHaveBeenCalledWith([7]);
  expect(await screen.findByText("Not published")).toBeInTheDocument();
  expect(result.current.queued.size).toBe(0);
});

test("a failed schedule shows the error and leaves nothing queued", async () => {
  schedulePublishActivity.mockRejectedValue(new TypeError("Failed to fetch"));
  const { result } = renderQueue();

  act(() => result.current.publishOne(run));

  expect(await screen.findByText("Failed to fetch")).toBeInTheDocument();
  expect(result.current.queued.size).toBe(0);
  await waitFor(() =>
    expect(screen.queryByText("Publishing Morning run to Strava…")).not.toBeInTheDocument(),
  );
});

test("a publish the server could not send shows its error and which activity it was", async () => {
  getPublishBatch.mockResolvedValue(
    done("one", { result: null, error: "Could not publish activity: Strava is down" }),
  );
  const { result } = renderQueue();

  act(() => result.current.publishOne(run));
  await act(() => vi.advanceTimersByTimeAsync(PUBLISH_UNDO_WINDOW_MS));

  expect(
    await screen.findByText("Could not publish activity: Strava is down"),
  ).toBeInTheDocument();
  expect(screen.getByText("Morning run")).toBeInTheDocument();
  expect(result.current.queued.size).toBe(0);
});

test("an undo the server refuses as too late is reported and the publish is followed through", async () => {
  cancelPublish.mockRejectedValue(
    new ApiError("Too late to undo: publishing to Strava has already started.", 409),
  );
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const { result } = renderQueue();

  act(() => result.current.publishMany([hike, ride]));
  await user.click(await screen.findByRole("button", { name: "Undo" }));

  expect(
    await screen.findByText("Too late to undo: publishing to Strava has already started."),
  ).toBeInTheDocument();
  expect(await screen.findByText("Published 2 activities to Strava")).toBeInTheDocument();
  expect(result.current.queued.size).toBe(0);
});

test("while the server is sending the rows read as sending and the toast offers no undo", async () => {
  getPublishBatch.mockResolvedValue({
    batchId: "many",
    state: "sending",
    remainingMs: 0,
    result: null,
    error: null,
  });
  const { result } = renderQueue();

  act(() => result.current.publishMany([hike, ride]));
  await act(() => vi.advanceTimersByTimeAsync(PUBLISH_UNDO_WINDOW_MS + 50));

  expect(result.current.queued.get(2)).toBe("sending");
  const sendingToast = screen.getByText("Publishing 2 to Strava…").closest("[data-sonner-toast]");
  expect(sendingToast).not.toBeNull();
  expect(within(sendingToast as HTMLElement).queryByRole("button", { name: "Undo" })).toBeNull();

  getPublishBatch.mockResolvedValue(done("many"));
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(await screen.findByText("Published 2 activities to Strava")).toBeInTheDocument();
  expect(result.current.queued.size).toBe(0);
});

test("a batch undone from another device reads as not published", async () => {
  getPublishBatch.mockRejectedValue(new ApiError("Nothing is publishing under that id.", 404));
  const { result } = renderQueue();

  act(() => result.current.publishOne(run));
  await act(() => vi.advanceTimersByTimeAsync(PUBLISH_UNDO_WINDOW_MS));

  expect(await screen.findByText("Not published")).toBeInTheDocument();
  expect(result.current.queued.size).toBe(0);
});

test("undo for a publish this page did not start cancels it on the server", async () => {
  const { result } = renderQueue();

  act(() => result.current.undo(42));

  expect(await screen.findByText("Not published")).toBeInTheDocument();
  expect(cancelPublish).toHaveBeenCalledWith([42]);
});

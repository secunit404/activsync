import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";

import { Toaster } from "@/components/ui/sonner";
import type { HevyQueueItem } from "@/lib/api";
import { HevyQueue } from "./hevy-queue";

const { scheduleHevyMatch, cancelHevyMatch } = vi.hoisted(() => ({
  scheduleHevyMatch: vi.fn(),
  cancelHevyMatch: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, scheduleHevyMatch, cancelHevyMatch };
});

const WORKOUTS = ["Leg Day", "Push Day", "Pull Day", "Arm Day"];

function awaiting(title: string): HevyQueueItem {
  return {
    hevyId: title,
    title,
    status: "awaiting_match",
    error: null,
    startDisplay: "Jul 20, 06:12",
    needsMapping: false,
    hasOpenOperation: false,
    resyncable: false,
    awaitingMatch: true,
    matchedGarminActivityId: 1,
    matchedGarminTitle: "Strength",
    matchedStravaActivityId: null,
    matchedStravaUrl: null,
    matchScheduledAt: null,
    matchPhase: null,
  };
}

function toastFor(title: string) {
  return screen
    .getByText(`Merging ${title} into Garmin…`)
    .closest<HTMLElement>("[data-sonner-toast]")!;
}

beforeEach(() => {
  scheduleHevyMatch.mockReset().mockResolvedValue({
    deadline: "2026-07-22T12:00:05+00:00",
    strategy: "merge",
    remainingMs: 60_000,
    undoWindowMs: 60_000,
  });
  cancelHevyMatch.mockReset().mockResolvedValue({ cancelled: true });
});

test("every waiting merge has one Undo in reach: the front toast's, or its own row's", async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <HevyQueue
          state={{
            enabled: true,
            counts: { inFlight: WORKOUTS.length, problems: 0, skipped: 0 },
            inFlight: WORKOUTS.map(awaiting),
            problems: [],
            skipped: [],
          }}
        />
      </MemoryRouter>
      <Toaster />
    </QueryClientProvider>,
  );

  for (const [index, title] of WORKOUTS.entries()) {
    await userEvent.click(screen.getByRole("button", { name: `Merge ${title}` }));
    await waitFor(() => expect(toastFor(title)).toHaveAttribute("data-front", "true"));

    expect(within(toastFor(title)).getByRole("button", { name: "Undo" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: `Undo ${title}` })).not.toBeInTheDocument();
    for (const earlier of WORKOUTS.slice(0, index)) {
      expect(screen.getByRole("button", { name: `Undo ${earlier}` })).toBeEnabled();
    }
  }

  // Undoing each from wherever it is offered cancels that one.
  await userEvent.click(within(toastFor("Arm Day")).getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(cancelHevyMatch).toHaveBeenCalledWith("Arm Day"));
  for (const title of ["Leg Day", "Push Day", "Pull Day"]) {
    await userEvent.click(screen.getByRole("button", { name: `Undo ${title}` }));
    await waitFor(() => expect(cancelHevyMatch).toHaveBeenCalledWith(title));
  }
});

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Dumbbell } from "lucide-react";
import { Link, Navigate, Outlet } from "react-router";

import { ConnectionError } from "@/components/connection-error";
import { HevyBackfillCard } from "@/components/hevy-backfill-card";
import { HevyMappingSummary } from "@/components/hevy-mapping-summary";
import { HevyQueue } from "@/components/hevy-queue";
import { HevySectionNav } from "@/components/hevy-section-nav";
import { PageContainer, PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import {
  ApiError,
  getAppState,
  getHevyQueue,
  getHevyTools,
  type AppState,
  type HevyQueueState,
  type HevyToolsState,
} from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import type { Route } from "./+types/hevy";

/**
 * Threaded to the mapping editor mounted in this route's `<Outlet />`, so a
 * saved mapping can re-scan the inline backfill card — a just-mapped row
 * must unlock in place rather than keep the previous scan's verdict.
 */
export type HevyOutletContext = { onMappingSaved: () => void };

export function meta(): Route.MetaDescriptors {
  return [
    { title: "Hevy - ActivSync" },
    {
      name: "description",
      content: "Hevy sync queue, exercise mapping, and historical backfill.",
    },
  ];
}

/**
 * The Hevy hub (frame `3a`): sync queue, exercise-mapping summary, and the
 * backfill entry point. `<Outlet />` mounts the mapping-editor (`4a`, Task
 * 15) and backfill (`4b`, Task 16) overlays over this page.
 *
 * `appState`, `hevyQueue`, and `hevyTools` are fetched independently
 * (mirroring `activities.tsx`'s pattern) rather than via a single combined
 * endpoint — each already exists as its own query key, and this route is
 * the first thing to read all three together.
 */
export default function Hevy() {
  const appState = useQuery({
    queryKey: queryKeys.appState,
    queryFn: ({ signal }) => getAppState(signal),
  });
  const queue = useQuery({
    queryKey: queryKeys.hevyQueue,
    queryFn: ({ signal }) => getHevyQueue(signal),
  });
  const tools = useQuery({
    queryKey: queryKeys.hevyTools,
    queryFn: ({ signal }) => getHevyTools(signal),
  });

  if (appState.isPending || queue.isPending || tools.isPending) {
    return (
      <div className="grid min-h-64 place-items-center p-16 text-muted-foreground">
        <Spinner className="size-6" aria-label="Loading Hevy" />
      </div>
    );
  }

  if (appState.isLoadingError || queue.isLoadingError || tools.isLoadingError) {
    const error = appState.error ?? queue.error ?? tools.error;
    const apiError = error instanceof ApiError ? error : undefined;
    return (
      <div className="p-6 md:p-8">
        <ConnectionError
          status={apiError?.status}
          detail={apiError?.message}
          onRetry={() => {
            appState.refetch();
            queue.refetch();
            tools.refetch();
          }}
        />
      </div>
    );
  }

  if (!appState.data.setup.complete) {
    return <Navigate to="/setup" replace />;
  }

  return <HevyHub appState={appState.data} queue={queue.data} tools={tools.data} />;
}

/**
 * Wraps the view with the one piece of cross-route state the hub owns: a
 * token bumped whenever the mapping editor (mounted in the `<Outlet />`
 * below) saves. The inline backfill scan is a mutation, so no query
 * invalidation can refresh it — without this, a row just mapped would keep
 * showing the previous scan's "needs mapping" verdict.
 */
function HevyHub({
  appState,
  queue,
  tools,
}: {
  appState: Pick<AppState, "hevy">;
  queue: HevyQueueState;
  tools: HevyToolsState;
}) {
  const [backfillRefreshToken, setBackfillRefreshToken] = useState(0);

  return (
    <>
      <HevyView
        appState={appState}
        queue={queue}
        tools={tools}
        backfillRefreshToken={backfillRefreshToken}
        onQueueChanged={() => setBackfillRefreshToken((token) => token + 1)}
      />
      <Outlet
        context={{
          onMappingSaved: () => setBackfillRefreshToken((token) => token + 1),
        }}
      />
    </>
  );
}

export function HevyView({
  appState,
  queue,
  tools,
  backfillRefreshToken = 0,
  onQueueChanged,
}: {
  appState: Pick<AppState, "hevy">;
  queue: HevyQueueState;
  tools: HevyToolsState;
  /** See `HevyHub` — bumped when the mapping editor saves. */
  backfillRefreshToken?: number;
  onQueueChanged?: () => void;
}) {
  const { connected } = appState.hevy;

  return (
    <PageContainer className="grid grid-cols-[minmax(0,1fr)] gap-6 py-8 md:gap-7 md:py-10">
      {/* No connection pill here: Settings owns connection state, and a
          disconnected Hevy already takes over this page with the empty
          state below. */}
      <PageHeader
        title="Hevy"
        description="Hevy workouts on their way to Garmin, and from there to Strava."
      />

      <HevySectionNav />

      {connected ? (
        <>
          <HevyQueue state={queue} onQueueChanged={onQueueChanged} />
          <HevyMappingSummary tools={tools} />
          <HevyBackfillCard mappingSavedToken={backfillRefreshToken} />
        </>
      ) : (
        <Empty className="min-h-64">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Dumbbell />
            </EmptyMedia>
            <EmptyTitle>Connect Hevy to see your sync queue</EmptyTitle>
            <EmptyDescription>
              Once Hevy is connected in Settings, the sync queue, exercise
              mapping, and backfill tools appear here.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button asChild>
              <Link to="/settings#connections">Go to Settings</Link>
            </Button>
          </EmptyContent>
        </Empty>
      )}
    </PageContainer>
  );
}

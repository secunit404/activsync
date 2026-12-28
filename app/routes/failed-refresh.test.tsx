import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type {
  ActivitiesPage,
  AppState,
  HevyQueueState,
  HevyToolsState,
  SettingsState,
} from "@/lib/api";
import type { AuthStatus } from "@/lib/auth-api";
import { queryKeys } from "@/lib/query-keys";
import Activities from "./activities";
import Hevy from "./hevy";
import HevyMapping from "./hevy-mapping";
import HevyMappings from "./hevy-mappings";
import Login from "./login";
import Settings from "./settings";
import Setup from "./setup";

// Every page here already holds its data when the server stops answering, so
// a refetch that fails must leave the page, and what was typed into it, alone.

const connections: AppState["connections"] = {
  garmin: { connected: true, status: "Connected", meta: "", email: "athlete@example.com" },
  strava: { connected: true, status: "Connected", meta: "" },
  broken: [],
};
const update = { latest: null, available: false, repoUrl: "", releaseUrl: "" };

const appState: AppState = {
  name: "ActivSync",
  version: "0.1.0",
  release: true,
  development: false,
  setup: { complete: true, step: null },
  connections,
  hevy: { enabled: true, connected: true, status: "Connected" },
  catchUpReport: null,
  update,
  reviewCount: 0,
  pollIntervals: { garminMinutes: 20, stravaMinutes: 5 },
};

const activities: ActivitiesPage = {
  items: [],
  sort: "newest",
  status: null,
  counts: { pending: 0, held: 0, published: 0, missing: 0, excluded: 0 },
  weekTotal: { seconds: 0, display: "0m" },
  pagination: { page: 1, pageSize: 20, pageCount: 1, totalCount: 0, firstItem: 0, lastItem: 0 },
};

const queue: HevyQueueState = {
  enabled: true,
  counts: { inFlight: 0, problems: 0, skipped: 0 },
  inFlight: [],
  problems: [],
  skipped: [],
};

const tools: HevyToolsState = {
  mappings: [
    {
      templateId: "ring-dips",
      title: "Ring Dips",
      isCustom: false,
      muscleGroup: "triceps",
      mapped: false,
      unmapped: true,
      suggested: false,
      hasStandardMapping: false,
      standardCategory: null,
      standardSubcategory: null,
      source: "",
      category: null,
      subcategory: null,
      categoryName: null,
      subcategoryName: null,
      stravaExerciseType: null,
      stravaExerciseName: null,
      stravaSource: "",
      stravaStandardExerciseType: null,
    },
  ],
  categories: [],
  stravaGroups: [],
};

const settings: SettingsState = {
  version: "0.1.0",
  release: true,
  update,
  development: false,
  setup: { complete: true, step: null, mfaRequired: false },
  connections,
  credentials: {
    garminEmail: "",
    garminPasswordSaved: false,
    stravaClientId: "",
    stravaClientSecretSaved: false,
  },
  preferences: {
    displayTimezone: "Europe/Stockholm",
    garminPollIntervalMinutes: 20,
    stravaPollIntervalMinutes: 5,
    lookbackDays: 7,
    undoDelaySeconds: 5,
  },
  timezones: ["Europe/Stockholm"],
  activityTypes: [],
  hevy: {
    connected: false,
    status: "",
    apiKeySaved: false,
    enabled: false,
    watchStrategy: "replace",
    matchMode: "automatic",
    titleTemplate: "{clean_title}",
    descriptionTemplate: "{exercises}",
    summaryOnStructured: true,
    graceMinutes: 120,
    pollIntervalMinutes: 10,
    identity: { manufacturer: null, product: null, serial: null },
    identityDisplay: "not yet detected",
    profileOverride: { weightKg: null, birthYear: null, vo2max: null, sex: null },
    profileBaseline: { weightKg: 80, birthYear: 1990, vo2max: 45, sex: "male" },
    profileFromGarmin: false,
  },
};

function authStatus(authenticated: boolean): AuthStatus {
  return {
    authenticated,
    method: authenticated ? "password" : null,
    user: null,
    ownerClaimed: true,
    authDisabled: false,
    login: { oidc: null },
  };
}

type Seed = Array<[readonly unknown[], unknown]>;

function renderRoute(path: string, pattern: string, element: ReactElement, seed: Seed) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  for (const [key, data] of seed) client.setQueryData(key, data);
  const router = createMemoryRouter(
    [
      {
        element: <Outlet context={() => {}} />,
        children: [{ path: pattern, element }],
      },
    ],
    { initialEntries: [path] },
  );
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return client;
}

/** Refetches everything on screen while no request gets through. */
async function failRefresh(client: QueryClient) {
  vi.mocked(fetch).mockRejectedValue(new TypeError("Failed to fetch"));
  await act(async () => {
    await client.invalidateQueries();
    // TanStack Query tells its observers in a later task.
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  const failed = client.getQueryCache().findAll({ type: "active" });
  expect(failed.map((query) => query.state.status)).toEqual(failed.map(() => "error"));
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise(() => {})));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test("activities stay on screen", async () => {
  const client = renderRoute("/?status=all", "/", <Activities />, [
    [queryKeys.appState, appState],
    [queryKeys.activities({ sort: "newest", status: null, page: 1, pageSize: 20 }), activities],
  ]);
  expect(screen.getByRole("heading", { name: "Activities" })).toBeVisible();

  await failRefresh(client);

  expect(screen.getByRole("heading", { name: "Activities" })).toBeVisible();
  expect(screen.queryByText(/Couldn’t reach ActivSync/)).toBeNull();
});

test("the Hevy hub keeps the date typed for a backfill", async () => {
  const client = renderRoute("/hevy", "/hevy", <Hevy />, [
    [queryKeys.appState, appState],
    [queryKeys.hevyQueue, queue],
    [queryKeys.hevyTools, tools],
  ]);
  const since = screen.getByLabelText("Since");
  await userEvent.clear(since);
  await userEvent.type(since, "2026-01-15");

  await failRefresh(client);

  expect(screen.getByLabelText("Since")).toHaveValue("2026-01-15");
});

test("the mapping list keeps its search", async () => {
  const client = renderRoute("/hevy/mappings", "/hevy/mappings", <HevyMappings />, [
    [queryKeys.hevyTools, tools],
  ]);
  await userEvent.type(screen.getByLabelText("Search exercises"), "ring");

  await failRefresh(client);

  expect(screen.getByLabelText("Search exercises")).toHaveValue("ring");
  expect(screen.getByText("Ring Dips")).toBeVisible();
});

test("the mapping editor stays open", async () => {
  const client = renderRoute(
    "/hevy/mapping/ring-dips",
    "/hevy/mapping/:templateId",
    <HevyMapping />,
    [[queryKeys.hevyTools, tools]],
  );
  expect(screen.getByRole("dialog", { name: /Ring Dips/ })).toBeVisible();

  await failRefresh(client);

  expect(screen.getByRole("dialog", { name: /Ring Dips/ })).toBeVisible();
});

test("settings keep an unsaved edit", async () => {
  const client = renderRoute("/settings", "/settings", <Settings />, [
    [queryKeys.settings, settings],
    [queryKeys.authStatus, authStatus(true)],
    [queryKeys.authSettings, { proxy: null }],
    [queryKeys.authSessions, []],
    [queryKeys.oidcConfig, null],
    [queryKeys.hevyDeviceOptions, { manufacturers: [], products: [] }],
  ]);
  await userEvent.type(screen.getByLabelText("Current password"), "typed");
  const lookback = screen.getByLabelText("Activity history window (days)");
  await userEvent.clear(lookback);
  await userEvent.type(lookback, "30");

  await failRefresh(client);

  expect(screen.getByLabelText("Activity history window (days)")).toHaveValue(30);
  expect(screen.getByLabelText("Current password")).toHaveValue("typed");
});

test("the setup wizard keeps what was typed", async () => {
  const client = renderRoute("/setup", "/setup", <Setup />, [
    [queryKeys.authStatus, authStatus(true)],
    [
      queryKeys.settings,
      { ...settings, setup: { complete: false, step: "garmin", mfaRequired: false } },
    ],
  ]);
  await userEvent.type(screen.getByLabelText("Email"), "typed@example.com");

  await failRefresh(client);

  expect(screen.getByLabelText("Email")).toHaveValue("typed@example.com");
});

test("the sign-in page keeps the typed password", async () => {
  const client = renderRoute("/login", "/login", <Login />, [
    [queryKeys.authStatus, authStatus(false)],
  ]);
  await userEvent.type(screen.getByLabelText("Password"), "half a passw");

  await failRefresh(client);

  expect(screen.getByLabelText("Password")).toHaveValue("half a passw");
});

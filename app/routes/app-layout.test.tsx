import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";

import { ApiError, type AppState } from "@/lib/api";
import type { AuthStatus } from "@/lib/auth-api";
import { queryKeys } from "@/lib/query-keys";
import { dropForm, holdForm } from "@/lib/unsaved-changes";
import AppLayout from "./app-layout";

const { getAuthStatus, getAppState } = vi.hoisted(() => ({
  getAuthStatus: vi.fn(),
  getAppState: vi.fn(),
}));

vi.mock("@/lib/auth-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth-api")>();
  return { ...actual, getAuthStatus };
});

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, getAppState };
});

vi.mock("@/hooks/use-prefetch-tabs", () => ({ usePrefetchTabs: () => undefined }));
// Needs the framework's route manifest; e2e/reconnect.spec.ts covers it.
vi.mock("@/components/prefetch-pages", () => ({ PrefetchPages: () => null }));

function status(overrides: Partial<AuthStatus> = {}): AuthStatus {
  return {
    authenticated: true,
    method: "password",
    user: null,
    ownerClaimed: true,
    authDisabled: false,
    login: { oidc: null },
    ...overrides,
  };
}

function renderAt(path: string, hevyPage = <p>hevy page</p>) {
  const router = createMemoryRouter(
    [
      { element: <AppLayout />, children: [{ path: "/hevy", element: hevyPage }] },
      { path: "/login", element: <p>login page</p> },
      { path: "/setup", element: <p>setup page</p> },
    ],
    { initialEntries: [path] },
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, client };
}

beforeEach(() => {
  getAuthStatus.mockReset();
  getAppState.mockReset();
  getAppState.mockReturnValue(new Promise(() => {}));
});

test("a signed-out browser goes to login before any data query fires", async () => {
  getAuthStatus.mockResolvedValue(status({ authenticated: false, method: null }));
  const { router } = renderAt("/hevy?tab=queue");

  expect(await screen.findByText("login page")).toBeVisible();
  expect(router.state.location.search).toBe("?next=%2Fhevy%3Ftab%3Dqueue");
  expect(getAppState).not.toHaveBeenCalled();
});

test("an unclaimed install goes to the claim step", async () => {
  getAuthStatus.mockResolvedValue(status({ authenticated: false, method: null, ownerClaimed: false }));
  renderAt("/hevy");

  expect(await screen.findByText("setup page")).toBeVisible();
  expect(getAppState).not.toHaveBeenCalled();
});

test("unsaved changes hold a tab change, but not the way to login once the session ends", async () => {
  getAuthStatus.mockResolvedValue(status());
  const { router, client } = renderAt("/hevy");
  await screen.findByText("hevy page");
  act(() => holdForm("form", { saving: false, staysOpen: () => false }));

  await userEvent.click(screen.getAllByRole("link", { name: "Settings" })[0]);
  expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
  expect(router.state.location.pathname).toBe("/hevy");

  act(() => {
    client.setQueryData(queryKeys.authStatus, status({ authenticated: false, method: null }));
  });
  expect(await screen.findByText("login page")).toBeInTheDocument();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  act(() => dropForm("form"));
});

test("a signed-in owner sees the page and a sign-out button", async () => {
  getAuthStatus.mockResolvedValue(status());
  renderAt("/hevy");

  expect(await screen.findByText("hevy page")).toBeVisible();
  expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  expect(getAppState).toHaveBeenCalled();
});

test("proxy sign-ins get no sign-out button", async () => {
  getAuthStatus.mockResolvedValue(status({ method: "proxy", user: "andreas" }));
  renderAt("/hevy");

  expect(await screen.findByText("hevy page")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
});

test("disabled auth shows a persistent banner", async () => {
  getAuthStatus.mockResolvedValue(status({ method: "disabled", authDisabled: true, ownerClaimed: false }));
  renderAt("/hevy");

  expect(await screen.findByText(/Authentication is disabled/)).toBeVisible();
  expect(screen.getByText("hevy page")).toBeVisible();
});

function appState(reviewCount: number): AppState {
  return {
    name: "ActivSync",
    version: "1.0.0",
    release: true,
    development: false,
    setup: { complete: true, step: null },
    connections: {
      garmin: { connected: true, status: "", meta: "", email: "" },
      strava: { connected: true, status: "", meta: "" },
      broken: [],
    },
    hevy: { enabled: false, connected: false, status: "" },
    catchUpReport: null,
    update: { latest: null, available: false, repoUrl: "", releaseUrl: "" },
    reviewCount,
    pollIntervals: { garminMinutes: 20, stravaMinutes: 5 },
  };
}

// The badge reads the same app-state query the SSE refresh and every
// activity action invalidate, so a refetch is what keeps it live.
test("the rail and tab bar badge Activities with the review count and follow refetches", async () => {
  getAuthStatus.mockResolvedValue(status());
  getAppState.mockResolvedValue(appState(3));
  const { client } = renderAt("/hevy");

  expect(
    await screen.findAllByRole("link", { name: "Activities, 3 need review" }),
  ).toHaveLength(2);

  getAppState.mockResolvedValue(appState(0));
  await act(() => client.invalidateQueries({ queryKey: queryKeys.appState }));

  expect(await screen.findAllByRole("link", { name: "Activities" })).toHaveLength(2);
  expect(screen.queryByTestId("review-badge")).toBeNull();
});

test("the page sits in the one main landmark, beside labelled navigation", async () => {
  getAuthStatus.mockResolvedValue(status());
  renderAt("/hevy");

  const page = await screen.findByText("hevy page");
  const mains = screen.getAllByRole("main");
  expect(mains).toHaveLength(1);
  expect(mains[0]).toContainElement(page);
  for (const nav of screen.getAllByRole("navigation")) {
    expect(nav).toHaveAccessibleName("Primary");
    expect(mains[0]).not.toContainElement(nav);
  }
});

test("Skip to content is the first tab stop and moves focus into main", async () => {
  getAuthStatus.mockResolvedValue(status());
  renderAt("/hevy");
  await screen.findByText("hevy page");

  await userEvent.tab();
  const skip = screen.getByRole("link", { name: "Skip to content" });
  expect(skip).toHaveFocus();

  await userEvent.keyboard("{Enter}");
  expect(screen.getByRole("main")).toHaveFocus();
});

test("a failed status check keeps the page and what was typed into it", async () => {
  getAuthStatus.mockResolvedValue(status());
  const { client } = renderAt("/hevy", <input aria-label="Notes" />);
  await userEvent.type(await screen.findByLabelText("Notes"), "half a sentence");

  getAuthStatus.mockRejectedValue(new TypeError("Failed to fetch"));
  await act(async () => {
    await client.refetchQueries({ queryKey: queryKeys.authStatus });
    // TanStack Query tells its observers in a later task.
    await new Promise((resolve) => setTimeout(resolve, 10));
  });

  expect(client.getQueryState(queryKeys.authStatus)?.status).toBe("error");
  expect(screen.getByLabelText("Notes")).toHaveValue("half a sentence");
  expect(screen.queryByText(/Couldn’t reach ActivSync/)).toBeNull();
});

test("a first load that fails shows the error card, and Try again loads the page", async () => {
  getAuthStatus.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  renderAt("/hevy");

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The server didn’t respond. Check that the container is running.",
  );
  expect(getAppState).not.toHaveBeenCalled();

  getAuthStatus.mockResolvedValue(status());
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));

  expect(await screen.findByText("hevy page")).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a first load the server refuses says why", async () => {
  getAuthStatus.mockRejectedValue(new ApiError("Unknown host", 400));
  renderAt("/hevy");

  const card = await screen.findByRole("alert");
  expect(card).toHaveTextContent("The server responded with an error (400).");
  expect(card).toHaveTextContent("Unknown host");
});

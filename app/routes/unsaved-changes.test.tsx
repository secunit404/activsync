import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { beforeEach, expect, test, vi } from "vitest";

import { AppRail } from "@/components/app-rail";
import { SignOutButton } from "@/components/sign-out-button";
import { Toaster } from "@/components/ui/sonner";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import type { Activity, AppState, SettingsState } from "@/lib/api";
import type { AuthStatus, OidcConfig } from "@/lib/auth-api";
import ActivityDetail from "./activity-detail";
import Settings from "./settings";

const api = vi.hoisted(() => ({
  getAppState: vi.fn(),
  getSettings: vi.fn(),
  savePreferences: vi.fn(),
  editActivity: vi.fn(),
}));
const authApi = vi.hoisted(() => ({
  getAuthStatus: vi.fn(),
  getAuthSettings: vi.fn(),
  getSessions: vi.fn(),
  getOidcConfig: vi.fn(),
  saveOidcConfig: vi.fn(),
  logout: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
}));
vi.mock("@/lib/auth-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth-api")>()),
  ...authApi,
}));

const signedIn: AuthStatus = {
  authenticated: true,
  method: "password",
  user: null,
  ownerClaimed: true,
  authDisabled: false,
  login: { oidc: null },
};

const oidcConfig: OidcConfig = {
  configured: false,
  displayName: "",
  issuer: "",
  clientId: "",
  hasSecret: false,
  scopes: "openid profile email",
  autoRedirect: false,
  redirectUri: "http://localhost/auth/oidc/callback",
  linkedLabel: null,
  logoUrl: null,
};

const update = { latest: null, available: false, repoUrl: "", releaseUrl: "" };

const appState: AppState = {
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
  update,
  reviewCount: 0,
  pollIntervals: { garminMinutes: 20, stravaMinutes: 5 },
};

const settingsState: SettingsState = {
  version: "0.1.0",
  release: true,
  update,
  development: true,
  setup: { complete: true, step: null, mfaRequired: false },
  connections: appState.connections,
  credentials: {
    garminEmail: "athlete@example.com",
    garminPasswordSaved: true,
    stravaClientId: "1234",
    stravaClientSecretSaved: true,
  },
  preferences: {
    displayTimezone: "Europe/Stockholm",
    garminPollIntervalMinutes: 20,
    stravaPollIntervalMinutes: 5,
    lookbackDays: 7,
    undoDelaySeconds: 5,
  },
  timezones: ["Europe/Stockholm", "Europe/Oslo"],
  activityTypes: [{ typeKey: "running", label: "Running", autosync: false }],
  hevy: {
    connected: false,
    status: "Not connected",
    apiKeySaved: false,
    enabled: false,
    watchStrategy: "replace",
    matchMode: "review",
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

const activity: Activity = {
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
  detail: {
    description: "",
    distance: "10.2 km",
    duration: "52:14",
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
  },
};

const saved = {
  message: "Saved",
  severity: "success",
  publishedCount: 0,
  failedCount: 0,
  blockedCount: 0,
};

function Layout() {
  return (
    <>
      <AppRail>
        <SignOutButton method="password" />
      </AppRail>
      <Outlet />
      <UnsavedChangesDialog />
    </>
  );
}

function ActivityList() {
  const [items, setItems] = useState([activity]);
  return (
    <>
      <p>activity list</p>
      <button type="button" onClick={() => setItems([])}>
        Empty the list
      </button>
      <Outlet context={items} />
    </>
  );
}

function renderApp(...entries: string[]) {
  const router = createMemoryRouter(
    [
      {
        element: <Layout />,
        children: [
          {
            path: "/",
            element: <ActivityList />,
            children: [{ path: ":id", element: <ActivityDetail /> }],
          },
          { path: "/hevy", element: <p>hevy page</p> },
          { path: "/settings", element: <Settings /> },
        ],
      },
    ],
    { initialEntries: entries },
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
      <Toaster />
    </QueryClientProvider>,
  );
  return { router };
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

function unloadIsQuestioned() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

const question = () => screen.findByRole("alertdialog", { name: "Discard unsaved changes?" });
const noQuestion = () => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
const historyWindow = () =>
  screen.findByRole("spinbutton", { name: "Activity history window (days)" });
const goTo = async (tab: string) =>
  userEvent.click(within(screen.getByTestId("app-rail")).getByRole("link", { name: tab }));
const keepEditing = async () =>
  userEvent.click(within(await question()).getByRole("button", { name: "Keep editing" }));
const discardChanges = async () =>
  userEvent.click(within(await question()).getByRole("button", { name: "Discard changes" }));

beforeEach(() => {
  vi.resetAllMocks();
  api.getAppState.mockResolvedValue(appState);
  api.getSettings.mockResolvedValue(settingsState);
  authApi.getAuthStatus.mockResolvedValue(signedIn);
  authApi.getAuthSettings.mockResolvedValue({ proxy: null });
  authApi.getSessions.mockResolvedValue([]);
  authApi.getOidcConfig.mockResolvedValue(oidcConfig);
});

test("leaving Settings with an unsaved field asks, and Keep editing returns to that field", async () => {
  const { router } = renderApp("/settings");
  const field = await historyWindow();
  await userEvent.type(field, "0");
  await goTo("Hevy");

  await question();
  expect(router.state.location.pathname).toBe("/settings");
  await keepEditing();

  await waitFor(() => expect(field).toHaveFocus());
  noQuestion();
  expect(field).toHaveValue(70);
  expect(router.state.location.pathname).toBe("/settings");
});

test("Discard changes leaves Settings for the page that was asked for", async () => {
  const { router } = renderApp("/settings");
  await userEvent.type(await historyWindow(), "0");
  await goTo("Hevy");
  await discardChanges();

  expect(await screen.findByText("hevy page")).toBeInTheDocument();
  await waitFor(noQuestion);
  expect(router.state.location.pathname).toBe("/hevy");
  expect(unloadIsQuestioned()).toBe(false);
});

test("the question comes back for the next attempt after Keep editing", async () => {
  renderApp("/settings");
  await userEvent.type(await historyWindow(), "0");
  await goTo("Hevy");
  await keepEditing();
  await waitFor(noQuestion);
  await goTo("Activities");

  await discardChanges();
  expect(await screen.findByText("activity list")).toBeInTheDocument();
});

test("browser Back out of Settings asks, and Discard changes finishes it", async () => {
  const { router } = renderApp("/hevy");
  await screen.findByText("hevy page");
  await goTo("Settings");
  await userEvent.type(await historyWindow(), "0");
  await act(() => router.navigate(-1));

  await question();
  expect(router.state.location.pathname).toBe("/settings");
  await discardChanges();
  expect(await screen.findByText("hevy page")).toBeInTheDocument();
});

test("leaving Settings asks nothing when a field is back to its saved value", async () => {
  renderApp("/settings");
  await userEvent.type(await historyWindow(), "0{Backspace}");
  await goTo("Hevy");

  expect(await screen.findByText("hevy page")).toBeInTheDocument();
  noQuestion();
});

test("moving around within Settings asks nothing and keeps the edit", async () => {
  const { router } = renderApp("/settings");
  await userEvent.type(await historyWindow(), "0");
  await act(() => router.navigate("/settings#connections"));

  noQuestion();
  expect(router.state.location.hash).toBe("#connections");
  expect(await historyWindow()).toHaveValue(70);
});

test("leaving Settings asks nothing after a successful save", async () => {
  api.savePreferences.mockImplementation(async (preferences) => {
    api.getSettings.mockResolvedValue({ ...settingsState, preferences });
    return saved;
  });
  renderApp("/settings");
  await userEvent.type(await historyWindow(), "0");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByText("Saved");
  await goTo("Hevy");

  expect(await screen.findByText("hevy page")).toBeInTheDocument();
  noQuestion();
});

test("leaving Settings during a save waits for it, then goes without asking", async () => {
  const save = deferred<typeof saved>();
  api.savePreferences.mockImplementation((preferences) => {
    api.getSettings.mockResolvedValue({ ...settingsState, preferences });
    return save.promise;
  });
  renderApp("/settings");
  await userEvent.type(await historyWindow(), "0");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await goTo("Hevy");
  noQuestion();
  expect(screen.queryByText("hevy page")).not.toBeInTheDocument();

  await act(async () => save.resolve(saved));

  expect(await screen.findByText("hevy page")).toBeInTheDocument();
  noQuestion();
});

test("leaving Settings during a save that fails asks", async () => {
  const save = deferred<typeof saved>();
  api.savePreferences.mockReturnValue(save.promise);
  renderApp("/settings");
  await userEvent.type(await historyWindow(), "0");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await goTo("Hevy");
  await act(async () => save.reject(new Error("The server said no")));

  await question();
  expect(screen.queryByText("hevy page")).not.toBeInTheDocument();
});

test("closing or reloading the page is questioned only while something is unsaved", async () => {
  renderApp("/settings");
  const field = await historyWindow();
  expect(unloadIsQuestioned()).toBe(false);

  await userEvent.type(field, "0");
  expect(unloadIsQuestioned()).toBe(true);

  await userEvent.click(screen.getByRole("button", { name: "Discard" }));
  expect(unloadIsQuestioned()).toBe(false);
});

test("an unsaved single sign-on form asks too, but a typed password alone does not", async () => {
  renderApp("/settings");
  await userEvent.click(await screen.findByRole("button", { name: "Set up single sign-on" }));
  await userEvent.type(screen.getByLabelText("Your ActivSync password"), "secret");
  expect(unloadIsQuestioned()).toBe(false);

  const issuer = screen.getByLabelText("Issuer URL");
  await userEvent.type(issuer, "https://id.example.com");
  await goTo("Hevy");
  await keepEditing();
  await waitFor(() => expect(issuer).toHaveFocus());

  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await goTo("Hevy");
  expect(await screen.findByText("hevy page")).toBeInTheDocument();
});

test("signing out asks before the session is ended", async () => {
  renderApp("/settings");
  await userEvent.type(await historyWindow(), "0");
  const signOut = within(screen.getByTestId("app-rail")).getByRole("button", { name: "Sign out" });
  await userEvent.click(signOut);
  await keepEditing();
  expect(authApi.logout).not.toHaveBeenCalled();
  await waitFor(noQuestion);

  authApi.logout.mockReturnValue(new Promise(() => {}));
  await userEvent.click(signOut);
  await discardChanges();
  expect(authApi.logout).toHaveBeenCalledOnce();
});

const waysToClose: Record<string, () => Promise<unknown> | void> = {
  Escape: () => userEvent.keyboard("{Escape}"),
  "the close button": () => userEvent.click(screen.getByRole("button", { name: "Close" })),
  "the backdrop": () =>
    userEvent.click(document.querySelector('[data-slot="responsive-overlay-backdrop"]')!),
  "swiping the sheet down": () => {
    const handle = screen.getByTestId("responsive-overlay-handle");
    fireEvent.pointerDown(handle, { clientY: 0 });
    fireEvent.pointerMove(handle, { clientY: 200 });
    fireEvent.pointerUp(handle, { clientY: 200 });
  },
};

test.each(Object.entries(waysToClose))(
  "closing the edit form with %s asks, keeps the edit, and discards only when told to",
  async (_way, closeForm) => {
    const { router } = renderApp("/12345?edit=1&status=all");
    const title = await screen.findByLabelText("Title");
    await userEvent.type(title, "!");
    await closeForm();
    await keepEditing();

    await waitFor(() => expect(title).toHaveFocus());
    expect(title).toHaveValue("Morning run!");
    expect(router.state.location.pathname).toBe("/12345");
    expect(screen.getByTestId("responsive-overlay").style.getPropertyValue("--sheet-drag")).toBe(
      "0px",
    );

    await closeForm();
    await discardChanges();
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(router.state.location.search).toBe("?status=all");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  },
);

test("browser Back from the edit form asks, and discarding goes back to the saved activity", async () => {
  const { router } = renderApp("/12345");
  await userEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0]);
  await userEvent.type(screen.getByLabelText("Title"), "!");
  await act(() => router.navigate(-1));
  await discardChanges();

  await waitFor(() => expect(screen.queryByLabelText("Title")).not.toBeInTheDocument());
  expect(router.state.location.pathname).toBe("/12345");
  await waitFor(() => expect(screen.getByRole("dialog", { name: "Morning run" })).toHaveFocus());

  await userEvent.click(screen.getAllByRole("button", { name: "Edit" })[0]);
  expect(screen.getByLabelText("Title")).toHaveValue("Morning run");
});

test("closing the edit form asks nothing when nothing was typed", async () => {
  const { router } = renderApp("/12345?edit=1");
  await screen.findByLabelText("Title");
  await userEvent.keyboard("{Escape}");

  await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  noQuestion();
});

test("Cancel in the edit form discards at once", async () => {
  renderApp("/12345?edit=1");
  await userEvent.type(await screen.findByLabelText("Title"), "!");
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

  await waitFor(() => expect(screen.queryByLabelText("Title")).not.toBeInTheDocument());
  noQuestion();
  expect(unloadIsQuestioned()).toBe(false);
});

test("saving the edit form returns to the activity and then closes without asking", async () => {
  api.editActivity.mockResolvedValue(saved);
  const { router } = renderApp("/12345?edit=1");
  await userEvent.type(await screen.findByLabelText("Title"), "!");
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(router.state.location.search).toBe(""));
  noQuestion();

  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  noQuestion();
});

test("closing the edit form during a save waits for it, then closes without asking", async () => {
  const save = deferred<typeof saved>();
  api.editActivity.mockReturnValue(save.promise);
  const { router } = renderApp("/12345?edit=1");
  await userEvent.type(await screen.findByLabelText("Title"), "!");
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await userEvent.keyboard("{Escape}");
  noQuestion();
  expect(router.state.location.pathname).toBe("/12345");

  await act(async () => save.resolve(saved));

  await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  expect(await screen.findByText("Saved")).toBeInTheDocument();
  noQuestion();
});

test("an edit stays open when a refresh drops its activity from the list", async () => {
  const { router } = renderApp("/12345?edit=1");
  const title = await screen.findByLabelText("Title");
  await userEvent.type(title, "!");
  fireEvent.click(screen.getByText("Empty the list"));

  noQuestion();
  expect(title).toHaveValue("Morning run!");
  expect(router.state.location.pathname).toBe("/12345");

  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  noQuestion();
});

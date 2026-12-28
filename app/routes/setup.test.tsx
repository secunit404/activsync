import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { SettingsState } from "@/lib/api";
import { SetupView } from "./setup";

const {
  setupGarmin,
  completeGarminMfa,
  cancelGarminMfa,
  saveStravaCredentials,
  startStravaConnect,
  setupHevy,
  skipHevy,
  runInitialSync,
} = vi.hoisted(() => ({
  setupGarmin: vi.fn(),
  completeGarminMfa: vi.fn(),
  cancelGarminMfa: vi.fn(),
  saveStravaCredentials: vi.fn(),
  startStravaConnect: vi.fn(),
  setupHevy: vi.fn(),
  skipHevy: vi.fn(),
  runInitialSync: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    setupGarmin,
    completeGarminMfa,
    cancelGarminMfa,
    saveStravaCredentials,
    startStravaConnect,
    setupHevy,
    skipHevy,
    runInitialSync,
  };
});

const actionResult = { message: "ok", setupStep: null, mfaRequired: false };

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const baseState: SettingsState = {
  version: "0.1.0",
  release: true,
  update: {
    latest: null,
    available: false,
    repoUrl: "https://github.com/secunit404/activsync",
    releaseUrl: "https://github.com/secunit404/activsync/releases/latest",
  },
  development: true,
  setup: { complete: false, step: "garmin", mfaRequired: false },
  connections: {
    garmin: {
      connected: false,
      status: "Disconnected — sync paused",
      meta: "",
      email: "",
    },
    strava: { connected: false, status: "Disconnected — publishing paused", meta: "" },
    broken: ["garmin", "strava"],
  },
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

function renderSetup(state: SettingsState, stravaError?: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <SetupView state={state} stravaError={stravaError} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

test("renders the Garmin connect form with the accepted history-window wording", () => {
  renderSetup(baseState);
  expect(
    screen.getByRole("heading", { name: "Connect your Garmin account" }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Email")).toBeInTheDocument();
  expect(screen.getByLabelText("Password")).toBeInTheDocument();
  expect(
    screen.getByLabelText("Activity history window (days)"),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Connect Garmin" })).toBeEnabled();
});

test("submitting the Garmin form calls setupGarmin with the typed credentials", async () => {
  setupGarmin.mockResolvedValue(actionResult);
  renderSetup(baseState);
  await userEvent.type(screen.getByLabelText("Email"), "athlete@example.com");
  await userEvent.type(screen.getByLabelText("Password"), "hunter2");
  await userEvent.click(screen.getByRole("button", { name: "Connect Garmin" }));
  expect(setupGarmin).toHaveBeenCalledTimes(1);
  expect(setupGarmin.mock.calls[0][0]).toEqual(
    expect.objectContaining({ email: "athlete@example.com", password: "hunter2" }),
  );
});

test("the MFA overlay opens when the settings say Garmin needs a code, and focuses the first digit", async () => {
  renderSetup({ ...baseState, setup: { ...baseState.setup, mfaRequired: true } });
  const dialog = await screen.findByRole("dialog", { name: /verification code/i });
  expect(dialog).toBeVisible();
  await vi.waitFor(() =>
    expect(screen.getByRole("textbox", { name: /digit 1/i })).toHaveFocus(),
  );
});

test("completing all six digits enables Verify, which submits the code", async () => {
  completeGarminMfa.mockResolvedValue(actionResult);
  renderSetup({ ...baseState, setup: { ...baseState.setup, mfaRequired: true } });
  await screen.findByRole("dialog", { name: /verification code/i });
  const verifyButtons = screen.getAllByRole("button", { name: "Verify" });
  for (const button of verifyButtons) {
    expect(button).toBeDisabled();
  }
  await userEvent.type(screen.getByRole("textbox", { name: /digit 1/i }), "482913");
  for (const button of screen.getAllByRole("button", { name: "Verify" })) {
    expect(button).toBeEnabled();
  }
  await userEvent.click(screen.getAllByRole("button", { name: "Verify" })[0]);
  expect(completeGarminMfa).toHaveBeenCalledTimes(1);
  expect(completeGarminMfa.mock.calls[0][0]).toBe("482913");
});

test("cancelling MFA calls cancelGarminMfa", async () => {
  cancelGarminMfa.mockResolvedValue(actionResult);
  renderSetup({ ...baseState, setup: { ...baseState.setup, mfaRequired: true } });
  await screen.findByRole("dialog", { name: /verification code/i });
  await userEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0]);
  expect(cancelGarminMfa).toHaveBeenCalledTimes(1);
});

test("the Garmin form is reachable underneath — mfaRequired: false never dead-ends the wizard", () => {
  // The overlay is layered on top of the step's own content rather than
  // replacing it (frames 2d + 3c together), so once mfaRequired flips back
  // to false — the state a real `cancelGarminMfa` success drives via query
  // invalidation — the underlying Garmin form is what's left, recoverable.
  renderSetup({ ...baseState, setup: { ...baseState.setup, mfaRequired: false } });
  expect(
    screen.getByRole("heading", { name: "Connect your Garmin account" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("dismissing the overlay (backdrop/Escape/close) also cancels the pending MFA session", async () => {
  cancelGarminMfa.mockResolvedValue(actionResult);
  renderSetup({ ...baseState, setup: { ...baseState.setup, mfaRequired: true } });
  await screen.findByRole("dialog", { name: /verification code/i });
  await userEvent.keyboard("{Escape}");
  expect(cancelGarminMfa).toHaveBeenCalled();
});

test("resending calls setupGarmin again with the same credentials", async () => {
  setupGarmin.mockResolvedValue(actionResult);
  renderSetup({
    ...baseState,
    setup: { ...baseState.setup, mfaRequired: true },
    credentials: { ...baseState.credentials, garminEmail: "athlete@example.com" },
  });
  await screen.findByRole("dialog", { name: /verification code/i });
  await userEvent.click(screen.getAllByRole("button", { name: "Resend code" })[0]);
  expect(setupGarmin).toHaveBeenCalledTimes(1);
  expect(setupGarmin.mock.calls[0][0]).toEqual(
    expect.objectContaining({ email: "athlete@example.com" }),
  );
});

test("a wrong code shows the error in the overlay and keeps the digits for another try", async () => {
  completeGarminMfa.mockRejectedValue(new Error("Invalid MFA code"));
  renderSetup({ ...baseState, setup: { ...baseState.setup, mfaRequired: true } });
  const dialog = await screen.findByRole("dialog", { name: /verification code/i });
  await userEvent.type(within(dialog).getByRole("textbox", { name: /digit 1/i }), "000000");
  await userEvent.click(within(dialog).getAllByRole("button", { name: "Verify" })[0]);

  expect(await within(dialog).findByRole("alert")).toHaveTextContent("Invalid MFA code");
  expect(within(dialog).getByRole("textbox", { name: /digit 6/i })).toHaveValue("0");
  expect(within(dialog).getAllByRole("button", { name: "Verify" })[0]).toBeEnabled();
});

test("resending clears the old code's error, and a failed resend shows in the overlay", async () => {
  completeGarminMfa.mockRejectedValue(new Error("Invalid MFA code"));
  setupGarmin.mockResolvedValueOnce(actionResult);
  setupGarmin.mockRejectedValueOnce(new Error("Could not connect to Garmin"));
  renderSetup({ ...baseState, setup: { ...baseState.setup, mfaRequired: true } });
  const dialog = await screen.findByRole("dialog", { name: /verification code/i });
  await userEvent.type(within(dialog).getByRole("textbox", { name: /digit 1/i }), "000000");
  await userEvent.click(within(dialog).getAllByRole("button", { name: "Verify" })[0]);
  await within(dialog).findByRole("alert");

  await userEvent.click(within(dialog).getAllByRole("button", { name: "Resend code" })[0]);
  await vi.waitFor(() => expect(within(dialog).queryByRole("alert")).toBeNull());

  await userEvent.click(within(dialog).getAllByRole("button", { name: "Resend code" })[0]);
  expect(await within(dialog).findByRole("alert")).toHaveTextContent(
    "Could not connect to Garmin",
  );
});

test("a refused Garmin sign-in shows the error in the step and keeps what was typed", async () => {
  setupGarmin.mockRejectedValue(new Error("Could not connect to Garmin"));
  renderSetup(baseState);
  await userEvent.type(screen.getByLabelText("Email"), "athlete@example.com");
  await userEvent.type(screen.getByLabelText("Password"), "wrong");
  await userEvent.click(screen.getByRole("button", { name: "Connect Garmin" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Could not connect to Garmin");
  expect(screen.getByLabelText("Email")).toHaveValue("athlete@example.com");
  expect(screen.getByLabelText("Password")).toHaveValue("wrong");
  expect(screen.getByRole("button", { name: "Connect Garmin" })).toBeEnabled();
});

test("renders the Strava step", () => {
  renderSetup({ ...baseState, setup: { ...baseState.setup, step: "strava" } });
  expect(
    screen.getByRole("heading", { name: "Authorize Strava" }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Strava client ID")).toBeInTheDocument();
});

const STRAVA_AUTHORIZE =
  "https://www.strava.com/oauth/authorize?client_id=1234&state=issued";

const savedStrava = {
  ...baseState,
  setup: { ...baseState.setup, step: "strava" as const },
  credentials: {
    ...baseState.credentials,
    stravaClientId: "1234",
    stravaClientSecretSaved: true,
  },
};

function stubAssign() {
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign });
  return assign;
}

test("the Strava step keeps Connect with Strava disabled until a client ID and secret are entered", async () => {
  renderSetup({ ...baseState, setup: { ...baseState.setup, step: "strava" } });
  const connect = screen.getByRole("button", { name: "Connect with Strava" });

  expect(connect).toBeDisabled();
  await userEvent.type(screen.getByLabelText("Strava client ID"), "1234");
  expect(connect).toBeDisabled();
  await userEvent.type(screen.getByLabelText("Strava client secret"), "secret");
  expect(connect).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Save credentials" })).toBeNull();
});

test("Connect with Strava saves the credentials trimmed, then opens Strava", async () => {
  const assign = stubAssign();
  saveStravaCredentials.mockResolvedValue({ message: "Strava credentials saved." });
  startStravaConnect.mockResolvedValue({ url: STRAVA_AUTHORIZE });
  renderSetup({ ...baseState, setup: { ...baseState.setup, step: "strava" } });

  await userEvent.type(screen.getByLabelText("Strava client ID"), "  1234 ");
  await userEvent.type(screen.getByLabelText("Strava client secret"), " secret ");
  await userEvent.click(screen.getByRole("button", { name: "Connect with Strava" }));

  await vi.waitFor(() => expect(assign).toHaveBeenCalledWith(STRAVA_AUTHORIZE));
  expect(saveStravaCredentials).toHaveBeenCalledWith({ clientId: "1234", clientSecret: "secret" });
  expect(saveStravaCredentials.mock.invocationCallOrder[0]).toBeLessThan(
    startStravaConnect.mock.invocationCallOrder[0],
  );
});

test("Connect with Strava does not save credentials that are already saved", async () => {
  const assign = stubAssign();
  startStravaConnect.mockResolvedValue({ url: STRAVA_AUTHORIZE });
  renderSetup(savedStrava);

  await userEvent.type(screen.getByLabelText("Strava client ID"), " ");
  await userEvent.click(screen.getByRole("button", { name: "Connect with Strava" }));

  await vi.waitFor(() => expect(assign).toHaveBeenCalledWith(STRAVA_AUTHORIZE));
  expect(saveStravaCredentials).not.toHaveBeenCalled();
});

test("Connect with Strava saves an edited client ID before opening Strava", async () => {
  const assign = stubAssign();
  saveStravaCredentials.mockResolvedValue({ message: "Strava credentials saved." });
  startStravaConnect.mockResolvedValue({ url: STRAVA_AUTHORIZE });
  renderSetup(savedStrava);

  await userEvent.type(screen.getByLabelText("Strava client ID"), "5");
  await userEvent.click(screen.getByRole("button", { name: "Connect with Strava" }));

  await vi.waitFor(() => expect(assign).toHaveBeenCalledWith(STRAVA_AUTHORIZE));
  expect(saveStravaCredentials).toHaveBeenCalledWith({ clientId: "12345", clientSecret: "" });
});

test("a failed Strava handoff shows the error and stays on the step", async () => {
  const assign = stubAssign();
  startStravaConnect.mockRejectedValue(new Error("Strava is not configured."));
  renderSetup(savedStrava);

  await userEvent.click(screen.getByRole("button", { name: "Connect with Strava" }));

  expect(await screen.findByText("Strava is not configured.")).toHaveAttribute("role", "alert");
  expect(assign).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Connect with Strava" })).toBeEnabled();
});

test("renders the Hevy step with a skip option", async () => {
  skipHevy.mockResolvedValue(actionResult);
  renderSetup({ ...baseState, setup: { ...baseState.setup, step: "hevy" } });
  await userEvent.click(screen.getByRole("button", { name: "Skip for now" }));
  expect(skipHevy).toHaveBeenCalled();
});

test("a rejected Hevy key shows the error in the step and stays typed", async () => {
  setupHevy.mockRejectedValue(new Error("Hevy rejected that API key."));
  renderSetup({ ...baseState, setup: { ...baseState.setup, step: "hevy" } });
  await userEvent.type(screen.getByLabelText("Hevy API key"), "bad-key");
  await userEvent.click(screen.getByRole("button", { name: "Connect Hevy" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Hevy rejected that API key.");
  expect(screen.getByLabelText("Hevy API key")).toHaveValue("bad-key");
  expect(screen.getByRole("button", { name: "Connect Hevy" })).toBeEnabled();
});

test("renders the sync step and triggers the initial sync", async () => {
  runInitialSync.mockResolvedValue(actionResult);
  renderSetup({ ...baseState, setup: { ...baseState.setup, step: "syncing" } });
  await userEvent.click(screen.getByRole("button", { name: "Start first sync" }));
  expect(runInitialSync).toHaveBeenCalled();
});

test("renders the completion screen once setup is done", () => {
  renderSetup({ ...baseState, setup: { complete: true, step: null, mfaRequired: false } });
  expect(screen.getByRole("heading", { name: "Setup complete" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Go to ActivSync" })).toHaveAttribute(
    "href",
    "/",
  );
});

test("surfaces a Strava OAuth failure passed in from the callback redirect", () => {
  renderSetup(
    { ...baseState, setup: { ...baseState.setup, step: "strava" } },
    "Strava authorization was declined.",
  );
  expect(screen.getByText("Strava connection failed")).toBeInTheDocument();
  expect(screen.getByText("Strava authorization was declined.")).toBeInTheDocument();
});

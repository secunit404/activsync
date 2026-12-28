import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";

import type { SettingsState } from "@/lib/api";
import { ConnectionsSettings } from "./settings-connections";

const {
  cancelGarminMfa,
  completeGarminMfa,
  reconnectGarmin,
  saveStravaCredentials,
  saveHevyCredentials,
  startStravaConnect,
} = vi.hoisted(() => ({
  cancelGarminMfa: vi.fn(),
  completeGarminMfa: vi.fn(),
  reconnectGarmin: vi.fn(),
  saveStravaCredentials: vi.fn(),
  saveHevyCredentials: vi.fn(),
  startStravaConnect: vi.fn(),
}));

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return {
    ...actual,
    cancelGarminMfa,
    completeGarminMfa,
    reconnectGarmin,
    saveStravaCredentials,
    saveHevyCredentials,
    startStravaConnect,
  };
});

const STRAVA_AUTHORIZE =
  "https://www.strava.com/oauth/authorize?client_id=1234&state=issued";

const baseState: SettingsState = {
  version: "0.1.0",
  release: true,
  update: {
    latest: null,
    available: false,
    repoUrl: "https://github.com/secunit404/activsync",
    releaseUrl: "https://github.com/secunit404/activsync/releases/latest",
  },
  development: false,
  setup: { complete: true, step: null, mfaRequired: false },
  connections: {
    garmin: {
      connected: true,
      status: "Connected",
      meta: "last synced 2 min ago",
      email: "athlete@example.com",
    },
    strava: { connected: true, status: "Connected", meta: "" },
    broken: [],
  },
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
  timezones: ["Europe/Stockholm"],
  activityTypes: [],
  hevy: {
    connected: true,
    status: "Connected",
    apiKeySaved: true,
    enabled: true,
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

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderConnections(state: SettingsState = baseState) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const tree = (current: SettingsState) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ConnectionsSettings state={current} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const { rerender } = render(tree(state));
  return { update: (next: SettingsState) => rerender(tree(next)) };
}

/** Opens the dialog for one connection row, scoped by that row's testid so
 *  the three identical "Manage" triggers stay unambiguous. */
async function openDialog(row: string) {
  const status = screen.getByTestId(`connection-status-${row}`);
  await userEvent.click(within(status).getByRole("button"));
  return screen.getByRole("dialog");
}

// A connected Hevy dialog used to contain nothing but a Disconnect button,
// so there was no way to rotate a key without disconnecting first.
test("the connected Hevy dialog can replace the key, not just disconnect", async () => {
  renderConnections();
  const dialog = await openDialog("hevy");

  expect(within(dialog).getByText(/API key saved/)).toBeVisible();
  expect(within(dialog).getByLabelText("Replace API key")).toBeVisible();
  expect(within(dialog).getByRole("button", { name: "Save new key" })).toBeDisabled();
  expect(within(dialog).getByRole("button", { name: "Disconnect" })).toBeEnabled();
});

test("Save new key enables once a key is typed", async () => {
  renderConnections();
  const dialog = await openDialog("hevy");

  await userEvent.type(within(dialog).getByLabelText("Replace API key"), "new-key");
  expect(within(dialog).getByRole("button", { name: "Save new key" })).toBeEnabled();
});

function stubAssign() {
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign });
  return assign;
}

test("the Strava dialog reconnects through the official button alone", async () => {
  const assign = stubAssign();
  startStravaConnect.mockResolvedValue({ url: STRAVA_AUTHORIZE });
  renderConnections();
  const dialog = await openDialog("strava");

  expect(within(dialog).queryByRole("button", { name: "Save credentials" })).toBeNull();
  expect(within(dialog).getByRole("button", { name: "Disconnect" })).toBeVisible();
  expect(startStravaConnect).not.toHaveBeenCalled();

  await userEvent.click(within(dialog).getByRole("button", { name: "Connect with Strava" }));

  await vi.waitFor(() => expect(assign).toHaveBeenCalledWith(STRAVA_AUTHORIZE));
  expect(saveStravaCredentials).not.toHaveBeenCalled();
});

test("edited Strava credentials are saved trimmed before Strava opens", async () => {
  const assign = stubAssign();
  saveStravaCredentials.mockResolvedValue({ message: "Strava credentials saved." });
  startStravaConnect.mockResolvedValue({ url: STRAVA_AUTHORIZE });
  renderConnections();
  const dialog = await openDialog("strava");

  const clientId = within(dialog).getByLabelText("Strava client ID");
  await userEvent.clear(clientId);
  await userEvent.type(clientId, "  5678 ");
  await userEvent.type(within(dialog).getByLabelText("Strava client secret"), " new-secret ");
  await userEvent.click(within(dialog).getByRole("button", { name: "Connect with Strava" }));

  await vi.waitFor(() => expect(assign).toHaveBeenCalledWith(STRAVA_AUTHORIZE));
  expect(saveStravaCredentials).toHaveBeenCalledWith({ clientId: "5678", clientSecret: "new-secret" });
  expect(saveStravaCredentials.mock.invocationCallOrder[0]).toBeLessThan(
    startStravaConnect.mock.invocationCallOrder[0],
  );
});

test("a trailing space left in the saved Strava client ID is not a change to save", async () => {
  const assign = stubAssign();
  startStravaConnect.mockResolvedValue({ url: STRAVA_AUTHORIZE });
  renderConnections();
  const dialog = await openDialog("strava");

  await userEvent.type(within(dialog).getByLabelText("Strava client ID"), " ");
  await userEvent.click(within(dialog).getByRole("button", { name: "Connect with Strava" }));

  await vi.waitFor(() => expect(assign).toHaveBeenCalledWith(STRAVA_AUTHORIZE));
  expect(saveStravaCredentials).not.toHaveBeenCalled();
});

test("a failed save keeps the Strava dialog open with the error", async () => {
  const assign = stubAssign();
  saveStravaCredentials.mockRejectedValue(new Error("Strava client ID must be a number."));
  renderConnections();
  const dialog = await openDialog("strava");

  await userEvent.type(within(dialog).getByLabelText("Strava client ID"), "x");
  await userEvent.click(within(dialog).getByRole("button", { name: "Connect with Strava" }));

  expect(await within(dialog).findByText("Strava client ID must be a number.")).toBeVisible();
  expect(startStravaConnect).not.toHaveBeenCalled();
  expect(assign).not.toHaveBeenCalled();
});

test("a disconnected Strava without saved credentials offers Cancel and a disabled Connect", async () => {
  renderConnections({
    ...baseState,
    connections: {
      ...baseState.connections,
      strava: { connected: false, status: "Not connected", meta: "" },
    },
    credentials: {
      ...baseState.credentials,
      stravaClientId: "",
      stravaClientSecretSaved: false,
    },
  });
  const dialog = await openDialog("strava");

  expect(within(dialog).getByRole("button", { name: "Connect with Strava" })).toBeDisabled();
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeVisible();
  expect(within(dialog).queryByRole("button", { name: "Disconnect" })).toBeNull();
});

// Every settings sheet footer button is a 44px touch target. The header ✕
// that ResponsiveOverlay supplies is what closes the sheet now, so the
// footer holds actions only.
test("every settings dialog footer button is the same height", async () => {
  renderConnections();
  const dialog = await openDialog("garmin-connect");

  // Scoped to the footer: ResponsiveOverlay also renders a header ✕ with an
  // sr-only "Close" label, which is an icon button and deliberately smaller.
  const footer = dialog.querySelector('[data-testid="responsive-overlay-footer"]');
  expect(footer).not.toBeNull();
  const buttons = within(footer as HTMLElement).getAllByRole("button");
  expect(buttons.map((button) => button.textContent)).toEqual(["Reconnect"]);
  for (const button of buttons) {
    expect(button.className).toContain("h-11");
  }
});

// The footer buttons live outside the <form> element (ResponsiveOverlay keeps
// its footer out of the scrolling body), so they reach it by `form=` id.
// Without that wiring, submitting is impossible from the footer at all.
test("the footer's submit button targets the form in the sheet body", async () => {
  renderConnections();
  const dialog = await openDialog("garmin-connect");

  const submit = within(dialog).getByRole("button", { name: "Reconnect" });
  const formId = submit.getAttribute("form");
  expect(formId).toBeTruthy();
  expect(dialog.querySelector(`form#${formId}`)).not.toBeNull();
});

test("with Hevy sync off, its row leads to the switch that turns it on", async () => {
  const section = document.createElement("section");
  section.id = "hevy";
  section.scrollIntoView = vi.fn();
  section.innerHTML = '<button id="hevy-enabled">switch</button>';
  document.body.append(section);
  onTestFinished(() => section.remove());
  renderConnections({
    ...baseState,
    hevy: { ...baseState.hevy, enabled: false, status: "Connected — sync is off" },
  });
  const row = screen.getByTestId("connection-status-hevy");

  expect(within(row).getByText("Connected — sync is off")).toBeVisible();
  await userEvent.click(
    within(row).getByRole("button", { name: "Turn it on below" }),
  );
  expect(section.scrollIntoView).toHaveBeenCalled();
  expect(document.getElementById("hevy-enabled")).toHaveFocus();
});

test.each([
  ["sync is on", { connected: true, enabled: true }],
  ["Hevy is not connected", { connected: false, enabled: false }],
])("the Hevy row does not offer to turn sync on when %s", (_, hevy) => {
  renderConnections({ ...baseState, hevy: { ...baseState.hevy, ...hevy } });

  const row = screen.getByTestId("connection-status-hevy");
  expect(within(row).queryByRole("button", { name: "Turn it on below" })).toBeNull();
});

test("a disconnected Hevy dialog asks for a key instead", async () => {
  renderConnections({ ...baseState, hevy: { ...baseState.hevy, connected: false } });
  const dialog = await openDialog("hevy");

  expect(within(dialog).getByLabelText("Hevy API key")).toBeVisible();
  expect(within(dialog).queryByRole("button", { name: "Disconnect" })).toBeNull();
});

const awaitingCode: SettingsState = {
  ...baseState,
  setup: { ...baseState.setup, mfaRequired: true },
};

test("a wrong Garmin code shows the error in the dialog and keeps the code for another try", async () => {
  completeGarminMfa.mockRejectedValueOnce(new Error("Invalid MFA code"));
  completeGarminMfa.mockResolvedValueOnce({ message: "Garmin verified and connected." });
  renderConnections(awaitingCode);
  const dialog = screen.getByRole("dialog");
  const code = within(dialog).getByLabelText("Verification code");

  await userEvent.type(code, "000000");
  await userEvent.click(within(dialog).getByRole("button", { name: "Verify code" }));

  expect(await within(dialog).findByRole("alert")).toHaveTextContent("Invalid MFA code");
  expect(code).toHaveValue("000000");

  await userEvent.clear(code);
  await userEvent.type(code, "123456");
  await userEvent.click(within(dialog).getByRole("button", { name: "Verify code" }));

  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(completeGarminMfa.mock.calls.map(([sent]) => sent)).toEqual(["000000", "123456"]);
});

test("a new Garmin code starts with an empty field and no old error", async () => {
  completeGarminMfa.mockRejectedValue(new Error("Invalid MFA code"));
  cancelGarminMfa.mockResolvedValue({ message: "Garmin verification cancelled." });
  reconnectGarmin.mockResolvedValue({ message: "Garmin sent a code.", mfaRequired: true });
  const { update } = renderConnections(awaitingCode);

  await userEvent.type(screen.getByLabelText("Verification code"), "000000");
  await userEvent.click(screen.getByRole("button", { name: "Verify code" }));
  await screen.findByRole("alert");
  await userEvent.click(screen.getByRole("button", { name: "Cancel verification" }));
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  update(baseState);
  const dialog = await openDialog("garmin-connect");
  await userEvent.click(within(dialog).getByRole("button", { name: "Reconnect" }));
  await vi.waitFor(() => expect(reconnectGarmin).toHaveBeenCalled());
  update(awaitingCode);

  expect(await screen.findByLabelText("Verification code")).toHaveValue("");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a refused Garmin sign-in shows the error in the dialog and keeps the password", async () => {
  reconnectGarmin.mockRejectedValue(new Error("Could not connect to Garmin"));
  renderConnections();
  const dialog = await openDialog("garmin-connect");
  const password = within(dialog).getByLabelText("Garmin password");

  await userEvent.type(password, "wrong");
  await userEvent.click(within(dialog).getByRole("button", { name: "Reconnect" }));

  expect(await within(dialog).findByRole("alert")).toHaveTextContent(
    "Could not connect to Garmin",
  );
  expect(password).toHaveValue("wrong");
  expect(within(dialog).getByRole("button", { name: "Reconnect" })).toBeEnabled();
});

test.each([
  { connected: true, label: "Replace API key", submit: "Save new key" },
  { connected: false, label: "Hevy API key", submit: "Connect Hevy" },
])("a rejected Hevy key shows the error under $label and stays typed", async ({
  connected,
  label,
  submit,
}) => {
  saveHevyCredentials.mockRejectedValue(new Error("Hevy rejected that API key."));
  renderConnections({ ...baseState, hevy: { ...baseState.hevy, connected } });
  const dialog = await openDialog("hevy");
  const key = within(dialog).getByLabelText(label);

  await userEvent.type(key, "bad-key");
  await userEvent.click(within(dialog).getByRole("button", { name: submit }));

  expect(await within(dialog).findByRole("alert")).toHaveTextContent(
    "Hevy rejected that API key.",
  );
  expect(key).toHaveValue("bad-key");
  expect(within(dialog).getByRole("button", { name: submit })).toBeEnabled();
});

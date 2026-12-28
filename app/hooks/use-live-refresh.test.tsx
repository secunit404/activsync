import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { AuthStatus } from "@/lib/auth-api";
import { queryKeys } from "@/lib/query-keys";
import { useLiveRefresh } from "./use-live-refresh";

const { getAuthStatus } = vi.hoisted(() => ({ getAuthStatus: vi.fn() }));

vi.mock("@/lib/auth-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth-api")>();
  return { ...actual, getAuthStatus };
});

class MockEventSource {
  static instances: MockEventSource[] = [];

  readonly url: string;
  readonly close = vi.fn();
  private readonly listeners = new Map<string, Set<EventListener>>();

  constructor(url: string | URL) {
    this.url = String(url);
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: EventListener) {
    const listeners = this.listeners.get(type) ?? new Set<EventListener>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: EventListener) {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string) {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(new Event(type));
    }
  }
}

function status(authenticated: boolean): AuthStatus {
  return {
    authenticated,
    method: authenticated ? "password" : null,
    user: null,
    ownerClaimed: true,
    authDisabled: false,
    login: { oidc: null },
  };
}

function unreachable() {
  return Promise.reject(new TypeError("Failed to fetch"));
}

/** Signed in, with the stream open and time under the test's control. */
async function renderConnected(queryClient = new QueryClient()) {
  getAuthStatus.mockResolvedValue(status(true));
  const view = renderLiveRefresh(queryClient);
  await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
  act(() => MockEventSource.instances[0].emit("open"));
  getAuthStatus.mockClear();
  vi.useFakeTimers();
  return view;
}

function advance(ms: number) {
  return act(() => vi.advanceTimersByTimeAsync(ms));
}

function renderLiveRefresh(queryClient = new QueryClient()) {
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return renderHook(() => useLiveRefresh(), { wrapper });
}

beforeEach(() => {
  MockEventSource.instances = [];
  vi.stubGlobal("EventSource", MockEventSource);
  getAuthStatus.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("invalidates app and activity queries when the server refreshes", async () => {
  getAuthStatus.mockResolvedValue(status(true));
  const queryClient = new QueryClient();
  const invalidateQueries = vi
    .spyOn(queryClient, "invalidateQueries")
    .mockResolvedValue();

  renderLiveRefresh(queryClient);
  await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
  const source = MockEventSource.instances[0];

  expect(source.url).toBe("/api/events");
  act(() => source.emit("refresh"));
  expect(invalidateQueries).toHaveBeenCalledWith({
    queryKey: queryKeys.appState,
  });
  expect(invalidateQueries).toHaveBeenCalledWith({
    queryKey: queryKeys.allActivities,
  });
});

test("closes the event stream when the app unmounts", async () => {
  getAuthStatus.mockResolvedValue(status(true));

  const { unmount } = renderLiveRefresh();
  await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
  const source = MockEventSource.instances[0];
  unmount();

  expect(source.close).toHaveBeenCalledOnce();
});

test("opens no stream while signed out", async () => {
  getAuthStatus.mockResolvedValue(status(false));

  renderLiveRefresh();
  await waitFor(() => expect(getAuthStatus).toHaveBeenCalled());

  expect(MockEventSource.instances).toHaveLength(0);
});

test("an error after the session ended goes to login instead of retrying", async () => {
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, pathname: "/hevy", search: "", assign });
  getAuthStatus.mockResolvedValueOnce(status(true)).mockResolvedValue(status(false));

  renderLiveRefresh();
  await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
  act(() => MockEventSource.instances[0].emit("error"));

  await waitFor(() => expect(assign).toHaveBeenCalledWith("/login?next=%2Fhevy"));
  expect(MockEventSource.instances[0].close).toHaveBeenCalled();
});

test("an error while still signed in reopens the stream with backoff", async () => {
  getAuthStatus.mockResolvedValue(status(true));

  renderLiveRefresh();
  await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
  vi.useFakeTimers();
  await act(async () => {
    MockEventSource.instances[0].emit("error");
    await vi.advanceTimersByTimeAsync(999);
  });
  expect(MockEventSource.instances).toHaveLength(1);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(MockEventSource.instances).toHaveLength(2);
});

test("an outage is retried with growing pauses, one request at a time", async () => {
  await renderConnected();
  getAuthStatus.mockImplementation(unreachable);

  act(() => MockEventSource.instances[0].emit("error"));
  await advance(0);
  expect(getAuthStatus).toHaveBeenCalledTimes(1);

  let asked = 1;
  for (const pause of [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]) {
    await advance(pause - 1);
    expect(getAuthStatus).toHaveBeenCalledTimes(asked);
    await advance(1);
    asked += 1;
    expect(getAuthStatus).toHaveBeenCalledTimes(asked);
  }
  expect(MockEventSource.instances).toHaveLength(1);
});

test("an outage leaves the known session alone", async () => {
  const queryClient = new QueryClient();
  await renderConnected(queryClient);
  getAuthStatus.mockImplementation(unreachable);

  act(() => MockEventSource.instances[0].emit("error"));
  await advance(5_000);

  expect(queryClient.getQueryState(queryKeys.authStatus)).toMatchObject({
    status: "success",
    data: status(true),
  });
});

test("reports an outage from the second failed check until the server answers", async () => {
  const { result } = await renderConnected();
  getAuthStatus.mockImplementation(unreachable);

  act(() => MockEventSource.instances[0].emit("error"));
  await advance(999);
  expect(result.current.reconnecting).toBe(false);
  await advance(1);
  expect(result.current.reconnecting).toBe(true);

  getAuthStatus.mockResolvedValue(status(true));
  await advance(2_000);
  expect(result.current.reconnecting).toBe(false);
});

test("a stream cut while the server still answers is not reported", async () => {
  const { result } = await renderConnected();

  act(() => MockEventSource.instances[0].emit("error"));
  await advance(500);

  expect(result.current.reconnecting).toBe(false);
});

test("reopens the stream once the server is back, then refreshes everything", async () => {
  const queryClient = new QueryClient();
  await renderConnected(queryClient);
  const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();
  getAuthStatus.mockImplementation(unreachable);
  act(() => MockEventSource.instances[0].emit("error"));
  await advance(1_000);

  getAuthStatus.mockResolvedValue(status(true));
  await advance(2_000);
  expect(MockEventSource.instances).toHaveLength(2);
  expect(invalidateQueries).not.toHaveBeenCalled();

  act(() => MockEventSource.instances[1].emit("open"));
  expect(invalidateQueries).toHaveBeenCalledExactlyOnceWith();
});

test("the first stream to open refreshes nothing", async () => {
  getAuthStatus.mockResolvedValue(status(true));
  const queryClient = new QueryClient();
  const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();

  renderLiveRefresh(queryClient);
  await waitFor(() => expect(MockEventSource.instances).toHaveLength(1));
  act(() => MockEventSource.instances[0].emit("open"));

  expect(invalidateQueries).not.toHaveBeenCalled();
});

test("a session that ended during an outage goes to login", async () => {
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, pathname: "/hevy", search: "", assign });
  await renderConnected();
  getAuthStatus.mockImplementation(unreachable);
  act(() => MockEventSource.instances[0].emit("error"));
  await advance(1_000);
  expect(assign).not.toHaveBeenCalled();

  getAuthStatus.mockResolvedValue(status(false));
  await advance(2_000);

  expect(assign).toHaveBeenCalledExactlyOnceWith("/login?next=%2Fhevy");
  expect(MockEventSource.instances).toHaveLength(1);
});

test("coming back online asks at once instead of waiting out the pause", async () => {
  await renderConnected();
  getAuthStatus.mockImplementation(unreachable);
  act(() => MockEventSource.instances[0].emit("error"));
  await advance(15_000);
  getAuthStatus.mockClear();

  await act(async () => window.dispatchEvent(new Event("online")));
  expect(getAuthStatus).toHaveBeenCalledTimes(1);

  // The early question replaces the scheduled one; it does not add a second loop.
  await advance(16_000);
  expect(getAuthStatus).toHaveBeenCalledTimes(1);
});

test("an answer still on its way is not asked for twice", async () => {
  await renderConnected();
  getAuthStatus.mockReturnValue(new Promise(() => {}));
  act(() => MockEventSource.instances[0].emit("error"));
  await advance(0);

  window.dispatchEvent(new Event("online"));
  document.dispatchEvent(new Event("visibilitychange"));
  await advance(0);

  expect(getAuthStatus).toHaveBeenCalledTimes(1);
});

test("unmounting during an outage stops the retries", async () => {
  const { unmount } = await renderConnected();
  getAuthStatus.mockImplementation(unreachable);
  act(() => MockEventSource.instances[0].emit("error"));
  await advance(1_000);
  getAuthStatus.mockClear();

  unmount();
  await advance(60_000);

  expect(getAuthStatus).not.toHaveBeenCalled();
});

test("a first load that failed recovers once the server answers", async () => {
  getAuthStatus.mockImplementation(unreachable);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.useFakeTimers();
  const { result } = renderLiveRefresh(queryClient);
  await advance(10);
  expect(queryClient.getQueryState(queryKeys.authStatus)?.status).toBe("error");
  await advance(1_000);
  // The page has its own error card for this, so there is nothing to add.
  expect(queryClient.getQueryState(queryKeys.authStatus)?.status).toBe("error");
  expect(result.current.reconnecting).toBe(false);

  getAuthStatus.mockResolvedValue(status(true));
  await advance(2_010);

  expect(queryClient.getQueryData(queryKeys.authStatus)).toEqual(status(true));
  expect(MockEventSource.instances).toHaveLength(1);
});

import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach } from "vitest";

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

globalThis.ResizeObserver = ResizeObserverMock;

// sonner keeps toasts in a module-level store and, since 2.0.8, replays the
// still-active ones into every newly mounted Toaster: dismiss them so one
// test's toasts don't show up in the next.
afterEach(() => {
  cleanup();
  toast.dismiss();
});

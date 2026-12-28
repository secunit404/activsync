import type { BlockerFunction } from "react-router";

type Leave = Parameters<BlockerFunction>[0];

export type UnsavedForm = {
  /** While a save runs, a leave waits for its outcome instead of asking. */
  saving: boolean;
  /** Whether the form, with what was typed in it, is still there after this navigation. */
  staysOpen: (leave: Leave) => boolean;
};

export type UnsavedChanges = {
  forms: ReadonlyMap<string, UnsavedForm>;
  /** A navigation is on hold until the changes are saved, kept or discarded. */
  leaveWaiting: boolean;
  /** Something other than a navigation that is on hold for the same answer. */
  waitingAction: (() => void) | null;
};

/**
 * What the owner has typed but not saved, across every form on the page. At
 * module scope because the router allows one blocker at a time, and because
 * the redirect to /login (lib/api.ts) runs outside React.
 */
let changes: UnsavedChanges = { forms: new Map(), leaveWaiting: false, waitingAction: null };
let leavingPage = false;
const listeners = new Set<() => void>();

function update(patch: Partial<UnsavedChanges>) {
  changes = { ...changes, ...patch };
  if (changes.forms.size > 0) {
    window.addEventListener("beforeunload", questionUnload);
  } else {
    window.removeEventListener("beforeunload", questionUnload);
  }
  for (const listener of listeners) {
    listener();
  }
}

function questionUnload(event: BeforeUnloadEvent) {
  if (!leavingPage) {
    event.preventDefault();
  }
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getUnsavedChanges() {
  return changes;
}

export function holdForm(id: string, form: UnsavedForm) {
  update({ forms: new Map(changes.forms).set(id, form) });
}

export function dropForm(id: string) {
  if (changes.forms.has(id)) {
    update({ forms: new Map([...changes.forms].filter(([held]) => held !== id)) });
  }
}

/** For `useBlocker`: holds a navigation that would lose something unsaved. */
export function holdLeave(leave: Leave) {
  const leaveWaiting = [...changes.forms.values()].some((form) => !form.staysOpen(leave));
  if (leaveWaiting !== changes.leaveWaiting) {
    update({ leaveWaiting });
  }
  return leaveWaiting;
}

/** Runs `action`, once the owner agreed to lose whatever is unsaved. */
export function askBeforeLosingChanges(action: () => void) {
  if (changes.forms.size === 0) {
    action();
  } else {
    update({ waitingAction: action });
  }
}

export function stopWaiting() {
  update({ leaveWaiting: false, waitingAction: null });
}

/**
 * A full page load that skips the browser's own question, for when the session
 * is over: nothing can be saved any more, and staying would strand the owner.
 */
export function leavePageWithoutAsking(url: string) {
  leavingPage = true;
  window.location.assign(url);
}

import { useEffect, useId, useRef, useSyncExternalStore } from "react";

import {
  dropForm,
  getUnsavedChanges,
  holdForm,
  subscribe,
  type UnsavedForm,
} from "@/lib/unsaved-changes";

const onSamePage: UnsavedForm["staysOpen"] = ({ currentLocation, nextLocation }) =>
  nextLocation.pathname === currentLocation.pathname;

/**
 * Makes leaving ask first while `dirty`, through the one
 * `UnsavedChangesDialog` in the app layout. `staysOpen` must keep its identity
 * between renders; it defaults to any navigation within the same page.
 */
export function useUnsavedChanges({
  dirty,
  saving = false,
  staysOpen = onSamePage,
}: {
  dirty: boolean;
} & Partial<UnsavedForm>) {
  const id = useId();
  const held = dirty || saving;
  const settled = useRef(false);

  useEffect(() => {
    if (!held) {
      settled.current = false;
    }
    if (held && !settled.current) {
      holdForm(id, { saving, staysOpen });
    } else {
      dropForm(id);
    }
  }, [held, id, saving, staysOpen]);
  useEffect(() => () => dropForm(id), [id]);

  return {
    /**
     * For a form that closes itself, after a save or an explicit Cancel: runs
     * `close` without asking. A leave that was waiting for the save goes ahead
     * in its place.
     */
    closeForm: (close: () => void) => {
      settled.current = true;
      dropForm(id);
      if (!getUnsavedChanges().leaveWaiting) {
        close();
      }
    },
    leaveWaiting: useSyncExternalStore(subscribe, isLeaveWaiting, isLeaveWaiting),
  };
}

function isLeaveWaiting() {
  return getUnsavedChanges().leaveWaiting;
}

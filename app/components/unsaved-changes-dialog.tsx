import { useEffect, useRef, useSyncExternalStore } from "react";
import { useBlocker } from "react-router";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { getUnsavedChanges, holdLeave, stopWaiting, subscribe } from "@/lib/unsaved-changes";

const FIELDS = "input, textarea, select, [role=switch], [role=radio]";

/**
 * Asks before a navigation, or a sign-out, throws away what `useUnsavedChanges`
 * reports. Mounted once, in the app layout: the router allows one blocker at a
 * time.
 */
export function UnsavedChangesDialog() {
  const { forms, leaveWaiting, waitingAction } = useSyncExternalStore(
    subscribe,
    getUnsavedChanges,
    getUnsavedChanges,
  );
  const blocker = useBlocker(holdLeave);
  const leaveHeld = leaveWaiting && blocker.state === "blocked";
  const waiting = leaveHeld || waitingAction !== null;
  const saving = [...forms.values()].some((form) => form.saving);

  // Leaving is started from a link, a button or the backdrop, all of which
  // take the focus with them, so the field to go back to is remembered here.
  const lastField = useRef<HTMLElement | null>(null);
  const keptEditing = useRef(false);
  useEffect(() => {
    const remember = ({ target }: FocusEvent) => {
      if (target instanceof HTMLElement && target.matches(FIELDS)) {
        lastField.current = target;
      }
    };
    document.addEventListener("focusin", remember);
    return () => document.removeEventListener("focusin", remember);
  }, []);
  useEffect(() => stopWaiting, []);

  const goAhead = () => {
    keptEditing.current = false;
    stopWaiting();
    if (waitingAction) {
      waitingAction();
    } else {
      blocker.proceed?.();
    }
  };
  const keepEditing = () => {
    keptEditing.current = true;
    stopWaiting();
    blocker.reset?.();
  };

  const nothingToLose = waiting && forms.size === 0;
  useEffect(() => {
    if (nothingToLose) {
      goAhead();
    }
  });

  return (
    <ConfirmDialog
      open={waiting && !saving && !nothingToLose}
      onOpenChange={(open) => {
        if (!open) {
          keepEditing();
        }
      }}
      onCloseAutoFocus={(event) => {
        if (keptEditing.current && lastField.current?.isConnected) {
          event.preventDefault();
          lastField.current.focus();
        }
      }}
      title="Discard unsaved changes?"
      description="Your changes aren’t saved. Leaving loses them."
      cancelLabel="Keep editing"
      confirmLabel="Discard changes"
      pendingLabel="Discarding…"
      pending={false}
      onConfirm={goAhead}
    />
  );
}

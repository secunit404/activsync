import { Loader2Icon } from "lucide-react";

/**
 * Says that the server is out of reach, for as long as it is. Sits at the
 * top, above any open dialog, because the bottom holds the phone's tab bar
 * and every sheet's buttons, and lets clicks through to what it covers. The
 * live region stays mounted so its text is announced when it appears.
 */
export function ConnectionNotice({ reconnecting }: { reconnecting: boolean }) {
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+4px)] z-[60] grid place-items-center px-4"
    >
      {reconnecting ? (
        <p className="flex h-7 items-center gap-2 rounded-full border border-border bg-popover px-3 text-xs font-semibold text-popover-foreground shadow-[0_10px_30px_rgb(0_0_0/45%)] md:h-8 md:px-3.5 md:text-[13px]">
          <Loader2Icon
            aria-hidden="true"
            className="size-3.5 animate-spin text-warning motion-reduce:animate-none"
          />
          Connection lost. Reconnecting…
        </p>
      ) : null}
    </div>
  );
}

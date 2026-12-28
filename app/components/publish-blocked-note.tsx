import { Link } from "react-router";

import type { HevyPublishBlock } from "@/lib/activity-status";
import { cn } from "@/lib/utils";

type WayOut = { link?: { to: string; label: string }; text: string };

const RECONNECT_STRAVA: WayOut = {
  link: { to: "/settings#connections", label: "Reconnect Strava" },
  text: "to publish.",
};

const HEVY_WAYS_OUT: Record<HevyPublishBlock, WayOut> = {
  decision: { link: { to: "/hevy", label: "Review the Hevy match" }, text: "to publish." },
  mapping: { link: { to: "/hevy", label: "Map the exercises" }, text: "to publish." },
  problem: { link: { to: "/hevy", label: "Fix the Hevy sync" }, text: "to publish." },
  syncing: { text: "You can publish once the sync finishes." },
};

/**
 * Says why Publish is disabled, while Strava is disconnected or a Hevy workout
 * comes first, in the open: a `title` never shows on touch, and an owner
 * checking in from a phone needs the way out next to the button. Publish
 * points at this line with `aria-describedby`.
 */
export function PublishBlockedNote({
  id,
  hevyBlock,
  className,
}: {
  id: string;
  /** The Hevy reason; without one, Strava is disconnected. */
  hevyBlock?: HevyPublishBlock;
  className?: string;
}) {
  const { link, text } = hevyBlock ? HEVY_WAYS_OUT[hevyBlock] : RECONNECT_STRAVA;
  return (
    <p id={id} className={cn("text-[13px] leading-snug text-muted-foreground", className)}>
      {link ? (
        <>
          <Link
            to={link.to}
            className="rounded-sm font-semibold text-foreground underline underline-offset-3 outline-none hover:text-primary focus-visible:ring-3 focus-visible:ring-ring"
          >
            {link.label}
          </Link>{" "}
        </>
      ) : null}
      {text}
    </p>
  );
}

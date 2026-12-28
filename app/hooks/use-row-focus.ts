import { useEffect, useLayoutEffect, useRef } from "react";

import { activityReturnTarget } from "@/lib/activity-focus";

/**
 * Keeps keyboard focus in the list when the focused row leaves it. Publishing
 * from the detail view puts focus back on the row, and a few seconds later the
 * published row drops out of the current filter; without this, focus falls to
 * `<body>`. `order` is the list as rendered, and must keep its identity while
 * the rows stay the same.
 */
export function useRowFocus(order: readonly number[]) {
  const focusedId = useRef<number | null>(null);
  const previousOrder = useRef(order);

  useEffect(() => {
    const handleFocusIn = (event: FocusEvent) => {
      const link =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("[data-activity-link]")
          : null;
      focusedId.current = link ? Number(link.dataset.activityLink) : null;
    };
    // Clicking elsewhere drops focus on purpose; nothing should bring it back.
    const handlePointerDown = () => {
      focusedId.current = null;
    };
    document.addEventListener("focusin", handleFocusIn);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("focusin", handleFocusIn);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, []);

  useLayoutEffect(() => {
    const before = previousOrder.current;
    previousOrder.current = order;
    const id = focusedId.current;
    if (id !== null && !order.includes(id) && document.activeElement === document.body) {
      activityReturnTarget(id, before)?.focus({ preventScroll: true });
    }
  }, [order]);
}

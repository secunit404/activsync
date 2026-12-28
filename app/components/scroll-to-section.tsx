import { useLayoutEffect } from "react";
import { useLocation, useNavigationType } from "react-router";

/**
 * Opens a followed link such as `/settings#autosync` at its section.
 *
 * `ScrollRestoration` looks for a saved position before it looks at the hash,
 * and root.tsx keys those positions by path, so a page seen before would open
 * where it was left. It also gives up on a section that is not on the page
 * yet. Render this after it, so that this scroll is the last one. Back and
 * forward are `POP` and keep the restored position.
 */
export function ScrollToSection() {
  const { hash, key } = useLocation();
  const navigationType = useNavigationType();

  useLayoutEffect(() => {
    const id = hash.slice(1);
    if (!id || navigationType === "POP") return;

    const scrollToSection = () => {
      const section = document.getElementById(id);
      section?.scrollIntoView();
      return section !== null;
    };
    if (scrollToSection()) return;

    const observer = new MutationObserver(() => {
      if (scrollToSection()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [hash, key, navigationType]);

  return null;
}

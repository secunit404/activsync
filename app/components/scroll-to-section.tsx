import { useLayoutEffect } from "react";
import { useLocation, useNavigationType } from "react-router";

/**
 * Opens a followed link such as `/settings#autosync` at its section.
 *
 * `ScrollRestoration` looks for a saved position before it looks at the hash,
 * and root.tsx keys those positions by path, so a page seen before would open
 * where it was left. Render this after it, so that this scroll is the last
 * one. Back and forward are `POP` and keep the restored position.
 *
 * The section may not be on the page yet, or move when something above it
 * loads: Safari before 27 has no scroll anchoring to hold it in place. So this
 * follows the section as the page grows, until the page is scrolled, touched
 * or typed on.
 */
export function ScrollToSection() {
  const { hash, key } = useLocation();
  const navigationType = useNavigationType();

  useLayoutEffect(() => {
    const id = hash.slice(1);
    if (!id || navigationType === "POP") return;

    let sectionY: number | null = null;
    let leftAt = window.scrollY;
    const follow = () => {
      const section = document.getElementById(id);
      if (!section) return;
      const y = Math.round(section.getBoundingClientRect().top + window.scrollY);
      if (y === sectionY) return;
      sectionY = y;
      section.scrollIntoView();
      leftAt = window.scrollY;
    };
    follow();

    const observer = new ResizeObserver(() => {
      if (window.scrollY === leftAt) follow();
      else observer.disconnect();
    });
    observer.observe(document.body);
    const stop = () => observer.disconnect();
    window.addEventListener("pointerdown", stop);
    window.addEventListener("keydown", stop);
    return () => {
      stop();
      window.removeEventListener("pointerdown", stop);
      window.removeEventListener("keydown", stop);
    };
  }, [hash, key, navigationType]);

  return null;
}

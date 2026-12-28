import { PrefetchPageLinks } from "react-router";

/** One path per page and overlay under the app shell; the ids are placeholders. */
const PAGES = ["/0", "/hevy/mapping/0", "/hevy/mappings/mapping/0", "/settings"];

/**
 * Loads the code of every signed-in page up front, as `usePrefetchTabs` does
 * for their data. React Router answers a route file it cannot fetch by
 * reloading the whole page, so opening a tab for the first time while the
 * server is away would swap the app for the browser's own error page.
 */
export function PrefetchPages() {
  return PAGES.map((page) => <PrefetchPageLinks key={page} page={page} />);
}

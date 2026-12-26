/**
 * The whole chat UI lives in the (chat) layout; `MainView` picks "Space" or an item's page by the pathname, so the page
 * only claims `/space` and every path under it. It never reads `params`: with `cacheComponents` that would require a
 * `Suspense` boundary.
 */
export default function SpacePage() {
  return null;
}

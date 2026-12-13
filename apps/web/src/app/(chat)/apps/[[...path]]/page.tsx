/**
 * The whole chat UI lives in the (chat) layout; `MainView` picks "My apps" or an app's page by the pathname, so the
 * page only claims `/apps` and every path under it. It never reads `params`: with `cacheComponents` that would
 * require a `Suspense` boundary.
 */
export default function AppsPage() {
  return null;
}

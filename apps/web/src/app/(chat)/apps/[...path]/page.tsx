/**
 * The whole chat UI lives in the (chat) layout; `MainView` picks an app's page by the pathname, so the page only claims
 * the paths under `/apps`. It never reads `params`: with `cacheComponents` that would require a `Suspense` boundary.
 */
export default function AppPage() {
  return null;
}

/**
 * The whole chat UI lives in the (chat) layout; `MainView` picks the project list or a project's page by the
 * pathname, so the page only claims `/projects` and every path under it. It never reads `params`:
 * with `cacheComponents` that would require a `Suspense` boundary.
 */
export default function ProjectsPage() {
  return null;
}

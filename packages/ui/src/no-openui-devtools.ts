/**
 * Stands in for `@openuidev/devtools` in the builds of both clients: in development `@openuidev/react-lang` mounts that
 * widget, which downloads and runs its code from a public CDN. The app runs no code from outside its dependencies, so
 * the widget renders nothing.
 */
export function OpenUIDevtools(): null {
  return null;
}

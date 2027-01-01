/** Pages that work without signing in. */
export function isPublicPath(pathname: string): boolean {
  return pathname === "/login" || /^\/setup\/[^/]+$/.test(pathname);
}

/** A page to return to after signing in: only ever an address inside this app. */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/")) return "/";
  const base = "http://beanstalk.invalid";
  if (!URL.canParse(next, base)) return "/";
  const url = new URL(next, base);
  if (url.origin !== base || url.pathname.startsWith("//") || isPublicPath(url.pathname)) return "/";
  return url.pathname + url.search;
}

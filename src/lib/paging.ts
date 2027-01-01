/** Which slice of a list to show. An out-of-range page gives the nearest real one. */
export function pageWindow(total: number, wanted: number, size: number) {
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Math.max(1, Math.trunc(wanted) || 1), pages);
  return { page, pages, total, size, skip: (page - 1) * size };
}
export type PageWindow = ReturnType<typeof pageWindow>;

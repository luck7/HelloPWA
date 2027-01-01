/** One page of a paginated list plus the bookkeeping the pager UI needs. */
export interface PagedResult<T> {
  items: T[];
  /** 1-based current page, clamped into [1, totalPages]. */
  page: number;
  /** Sanitized page size actually used (>= 1). */
  pageSize: number;
  totalItems: number;
  /** At least 1, even for an empty list. */
  totalPages: number;
  /** 0-based index of the first shown item (0 when empty). */
  startIndex: number;
  /** 0-based index one past the last shown item. */
  endIndex: number;
}

function sanitizePageSize(pageSize: number): number {
  if (!Number.isFinite(pageSize) || pageSize < 1) {
    return 1;
  }
  return Math.floor(pageSize);
}

/**
 * Slice one page out of `items`. Out-of-range pages clamp to the last
 * available page, so deleting the last row of the last page lands the
 * user on the previous page instead of an empty void.
 */
export function paginate<T>(items: readonly T[], page: number, pageSize: number): PagedResult<T> {
  const size = sanitizePageSize(pageSize);
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / size));
  const requested = Number.isFinite(page) ? Math.floor(page) : 1;
  const current = Math.min(Math.max(requested, 1), totalPages);
  const startIndex = totalItems === 0 ? 0 : (current - 1) * size;
  const endIndex = Math.min(startIndex + size, totalItems);
  return {
    items: items.slice(startIndex, endIndex),
    page: current,
    pageSize: size,
    totalItems,
    totalPages,
    startIndex,
    endIndex,
  };
}

/** A page-number button, or the gap marker between distant pages. */
export type PageNumberItem = number | "ellipsis";

/**
 * Compact page-number list for the pager: every page when there are few,
 * otherwise first/last plus the current page’s neighbourhood with
 * ellipses filling the gaps (e.g. [1, "ellipsis", 9, 10, 11, "ellipsis", 20]).
 */
export function pageNumbers(page: number, totalPages: number): PageNumberItem[] {
  const total = Math.max(1, Math.floor(totalPages) || 1);
  const current = Math.min(Math.max(1, Math.floor(page) || 1), total);
  if (total <= 7) {
    return Array.from({ length: total }, (_, index) => index + 1);
  }
  const wanted = new Set([1, total, current - 1, current, current + 1]);
  const pages = [...wanted].filter((value) => value >= 1 && value <= total).sort((a, b) => a - b);
  const result: PageNumberItem[] = [];
  for (const value of pages) {
    const previous = result[result.length - 1];
    if (typeof previous === "number" && value - previous > 1) {
      result.push("ellipsis");
    }
    result.push(value);
  }
  return result;
}

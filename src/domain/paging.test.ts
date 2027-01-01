import { describe, expect, it } from "vitest";
import { pageNumbers, paginate } from "./paging";

const items = Array.from({ length: 55 }, (_, index) => index + 1);

describe("paginate", () => {
  it("slices the requested page and reports totals", () => {
    const page = paginate(items, 2, 20);
    expect(page.items).toHaveLength(20);
    expect(page.items[0]).toBe(21);
    expect(page.page).toBe(2);
    expect(page.pageSize).toBe(20);
    expect(page.totalItems).toBe(55);
    expect(page.totalPages).toBe(3);
    expect(page.startIndex).toBe(20);
    expect(page.endIndex).toBe(40);
  });

  it("returns a partial last page", () => {
    const page = paginate(items, 3, 20);
    expect(page.items).toEqual([41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55]);
    expect(page.endIndex).toBe(55);
  });

  it("clamps pages beyond the end back to the last page", () => {
    const page = paginate(items, 99, 20);
    expect(page.page).toBe(3);
    expect(page.items[0]).toBe(41);
  });

  it("clamps pages below 1 up to the first page", () => {
    expect(paginate(items, 0, 20).page).toBe(1);
    expect(paginate(items, -3, 20).page).toBe(1);
  });

  it("handles an empty list as a single empty page", () => {
    const page = paginate([], 4, 20);
    expect(page.items).toEqual([]);
    expect(page.page).toBe(1);
    expect(page.totalPages).toBe(1);
    expect(page.totalItems).toBe(0);
    expect(page.startIndex).toBe(0);
    expect(page.endIndex).toBe(0);
  });

  it("sanitizes invalid page sizes", () => {
    expect(paginate(items, 1, 0).pageSize).toBe(1);
    expect(paginate(items, 2, Number.NaN).pageSize).toBe(1);
    expect(paginate(items, 1, 10.9).pageSize).toBe(10);
  });
});

describe("pageNumbers", () => {
  it("lists every page when there are few", () => {
    expect(pageNumbers(1, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(pageNumbers(7, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("compacts a middle page with ellipses on both sides", () => {
    expect(pageNumbers(10, 20)).toEqual([1, "ellipsis", 9, 10, 11, "ellipsis", 20]);
  });

  it("compacts near the start and end", () => {
    expect(pageNumbers(1, 20)).toEqual([1, 2, "ellipsis", 20]);
    expect(pageNumbers(2, 20)).toEqual([1, 2, 3, "ellipsis", 20]);
    expect(pageNumbers(19, 20)).toEqual([1, "ellipsis", 18, 19, 20]);
    expect(pageNumbers(20, 20)).toEqual([1, "ellipsis", 19, 20]);
  });
});

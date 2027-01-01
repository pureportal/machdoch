// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMediaSemanticSearch } from "./use-media-semantic-search";

const api = vi.hoisted(() => ({ search: vi.fn() }));
vi.mock("./media-runtime", () => ({ searchMediaAssets: api.search }));

beforeEach(() => {
  vi.useFakeTimers();
  api.search.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("semantic media search", () => {
  it("reports searching while the first request and indexing run", async () => {
    let answer: (value: unknown) => void = () => {};
    api.search
      .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      .mockResolvedValueOnce({ assetIds: ["cat"], pending: 1 })
      .mockResolvedValueOnce({ assetIds: ["cat", "dog"], pending: 0 });
    const { result } = renderHook(() => useMediaSemanticSearch("animals"));

    expect(result.current).toEqual({ assetIds: [], searching: false });
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(result.current).toEqual({ assetIds: [], searching: true });
    await act(async () => answer({ assetIds: [], pending: 3 }));
    expect(result.current).toEqual({ assetIds: [], searching: true });
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(result.current).toEqual({ assetIds: ["cat"], searching: true });
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(result.current).toEqual({
      assetIds: ["cat", "dog"],
      searching: false,
    });
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(api.search).toHaveBeenCalledTimes(3);
  });

  it("stops searching when the request fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    api.search.mockRejectedValue(new Error("model missing"));
    const { result } = renderHook(() => useMediaSemanticSearch("animals"));
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(result.current).toEqual({ assetIds: [], searching: false });
  });

  it("keeps the matches it already found when indexing updates fail", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    api.search
      .mockResolvedValueOnce({ assetIds: ["cat"], pending: 1 })
      .mockRejectedValueOnce(new Error("Offline"));
    const { result } = renderHook(() => useMediaSemanticSearch("animals"));
    await act(() => vi.advanceTimersByTimeAsync(400));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(result.current).toEqual({ assetIds: ["cat"], searching: false });
  });

  it("stops polling when the query changes", async () => {
    api.search.mockResolvedValue({ assetIds: [], pending: 5 });
    const { result, rerender } = renderHook(
      ({ query }) => useMediaSemanticSearch(query),
      { initialProps: { query: "first" } },
    );
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(api.search).toHaveBeenLastCalledWith("first", 48);
    rerender({ query: "" });
    expect(result.current).toEqual({ assetIds: [], searching: false });
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(api.search).toHaveBeenCalledTimes(1);
  });
});

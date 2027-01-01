import { useEffect, useState } from "react";
import { searchMediaAssets } from "./media-runtime";

const SEARCH_DELAY_MS = 350;
const INDEXING_POLL_MS = 2000;
const SEARCH_LIMIT = 48;
const NO_MATCHES: readonly string[] = [];

export interface MediaSemanticSearch {
  assetIds: readonly string[];
  searching: boolean;
}

export const useMediaSemanticSearch = (query: string): MediaSemanticSearch => {
  const trimmed = query.trim();
  const [requested, setRequested] = useState("");
  const [result, setResult] = useState({
    query: "",
    assetIds: NO_MATCHES,
    pending: 0,
  });
  useEffect(() => {
    if (!trimmed) return;
    let active = true;
    let timer: number;
    const search = () => {
      setRequested(trimmed);
      searchMediaAssets(trimmed, SEARCH_LIMIT).then(
        ({ assetIds, pending }) => {
          if (!active) return;
          setResult({ query: trimmed, assetIds, pending });
          if (pending > 0) timer = window.setTimeout(search, INDEXING_POLL_MS);
        },
        (error: unknown) => {
          console.error("Semantic media search failed", error);
          if (active)
            setResult((current) => ({
              query: trimmed,
              assetIds:
                current.query === trimmed ? current.assetIds : NO_MATCHES,
              pending: 0,
            }));
        },
      );
    };
    timer = window.setTimeout(search, SEARCH_DELAY_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [trimmed]);
  if (!trimmed) return { assetIds: NO_MATCHES, searching: false };
  return result.query === trimmed
    ? { assetIds: result.assetIds, searching: result.pending > 0 }
    : { assetIds: NO_MATCHES, searching: requested === trimmed };
};

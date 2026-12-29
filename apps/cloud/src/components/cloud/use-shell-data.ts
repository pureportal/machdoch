"use client";

import { useEffect, useState } from "react";
import type { CloudFavorite } from "@/lib/cloud-favorite-contract";
import { allPages, api, call } from "@/api/client";
import {
  favoritesChangedEvent,
  inboxChangedEvent,
  triageChangedEvent,
} from "./events";

const unreadPollMs = 30_000;

export function useUnreadCount(initial: number): number {
  const [unread, setUnread] = useState(initial);
  useEffect(() => {
    const refresh = () => {
      if (document.hidden) return;
      void call(api.GET("/notifications/unread-count"))
        .then((result) => setUnread(result.unread))
        .catch(() => undefined);
    };
    const timer = setInterval(refresh, unreadPollMs);
    window.addEventListener("focus", refresh);
    window.addEventListener(inboxChangedEvent, refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener(inboxChangedEvent, refresh);
    };
  }, []);
  return unread;
}

export function useFavorites(initial: CloudFavorite[]): CloudFavorite[] {
  const [favorites, setFavorites] = useState(initial);
  useEffect(() => setFavorites(initial), [initial]);
  useEffect(() => {
    const refresh = () =>
      void allPages((cursor) =>
        call(api.GET("/favorites", { params: { query: { cursor } } })),
      )
        .then(setFavorites)
        .catch(() => undefined);
    window.addEventListener(favoritesChangedEvent, refresh);
    return () => window.removeEventListener(favoritesChangedEvent, refresh);
  }, []);
  return favorites;
}

export function useTriageCounts(
  initial: Record<string, number>,
): Record<string, number> {
  const [counts, setCounts] = useState(initial);
  useEffect(() => setCounts(initial), [initial]);
  useEffect(() => {
    const refresh = () =>
      void call(api.GET("/triage-counts"))
        .then((result) =>
          setCounts(
            Object.fromEntries(
              result.teams.map((entry) => [entry.teamId, entry.count]),
            ),
          ),
        )
        .catch(() => undefined);
    window.addEventListener(triageChangedEvent, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener(triageChangedEvent, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  return counts;
}

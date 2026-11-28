import { useCallback, useEffect, useState } from "react";
import { Platform } from "react-native";

/**
 * Tiny key/value store for small user preferences.
 * - Web: localStorage (persists across visits).
 * - Native: in-memory for the app session (no extra native dependency needed).
 * All access is wrapped so private-mode / blocked storage never crashes the app.
 */
const memoryStore = new Map<string, string>();

function readRaw(key: string): string | null {
  if (Platform.OS === "web") {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return memoryStore.get(key) ?? null;
    }
  }
  return memoryStore.get(key) ?? null;
}

function writeRaw(key: string, value: string) {
  memoryStore.set(key, value);
  if (Platform.OS === "web") {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Storage unavailable (private mode / quota) — memory copy still works.
    }
  }
}

export function loadJson<T>(key: string, fallback: T): T {
  const raw = readRaw(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveJson(key: string, value: unknown) {
  writeRaw(key, JSON.stringify(value));
}

const FAVORITES_KEY = "buzz.favoriteBuses";

/** Favorite bus ids, persisted per device. */
export function useFavoriteBuses() {
  const [favorites, setFavorites] = useState<string[]>([]);

  useEffect(() => {
    setFavorites(loadJson<string[]>(FAVORITES_KEY, []));
  }, []);

  const toggleFavorite = useCallback((busId: string) => {
    setFavorites((current) => {
      const next = current.includes(busId)
        ? current.filter((id) => id !== busId)
        : [...current, busId];
      saveJson(FAVORITES_KEY, next);
      return next;
    });
  }, []);

  return { favorites, toggleFavorite };
}

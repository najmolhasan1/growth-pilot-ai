'use client';

import { getUserStorageKey } from './user-storage';
import { fetchSystemConfig } from './admin-config';

export type WorkspaceResourceKey =
  | 'articles'
  | 'trends'
  | 'keyword_reports'
  | 'trend_bookmarks'
  | 'brand_profile'
  | 'marketing_assets'
  | 'content_schedule'
  | 'website_audits'
  | 'wordpress_config';

interface CacheEntry<T = unknown> {
  data: T;
  updatedAt: number;
}

const DEFAULT_TTL_MS = 45_000;
const TRENDS_TTL_MS = 10 * 60_000;

const memoryCache = new Map<string, CacheEntry>();
const inFlightMap = new Map<string, Promise<unknown>>();
const lastWarmupByUser = new Map<string, number>();

function makeKey(userId: string | null | undefined, resource: WorkspaceResourceKey): string {
  return `${userId || 'guest'}:${resource}`;
}

/**
 * Synchronously reads the active authenticated userId cached in localStorage (0ms).
 */
export function getSyncActiveUserId(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('gp_active_workspace_user_id');
}

/**
 * Clears all in-memory SWR caches and inflight promises (called on sign-out or user switch).
 */
export function clearWorkspaceMemoryCache(): void {
  memoryCache.clear();
  inFlightMap.clear();
  lastWarmupByUser.clear();
}

/**
 * Synchronously checks in-memory cache first, then user-scoped localStorage (0ms).
 */
export function getCachedResource<T>(
  userId: string | null | undefined,
  resource: WorkspaceResourceKey,
  localBaseKey?: string,
  ttlMs = DEFAULT_TTL_MS
): { data: T | null; isFresh: boolean } {
  const key = makeKey(userId, resource);
  const mem = memoryCache.get(key);
  if (mem) {
    return {
      data: mem.data as T,
      isFresh: Date.now() - mem.updatedAt < ttlMs,
    };
  }

  if (typeof window !== 'undefined' && localBaseKey) {
    try {
      const raw = localStorage.getItem(getUserStorageKey(localBaseKey, userId));
      if (raw) {
        const parsed = JSON.parse(raw) as T;
        memoryCache.set(key, { data: parsed, updatedAt: 0 });
        return { data: parsed, isFresh: false };
      }
    } catch {
      // ignore corrupted cache
    }
  }

  return { data: null, isFresh: false };
}

/**
 * Saves data to both in-memory cache and optionally user-scoped localStorage.
 * Prevents wiping existing non-empty local data when background prefetch returns an empty array.
 */
export function setCachedResource<T>(
  userId: string | null | undefined,
  resource: WorkspaceResourceKey,
  data: T,
  localBaseKey?: string,
  options?: { preserveNonEmptyLocal?: boolean }
): void {
  const key = makeKey(userId, resource);
  const isEmptyArray = Array.isArray(data) && data.length === 0;

  if (options?.preserveNonEmptyLocal && isEmptyArray && typeof window !== 'undefined' && localBaseKey) {
    try {
      const existingRaw = localStorage.getItem(getUserStorageKey(localBaseKey, userId));
      if (existingRaw) {
        const existingParsed = JSON.parse(existingRaw);
        if (Array.isArray(existingParsed) && existingParsed.length > 0) {
          // Do not overwrite existing local items with an empty background prefetch response
          return;
        }
      }
    } catch {
      // ignore
    }
  }

  memoryCache.set(key, {
    data,
    // Never mark an empty array prefetch as fresh so explicit page visits still verify DB/local drafts
    updatedAt: options?.preserveNonEmptyLocal && isEmptyArray ? 0 : Date.now(),
  });

  if (typeof window !== 'undefined' && localBaseKey) {
    try {
      localStorage.setItem(getUserStorageKey(localBaseKey, userId), JSON.stringify(data));
    } catch {
      // ignore quota errors
    }
  }
}

/**
 * Deduplicates concurrent requests for the same user+resource and populates cache.
 */
export async function fetchWithWorkspaceCache<T>(options: {
  userId: string | null | undefined;
  resource: WorkspaceResourceKey;
  fetcher: () => Promise<T>;
  localBaseKey?: string;
  preserveNonEmptyLocal?: boolean;
}): Promise<T> {
  const key = makeKey(options.userId, options.resource);
  const existing = inFlightMap.get(key);
  if (existing) {
    return existing as Promise<T>;
  }

  const promise = options
    .fetcher()
    .then((result) => {
      setCachedResource(options.userId, options.resource, result, options.localBaseKey, {
        preserveNonEmptyLocal: options.preserveNonEmptyLocal,
      });
      return result;
    })
    .finally(() => {
      inFlightMap.delete(key);
    });

  inFlightMap.set(key, promise);
  return promise;
}

/**
 * Pre-warms all primary workspace datasets in parallel in the background right after login
 * or dashboard mount so clicking between tabs renders cached data in 0ms.
 */
export function prefetchUserWorkspace(userId: string | null, accessToken: string | null): void {
  if (typeof window === 'undefined' || !userId || !accessToken) return;

  const last = lastWarmupByUser.get(userId) || 0;
  if (Date.now() - last < DEFAULT_TTL_MS) return;
  lastWarmupByUser.set(userId, Date.now());

  const headers = { Authorization: `Bearer ${accessToken}` };

  // Warm summary articles without wiping pending local drafts
  if (!getCachedResource(userId, 'articles', undefined, DEFAULT_TTL_MS).isFresh) {
    void fetchWithWorkspaceCache({
      userId,
      resource: 'articles',
      localBaseKey: 'generated_articles',
      preserveNonEmptyLocal: true,
      fetcher: async () => {
        const res = await fetch('/api/articles?summary=1', { headers });
        const json = await res.json();
        if (!res.ok || !json.success || !Array.isArray(json.articles)) {
          throw new Error('Prefetch articles skipped');
        }
        return json.articles;
      },
    }).catch(() => {});
  }

  // Warm trends stream
  if (!getCachedResource(userId, 'trends', undefined, TRENDS_TTL_MS).isFresh) {
    void fetchWithWorkspaceCache({
      userId,
      resource: 'trends',
      fetcher: async () => {
        const res = await fetch('/api/trends');
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error('Prefetch trends skipped');
        }
        try {
          localStorage.setItem(getUserStorageKey('hero_trends', userId), JSON.stringify(json.trends || []));
          localStorage.setItem(getUserStorageKey('hero_recommendations', userId), JSON.stringify(json.recommendations || []));
          localStorage.setItem(getUserStorageKey('hero_trends_generated_at', userId), json.generatedAt || '');
          localStorage.setItem(getUserStorageKey('hero_trends_methodology', userId), json.methodology || '');
        } catch {}
        return {
          trends: json.trends || [],
          recommendations: json.recommendations || [],
          generatedAt: json.generatedAt || '',
          methodology: json.methodology || '',
        };
      },
    }).catch(() => {});
  }

  // Warm keyword reports, trend bookmarks, brand profile, marketing assets, calendar schedule
  void Promise.allSettled([
    fetchWithWorkspaceCache({
      userId,
      resource: 'keyword_reports',
      localBaseKey: 'hero_keyword_reports',
      preserveNonEmptyLocal: true,
      fetcher: async () => {
        const res = await fetch('/api/keyword-reports', { headers });
        const json = await res.json();
        if (!res.ok || !json.success || !Array.isArray(json.reports)) throw new Error('skip');
        return json.reports;
      },
    }),
    fetchWithWorkspaceCache({
      userId,
      resource: 'trend_bookmarks',
      localBaseKey: 'hero_bookmarks',
      preserveNonEmptyLocal: true,
      fetcher: async () => {
        const res = await fetch('/api/trend-bookmarks', { headers });
        const json = await res.json();
        if (!res.ok || !json.success || !Array.isArray(json.bookmarks)) throw new Error('skip');
        return json.bookmarks;
      },
    }),
    fetchWithWorkspaceCache({
      userId,
      resource: 'brand_profile',
      localBaseKey: 'marketing_brand_profile',
      fetcher: async () => {
        const res = await fetch('/api/brand-profile', { headers });
        const json = await res.json();
        if (!res.ok || !json.success || !json.profile) throw new Error('skip');
        return json.profile;
      },
    }),
    fetchWithWorkspaceCache({
      userId,
      resource: 'marketing_assets',
      localBaseKey: 'marketing_saved_assets',
      preserveNonEmptyLocal: true,
      fetcher: async () => {
        const res = await fetch('/api/marketing-assets', { headers });
        const json = await res.json();
        if (!res.ok || !json.success || !Array.isArray(json.assets)) throw new Error('skip');
        return json.assets;
      },
    }),
    fetchWithWorkspaceCache({
      userId,
      resource: 'content_schedule',
      localBaseKey: 'content_schedule',
      preserveNonEmptyLocal: true,
      fetcher: async () => {
        const res = await fetch('/api/workspace?key=content_schedule', { headers });
        const json = await res.json();
        if (!res.ok || !json.success || !Array.isArray(json.data)) throw new Error('skip');
        return json.data;
      },
    }),
    fetchWithWorkspaceCache({
      userId,
      resource: 'wordpress_config',
      fetcher: async () => {
        const res = await fetch('/api/workspace?key=wordpress_config', { headers });
        const json = await res.json();
        if (!res.ok || !json.success || !json.data) throw new Error('skip');
        const cfg = json.data as { url?: string; username?: string; appPassword?: string };
        if (cfg.url && cfg.username && cfg.appPassword) {
          sessionStorage.setItem(getUserStorageKey('wp_url', userId), cfg.url);
          sessionStorage.setItem(getUserStorageKey('wp_user', userId), cfg.username);
          sessionStorage.setItem(getUserStorageKey('wp_pass', userId), cfg.appPassword);
          localStorage.setItem(
            getUserStorageKey('growthpilot_wp_credentials', userId),
            JSON.stringify({ url: cfg.url, username: cfg.username, password: cfg.appPassword })
          );
        }
        return cfg;
      },
    }),
    fetchSystemConfig(),
  ]);
}

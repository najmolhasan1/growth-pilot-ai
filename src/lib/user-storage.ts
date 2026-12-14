/**
 * Client-side per-user storage and workspace cloud sync helpers.
 * Guarantees strict isolation between different authenticated users in the same browser.
 */

import { getSupabaseBrowserClient, isSupabaseConfigured } from './supabase';

export interface ClientAuthContext {
  userId: string | null;
  accessToken: string | null;
  email: string | null;
  isAdmin: boolean;
}

const ACTIVE_USER_SESSION_KEY = 'gp_active_workspace_user_id';

const LEGACY_LOCAL_STORAGE_KEYS = [
  'generated_articles',
  'content_schedule',
  'hero_keyword_reports',
  'brand_profile',
  'saved_marketing_assets',
  'website_audit_history',
  'hero_bookmarks',
  'hero_trends',
  'hero_recommendations',
  'hero_trends_date',
  'hero_trends_generated_at',
  'hero_trends_methodology',
  'hero_trends_version',
  'marketing_brand_profile',
  'marketing_saved_assets',
  'gp_email_settings',
  'gp_sms_settings',
  'growthpilot_wp_credentials',
  'gp2_leads_data',
  'gp2_catalog_data',
  'gp2_campaigns_data',
  'gp2_events_data',
  'gp2_integrations_config',
  'transcribe_uploads',
  'gp_brand_brain_profile',
];

const LEGACY_SESSION_STORAGE_KEYS = [
  'wp_url',
  'wp_user',
  'wp_pass',
];

/** Returns a strictly user-scoped storage key so two accounts in the same browser never collide. */
export function getUserStorageKey(baseKey: string, userId?: string | null): string {
  if (!userId) {
    return `${baseKey}_guest`;
  }
  return `${baseKey}_${userId}`;
}

/** Tracks the active authenticated user in localStorage and clears legacy unscoped keys on switch/init. */
export function clearLegacyUserData(currentUserId?: string | null) {
  if (typeof window === 'undefined') return;

  for (const key of LEGACY_LOCAL_STORAGE_KEYS) {
    localStorage.removeItem(key);
  }
  for (const key of LEGACY_SESSION_STORAGE_KEYS) {
    sessionStorage.removeItem(key);
  }

  if (currentUserId) {
    const previousUserId = localStorage.getItem(ACTIVE_USER_SESSION_KEY);
    if (previousUserId && previousUserId !== currentUserId) {
      // Clear volatile sessionStorage keys when switching accounts
      const sessionKeysToRemove: string[] = [];
      for (let i = 0; i < sessionStorage.length; i++) {
        const key = sessionStorage.key(i);
        if (key && key.startsWith('wp_')) {
          sessionKeysToRemove.push(key);
        }
      }
      sessionKeysToRemove.forEach((k) => sessionStorage.removeItem(k));
    }
    localStorage.setItem(ACTIVE_USER_SESSION_KEY, currentUserId);
  }
}

/** Clears active workspace marker on explicit sign-out. */
export function clearActiveUserMarker() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(ACTIVE_USER_SESSION_KEY);
}

/** Reads current Supabase auth session once safely. */
export async function getClientAuthContext(): Promise<ClientAuthContext> {
  if (!isSupabaseConfigured()) {
    return { userId: null, accessToken: null, email: null, isAdmin: false };
  }
  try {
    const { data } = await getSupabaseBrowserClient().auth.getSession();
    const session = data?.session;
    const user = session?.user;
    if (!user) {
      return { userId: null, accessToken: null, email: null, isAdmin: false };
    }
    return {
      userId: user.id,
      accessToken: session.access_token || null,
      email: user.email || null,
      isAdmin: user.user_metadata?.role === 'admin',
    };
  } catch {
    return { userId: null, accessToken: null, email: null, isAdmin: false };
  }
}

/** Reads a JSON value safely from user-scoped localStorage. */
export function readUserLocalJson<T>(baseKey: string, userId: string | null | undefined, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(getUserStorageKey(baseKey, userId));
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Writes a JSON value safely to user-scoped localStorage. */
export function writeUserLocalJson<T>(baseKey: string, userId: string | null | undefined, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(getUserStorageKey(baseKey, userId), JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

/** Loads a user-scoped workspace blob from `/api/workspace`. */
export async function fetchWorkspaceData<T>(workspaceKey: string, accessToken: string | null): Promise<T | null> {
  if (!accessToken) return null;
  try {
    const res = await fetch(`/api/workspace?key=${encodeURIComponent(workspaceKey)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const payload = await res.json();
    if (payload?.success && payload.data !== undefined && payload.data !== null) {
      return payload.data as T;
    }
    return null;
  } catch {
    return null;
  }
}

/** Persists a user-scoped workspace blob to `/api/workspace`. */
export async function saveWorkspaceData<T>(workspaceKey: string, data: T, accessToken: string | null): Promise<boolean> {
  if (!accessToken) return false;
  try {
    const res = await fetch('/api/workspace', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ key: workspaceKey, data }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Helper to migrate legacy local articles once ONLY for admin accounts. */
export function migrateLegacyArticlesIfAdmin(userId: string, isAdmin: boolean) {
  if (typeof window === 'undefined' || !userId || !isAdmin) return;
  const legacyArticles = localStorage.getItem('generated_articles');
  const targetKey = getUserStorageKey('generated_articles', userId);
  if (legacyArticles && !localStorage.getItem(targetKey)) {
    localStorage.setItem(targetKey, legacyArticles);
  }
}

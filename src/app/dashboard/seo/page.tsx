'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  FileText,
  Globe,
  List,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  TrendingUp,
  Wand2,
  Zap,
} from 'lucide-react';
import { getSupabaseBrowserClient, isSupabaseConfigured } from '@/lib/supabase';
import {
  clearLegacyUserData,
  getClientAuthContext,
  getUserStorageKey,
  migrateLegacyArticlesIfAdmin,
} from '@/lib/user-storage';
import { showDashboardWarning } from '@/lib/dashboard-warning';
import {
  fetchWithWorkspaceCache,
  getCachedResource,
  getSyncActiveUserId,
  setCachedResource,
} from '@/lib/workspace-cache';

interface TrendSummary {
  title: string;
  proposedTitle?: string;
  targetKeyword?: string;
  opportunityType?: 'Trending' | 'Evergreen' | 'Hybrid';
  language: string;
  sourceCategory: string;
  topic?: string;
  score?: number;
  reason?: string;
}

interface StoredArticleSummary {
  id: string;
  title: string;
  keyword: string;
  date: string;
  createdAt?: string;
  wordCount?: number;
  status?: string;
}

// WORD_LIMIT dynamically loaded inside component state



function isThisMonth(article: StoredArticleSummary) {
  const date = new Date(article.createdAt || article.date);
  const now = new Date();
  return !Number.isNaN(date.getTime()) && date.getMonth() === now.getMonth() && date.getFullYear() === now.getFullYear();
}

export default function DashboardPage() {
  const router = useRouter();
  const [userName, setUserName] = useState('');
  const [activeUserId, setActiveUserId] = useState<string | null>(null);
  const [isPlus, setIsPlus] = useState(false);
  const [wordLimit, setWordLimit] = useState(5000);
  const [articles, setArticles] = useState<StoredArticleSummary[]>([]);
  const [trends, setTrends] = useState<TrendSummary[]>([]);
  const [recommendations, setRecommendations] = useState<TrendSummary[]>([]);
  const [loadingArticles, setLoadingArticles] = useState(true);
  const [loadingTrends, setLoadingTrends] = useState(true);

  useEffect(() => {
    let cancelled = false;

    if (typeof window !== 'undefined') {
      const stored = localStorage.getItem('trial_seo_word_limit');
      if (stored) setWordLimit(parseInt(stored, 10));

      // Instant 0ms synchronous cache hydration BEFORE any async call
      const syncUid = getSyncActiveUserId();
      const cachedArts = getCachedResource<StoredArticleSummary[]>(syncUid, 'articles', 'generated_articles');
      if (cachedArts.data && cachedArts.data.length > 0) {
        setArticles(cachedArts.data);
        setLoadingArticles(false);
      }

      const cachedTrendPack = getCachedResource<{ trends?: TrendSummary[]; recommendations?: TrendSummary[] }>(
        syncUid,
        'trends'
      );
      if (cachedTrendPack.data?.trends && cachedTrendPack.data.trends.length > 0) {
        setTrends(cachedTrendPack.data.trends);
        setRecommendations(cachedTrendPack.data.recommendations || []);
        setLoadingTrends(false);
      } else {
        const localT = localStorage.getItem(getUserStorageKey('hero_trends', syncUid));
        const localR = localStorage.getItem(getUserStorageKey('hero_recommendations', syncUid));
        if (localT) {
          try {
            const parsedT = JSON.parse(localT) as TrendSummary[];
            if (parsedT.length > 0) {
              setTrends(parsedT);
              if (localR) setRecommendations(JSON.parse(localR) as TrendSummary[]);
              setLoadingTrends(false);
            }
          } catch {}
        }
      }
    }

    async function initializeDashboard() {
      const auth = isSupabaseConfigured()
        ? await getClientAuthContext()
        : { userId: null, accessToken: null, email: null, isAdmin: false };

      let currentUserId: string | null = auth.userId;
      const token = auth.accessToken || undefined;

      if (isSupabaseConfigured()) {
        if (auth.userId) {
          setActiveUserId(auth.userId);
          clearLegacyUserData(auth.userId);
          migrateLegacyArticlesIfAdmin(auth.userId, auth.isAdmin);
          setUserName(auth.email?.split('@')[0] || 'User');
        }
        // Get full metadata (display name & plan) from cached session cleanly in parallel without blocking APIs
        void getSupabaseBrowserClient().auth.getSession().then(({ data }) => {
          const user = data?.session?.user;
          if (!cancelled && user) {
            currentUserId = user.id;
            setActiveUserId(user.id);
            const metaName = user.user_metadata?.name || user.user_metadata?.full_name;
            const emailName = user.email?.split('@')[0];
            setUserName(String(metaName || emailName || 'User'));
            setIsPlus(user.user_metadata?.plan === 'Plus');
          }
        });
      } else if (!cancelled) {
        setUserName('User');
      }

      const userStorageKey = getUserStorageKey('generated_articles', currentUserId);
      const localSaved =
        typeof window !== 'undefined'
          ? (JSON.parse(localStorage.getItem(userStorageKey) || '[]') as Array<
              StoredArticleSummary & { _localPending?: boolean; fullData?: unknown }
            >)
          : [];

      if (!cancelled && localSaved.length > 0) {
        setArticles(localSaved);
        setLoadingArticles(false);
      }

      // Skip network refetch if in-memory cache is still fresh (< 45s) and no pending drafts
      const memArts = getCachedResource<StoredArticleSummary[]>(currentUserId, 'articles');
      const hasPendingDraft = localSaved.some((a) => a._localPending);
      if (memArts.isFresh && memArts.data && (memArts.data.length > 0 || localSaved.length === 0) && !hasPendingDraft) {
        if (!cancelled) {
          setArticles(memArts.data);
          setLoadingArticles(false);
        }
        return;
      }

      try {
        if (token) {
          const cloudList = await fetchWithWorkspaceCache({
            userId: currentUserId,
            resource: 'articles',
            localBaseKey: 'generated_articles',
            preserveNonEmptyLocal: true,
            fetcher: async () => {
              const response = await fetch('/api/articles?summary=1', {
                headers: { Authorization: `Bearer ${token}` },
              });
              const data = await response.json();
              if (!response.ok || !data.success || !Array.isArray(data.articles)) {
                throw new Error('Failed to load articles');
              }
              return data.articles as Array<
                StoredArticleSummary & { _localPending?: boolean; fullData?: unknown }
              >;
            },
          });

          if (cancelled) return;
          const cloudIds = new Set(cloudList.map((a) => a.id));
          const cloudTitles = new Set(cloudList.map((a) => `${a.title}::${a.wordCount || 0}`));

          const pendingLocal = localSaved.filter(
            (localItem) =>
              !cloudIds.has(localItem.id) &&
              !cloudTitles.has(`${localItem.title}::${localItem.wordCount || 0}`) &&
              (localItem._localPending || !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(localItem.id))
          );

          const promoted: typeof cloudList = [];
          for (const draft of pendingLocal) {
            if (draft.fullData) {
              try {
                const syncRes = await fetch('/api/articles', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                  },
                  body: JSON.stringify(draft),
                });
                const syncPayload = await syncRes.json();
                if (syncRes.ok && syncPayload.success && syncPayload.article) {
                  promoted.push(syncPayload.article);
                  continue;
                }
              } catch {
                // Keep local pending draft if upload still fails
              }
            }
            promoted.push(draft);
          }

          const merged = [...promoted, ...cloudList];
          const deduped = Array.from(new Map(merged.map((item) => [item.id, item])).values());
          if (!cancelled) {
            setArticles(deduped);
            setCachedResource(currentUserId, 'articles', deduped, 'generated_articles');
          }
          return;
        }
      } catch {
        showDashboardWarning({
          title: 'Cloud Sync Temporarily Unavailable',
          message: 'Your saved articles are loaded safely from your user workspace cache, but live cloud sync could not connect right now.',
          severity: 'warning',
          hint: 'Retry syncing or review your saved drafts in My Articles.',
          actions: [
            { label: 'Retry Sync', onClick: () => window.location.reload(), variant: 'primary' },
            { label: 'Open My Articles', href: '/dashboard/articles', variant: 'secondary' },
          ],
        });
      } finally {
        if (!cancelled) setLoadingArticles(false);
      }

      if (!cancelled) {
        setArticles(localSaved);
      }
    }

    async function loadTrends() {
      const ctx = await getClientAuthContext();
      const trendsKey = getUserStorageKey('hero_trends', ctx.userId);
      const recsKey = getUserStorageKey('hero_recommendations', ctx.userId);

      const memTrends = getCachedResource<{ trends?: TrendSummary[]; recommendations?: TrendSummary[] }>(
        ctx.userId,
        'trends',
        undefined,
        10 * 60_000
      );
      if (memTrends.isFresh && memTrends.data?.trends && memTrends.data.trends.length > 0) {
        if (!cancelled) {
          setTrends(memTrends.data.trends);
          setRecommendations(memTrends.data.recommendations || []);
          setLoadingTrends(false);
        }
        return;
      }

      try {
        const pack = await fetchWithWorkspaceCache({
          userId: ctx.userId,
          resource: 'trends',
          fetcher: async () => {
            const response = await fetch('/api/trends');
            const data = await response.json();
            if (!response.ok || !data.success) throw new Error('Trends fetch failed');
            return {
              trends: Array.isArray(data.trends) ? (data.trends as TrendSummary[]) : [],
              recommendations: Array.isArray(data.recommendations) ? (data.recommendations as TrendSummary[]) : [],
            };
          },
        });
        if (!cancelled) {
          setTrends(pack.trends || []);
          setRecommendations(pack.recommendations || []);
          try {
            localStorage.setItem(trendsKey, JSON.stringify(pack.trends || []));
            localStorage.setItem(recsKey, JSON.stringify(pack.recommendations || []));
          } catch {}
          return;
        }
      } catch {
        showDashboardWarning({
          title: 'Trend Feed Could Not Refresh',
          message: 'Live search trends failed to load, so cached recommendations are shown for your account.',
          severity: 'info',
          actions: [
            { label: 'Open Trend Tracker', href: '/dashboard/trends', variant: 'primary' },
          ],
        });
      } finally {
        if (!cancelled) setLoadingTrends(false);
      }

      if (!cancelled) {
        setTrends(JSON.parse(localStorage.getItem(trendsKey) || '[]') as TrendSummary[]);
        setRecommendations(JSON.parse(localStorage.getItem(recsKey) || '[]') as TrendSummary[]);
      }
    }

    void initializeDashboard();
    void loadTrends();

    return () => {
      cancelled = true;
    };
  }, []);

  const stats = useMemo(() => {
    const lifetimeWords = articles.reduce((sum, article) => sum + (article.wordCount || 0), 0);
    const monthWords = articles
      .filter(isThisMonth)
      .reduce((sum, article) => sum + (article.wordCount || 0), 0);

    return {
      totalArticles: articles.length,
      wordsMonth: monthWords,
      avgWords: articles.length ? Math.round(lifetimeWords / articles.length) : 0,
      lifetimeWords,
    };
  }, [articles]);

  const recentArticles = articles.slice(0, 4);
  const topTrends = trends.slice(0, 5);
  const topRecommendations = recommendations.length > 0
    ? recommendations.slice(0, 4)
    : trends.slice(5, 9);

  const handleDelete = async (event: React.MouseEvent, id: string) => {
    event.preventDefault();
    event.stopPropagation();
    if (!id || !confirm('Are you sure you want to permanently delete this report?')) return;

    setArticles(current => {
      const next = current.filter(article => article.id !== id);
      setCachedResource(activeUserId, 'articles', next, 'generated_articles');
      return next;
    });

    try {
      let token: string | undefined = undefined;
      if (isSupabaseConfigured()) {
        const { data } = await getSupabaseBrowserClient().auth.getSession();
        token = data.session?.access_token;
      }
      await fetch('/api/articles', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ id }),
      });
    } catch {
      showDashboardWarning({
        title: 'Server Delete Sync Failed',
        message: 'The article was removed locally, but the server delete request failed.',
        severity: 'warning',
        actions: [
          { label: 'Refresh Library', onClick: () => window.location.reload(), variant: 'primary' },
          { label: 'Open My Articles', href: '/dashboard/articles', variant: 'secondary' },
        ],
      });
    }
  };

  const goGenerate = (trend: TrendSummary) => {
    const keyword = trend.proposedTitle || trend.targetKeyword || trend.title;
    router.push(`/dashboard/generate?keyword=${encodeURIComponent(keyword)}&lang=${trend.language || 'English'}`);
  };

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-border bg-card/85 px-4 sm:px-8 backdrop-blur-md">
        <h2 className="text-left text-base sm:text-lg font-bold text-foreground">Dashboard Overview</h2>
        <div className="flex items-center gap-6">
          <div className="rounded-full border border-border bg-muted px-3 py-1 text-[10px] font-bold uppercase text-muted-foreground">
            {isPlus ? 'Plus • Unlimited' : `Free • ${stats.wordsMonth.toLocaleString()} / ${wordLimit.toLocaleString()}`}
          </div>
        </div>
      </header>

      <div className="space-y-6 sm:space-y-8 p-4 sm:p-6 lg:p-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-foreground">Welcome back, {userName || 'User'}!</h1>
            <p className="text-xs sm:text-sm text-muted-foreground">Here is your real content activity, latest reports, and live content intelligence.</p>
          </div>
          <Link href="/dashboard/generate" className="flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#FF473A] via-[#FF622E] to-[#FF8526] hover:from-[#FF5547] hover:to-[#FF9036] px-5 sm:px-6 py-2.5 sm:py-3 font-bold text-white shadow-lg shadow-[#FF5533]/25 transition-all text-xs sm:text-sm shrink-0">
            <Plus size={18} /> New Article
          </Link>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
          {[
            { label: 'TOTAL ARTICLES', value: loadingArticles ? '...' : stats.totalArticles, icon: FileText },
            { label: 'WORDS THIS MONTH', value: loadingArticles ? '...' : stats.wordsMonth.toLocaleString(), icon: TrendingUp },
            { label: 'AVG WORDS', value: loadingArticles ? '...' : stats.avgWords.toLocaleString(), icon: Zap },
            { label: 'LIFETIME WORDS', value: loadingArticles ? '...' : stats.lifetimeWords.toLocaleString(), icon: BookOpen },
          ].map(stat => (
            <div key={stat.label} className="group rounded-2xl border border-border bg-card p-4 sm:p-6 shadow-xs transition-all hover:border-[#FF5533]/30 hover:shadow-md">
              <div className="mb-4 sm:mb-8 flex items-center justify-between text-left text-[9px] sm:text-[10px] font-bold uppercase text-muted-foreground">
                <h4>{stat.label}</h4>
                <stat.icon className="text-[#FF5533]" size={16} />
              </div>
              <p className="text-left text-xl sm:text-2xl font-bold text-foreground">{stat.value}</p>
            </div>
          ))}
        </div>

        <div className="rounded-2xl border border-border bg-card p-5 sm:p-8 shadow-xs">
          <div className="mb-8 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-bold text-foreground">
              <FileText size={16} className="text-[#FF5533]" /> Recent Content Reports
            </h3>
            <Link href="/dashboard/articles" className="text-xs font-bold text-[#FF5533] hover:underline">View Library →</Link>
          </div>

          {loadingArticles ? (
            <div className="flex items-center justify-center py-16 text-muted-foreground">
              <Loader2 className="mr-3 animate-spin" size={18} /> Loading your latest reports...
            </div>
          ) : recentArticles.length > 0 ? (
            <div className="grid grid-cols-1 gap-3">
              {recentArticles.map(article => (
                <div key={article.id} className="group flex items-center justify-between rounded-2xl border border-border bg-muted/40 dark:bg-white/[0.02] p-5 transition-all hover:bg-muted dark:hover:bg-white/5">
                  <button onClick={() => router.push(`/dashboard/generate/result?id=${article.id}`)} className="flex min-w-0 flex-1 items-center gap-4 text-left cursor-pointer">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-orange-500/10 text-[#FF5533] transition-all group-hover:bg-[#FF5533] group-hover:text-white">
                      <FileText size={20} />
                    </div>
                    <div className="min-w-0">
                      <h4 className="line-clamp-1 text-sm font-bold text-foreground transition-colors group-hover:text-[#FF5533] dark:group-hover:text-[#FF7A45]">{article.title}</h4>
                      <div className="mt-1 flex items-center gap-3">
                        <p className="line-clamp-1 text-[10px] font-black uppercase tracking-widest text-muted-foreground">{article.keyword || 'Untitled keyword'}</p>
                        <span className="h-1 w-1 rounded-full bg-border dark:bg-white/20" />
                        <p className="text-[10px] text-muted-foreground">{article.date}</p>
                        <span className="h-1 w-1 rounded-full bg-border dark:bg-white/20" />
                        <p className="text-[10px] text-muted-foreground">{(article.wordCount || 0).toLocaleString()} words</p>
                      </div>
                    </div>
                  </button>
                  <div className="flex items-center gap-2">
                    <button onClick={() => router.push(`/dashboard/generate/result?id=${article.id}`)} className="rounded-xl border border-border bg-card p-2.5 text-muted-foreground shadow-sm transition-all hover:border-[#FF5533] hover:bg-[#FF5533] hover:text-white cursor-pointer" title="View Full Report">
                      <ArrowUpRight size={18} />
                    </button>
                    <button onClick={event => handleDelete(event, article.id)} className="rounded-xl p-2.5 text-muted-foreground/60 transition-all hover:bg-red-500/10 hover:text-red-500 dark:hover:text-red-400 cursor-pointer" title="Delete">
                      <Trash2 size={18} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex flex-col items-center py-20 text-center text-muted-foreground">
              <FileText size={48} className="mb-4 opacity-40" />
              <p className="font-bold uppercase tracking-widest">No reports available</p>
              <p className="mt-2 text-xs">Generate your first article and it will appear here automatically.</p>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
          <div className="group relative overflow-hidden rounded-[2.5rem] border border-border bg-card p-8 shadow-sm dark:shadow-2xl">
            <div className="absolute -right-24 -top-24 h-48 w-48 rounded-full bg-[#FF5533]/5 blur-3xl transition-colors group-hover:bg-[#FF5533]/10" />
            <div className="mb-8 flex items-center justify-between">
              <div>
                <h2 className="flex items-center gap-3 text-xl font-black text-foreground">
                  <Sparkles className="h-5 w-5 text-[#FF5533]" /> Strategic Intelligence
                </h2>
                <p className="mt-1 text-[10px] uppercase tracking-widest text-muted-foreground">Live source stream picks</p>
              </div>
              <button onClick={() => router.push('/dashboard/trends')} className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-[#FF5533] hover:text-[#e03e1e] dark:hover:text-[#FF7A45] cursor-pointer">
                View Full Tracker <ArrowRight size={14} />
              </button>
            </div>

            {loadingTrends ? (
              <div className="flex items-center justify-center py-16 text-muted-foreground">
                <Loader2 className="mr-3 animate-spin" size={18} /> Loading intelligence...
              </div>
            ) : topTrends.length > 0 ? (
              <div className="space-y-4">
                {topTrends.map((trend, index) => (
                  <button key={`${trend.title}-${index}`} onClick={() => goGenerate(trend)} className="group/item flex w-full items-center gap-4 rounded-2xl border border-border bg-muted/40 dark:bg-white/5 p-4 text-left transition-all hover:border-[#FF5533]/30 cursor-pointer">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500/10 dark:bg-white/5 text-xs font-black text-[#FF5533] transition-all group-hover/item:bg-[#FF5533] group-hover/item:text-white shrink-0">
                      {index + 1}
                    </div>
                    <div className="min-w-0 flex-1">
                      <h4 className="truncate text-sm font-bold text-foreground transition-colors group-hover/item:text-[#FF5533] dark:group-hover/item:text-[#FF7A45]">{trend.proposedTitle || trend.title}</h4>
                      <div className="mt-1 flex items-center gap-3">
                        <span className="text-[9px] font-black uppercase text-muted-foreground">{trend.sourceCategory}</span>
                        <span className="text-[9px] font-black uppercase text-[#FF5533]">• {trend.opportunityType || trend.topic || 'UPDATE'}</span>
                      </div>
                    </div>
                    <Wand2 size={16} className="text-muted-foreground/50 transition-colors group-hover/item:text-[#FF5533] shrink-0" />
                  </button>
                ))}
              </div>
            ) : (
              <p className="py-16 text-center text-sm text-muted-foreground">No trend stream loaded yet. Open the tracker and refresh strategy.</p>
            )}
          </div>

          <div className="rounded-[2rem] border border-border bg-card p-8 shadow-xs">
            <div className="mb-8 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-bold text-foreground">
                <Zap size={16} className="text-[#FF8A00]" /> Recommended for You
              </h3>
              <button onClick={() => router.push('/dashboard/trends')} className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground transition-all hover:text-[#FF5533] dark:hover:text-[#FF7A45] cursor-pointer">Refresh Ideas</button>
            </div>

            {loadingTrends ? (
              <div className="flex items-center justify-center py-16 text-muted-foreground">
                <Loader2 className="mr-3 animate-spin" size={18} /> Preparing ideas...
              </div>
            ) : topRecommendations.length > 0 ? (
              <div className="space-y-4">
                {topRecommendations.map((idea, index) => (
                  <button key={`${idea.proposedTitle || idea.title}-${index}`} onClick={() => goGenerate(idea)} className="group w-full rounded-2xl border border-border bg-muted/40 dark:bg-white/[0.02] p-4 text-left transition-all hover:bg-muted dark:hover:bg-white/5 cursor-pointer">
                    <h4 className="mb-2 line-clamp-2 text-xs font-bold text-foreground transition-colors group-hover:text-[#FF5533] dark:group-hover:text-blue-400">{idea.proposedTitle || idea.title}</h4>
                    <div className="flex items-center gap-3">
                      <span className="text-[9px] font-black uppercase tracking-tighter text-emerald-700 dark:text-emerald-400">{idea.opportunityType || 'Hybrid'} Opportunity</span>
                      <span className="h-1 w-1 rounded-full bg-border dark:bg-white/10" />
                      <span className="text-[9px] font-black uppercase tracking-tighter text-[#d93818] dark:text-[#FF7A45]">Priority {idea.score || 80}</span>
                    </div>
                    {idea.reason && <p className="mt-2 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">{idea.reason}</p>}
                  </button>
                ))}
              </div>
            ) : (
              <p className="py-16 text-center text-sm text-muted-foreground">No recommendations yet. Refresh trends to generate daily ideas.</p>
            )}

            <Link href="/dashboard/generate" className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#FF473A] via-[#FF622E] to-[#FF8526] hover:from-[#FF5547] hover:to-[#FF9036] py-3 text-[10px] font-black uppercase tracking-widest text-white shadow-lg shadow-[#FF5533]/25 transition-all">
              <Plus size={14} /> Create New Article
            </Link>
          </div>

          <div className="rounded-[2rem] border border-border bg-card p-8 lg:col-span-2 shadow-xs">
            <div className="mb-6 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-bold text-foreground">
                <TrendingUp size={16} className="text-[#FF5533]" /> Live Trend Categories
              </h3>
              <span className="rounded-full bg-orange-500/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-widest text-[#FF5533]">Live 2026</span>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
              {['Web Development', 'Programming', 'DevOps & Tools', 'Tech Update'].map(category => {
                const count = trends.filter(trend => trend.sourceCategory === category).length;
                return (
                  <button key={category} onClick={() => router.push('/dashboard/trends')} className="rounded-2xl border border-border bg-muted/40 dark:bg-white/[0.02] p-4 text-left transition-all hover:bg-muted dark:hover:bg-white/5 cursor-pointer">
                    <p className="text-xs font-bold text-foreground">{category}</p>
                    <p className="mt-2 text-2xl font-black text-[#FF5533]">{count}</p>
                    <p className="mt-1 text-[10px] uppercase tracking-widest text-muted-foreground">content ideas</p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 pt-4 md:grid-cols-3">
          {[
            { title: 'Content Calendar', desc: 'Plan and schedule your upcoming content', icon: List, href: '/dashboard/calendar', color: 'text-orange-600 dark:text-orange-400' },
            { title: 'WordPress Sync', desc: 'Manage your connected WordPress sites', icon: Globe, href: '/dashboard/wordpress', color: 'text-emerald-600 dark:text-emerald-400' },
            { title: 'SEO Trends', desc: 'Analyze trending keywords in your niche', icon: TrendingUp, href: '/dashboard/trends', color: 'text-[#FF5533]' },
          ].map(card => (
            <Link key={card.title} href={card.href} className="group rounded-2xl border border-border bg-card p-6 shadow-xs transition-all hover:border-[#FF5533]/30 hover:shadow-md">
              <div className={`mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-muted dark:bg-white/5 ${card.color} transition-transform group-hover:scale-110`}>
                <card.icon size={20} />
              </div>
              <h4 className="mb-1 text-sm font-bold text-foreground">{card.title}</h4>
              <p className="line-clamp-2 text-xs text-muted-foreground">{card.desc}</p>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

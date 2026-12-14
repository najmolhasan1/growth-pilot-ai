'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { 
  FileText, Search, ArrowUpRight,
  Trash2, RefreshCw, Plus
} from 'lucide-react';
import Link from 'next/link';
import { getSupabaseBrowserClient, isSupabaseConfigured } from '@/lib/supabase';
import { getClientAuthContext, getUserStorageKey, migrateLegacyArticlesIfAdmin } from '@/lib/user-storage';
import { showDashboardWarning } from '@/lib/dashboard-warning';
import {
  fetchWithWorkspaceCache,
  getCachedResource,
  getSyncActiveUserId,
  setCachedResource,
} from '@/lib/workspace-cache';

interface Article {
  id: string;
  title: string;
  keyword: string;
  date: string;
  wordCount: number;
  status: 'published' | 'draft';
  slug: string;
  fullData?: unknown;
}

interface ScheduledArticle {
  id: string;
  title: string;
  keyword?: string;
  date: string;
  wordCount?: number;
  status: 'planned' | 'generated' | 'published';
  slug?: string;
  fullData?: unknown;
}

export default function MyArticles() {
  const router = useRouter();
  const [articles, setArticles] = useState<Article[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeUserId, setActiveUserId] = useState<string | null>(null);

  async function loadArticles(forceRefresh = false) {
    try {
      const syncUid = getSyncActiveUserId();
      const cachedSync = getCachedResource<Article[]>(syncUid, 'articles', 'generated_articles');
      if (cachedSync.data && cachedSync.data.length > 0) {
        setArticles(cachedSync.data);
        setLoading(false);
      }

      const ctx = await getClientAuthContext();
      const token = ctx.accessToken || undefined;
      const userId = ctx.userId;
      if (userId) {
        setActiveUserId(userId);
        migrateLegacyArticlesIfAdmin(userId, ctx.isAdmin);
      }

      const storageKey = getUserStorageKey('generated_articles', userId);
      const scheduleKey = getUserStorageKey('content_schedule', userId);

      const generatedStore =
        typeof window !== 'undefined'
          ? (JSON.parse(localStorage.getItem(storageKey) || '[]') as Array<Article & { _localPending?: boolean }>)
          : [];
      const schedule =
        typeof window !== 'undefined'
          ? (JSON.parse(localStorage.getItem(scheduleKey) || '[]') as ScheduledArticle[])
          : [];

      const localCombined: Array<Article & { _localPending?: boolean }> = [...generatedStore];
      schedule.forEach((p) => {
        if ((p.status === 'generated' || p.status === 'published') && !localCombined.some((a) => a.title === p.title)) {
          localCombined.push({
            id: p.id,
            title: p.title,
            keyword: p.keyword || 'Auto-Pilot',
            date: p.date,
            wordCount: p.wordCount || 0,
            status: p.status === 'published' ? 'published' : 'draft',
            slug: p.slug || '#',
            fullData: p.fullData || null,
          });
        }
      });

      if (localCombined.length > 0) {
        setArticles(localCombined);
        setLoading(false);
      }

      const memCache = getCachedResource<Article[]>(userId, 'articles');
      const hasPending = generatedStore.some((a) => a._localPending);
      if (!forceRefresh && memCache.isFresh && memCache.data && (memCache.data.length > 0 || localCombined.length === 0) && !hasPending) {
        setArticles(memCache.data);
        return;
      }

      try {
        if (token) {
          const cloudList = await fetchWithWorkspaceCache({
            userId,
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
              return data.articles as Article[];
            },
          });

          const cloudIds = new Set(cloudList.map((a) => a.id));
          const cloudTitles = new Set(cloudList.map((a) => `${a.title}::${a.wordCount || 0}`));

          const pendingLocal = localCombined.filter(
            (localItem) =>
              !cloudIds.has(localItem.id) &&
              !cloudTitles.has(`${localItem.title}::${localItem.wordCount || 0}`) &&
              (localItem._localPending || !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(localItem.id))
          );

          const promoted: Article[] = [];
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
                // Keep local pending draft
              }
            }
            promoted.push(draft);
          }

          const merged = Array.from(new Map([...promoted, ...cloudList].map((a) => [a.id, a])).values());
          setArticles(merged);
          setCachedResource(userId, 'articles', merged, 'generated_articles');
          return;
        }
      } catch {
        showDashboardWarning({
          title: 'Cloud Library Unavailable',
          message: 'Showing your locally saved articles for this account because the cloud article library could not be reached.',
          severity: 'warning',
          actions: [
            { label: 'Retry Sync', onClick: () => loadArticles(true), variant: 'primary' },
            { label: 'SEO Overview', href: '/dashboard/seo', variant: 'secondary' },
          ],
        });
      }

      setArticles(localCombined);
    } catch (err) {
      console.error('Error loading articles:', err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // Hydrate the browser-local article library after client mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadArticles();
  }, []);

  const handleViewReport = (id: string) => {
    // Navigate to the dedicated result page which acts as a full SEO Report
    router.push(`/dashboard/generate/result?id=${id}`);
  };

  const handleDelete = async (id: string) => {
    if (confirm('Permanently delete this article report?')) {
      const updated = articles.filter(a => a.id !== id);
      setArticles(updated);
      setCachedResource(activeUserId, 'articles', updated, 'generated_articles');

      try {
        let token: string | undefined;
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
          title: 'Cloud Delete Incomplete',
          message: 'This report was removed from your local list, but the server delete failed.',
          severity: 'warning',
          actions: [
            { label: 'Retry Refresh', onClick: () => loadArticles(), variant: 'primary' },
          ],
        });
      }
    }
  };

  const filteredArticles = articles.filter(a => 
    a.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
    a.keyword.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="min-h-screen p-4 sm:p-6 lg:p-8 bg-background text-foreground">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8 sm:mb-10">
        <div>
          <h1 className="text-2xl font-black flex items-center gap-3 text-foreground">
            <FileText className="text-[#FF5533]" /> Article Library
          </h1>
          <p className="text-sm text-muted-foreground mt-1">Access all your generated SEO reports and content drafts.</p>
        </div>
        <div className="flex items-center gap-3 w-full sm:w-auto">
          <div className="relative flex-1 sm:flex-none">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={16} />
            <input 
              type="text" placeholder="Search reports..." value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="bg-card border border-border rounded-xl py-2.5 px-10 text-sm text-foreground w-full sm:w-64 focus:outline-none focus:border-[#FF5533]/60 focus:ring-1 focus:ring-[#FF5533]/20 transition-all"
            />
          </div>
          <Link href="/dashboard/generate" className="p-2.5 bg-gradient-to-r from-[#FF473A] via-[#FF622E] to-[#FF8526] text-white rounded-xl hover:from-[#FF5547] hover:to-[#FF9036] transition-all shadow-lg shadow-[#FF5533]/25 shrink-0">
            <Plus size={20} />
          </Link>
        </div>
      </div>

      {loading ? (
        <div className="flex flex-col items-center justify-center py-32">
           <RefreshCw className="text-[#FF5533] animate-spin mb-4" size={32} />
           <p className="text-muted-foreground font-bold uppercase tracking-widest text-xs">Loading Library...</p>
        </div>
      ) : filteredArticles.length > 0 ? (
        <div className="bg-card border border-border rounded-2xl overflow-hidden shadow-sm dark:shadow-2xl">
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full min-w-[640px] text-left border-collapse">
            <thead>
              <tr className="bg-muted/60 dark:bg-white/5 text-[10px] font-black text-muted-foreground uppercase tracking-widest border-b border-border">
                <th className="px-6 py-4">Article / Report</th>
                <th className="px-6 py-4">Focus Keyword</th>
                <th className="px-6 py-4">Generation Date</th>
                <th className="px-6 py-4">Length</th>
                <th className="px-6 py-4">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredArticles.map((article) => (
                <tr key={article.id} className="hover:bg-muted/30 dark:hover:bg-white/[0.01] transition-all group">
                  <td className="px-6 py-5">
                    <button onClick={() => handleViewReport(article.id)} className="flex flex-col text-left group-hover:opacity-90 transition-all cursor-pointer">
                      <span className="text-sm font-bold text-foreground group-hover:text-[#FF5533] dark:group-hover:text-[#FF7A45] transition-colors line-clamp-1">{article.title}</span>
                      <span className="text-[10px] text-muted-foreground mt-1 uppercase tracking-tighter">Click to open full report</span>
                    </button>
                  </td>
                  <td className="px-6 py-5">
                    <span className="text-xs font-medium text-foreground/80 bg-muted px-2.5 py-1 rounded-lg border border-border">{article.keyword}</span>
                  </td>
                  <td className="px-6 py-5 text-xs text-muted-foreground">{article.date}</td>
                  <td className="px-6 py-5 text-xs text-foreground/80 font-mono">{article.wordCount} words</td>
                  <td className="px-6 py-5">
                    <div className="flex items-center gap-2">
                      <button 
                        onClick={() => handleViewReport(article.id)}
                        className="p-2.5 bg-muted border border-border rounded-xl text-muted-foreground hover:text-white hover:bg-[#FF5533] hover:border-[#FF5533] transition-all shadow-xs cursor-pointer"
                        title="Open Full Report"
                      >
                        <ArrowUpRight size={18} />
                      </button>
                      <button 
                        onClick={() => handleDelete(article.id)}
                        className="p-2.5 text-muted-foreground/60 hover:text-red-500 hover:bg-red-500/10 rounded-xl transition-all cursor-pointer"
                        title="Delete"
                      >
                        <Trash2 size={18} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center py-32 bg-card rounded-[2.5rem] border border-dashed border-border text-center">
          <FileText size={48} className="text-muted-foreground/30 mb-6" />
          <h3 className="text-lg font-bold text-foreground">No articles in your library</h3>
          <p className="text-sm text-muted-foreground mt-2 mb-8 max-w-xs mx-auto">Generate your first AI-powered SEO article to see it here.</p>
          <Link href="/dashboard/generate" className="px-8 py-3 bg-gradient-to-r from-[#FF473A] via-[#FF622E] to-[#FF8526] text-white rounded-xl font-bold hover:from-[#FF5547] hover:to-[#FF9036] transition-all shadow-lg shadow-[#FF5533]/25">
            Start Generating
          </Link>
        </div>
      )}
    </div>
  );
}

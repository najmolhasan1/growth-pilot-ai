'use client';

import { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Clock,
  CheckCircle2,
  FileText,
  LayoutGrid,
  List,
  CalendarDays,
  Brain,
  Trash2,
  X,
  ArrowUpRight,
  Share2,
  Video,
  Mail,
  Megaphone,
  Layers,
  Loader2,
  Sparkles,
  Check,
} from 'lucide-react';
import { fetchWorkspaceData, getClientAuthContext, saveWorkspaceData } from '@/lib/user-storage';
import {
  fetchWithWorkspaceCache,
  getCachedResource,
  getSyncActiveUserId,
  setCachedResource,
} from '@/lib/workspace-cache';
import { showDashboardWarning } from '@/lib/dashboard-warning';

export type ContentCategory = 'blog' | 'social' | 'video' | 'email' | 'campaign' | 'other';

export interface ScheduledPost {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  status: 'planned' | 'generated' | 'published';
  priority: 'low' | 'medium' | 'high';
  category?: ContentCategory;
  channel?: string;
  keyword?: string;
  notes?: string;
  articleId?: string;
  wordCount?: number;
  slug?: string;
  fullData?: unknown;
}

interface CachedArticleItem {
  id: string;
  title: string;
  keyword?: string;
  wordCount?: number;
  status?: string;
  slug?: string;
}

const CATEGORY_META: Record<
  ContentCategory,
  { label: string; badge: string; icon: typeof FileText; actionLabel: string; getHref: (post: Partial<ScheduledPost>) => string }
> = {
  blog: {
    label: 'Blog Article',
    badge: 'bg-orange-500/12 text-[#d93818] dark:text-[#FF7A45] border-orange-500/25',
    icon: FileText,
    actionLabel: 'Write Blog',
    getHref: (p) =>
      p.articleId
        ? `/dashboard/generate/result?id=${encodeURIComponent(p.articleId)}`
        : `/dashboard/generate?keyword=${encodeURIComponent(p.keyword || p.title || '')}`,
  },
  social: {
    label: 'Social Post',
    badge: 'bg-sky-500/12 text-sky-600 dark:text-sky-400 border-sky-500/25',
    icon: Share2,
    actionLabel: 'Open Social Studio',
    getHref: () => '/dashboard/social-media',
  },
  video: {
    label: 'Video / Reels',
    badge: 'bg-rose-500/12 text-rose-600 dark:text-rose-400 border-rose-500/25',
    icon: Video,
    actionLabel: 'Open Video Kit',
    getHref: () => '/dashboard/video-kit',
  },
  email: {
    label: 'Email Campaign',
    badge: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25',
    icon: Mail,
    actionLabel: 'Create Email',
    getHref: () => '/dashboard/marketing/email_campaign',
  },
  campaign: {
    label: 'Marketing Campaign',
    badge: 'bg-violet-500/12 text-violet-600 dark:text-violet-400 border-violet-500/25',
    icon: Megaphone,
    actionLabel: 'Launch Planner',
    getHref: () => '/dashboard/marketing/campaign_planner',
  },
  other: {
    label: 'Other Content',
    badge: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/25',
    icon: Layers,
    actionLabel: 'Open Workspace',
    getHref: () => '/dashboard/marketing',
  },
};

function toDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export default function ContentCalendar() {
  const [currentDate, setCurrentDate] = useState(new Date());
  const [scheduledPosts, setScheduledPosts] = useState<ScheduledPost[]>([]);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [categoryFilter, setCategoryFilter] = useState<'all' | ContentCategory>('all');
  const [activeUserId, setActiveUserId] = useState<string | null>(null);
  const [savedArticles, setSavedArticles] = useState<CachedArticleItem[]>([]);
  const [syncNotice, setSyncNotice] = useState<string>('');
  const [autoScheduling, setAutoScheduling] = useState(false);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formDate, setFormDate] = useState(() => toDateStr(new Date()));
  const [formCategory, setFormCategory] = useState<ContentCategory>('blog');
  const [formChannel, setFormChannel] = useState('');
  const [formKeyword, setFormKeyword] = useState('');
  const [formPriority, setFormPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [formStatus, setFormStatus] = useState<'planned' | 'generated' | 'published'>('planned');
  const [formNotes, setFormNotes] = useState('');
  const [formArticleId, setFormArticleId] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const syncUid = getSyncActiveUserId();
    if (syncUid) setActiveUserId(syncUid);

    const syncSchedule = getCachedResource<ScheduledPost[]>(syncUid, 'content_schedule', 'content_schedule');
    if (syncSchedule.data && syncSchedule.data.length > 0) {
      setScheduledPosts(syncSchedule.data);
    }

    const syncArts = getCachedResource<CachedArticleItem[]>(syncUid, 'articles', 'generated_articles');
    if (syncArts.data && syncArts.data.length > 0) {
      setSavedArticles(syncArts.data);
    }

    async function loadSchedule() {
      const auth = await getClientAuthContext();
      if (!cancelled && auth.userId) {
        setActiveUserId(auth.userId);
      }

      const mem = getCachedResource<ScheduledPost[]>(auth.userId, 'content_schedule', 'content_schedule');
      if (!cancelled && mem.data) {
        setScheduledPosts(mem.data);
      }

      const memArts = getCachedResource<CachedArticleItem[]>(auth.userId, 'articles', 'generated_articles');
      if (!cancelled && memArts.data) {
        setSavedArticles(memArts.data);
      }

      if (mem.isFresh && mem.data && mem.data.length > 0) return;

      if (auth.accessToken) {
        const cloud = await fetchWithWorkspaceCache({
          userId: auth.userId,
          resource: 'content_schedule',
          localBaseKey: 'content_schedule',
          preserveNonEmptyLocal: true,
          fetcher: async () => {
            const res = await fetchWorkspaceData<ScheduledPost[]>('content_schedule', auth.accessToken);
            return Array.isArray(res) ? res : [];
          },
        });
        if (!cancelled && Array.isArray(cloud) && (cloud.length > 0 || (mem.data || []).length === 0)) {
          setScheduledPosts(cloud);
        }
      }
    }

    loadSchedule();
    return () => {
      cancelled = true;
    };
  }, []);

  const persistSchedule = async (nextPosts: ScheduledPost[], feedback?: string) => {
    setScheduledPosts(nextPosts);
    const auth = await getClientAuthContext();
    const uid = auth.userId || activeUserId;
    setCachedResource(uid, 'content_schedule', nextPosts, 'content_schedule');

    if (feedback) {
      setSyncNotice(feedback);
      setTimeout(() => setSyncNotice(''), 3000);
    }

    if (auth.accessToken) {
      const ok = await saveWorkspaceData('content_schedule', nextPosts, auth.accessToken);
      if (!ok) {
        showDashboardWarning({
          title: 'Calendar Saved Locally',
          message: 'Your schedule update is saved in this browser, but cloud sync failed.',
          severity: 'warning',
          actions: [{ label: 'Retry Sync', onClick: () => void persistSchedule(nextPosts), variant: 'primary' }],
        });
      }
    }
  };

  const openNewModal = (dateStr?: string, defaultCategory: ContentCategory = 'blog') => {
    setEditingId(null);
    setFormTitle('');
    setFormDate(dateStr || toDateStr(new Date()));
    setFormCategory(defaultCategory);
    setFormChannel('');
    setFormKeyword('');
    setFormPriority('medium');
    setFormStatus('planned');
    setFormNotes('');
    setFormArticleId(undefined);
    setModalOpen(true);
  };

  const openEditModal = (post: ScheduledPost) => {
    setEditingId(post.id);
    setFormTitle(post.title);
    setFormDate(post.date);
    setFormCategory(post.category || 'blog');
    setFormChannel(post.channel || '');
    setFormKeyword(post.keyword || '');
    setFormPriority(post.priority || 'medium');
    setFormStatus(post.status || 'planned');
    setFormNotes(post.notes || '');
    setFormArticleId(post.articleId);
    setModalOpen(true);
  };

  const handlePickExistingArticle = (articleId: string) => {
    if (!articleId) {
      setFormArticleId(undefined);
      return;
    }
    const found = savedArticles.find((a) => a.id === articleId);
    if (!found) return;
    setFormArticleId(found.id);
    setFormTitle(found.title);
    setFormKeyword(found.keyword || '');
    setFormCategory('blog');
    setFormStatus(found.status === 'published' ? 'published' : 'generated');
  };

  const handleSavePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim() || !formDate) return;

    setSaving(true);
    const linkedArticle = formArticleId ? savedArticles.find((a) => a.id === formArticleId) : undefined;

    const item: ScheduledPost = {
      id: editingId || `sched_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: formTitle.trim(),
      date: formDate,
      category: formCategory,
      channel: formChannel.trim() || CATEGORY_META[formCategory].label,
      keyword: formKeyword.trim() || formTitle.trim(),
      priority: formPriority,
      status: formStatus,
      notes: formNotes.trim(),
      articleId: formArticleId,
      wordCount: linkedArticle?.wordCount,
      slug: linkedArticle?.slug,
    };

    const next = editingId
      ? scheduledPosts.map((p) => (p.id === editingId ? item : p))
      : [item, ...scheduledPosts];

    await persistSchedule(next, editingId ? 'Schedule updated' : 'Scheduled cleanly');
    setSaving(false);
    setModalOpen(false);
  };

  const handleDeletePost = async (id: string) => {
    const next = scheduledPosts.filter((p) => p.id !== id);
    await persistSchedule(next, 'Removed from calendar');
    setModalOpen(false);
  };

  const handleQuickCycleStatus = async (e: React.MouseEvent, post: ScheduledPost) => {
    e.stopPropagation();
    const order: ScheduledPost['status'][] = ['planned', 'generated', 'published'];
    const nextStatus = order[(order.indexOf(post.status) + 1) % order.length];
    const next = scheduledPosts.map((p) => (p.id === post.id ? { ...p, status: nextStatus } : p));
    await persistSchedule(next, `Marked as ${nextStatus}`);
  };

  const handleAiAutoSchedule = async () => {
    setAutoScheduling(true);
    try {
      const uid = activeUserId || getSyncActiveUserId();
      const trendPack = getCachedResource<{ trends?: Array<{ proposedTitle?: string; title: string; targetKeyword?: string }>; recommendations?: Array<{ proposedTitle?: string; title: string; targetKeyword?: string }> }>(
        uid,
        'trends'
      );
      const brandPack = getCachedResource<{ businessName?: string; productService?: string; offer?: string }>(
        uid,
        'brand_profile',
        'marketing_brand_profile'
      );
      const kwPack = getCachedResource<Array<{ keyword?: string }>>(uid, 'keyword_reports', 'hero_keyword_reports');

      const picks = [
        ...(trendPack.data?.recommendations || []),
        ...(trendPack.data?.trends || []),
      ];
      const brandLabel = brandPack.data?.businessName || brandPack.data?.productService || 'Your Brand';
      const firstKeyword = kwPack.data?.[0]?.keyword;

      const today = new Date();
      const targetYear = currentDate.getFullYear();
      const targetMonth = currentDate.getMonth();
      const maxDays = new Date(targetYear, targetMonth + 1, 0).getDate();
      const startDay =
        targetYear === today.getFullYear() && targetMonth === today.getMonth()
          ? Math.min(maxDays, today.getDate() + 1)
          : 2;

      const templatePlan: Array<{
        offsetDays: number;
        category: ContentCategory;
        priority: ScheduledPost['priority'];
        title: string;
        keyword: string;
      }> = [
        {
          offsetDays: 0,
          category: 'blog',
          priority: 'high',
          title: picks[0]?.proposedTitle || picks[0]?.title || (firstKeyword ? `Complete Guide to ${firstKeyword}` : `Deep-Dive SEO Guide for ${brandLabel}`),
          keyword: picks[0]?.targetKeyword || firstKeyword || brandLabel,
        },
        {
          offsetDays: 2,
          category: 'social',
          priority: 'medium',
          title: `Social Carousel & Hooks: ${picks[1]?.targetKeyword || brandLabel}`,
          keyword: picks[1]?.targetKeyword || brandLabel,
        },
        {
          offsetDays: 4,
          category: 'video',
          priority: 'high',
          title: `Short Video / Reels Script: Top Tips for ${brandLabel}`,
          keyword: picks[2]?.targetKeyword || brandLabel,
        },
        {
          offsetDays: 6,
          category: 'blog',
          priority: 'medium',
          title: picks[2]?.proposedTitle || picks[2]?.title || `${brandLabel}: Step-by-Step Comparison & Case Study`,
          keyword: picks[2]?.targetKeyword || brandLabel,
        },
        {
          offsetDays: 8,
          category: 'email',
          priority: 'medium',
          title: `Weekly Value Newsletter & Offer Sequence`,
          keyword: brandPack.data?.offer || brandLabel,
        },
        {
          offsetDays: 10,
          category: 'campaign',
          priority: 'high',
          title: `Multi-Channel Conversion Push: ${brandLabel}`,
          keyword: brandPack.data?.offer || brandLabel,
        },
      ];

      const existingTitles = new Set(scheduledPosts.map((p) => p.title.toLowerCase()));
      const additions: ScheduledPost[] = [];

      templatePlan.forEach((slot, idx) => {
        if (existingTitles.has(slot.title.toLowerCase())) return;
        const dayNum = ((startDay - 1 + slot.offsetDays) % maxDays) + 1;
        const dateStr = `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
        additions.push({
          id: `auto_${Date.now()}_${idx}`,
          title: slot.title,
          date: dateStr,
          category: slot.category,
          channel: CATEGORY_META[slot.category].label,
          keyword: slot.keyword,
          priority: slot.priority,
          status: 'planned',
          notes: 'Auto-scheduled across Blog & Growth channels',
        });
      });

      if (additions.length === 0) {
        setSyncNotice('Calendar already has this plan scheduled');
        setTimeout(() => setSyncNotice(''), 2500);
      } else {
        const next = [...additions, ...scheduledPosts];
        await persistSchedule(next, `${additions.length} items auto-scheduled`);
      }
    } finally {
      setAutoScheduling(false);
    }
  };

  const daysInMonth = (y: number, m: number) => new Date(y, m + 1, 0).getDate();
  const firstDayOfMonth = (y: number, m: number) => new Date(y, m, 1).getDay();

  const prevMonth = () => setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, 1));
  const nextMonth = () => setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 1));
  const goToday = () => setCurrentDate(new Date());

  const monthName = currentDate.toLocaleString('default', { month: 'long' });
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  const calendarDays = useMemo(() => {
    const arr: Array<number | null> = [];
    const total = daysInMonth(year, month);
    const start = firstDayOfMonth(year, month);
    for (let i = 0; i < start; i++) arr.push(null);
    for (let i = 1; i <= total; i++) arr.push(i);
    return arr;
  }, [year, month]);

  const filteredPosts = useMemo(() => {
    if (categoryFilter === 'all') return scheduledPosts;
    return scheduledPosts.filter((p) => (p.category || 'blog') === categoryFilter);
  }, [scheduledPosts, categoryFilter]);

  const getPostsForDay = (day: number) => {
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return filteredPosts.filter((p) => p.date === dateStr);
  };

  const now = new Date();
  const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}`;
  const publishedThisMonth = scheduledPosts.filter(
    (p) => p.status === 'published' && p.date.startsWith(monthPrefix)
  ).length;

  return (
    <div className="min-h-screen bg-background text-foreground p-4 sm:p-6 lg:p-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-6 sm:mb-8 gap-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 bg-orange-500/10 border border-orange-500/20 rounded-2xl flex items-center justify-center shrink-0">
            <CalendarDays className="text-[#FF5533]" size={24} />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-foreground">Content Calendar</h1>
            <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
              Plan & schedule blogs, social campaigns, videos, emails and growth launches
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 self-start sm:self-auto">
          {syncNotice && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/12 border border-emerald-500/25 text-emerald-600 dark:text-emerald-400 text-xs font-bold">
              <Check size={12} /> {syncNotice}
            </span>
          )}
          <div className="flex items-center gap-1.5 bg-card p-1.5 rounded-xl border border-border shadow-xs">
            <button
              type="button"
              onClick={() => setView('grid')}
              className={`px-3 sm:px-4 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                view === 'grid'
                  ? 'bg-gradient-to-r from-[#FF473A] via-[#FF622E] to-[#FF8526] text-white shadow-md shadow-[#FF5533]/25'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <LayoutGrid size={14} /> Grid
            </button>
            <button
              type="button"
              onClick={() => setView('list')}
              className={`px-3 sm:px-4 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                view === 'list'
                  ? 'bg-gradient-to-r from-[#FF473A] via-[#FF622E] to-[#FF8526] text-white shadow-md shadow-[#FF5533]/25'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <List size={14} /> List
            </button>
          </div>
        </div>
      </div>

      {/* Controls & Category Filter */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-6">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-3">
            <h2 className="text-lg sm:text-xl font-black text-foreground">
              {monthName} <span className="text-[#FF5533]">{year}</span>
            </h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={prevMonth}
                className="p-2 bg-card border border-border rounded-lg hover:border-[#FF5533]/40 transition-all text-muted-foreground hover:text-foreground cursor-pointer"
                title="Previous month"
              >
                <ChevronLeft size={17} />
              </button>
              <button
                type="button"
                onClick={goToday}
                className="px-2.5 py-2 bg-card border border-border rounded-lg hover:border-[#FF5533]/40 text-[11px] font-bold text-muted-foreground hover:text-foreground transition-all cursor-pointer"
              >
                Today
              </button>
              <button
                type="button"
                onClick={nextMonth}
                className="p-2 bg-card border border-border rounded-lg hover:border-[#FF5533]/40 transition-all text-muted-foreground hover:text-foreground cursor-pointer"
                title="Next month"
              >
                <ChevronRight size={17} />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'blog', label: 'Blogs' },
                { id: 'social', label: 'Social' },
                { id: 'video', label: 'Video' },
                { id: 'email', label: 'Email' },
                { id: 'campaign', label: 'Campaigns' },
                { id: 'other', label: 'Other' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategoryFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                  categoryFilter === tab.id
                    ? 'bg-orange-500/12 border-[#FF5533]/40 text-[#d93818] dark:text-[#FF7A45]'
                    : 'bg-card border-border text-muted-foreground hover:text-foreground'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
          <button
            type="button"
            onClick={handleAiAutoSchedule}
            disabled={autoScheduling}
            className="flex-1 sm:flex-none justify-center px-4 sm:px-5 py-2.5 bg-orange-500/10 border border-orange-500/30 text-[#d93818] dark:text-[#FF7A45] rounded-xl text-xs font-black flex items-center gap-2 hover:bg-[#FF5533] hover:text-white transition-all cursor-pointer disabled:opacity-60"
          >
            {autoScheduling ? <Loader2 size={14} className="animate-spin" /> : <Brain size={14} />}
            AI Auto-Schedule
          </button>
          <button
            type="button"
            onClick={() => openNewModal()}
            className="flex-1 sm:flex-none justify-center px-4 sm:px-5 py-2.5 bg-gradient-to-r from-[#FF473A] via-[#FF622E] to-[#FF8526] hover:brightness-110 text-white rounded-xl text-xs font-black flex items-center gap-2 transition-all shadow-md shadow-[#FF5533]/25 cursor-pointer"
          >
            <Plus size={14} /> Plan New Post
          </button>
        </div>
      </div>

      {/* Calendar Grid */}
      {view === 'grid' ? (
        <div className="bg-card border border-border rounded-3xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto custom-scrollbar">
            <div className="min-w-[720px]">
              {/* Weekday labels */}
              <div className="grid grid-cols-7 border-b border-border bg-muted/40">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                  <div
                    key={d}
                    className="py-3.5 text-center text-[10px] font-black text-muted-foreground uppercase tracking-[0.2em]"
                  >
                    {d}
                  </div>
                ))}
              </div>

              {/* Days */}
              <div className="grid grid-cols-7">
                {calendarDays.map((day, i) => {
                  const dateStr = day
                    ? `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
                    : '';
                  const posts = day ? getPostsForDay(day) : [];
                  const isToday =
                    day === now.getDate() && month === now.getMonth() && year === now.getFullYear();

                  return (
                    <div
                      key={i}
                      onClick={() => {
                        if (day) openNewModal(dateStr, categoryFilter === 'all' ? 'blog' : categoryFilter);
                      }}
                      className={`group min-h-[140px] p-3 border-r border-b border-border transition-all ${
                        day ? 'cursor-pointer hover:bg-muted/35' : 'bg-muted/15'
                      }`}
                    >
                      {day && (
                        <>
                          <div className="flex items-center justify-between mb-2.5">
                            <span
                              className={`text-xs font-bold ${
                                isToday
                                  ? 'w-6 h-6 bg-gradient-to-r from-[#FF473A] to-[#FF8526] rounded-full flex items-center justify-center text-white shadow-sm shadow-[#FF5533]/30'
                                  : 'text-muted-foreground'
                              }`}
                            >
                              {day}
                            </span>

                            <div className="flex items-center gap-1.5">
                              {day === 1 && (
                                <span className="text-[10px] font-black text-muted-foreground/60 uppercase tracking-widest">
                                  {monthName.slice(0, 3)}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openNewModal(dateStr, categoryFilter === 'all' ? 'blog' : categoryFilter);
                                }}
                                title={`Schedule on ${dateStr}`}
                                className="w-6 h-6 rounded-lg border border-border bg-background/80 text-muted-foreground hover:text-[#FF5533] hover:border-[#FF5533]/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all cursor-pointer"
                              >
                                <Plus size={12} />
                              </button>
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            {posts.map((post) => {
                              const cat = post.category || 'blog';
                              const meta = CATEGORY_META[cat];
                              return (
                                <div
                                  key={post.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openEditModal(post);
                                  }}
                                  className={`p-2 rounded-xl border text-[10px] font-medium leading-tight cursor-pointer hover:scale-[1.01] transition-all ${
                                    post.status === 'published'
                                      ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                                      : post.status === 'generated'
                                        ? 'bg-orange-500/10 border-orange-500/25 text-[#d93818] dark:text-[#FF7A45]'
                                        : 'bg-muted/70 border-border text-foreground'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-1 mb-1">
                                    <span className="inline-flex items-center gap-1 uppercase tracking-tight text-[8px] font-black opacity-75">
                                      <span
                                        className={`w-1.5 h-1.5 rounded-full ${
                                          post.priority === 'high'
                                            ? 'bg-rose-500'
                                            : post.priority === 'medium'
                                              ? 'bg-amber-500'
                                              : 'bg-emerald-500'
                                        }`}
                                      />
                                      {meta.label.split(' ')[0]} · {post.status}
                                    </span>
                                  </div>
                                  <span className="line-clamp-2 font-semibold">{post.title}</span>
                                </div>
                              );
                            })}

                            {posts.length === 0 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openNewModal(dateStr, categoryFilter === 'all' ? 'blog' : categoryFilter);
                                }}
                                className="w-full py-2 border border-dashed border-border rounded-lg text-[10px] font-bold text-muted-foreground/70 hover:border-[#FF5533]/50 hover:text-[#FF5533] transition-all flex items-center justify-center gap-1 opacity-0 group-hover:opacity-100 cursor-pointer"
                              >
                                <Plus size={11} /> Schedule
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* List View */
        <div className="space-y-3">
          {filteredPosts.length === 0 ? (
            <div className="bg-card border border-border rounded-3xl p-12 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-orange-500/10 border border-orange-500/20 text-[#FF5533] flex items-center justify-center mx-auto">
                <CalendarDays size={22} />
              </div>
              <div>
                <h3 className="text-base font-black text-foreground">No content scheduled yet</h3>
                <p className="text-xs text-muted-foreground mt-1">
                  Click any date on the calendar, hit &quot;Plan New Post&quot;, or run AI Auto-Schedule to fill your month.
                </p>
              </div>
              <div className="flex items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={handleAiAutoSchedule}
                  className="px-4 py-2.5 bg-orange-500/10 border border-orange-500/30 text-[#FF5533] rounded-xl text-xs font-black hover:bg-[#FF5533] hover:text-white transition-all cursor-pointer"
                >
                  AI Auto-Schedule
                </button>
                <button
                  type="button"
                  onClick={() => openNewModal()}
                  className="px-4 py-2.5 bg-gradient-to-r from-[#FF473A] to-[#FF8526] text-white rounded-xl text-xs font-black shadow-md cursor-pointer"
                >
                  + Plan New Post
                </button>
              </div>
            </div>
          ) : (
            [...filteredPosts]
              .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
              .map((post) => {
                const cat = post.category || 'blog';
                const meta = CATEGORY_META[cat];
                const Icon = meta.icon;
                return (
                  <div
                    key={post.id}
                    className="bg-card border border-border rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:border-[#FF5533]/35 transition-all shadow-xs"
                  >
                    <div className="flex items-start sm:items-center gap-4 min-w-0">
                      <div
                        className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 ${
                          post.status === 'published'
                            ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-500'
                            : post.status === 'generated'
                              ? 'bg-orange-500/10 border-orange-500/25 text-[#FF5533]'
                              : 'bg-muted border-border text-muted-foreground'
                        }`}
                      >
                        {post.status === 'published' ? <CheckCircle2 size={19} /> : <Icon size={19} />}
                      </div>

                      <div className="min-w-0">
                        <h3 className="font-bold text-sm text-foreground truncate">{post.title}</h3>
                        <div className="flex items-center gap-2.5 flex-wrap mt-1">
                          <span className="text-[11px] text-muted-foreground flex items-center gap-1 font-medium">
                            <Clock size={11} /> {post.date}
                          </span>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${meta.badge}`}>
                            {meta.label}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => handleQuickCycleStatus(e, post)}
                            title="Click to cycle status"
                            className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-md cursor-pointer transition-all ${
                              post.status === 'published'
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                : post.status === 'generated'
                                  ? 'bg-orange-500/15 text-[#d93818] dark:text-[#FF7A45]'
                                  : 'bg-muted text-muted-foreground hover:text-foreground'
                            }`}
                          >
                            {post.status}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Link
                        href={meta.getHref(post)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-orange-500/10 hover:bg-[#FF5533] border border-orange-500/25 text-[#d93818] dark:text-[#FF7A45] hover:text-white rounded-xl text-xs font-bold transition-all"
                      >
                        <span>{meta.actionLabel}</span>
                        <ArrowUpRight size={13} />
                      </Link>
                      <button
                        type="button"
                        onClick={() => openEditModal(post)}
                        className="px-3.5 py-2 bg-muted/60 hover:bg-muted border border-border rounded-xl text-xs font-bold text-foreground transition-all cursor-pointer"
                      >
                        Edit Plan
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeletePost(post.id)}
                        className="p-2 rounded-xl border border-border text-muted-foreground hover:text-rose-500 hover:border-rose-500/30 hover:bg-rose-500/10 transition-all cursor-pointer"
                        title="Delete"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })
          )}
        </div>
      )}

      {/* Summary Footer */}
      <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="bg-gradient-to-br from-orange-500/10 to-amber-500/10 border border-orange-500/20 rounded-3xl p-6">
          <p className="text-[10px] font-black text-muted-foreground uppercase tracking-widest mb-2">Total Scheduled</p>
          <p className="text-3xl font-black text-foreground">{scheduledPosts.length}</p>
        </div>
        <div className="bg-card border border-border rounded-3xl p-6">
          <p className="text-[10px] font-black text-muted-foreground uppercase tracking-widest mb-2">Ready to Publish</p>
          <p className="text-3xl font-black text-[#FF5533]">
            {scheduledPosts.filter((p) => p.status === 'generated').length}
          </p>
        </div>
        <div className="bg-card border border-border rounded-3xl p-6">
          <p className="text-[10px] font-black text-muted-foreground uppercase tracking-widest mb-2">Published This Month</p>
          <p className="text-3xl font-black text-emerald-500">{publishedThisMonth}</p>
        </div>
      </div>

      {/* Interactive Schedule / Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/55 dark:bg-black/75 backdrop-blur-sm"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-3xl border border-border bg-card text-foreground shadow-2xl overflow-hidden max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-1.5 w-full bg-gradient-to-r from-[#FF473A] via-[#FF622E] to-[#FF8526]" />
            <div className="p-6 sm:p-7 space-y-5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-orange-500/10 border border-orange-500/20 text-[#FF5533] flex items-center justify-center">
                    <Sparkles size={18} />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-foreground">
                      {editingId ? 'Edit Scheduled Content' : 'Schedule New Content'}
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      Blogs, social posts, videos, emails & campaigns
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="p-1.5 rounded-xl text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleSavePost} className="space-y-4">
                {savedArticles.length > 0 && !editingId && (
                  <div>
                    <label className="text-[10px] font-black text-muted-foreground uppercase tracking-wider block mb-1.5">
                      Pick from Your Generated Blogs (Optional)
                    </label>
                    <select
                      value={formArticleId || ''}
                      onChange={(e) => handlePickExistingArticle(e.target.value)}
                      className="w-full bg-muted/50 border border-border rounded-xl px-3.5 py-2.5 text-xs text-foreground outline-none focus:border-[#FF5533]"
                    >
                      <option value="">-- Or write a custom topic below --</option>
                      {savedArticles.slice(0, 25).map((art) => (
                        <option key={art.id} value={art.id}>
                          {art.title}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="text-[10px] font-black text-muted-foreground uppercase tracking-wider block mb-1.5">
                    Title / Topic *
                  </label>
                  <input
                    type="text"
                    required
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    placeholder="e.g., How to Launch an Ecommerce Brand in 2026"
                    className="w-full bg-muted/50 border border-border rounded-xl px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none focus:border-[#FF5533]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] font-black text-muted-foreground uppercase tracking-wider block mb-1.5">
                      Content Type
                    </label>
                    <select
                      value={formCategory}
                      onChange={(e) => setFormCategory(e.target.value as ContentCategory)}
                      className="w-full bg-muted/50 border border-border rounded-xl px-3.5 py-2.5 text-xs font-semibold text-foreground outline-none focus:border-[#FF5533]"
                    >
                      <option value="blog">Blog Article</option>
                      <option value="social">Social Media Post</option>
                      <option value="video">Video / Reels Script</option>
                      <option value="email">Email Campaign</option>
                      <option value="campaign">Marketing Campaign</option>
                      <option value="other">Other Content</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-[10px] font-black text-muted-foreground uppercase tracking-wider block mb-1.5">
                      Scheduled Date *
                    </label>
                    <input
                      type="date"
                      required
                      value={formDate}
                      onChange={(e) => setFormDate(e.target.value)}
                      className="w-full bg-muted/50 border border-border rounded-xl px-3.5 py-2.5 text-xs font-semibold text-foreground outline-none focus:border-[#FF5533]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-[10px] font-black text-muted-foreground uppercase tracking-wider block mb-1.5">
                      Target Keyword
                    </label>
                    <input
                      type="text"
                      value={formKeyword}
                      onChange={(e) => setFormKeyword(e.target.value)}
                      placeholder="Primary keyword"
                      className="w-full bg-muted/50 border border-border rounded-xl px-3 py-2 text-xs text-foreground outline-none focus:border-[#FF5533]"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-black text-muted-foreground uppercase tracking-wider block mb-1.5">
                      Priority
                    </label>
                    <select
                      value={formPriority}
                      onChange={(e) => setFormPriority(e.target.value as ScheduledPost['priority'])}
                      className="w-full bg-muted/50 border border-border rounded-xl px-3 py-2 text-xs font-semibold text-foreground outline-none focus:border-[#FF5533]"
                    >
                      <option value="high">High</option>
                      <option value="medium">Medium</option>
                      <option value="low">Low</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-black text-muted-foreground uppercase tracking-wider block mb-1.5">
                      Status
                    </label>
                    <select
                      value={formStatus}
                      onChange={(e) => setFormStatus(e.target.value as ScheduledPost['status'])}
                      className="w-full bg-muted/50 border border-border rounded-xl px-3 py-2 text-xs font-semibold text-foreground outline-none focus:border-[#FF5533]"
                    >
                      <option value="planned">Planned</option>
                      <option value="generated">Generated</option>
                      <option value="published">Published</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="text-[10px] font-black text-muted-foreground uppercase tracking-wider block mb-1.5">
                    Channel / Brief Notes (Optional)
                  </label>
                  <textarea
                    rows={2}
                    value={formNotes}
                    onChange={(e) => setFormNotes(e.target.value)}
                    placeholder="WordPress blog, Facebook/LinkedIn promo, target CTA..."
                    className="w-full bg-muted/50 border border-border rounded-xl px-3.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/60 outline-none focus:border-[#FF5533] resize-none"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border">
                  <div className="flex items-center gap-2">
                    {editingId && (
                      <button
                        type="button"
                        onClick={() => void handleDeletePost(editingId)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-rose-500/25 bg-rose-500/10 text-rose-500 text-xs font-bold hover:bg-rose-500 hover:text-white transition-all cursor-pointer"
                      >
                        <Trash2 size={13} /> Delete
                      </button>
                    )}
                    {formTitle.trim() && (
                      <Link
                        href={CATEGORY_META[formCategory].getHref({
                          articleId: formArticleId,
                          keyword: formKeyword,
                          title: formTitle,
                        })}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-[#FF5533]/30 bg-orange-500/10 text-[#d93818] dark:text-[#FF7A45] text-xs font-bold hover:bg-[#FF5533] hover:text-white transition-all"
                      >
                        <span>{CATEGORY_META[formCategory].actionLabel}</span>
                        <ArrowUpRight size={13} />
                      </Link>
                    )}
                  </div>

                  <div className="flex items-center gap-2 ml-auto">
                    <button
                      type="button"
                      onClick={() => setModalOpen(false)}
                      className="px-4 py-2.5 rounded-xl border border-border bg-muted/50 text-xs font-bold text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#FF473A] via-[#FF622E] to-[#FF8526] text-white text-xs font-black shadow-lg shadow-[#FF5533]/25 hover:brightness-110 transition-all cursor-pointer disabled:opacity-50"
                    >
                      {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                      {editingId ? 'Save Changes' : 'Save Schedule'}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

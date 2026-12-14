import { NextResponse } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase';
import { verifyAdminSession } from '../auth/route';

interface UserStats {
  words: number;
  articles: number;
  keywords: number;
  marketing: number;
  audits: number;
  bookmarks: number;
  brandConfigured: boolean;
  lastActivityAt: string | null;
}

interface ActivityEvent {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  type: 'article' | 'keyword' | 'marketing' | 'audit' | 'bookmark' | 'brand';
  title: string;
  detail: string;
  timestamp: string;
}

interface DailyPoint {
  date: string;
  label: string;
  words: number;
  actions: number;
}

const MOCK_USERS = [
  {
    id: 'u-1',
    email: 'najmol@growthpilot.com',
    full_name: 'NAJMOL HASAN',
    username: 'najmolhasan',
    plan: 'Plus',
    role: 'admin',
    created_at: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
    stats: { words: 12500, articles: 6, keywords: 15, marketing: 12, audits: 3, bookmarks: 5, brandConfigured: true, lastActivityAt: new Date().toISOString() },
  },
  {
    id: 'u-2',
    email: 'sarah.c@design.co',
    full_name: 'Sarah Connor',
    username: 'sarah_designer',
    plan: 'Trial',
    role: 'user',
    created_at: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString(),
    stats: { words: 3200, articles: 2, keywords: 2, marketing: 1, audits: 1, bookmarks: 2, brandConfigured: true, lastActivityAt: new Date(Date.now() - 86400000).toISOString() },
  },
];

function buildEmptyStats(): UserStats {
  return {
    words: 0,
    articles: 0,
    keywords: 0,
    marketing: 0,
    audits: 0,
    bookmarks: 0,
    brandConfigured: false,
    lastActivityAt: null,
  };
}

function buildLast7Days(): DailyPoint[] {
  const days: DailyPoint[] = [];
  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date(Date.now() - offset * 24 * 60 * 60 * 1000);
    const iso = d.toISOString().slice(0, 10);
    const label = offset === 0 ? 'Today' : d.toLocaleDateString('en-US', { weekday: 'short' });
    days.push({ date: iso, label, words: 0, actions: 0 });
  }
  return days;
}

function buildInsights(
  users: Array<{ id: string; email: string; full_name: string; stats: UserStats }>,
  events: ActivityEvent[],
  daily: DailyPoint[]
) {
  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const activeUsers7d = users.filter(
    (u) => u.stats.lastActivityAt && new Date(u.stats.lastActivityAt).getTime() >= sevenDaysAgo
  ).length;

  return {
    totalArticles: users.reduce((s, u) => s + u.stats.articles, 0),
    totalWords: users.reduce((s, u) => s + u.stats.words, 0),
    totalKeywords: users.reduce((s, u) => s + u.stats.keywords, 0),
    totalMarketing: users.reduce((s, u) => s + u.stats.marketing, 0),
    totalAudits: users.reduce((s, u) => s + u.stats.audits, 0),
    totalBookmarks: users.reduce((s, u) => s + u.stats.bookmarks, 0),
    brandConfiguredUsers: users.filter((u) => u.stats.brandConfigured).length,
    activeUsers7d,
    dailyActivity: daily,
    recentActivity: events
      .sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime())
      .slice(0, 50),
  };
}

async function safeSelect(
  supabase: NonNullable<ReturnType<typeof getSupabaseServerClient>>,
  table: string,
  columns: string
) {
  try {
    const res = await supabase.from(table).select(columns).limit(1000);
    if (res.error) return [];
    return (res.data || []) as unknown as Array<Record<string, unknown>>;
  } catch {
    return [];
  }
}

function touchLatest(stats: UserStats, ts?: string | null) {
  if (!ts) return;
  if (!stats.lastActivityAt || new Date(ts).getTime() > new Date(stats.lastActivityAt).getTime()) {
    stats.lastActivityAt = ts;
  }
}

export async function GET(request: Request) {
  const isAdmin = await verifyAdminSession(request);
  if (!isAdmin) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const supabase = getSupabaseServerClient();
    if (!supabase) {
      return NextResponse.json({
        success: true,
        users: MOCK_USERS,
        insights: buildInsights(MOCK_USERS, [], buildLast7Days()),
        isMock: true,
      });
    }

    const { data, error } = await supabase.auth.admin.listUsers();
    if (error || !data?.users) {
      return NextResponse.json({
        success: true,
        users: MOCK_USERS,
        insights: buildInsights(MOCK_USERS, [], buildLast7Days()),
        isMock: true,
      });
    }

    const userLookup = new Map<string, { name: string; email: string }>();
    const statsMap = new Map<string, UserStats>();
    for (const user of data.users) {
      const meta = (user.user_metadata || {}) as Record<string, unknown>;
      userLookup.set(user.id, {
        name: String(meta.full_name || meta.name || user.email?.split('@')[0] || 'User'),
        email: String(user.email || ''),
      });
      statsMap.set(user.id, buildEmptyStats());
    }

    const [articles, keywordReports, marketingAssets, trendBookmarks, brandProfiles] = await Promise.all([
      safeSelect(supabase, 'articles', 'id,user_id,seo_title,keyword,word_count,generation_settings,created_at'),
      safeSelect(supabase, 'keyword_reports', 'id,user_id,topic,report,created_at'),
      safeSelect(supabase, 'marketing_assets', 'id,user_id,tool,title,inputs,result,created_at'),
      safeSelect(supabase, 'trend_bookmarks', 'id,user_id,title,trend_payload,created_at'),
      safeSelect(supabase, 'brand_profiles', 'user_id,profile,updated_at'),
    ]);

    const daily = buildLast7Days();
    const dailyMap = new Map(daily.map((d) => [d.date, d]));
    const events: ActivityEvent[] = [];

    const recordDay = (ts: string | undefined, wordsDelta = 0) => {
      if (!ts) return;
      const point = dailyMap.get(String(ts).slice(0, 10));
      if (point) {
        point.actions += 1;
        point.words += wordsDelta;
      }
    };

    const getOwnerIdentity = (uid?: string | null) => {
      if (!uid) return { userId: 'unassigned', userName: 'Unassigned', userEmail: '' };
      const u = userLookup.get(uid);
      return {
        userId: uid,
        userName: u?.name || 'User',
        userEmail: u?.email || '',
      };
    };

    // 1. Primary articles
    for (const row of articles) {
      const genSettings = (row.generation_settings || {}) as Record<string, unknown>;
      const ownerId = String(row.user_id || genSettings.owner_user_id || '');
      const wc = Number(row.word_count || 0);
      const createdAt = String(row.created_at || '');
      recordDay(createdAt, wc);

      if (ownerId && statsMap.has(ownerId)) {
        const s = statsMap.get(ownerId)!;
        s.articles += 1;
        s.words += wc;
        touchLatest(s, createdAt);
      }

      const idInfo = getOwnerIdentity(ownerId);
      events.push({
        id: `art_${String(row.id)}`,
        ...idInfo,
        type: 'article',
        title: String(row.seo_title || row.keyword || 'Generated SEO Article'),
        detail: `${wc.toLocaleString()} words${row.keyword ? ` · "${String(row.keyword)}"` : ''}`,
        timestamp: createdAt,
      });
    }

    // 2. Keyword reports
    for (const row of keywordReports) {
      const reportObj = (row.report || {}) as Record<string, unknown>;
      const ownerId = String(row.user_id || reportObj._owner_user_id || '');
      const createdAt = String(row.created_at || '');
      recordDay(createdAt, 0);

      if (ownerId && statsMap.has(ownerId)) {
        const s = statsMap.get(ownerId)!;
        s.keywords += 1;
        touchLatest(s, createdAt);
      }

      const idInfo = getOwnerIdentity(ownerId);
      events.push({
        id: `kw_${String(row.id)}`,
        ...idInfo,
        type: 'keyword',
        title: `Keyword Report: ${String(row.topic || 'Topic')}`,
        detail: 'Keyword & SERP intelligence search',
        timestamp: createdAt,
      });
    }

    // 3. Marketing assets (including fallback stored tools)
    for (const row of marketingAssets) {
      const ownerId = String(row.user_id || '');
      const tool = String(row.tool || '');
      const createdAt = String(row.created_at || '');

      if (tool.startsWith('workspace:')) {
        if (ownerId && statsMap.has(ownerId)) {
          touchLatest(statsMap.get(ownerId)!, createdAt);
        }
        continue;
      }

      if (tool === 'seo_article') {
        const inputs = (row.inputs || {}) as Record<string, unknown>;
        const wc = Number(inputs.wordCount || 0);
        recordDay(createdAt, wc);
        if (ownerId && statsMap.has(ownerId)) {
          const s = statsMap.get(ownerId)!;
          s.articles += 1;
          s.words += wc;
          touchLatest(s, createdAt);
        }
        events.push({
          id: `artf_${String(row.id)}`,
          ...getOwnerIdentity(ownerId),
          type: 'article',
          title: String(row.title || 'Generated SEO Article'),
          detail: `${wc.toLocaleString()} words`,
          timestamp: createdAt,
        });
        continue;
      }

      if (tool === 'keyword_report') {
        recordDay(createdAt, 0);
        if (ownerId && statsMap.has(ownerId)) {
          const s = statsMap.get(ownerId)!;
          s.keywords += 1;
          touchLatest(s, createdAt);
        }
        events.push({
          id: `kwf_${String(row.id)}`,
          ...getOwnerIdentity(ownerId),
          type: 'keyword',
          title: `Keyword Report: ${String(row.title || 'Topic')}`,
          detail: 'Keyword intelligence search',
          timestamp: createdAt,
        });
        continue;
      }

      if (tool === 'trend_bookmark') {
        if (ownerId && statsMap.has(ownerId)) {
          const s = statsMap.get(ownerId)!;
          s.bookmarks += 1;
          touchLatest(s, createdAt);
        }
        continue;
      }

      if (tool === 'website_analyzer') {
        recordDay(createdAt, 0);
        if (ownerId && statsMap.has(ownerId)) {
          const s = statsMap.get(ownerId)!;
          s.audits += 1;
          s.marketing += 1;
          touchLatest(s, createdAt);
        }
        events.push({
          id: `aud_${String(row.id)}`,
          ...getOwnerIdentity(ownerId),
          type: 'audit',
          title: String(row.title || 'Website SEO Audit'),
          detail: 'Technical & content audit scan',
          timestamp: createdAt,
        });
        continue;
      }

      recordDay(createdAt, 0);
      if (ownerId && statsMap.has(ownerId)) {
        const s = statsMap.get(ownerId)!;
        s.marketing += 1;
        touchLatest(s, createdAt);
      }
      events.push({
        id: `mkt_${String(row.id)}`,
        ...getOwnerIdentity(ownerId),
        type: 'marketing',
        title: String(row.title || 'Marketing Asset'),
        detail: `Tool: ${tool.replace(/_/g, ' ')}`,
        timestamp: createdAt,
      });
    }

    // 4. Trend bookmarks
    for (const row of trendBookmarks) {
      const payload = (row.trend_payload || {}) as Record<string, unknown>;
      const ownerId = String(row.user_id || payload._owner_user_id || '');
      const createdAt = String(row.created_at || '');
      if (ownerId && statsMap.has(ownerId)) {
        const s = statsMap.get(ownerId)!;
        s.bookmarks += 1;
        touchLatest(s, createdAt);
      }
      events.push({
        id: `bmk_${String(row.id)}`,
        ...getOwnerIdentity(ownerId),
        type: 'bookmark',
        title: String(row.title || 'Saved Trend Bookmark'),
        detail: 'Trend intelligence saved',
        timestamp: createdAt,
      });
    }

    // 5. Brand profiles
    for (const row of brandProfiles) {
      const ownerId = String(row.user_id || '');
      const updatedAt = String(row.updated_at || '');
      const prof = (row.profile || {}) as Record<string, unknown>;
      const hasBrand = Object.values(prof).some((v) => typeof v === 'string' && v.trim().length > 0);
      if (ownerId && statsMap.has(ownerId) && hasBrand) {
        const s = statsMap.get(ownerId)!;
        s.brandConfigured = true;
        touchLatest(s, updatedAt);
        events.push({
          id: `brd_${ownerId}`,
          ...getOwnerIdentity(ownerId),
          type: 'brand',
          title: String(prof.businessName || 'Brand Brain Profile'),
          detail: 'Brand Brain updated',
          timestamp: updatedAt,
        });
      }
    }

    const users = data.users.map((user: any) => {
      const meta = user.user_metadata || {};
      const createdAt = new Date(user.created_at);
      const diffDays = Math.floor((Date.now() - createdAt.getTime()) / (1000 * 60 * 60 * 24));
      const realStats = statsMap.get(user.id) || buildEmptyStats();

      return {
        id: user.id,
        email: user.email || '',
        full_name: meta.full_name || meta.name || 'Anonymous User',
        username: meta.username || user.email?.split('@')[0] || 'user',
        plan: meta.plan || (diffDays > 7 ? 'Trial ended' : 'Trial'),
        role: meta.role || 'user',
        created_at: user.created_at,
        last_sign_in: user.last_sign_in_at,
        stats: realStats,
      };
    });

    return NextResponse.json({
      success: true,
      users,
      insights: buildInsights(users, events, daily),
      isMock: false,
    });
  } catch {
    return NextResponse.json({
      success: true,
      users: MOCK_USERS,
      insights: buildInsights(MOCK_USERS, [], buildLast7Days()),
      isMock: true,
    });
  }
}

export async function PUT(request: Request) {
  const isAdmin = await verifyAdminSession(request);
  if (!isAdmin) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const { userId, plan, role, full_name, username } = body;

    if (!userId) {
      return NextResponse.json({ success: false, error: 'User ID is required' }, { status: 400 });
    }

    const supabase = getSupabaseServerClient();
    if (!supabase) {
      return NextResponse.json({ success: true, isMock: true, message: 'Mock update (no service role key)' });
    }

    const userMetadataUpdates: Record<string, unknown> = {};
    if (plan !== undefined) userMetadataUpdates.plan = plan;
    if (role !== undefined) userMetadataUpdates.role = role;
    if (full_name !== undefined) userMetadataUpdates.full_name = full_name;
    if (username !== undefined) userMetadataUpdates.username = username;

    const { data, error } = await supabase.auth.admin.updateUserById(userId, {
      user_metadata: userMetadataUpdates,
    });

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, isMock: false, user: data.user });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Update failed' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const isAdmin = await verifyAdminSession(request);
  if (!isAdmin) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const userId = searchParams.get('userId');

    if (!userId) {
      return NextResponse.json({ success: false, error: 'User ID is required' }, { status: 400 });
    }

    const supabase = getSupabaseServerClient();
    if (!supabase) {
      return NextResponse.json({ success: true, isMock: true });
    }

    const { error } = await supabase.auth.admin.deleteUser(userId);
    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

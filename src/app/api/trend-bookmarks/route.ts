import { NextResponse } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase';
import { getRequestUserId } from '@/lib/supabase-auth';

type TrendPayload = {
  title: string;
  proposedTitle?: string;
  link: string;
  pubDate?: string;
  sourceName?: string;
  sourceCategory?: string;
  language?: string;
  topic?: string;
  score?: number;
  opportunityType?: string;
  targetKeyword?: string;
  reason?: string;
};

const FALLBACK_TOOL = 'trend_bookmark';

function mapBookmark(row: Record<string, unknown>) {
  const payload = (row.trend_payload || {}) as Record<string, unknown>;
  return {
    ...payload,
    id: row.id,
    title: row.title,
    proposedTitle: row.proposed_title,
    link: row.link,
    sourceName: row.source_name,
    sourceCategory: row.source_category,
    topic: row.topic,
    language: payload.language || row.language || 'English',
    score: row.score,
    opportunityType: row.opportunity_type,
    targetKeyword: row.target_keyword,
    reason: row.reason,
    pubDate: payload.pubDate || row.created_at,
  };
}

function isMissingColumnError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  return error.code === '42703' || Boolean(error.message?.toLowerCase().includes('user_id'));
}

export async function GET(request: Request) {
  const auth = await getRequestUserId(request);
  if (!auth.userId) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  }

  const supabase = getSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ success: false, error: 'Supabase is not configured.' }, { status: 503 });
  }

  const bookmarks: Record<string, unknown>[] = [];
  const seenLinks = new Set<string>();

  const primary = await supabase
    .from('trend_bookmarks')
    .select('*')
    .eq('user_id', auth.userId)
    .order('created_at', { ascending: false })
    .limit(100);

  if (!primary.error && primary.data) {
    for (const row of primary.data) {
      const mapped = mapBookmark(row as Record<string, unknown>);
      bookmarks.push(mapped);
      if (mapped.link) seenLinks.add(String(mapped.link));
    }
  } else if (isMissingColumnError(primary.error)) {
    const tagRes = await supabase
      .from('trend_bookmarks')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);

    if (!tagRes.error && tagRes.data) {
      for (const row of tagRes.data as Array<Record<string, unknown>>) {
        const payload = (row.trend_payload || {}) as Record<string, unknown>;
        if (payload._owner_user_id === auth.userId) {
          const mapped = mapBookmark(row);
          bookmarks.push(mapped);
          if (mapped.link) seenLinks.add(String(mapped.link));
        }
      }
    }
  }

  const assetRes = await supabase
    .from('marketing_assets')
    .select('*')
    .eq('user_id', auth.userId)
    .eq('tool', FALLBACK_TOOL)
    .order('created_at', { ascending: false })
    .limit(100);

  if (!assetRes.error && assetRes.data) {
    for (const row of assetRes.data) {
      const trend = (row.result || {}) as Record<string, unknown>;
      const link = String(trend.link || '');
      if (link && !seenLinks.has(link)) {
        seenLinks.add(link);
        bookmarks.push({ ...trend, id: row.id });
      }
    }
  }

  return NextResponse.json({ success: true, bookmarks });
}

export async function POST(request: Request) {
  const auth = await getRequestUserId(request);
  if (!auth.userId) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  }

  const supabase = getSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ success: false, error: 'Supabase is not configured.' }, { status: 503 });
  }

  const trend = (await request.json()) as TrendPayload;
  if (!trend.title || !trend.link) {
    return NextResponse.json({ success: false, error: 'Trend title and link are required.' }, { status: 400 });
  }

  const taggedPayload = { ...trend, _owner_user_id: auth.userId };

  // Avoid global link collisions across users by querying (user_id, link) first
  const existingUserBookmark = await supabase
    .from('trend_bookmarks')
    .select('*')
    .eq('user_id', auth.userId)
    .eq('link', trend.link)
    .maybeSingle();

  if (!existingUserBookmark.error && existingUserBookmark.data) {
    return NextResponse.json({
      success: true,
      bookmark: mapBookmark(existingUserBookmark.data as Record<string, unknown>),
    });
  }

  const insertRes = await supabase
    .from('trend_bookmarks')
    .insert({
      user_id: auth.userId,
      title: trend.title,
      proposed_title: trend.proposedTitle || null,
      link: trend.link,
      source_name: trend.sourceName || null,
      source_category: trend.sourceCategory || null,
      topic: trend.topic || null,
      language: trend.language || null,
      score: trend.score || 0,
      opportunity_type: trend.opportunityType || null,
      target_keyword: trend.targetKeyword || null,
      reason: trend.reason || null,
      trend_payload: taggedPayload,
    })
    .select('*')
    .single();

  if (!insertRes.error && insertRes.data) {
    return NextResponse.json({
      success: true,
      bookmark: mapBookmark(insertRes.data as Record<string, unknown>),
    });
  }

  // Fallback to per-user storage in marketing_assets (handles unmigrated schema OR unique link constraint)
  const existingAsset = await supabase
    .from('marketing_assets')
    .select('*')
    .eq('user_id', auth.userId)
    .eq('tool', FALLBACK_TOOL)
    .eq('inputs->>link', trend.link)
    .maybeSingle();

  if (existingAsset.data) {
    return NextResponse.json({
      success: true,
      bookmark: { ...(existingAsset.data.result as Record<string, unknown>), id: existingAsset.data.id },
    });
  }

  const assetInsert = await supabase
    .from('marketing_assets')
    .insert({
      user_id: auth.userId,
      tool: FALLBACK_TOOL,
      title: trend.title,
      language: trend.language || 'English',
      inputs: { link: trend.link },
      brand_snapshot: {},
      result: taggedPayload,
    })
    .select('*')
    .single();

  if (assetInsert.error || !assetInsert.data) {
    return NextResponse.json(
      { success: false, error: assetInsert.error?.message || insertRes.error?.message || 'Save failed' },
      { status: 500 }
    );
  }

  return NextResponse.json({
    success: true,
    bookmark: { ...trend, id: assetInsert.data.id },
  });
}

export async function DELETE(request: Request) {
  const auth = await getRequestUserId(request);
  if (!auth.userId) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  }

  const supabase = getSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ success: false, error: 'Supabase is not configured.' }, { status: 503 });
  }

  const { link } = (await request.json()) as { link?: string };
  if (!link) {
    return NextResponse.json({ success: false, error: 'Bookmark link is required.' }, { status: 400 });
  }

  const primaryDel = await supabase
    .from('trend_bookmarks')
    .delete()
    .eq('user_id', auth.userId)
    .eq('link', link);

  if (primaryDel.error && isMissingColumnError(primaryDel.error)) {
    await supabase
      .from('trend_bookmarks')
      .delete()
      .eq('trend_payload->>_owner_user_id', auth.userId)
      .eq('link', link);
  }

  await supabase
    .from('marketing_assets')
    .delete()
    .eq('user_id', auth.userId)
    .eq('tool', FALLBACK_TOOL)
    .eq('inputs->>link', link);

  return NextResponse.json({ success: true });
}

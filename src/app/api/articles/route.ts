import { NextResponse } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase';
import { getRequestUserId } from '@/lib/supabase-auth';

type ArticlePayload = {
  id?: string;
  title?: string;
  keyword?: string;
  date?: string;
  wordCount?: number;
  status?: 'published' | 'draft';
  slug?: string;
  fullData?: {
    data?: {
      seo_title?: string;
      meta_description?: string;
      slug?: string;
      article_html?: string;
      word_count?: number;
      keyword_density_percent?: number;
      og_tags?: Record<string, string>;
      schema?: Record<string, unknown>;
      table_of_contents?: string[];
      lsi_keywords?: string[];
      images?: unknown[];
      internal_link_placeholders?: string[];
      external_link_placeholders?: string[];
      seo_audit?: Record<string, boolean>;
      mode_audit?: unknown;
      generation_settings?: unknown;
    };
    keyword?: string;
    mode?: string;
    mode_name?: string;
  };
};

const FALLBACK_ARTICLE_TOOL = 'seo_article';

function toArticleSummary(row: Record<string, unknown>, summaryOnly = false) {
  const base = {
    id: String(row.id),
    title: String(row.seo_title || 'Untitled Article'),
    keyword: String(row.keyword || ''),
    date: row.created_at ? new Date(String(row.created_at)).toLocaleDateString() : '',
    createdAt: String(row.created_at || ''),
    wordCount: Number(row.word_count || 0),
    status: String(row.status || 'draft'),
    slug: String(row.slug || ''),
  };

  if (summaryOnly) {
    return base;
  }

  return {
    ...base,
    fullData: {
      data: {
        seo_title: row.seo_title,
        meta_description: row.meta_description,
        slug: row.slug,
        article_html: row.article_html,
        word_count: row.word_count,
        keyword_density_percent: row.keyword_density_percent,
        og_tags: row.og_tags,
        schema: row.schema,
        table_of_contents: row.table_of_contents,
        lsi_keywords: row.lsi_keywords,
        images: row.images,
        internal_link_placeholders: row.internal_link_placeholders,
        external_link_placeholders: row.external_link_placeholders,
        seo_audit: row.seo_audit,
        mode_audit: row.mode_audit,
        generation_settings: row.generation_settings,
      },
      keyword: row.keyword,
      mode: row.mode,
      mode_name: row.mode_name,
    },
  };
}

function assetRowToArticleSummary(row: Record<string, unknown>, summaryOnly = false) {
  const result = (row.result || {}) as Record<string, unknown>;
  const fullData = (result.fullData || {}) as Record<string, unknown>;
  const data = (fullData.data || {}) as Record<string, unknown>;
  const inputs = (row.inputs || {}) as Record<string, unknown>;
  const base = {
    id: String(row.id),
    title: String(data.seo_title || row.title || 'Untitled Article'),
    keyword: String(inputs.keyword || fullData.keyword || ''),
    date: row.created_at ? new Date(String(row.created_at)).toLocaleDateString() : '',
    createdAt: String(row.created_at || ''),
    wordCount: Number(data.word_count || inputs.wordCount || 0),
    status: String(inputs.status || 'draft'),
    slug: String(data.slug || inputs.slug || ''),
  };

  if (summaryOnly) {
    return base;
  }

  return {
    ...base,
    fullData: {
      data: {
        seo_title: data.seo_title,
        meta_description: data.meta_description,
        slug: data.slug,
        article_html: data.article_html,
        word_count: data.word_count,
        keyword_density_percent: data.keyword_density_percent,
        og_tags: data.og_tags,
        schema: data.schema,
        table_of_contents: data.table_of_contents,
        lsi_keywords: data.lsi_keywords,
        images: data.images,
        internal_link_placeholders: data.internal_link_placeholders,
        external_link_placeholders: data.external_link_placeholders,
        seo_audit: data.seo_audit,
        mode_audit: data.mode_audit,
        generation_settings: data.generation_settings,
      },
      keyword: fullData.keyword,
      mode: fullData.mode,
      mode_name: fullData.mode_name,
    },
  };
}

function isMissingColumnError(error: { code?: string; message?: string } | null, column = 'user_id') {
  if (!error) return false;
  return error.code === '42703' || Boolean(error.message?.toLowerCase().includes(column));
}

function withOwnerSettings(settings: unknown, userId: string) {
  if (settings && typeof settings === 'object' && !Array.isArray(settings)) {
    return { ...(settings as Record<string, unknown>), owner_user_id: userId };
  }
  return { owner_user_id: userId };
}

function getOwnerFromSettings(row: Record<string, unknown>): string | null {
  const gs = row.generation_settings;
  if (gs && typeof gs === 'object' && !Array.isArray(gs)) {
    const owner = (gs as Record<string, unknown>).owner_user_id;
    return typeof owner === 'string' && owner ? owner : null;
  }
  return null;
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

  const { searchParams } = new URL(request.url);
  const summaryOnly = searchParams.get('summary') === '1';

  const isAdmin = auth.user?.user_metadata?.role === 'admin';
  const collected: ReturnType<typeof toArticleSummary>[] = [];

  // 1. Primary `articles` table — strictly isolated by user_id
  // Keep `select('*')` to never crash with 42703 if optional columns don't exist in older schemas
  let query = supabase.from('articles').select('*');
  if (isAdmin) {
    query = query.or(`user_id.eq.${auth.userId},user_id.is.null`);
  } else {
    query = query.eq('user_id', auth.userId);
  }

  const primaryRes = await query.order('created_at', { ascending: false }).limit(100);

  if (!primaryRes.error && primaryRes.data) {
    for (const row of primaryRes.data as Record<string, unknown>[]) {
      const tagOwner = getOwnerFromSettings(row);
      const rowUserId = row.user_id ? String(row.user_id) : null;
      // Guarantee strict isolation: never expose another user's tagged fallback row
      if (rowUserId && rowUserId !== auth.userId) continue;
      if (!rowUserId && tagOwner && tagOwner !== auth.userId) continue;
      collected.push(toArticleSummary(row, summaryOnly));
    }
  } else if (isMissingColumnError(primaryRes.error)) {
    // Unmigrated table without user_id column — filter strictly in JS via generation_settings.owner_user_id
    const tagRes = await supabase
      .from('articles')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);

    if (!tagRes.error && tagRes.data) {
      for (const row of tagRes.data as Record<string, unknown>[]) {
        const tagOwner = getOwnerFromSettings(row);
        if (tagOwner === auth.userId || (isAdmin && !tagOwner)) {
          collected.push(toArticleSummary(row, summaryOnly));
        }
      }
    }
  }

  // 2. Resilient fallback articles stored in marketing_assets
  const assetColumns = summaryOnly
    ? 'id,user_id,tool,title,language,inputs,created_at'
    : '*';
  const assetRes = await supabase
    .from('marketing_assets')
    .select(assetColumns)
    .eq('user_id', auth.userId)
    .eq('tool', FALLBACK_ARTICLE_TOOL)
    .order('created_at', { ascending: false })
    .limit(100);

  if (!assetRes.error && assetRes.data) {
    const existingIds = new Set(collected.map((a) => a.id));
    for (const row of assetRes.data as unknown as Record<string, unknown>[]) {
      const mapped = assetRowToArticleSummary(row, summaryOnly);
      if (!existingIds.has(mapped.id)) {
        collected.push(mapped);
      }
    }
  }

  collected.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

  return NextResponse.json({
    success: true,
    articles: collected,
  });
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

  const payload = (await request.json()) as ArticlePayload;
  const article = payload.fullData;
  const data = article?.data;

  if (!data?.article_html) {
    return NextResponse.json({ success: false, error: 'Article content is missing.' }, { status: 400 });
  }

  const ownerSettings = withOwnerSettings(data.generation_settings, auth.userId);
  const languageValue =
    typeof data.generation_settings === 'object' &&
    data.generation_settings &&
    'language' in data.generation_settings
      ? String((data.generation_settings as { language?: string }).language || 'English')
      : 'English';

  const insertData: Record<string, unknown> = {
    user_id: auth.userId,
    keyword: payload.keyword || article?.keyword || '',
    mode: article?.mode || null,
    mode_name: article?.mode_name || null,
    language: languageValue,
    seo_title: data.seo_title || payload.title || 'Untitled Article',
    meta_description: data.meta_description || '',
    slug: data.slug || payload.slug || '',
    article_html: data.article_html,
    word_count: data.word_count || payload.wordCount || 0,
    keyword_density_percent: data.keyword_density_percent || 0,
    og_tags: data.og_tags || {},
    schema: data.schema || {},
    table_of_contents: data.table_of_contents || [],
    lsi_keywords: data.lsi_keywords || [],
    images: data.images || [],
    internal_link_placeholders: data.internal_link_placeholders || [],
    external_link_placeholders: data.external_link_placeholders || [],
    seo_audit: data.seo_audit || {},
    mode_audit: data.mode_audit || null,
    generation_settings: ownerSettings,
    status: payload.status || 'draft',
  };

  let { data: inserted, error } = await supabase
    .from('articles')
    .insert(insertData)
    .select('*')
    .single();

  if (error && isMissingColumnError(error, 'user_id')) {
    delete insertData.user_id;
    const retry = await supabase
      .from('articles')
      .insert(insertData)
      .select('*')
      .single();
    inserted = retry.data;
    error = retry.error;
  }

  if (error) {
    const assetInsert = await supabase
      .from('marketing_assets')
      .insert({
        user_id: auth.userId,
        tool: FALLBACK_ARTICLE_TOOL,
        title: String(data.seo_title || payload.title || 'Untitled Article'),
        language: languageValue,
        inputs: {
          keyword: payload.keyword || article?.keyword || '',
          slug: data.slug || payload.slug || '',
          wordCount: data.word_count || payload.wordCount || 0,
          status: payload.status || 'draft',
        },
        brand_snapshot: {},
        result: {
          fullData: {
            ...article,
            data: {
              ...data,
              generation_settings: ownerSettings,
            },
          },
        },
      })
      .select('*')
      .single();

    if (assetInsert.error || !assetInsert.data) {
      return NextResponse.json(
        { success: false, error: assetInsert.error?.message || error.message },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      article: assetRowToArticleSummary(assetInsert.data as Record<string, unknown>),
    });
  }

  return NextResponse.json({ success: true, article: toArticleSummary(inserted) });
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

  const { id } = (await request.json()) as { id?: string };
  if (!id) {
    return NextResponse.json({ success: false, error: 'Article id is required.' }, { status: 400 });
  }

  const isAdmin = auth.user?.user_metadata?.role === 'admin';
  let query = supabase.from('articles').delete().eq('id', id);
  if (!isAdmin) {
    query = query.eq('user_id', auth.userId);
  }

  let { error } = await query;
  if (error && isMissingColumnError(error, 'user_id')) {
    const check = await supabase.from('articles').select('*').eq('id', id).maybeSingle();
    const row = check.data as Record<string, unknown> | null;
    if (row) {
      const owner = getOwnerFromSettings(row);
      if (isAdmin || owner === auth.userId) {
        const delRes = await supabase.from('articles').delete().eq('id', id);
        error = delRes.error;
      }
    } else {
      error = null;
    }
  }

  let assetDelete = supabase
    .from('marketing_assets')
    .delete()
    .eq('id', id)
    .eq('tool', FALLBACK_ARTICLE_TOOL);
  if (!isAdmin) {
    assetDelete = assetDelete.eq('user_id', auth.userId);
  }
  await assetDelete;

  if (error && error.code !== '42P01') {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}

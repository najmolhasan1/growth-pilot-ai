import { NextResponse } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase';
import { getRequestUserId } from '@/lib/supabase-auth';

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await getRequestUserId(request);
  if (!auth.userId) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  }

  const supabase = getSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ success: false, error: 'Supabase is not configured.' }, { status: 503 });
  }

  const { id } = await context.params;
  const isAdmin = auth.user?.user_metadata?.role === 'admin';

  let query = supabase.from('articles').select('*').eq('id', id);
  if (!isAdmin) {
    query = query.eq('user_id', auth.userId);
  }

  let { data, error } = await query.maybeSingle();

  // If `user_id` column missing on unmigrated table, match via owner_user_id JSONB tag
  if (error && (error.code === '42703' || error.message?.toLowerCase().includes('user_id'))) {
    let tagQuery = supabase.from('articles').select('*').eq('id', id);
    if (!isAdmin) {
      tagQuery = tagQuery.eq('generation_settings->>owner_user_id', auth.userId);
    }
    const retry = await tagQuery.maybeSingle();
    data = retry.data;
    error = retry.error;
  }

  if (data) {
    return NextResponse.json({
      success: true,
      article: {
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
        keyword: data.keyword,
        mode: data.mode,
        mode_name: data.mode_name,
      },
    });
  }

  // Check fallback marketing_assets storage for this user
  let assetQuery = supabase
    .from('marketing_assets')
    .select('*')
    .eq('id', id)
    .eq('tool', 'seo_article');
  if (!isAdmin) {
    assetQuery = assetQuery.eq('user_id', auth.userId);
  }
  const assetRes = await assetQuery.maybeSingle();

  if (assetRes.data) {
    const result = (assetRes.data.result || {}) as { fullData?: unknown };
    if (result.fullData) {
      return NextResponse.json({ success: true, article: result.fullData });
    }
  }

  return NextResponse.json({ success: false, error: error?.message || 'Article not found.' }, { status: 404 });
}

import { NextResponse } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase';
import { getRequestUserId } from '@/lib/supabase-auth';

const FALLBACK_TOOL_PREFIX = 'workspace:';
const ALLOWED_WORKSPACE_KEYS = new Set([
  'content_schedule',
  'wordpress_config',
  'email_settings',
  'sms_settings',
  'gp2_leads',
  'gp2_catalog',
  'gp2_campaigns',
  'gp2_events',
  'gp2_config',
  'social_saved_assets',
  'trends_cache',
  'video_uploads_meta',
]);

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    Boolean(error.message?.toLowerCase().includes('user_workspace_data'))
  );
}

/**
 * GET /api/workspace?key=<workspace_key>
 * Returns strictly the authenticated user's persisted workspace state for the key.
 */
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
  const key = searchParams.get('key')?.trim() || '';
  if (!key || !ALLOWED_WORKSPACE_KEYS.has(key)) {
    return NextResponse.json({ success: false, error: 'Invalid workspace key.' }, { status: 400 });
  }

  const { data, error } = await supabase
    .from('user_workspace_data')
    .select('data, updated_at')
    .eq('user_id', auth.userId)
    .eq('workspace_key', key)
    .maybeSingle();

  if (!error) {
    return NextResponse.json({
      success: true,
      data: data?.data ?? null,
      updatedAt: data?.updated_at ?? null,
    });
  }

  // Fallback to marketing_assets if user_workspace_data table hasn't been created yet
  if (isMissingTableError(error)) {
    const fallback = await supabase
      .from('marketing_assets')
      .select('result, created_at')
      .eq('user_id', auth.userId)
      .eq('tool', `${FALLBACK_TOOL_PREFIX}${key}`)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (fallback.error) {
      return NextResponse.json({ success: false, error: fallback.error.message }, { status: 500 });
    }

    const storedPayload = fallback.data?.result as { workspaceData?: unknown } | null;
    return NextResponse.json({
      success: true,
      data: storedPayload && 'workspaceData' in storedPayload ? storedPayload.workspaceData : null,
      updatedAt: fallback.data?.created_at ?? null,
    });
  }

  return NextResponse.json({ success: false, error: error.message }, { status: 500 });
}

/**
 * PUT /api/workspace
 * Upserts strictly the authenticated user's workspace state for the key.
 */
export async function PUT(request: Request) {
  const auth = await getRequestUserId(request);
  if (!auth.userId) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  }

  const supabase = getSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ success: false, error: 'Supabase is not configured.' }, { status: 503 });
  }

  const body = (await request.json()) as { key?: string; data?: unknown };
  const key = body.key?.trim() || '';
  if (!key || !ALLOWED_WORKSPACE_KEYS.has(key)) {
    return NextResponse.json({ success: false, error: 'Invalid workspace key.' }, { status: 400 });
  }

  const now = new Date().toISOString();
  const { error } = await supabase
    .from('user_workspace_data')
    .upsert(
      {
        user_id: auth.userId,
        workspace_key: key,
        data: body.data ?? {},
        updated_at: now,
      },
      { onConflict: 'user_id,workspace_key' }
    );

  if (!error) {
    return NextResponse.json({ success: true, updatedAt: now });
  }

  if (isMissingTableError(error)) {
    const toolName = `${FALLBACK_TOOL_PREFIX}${key}`;
    const existing = await supabase
      .from('marketing_assets')
      .select('id')
      .eq('user_id', auth.userId)
      .eq('tool', toolName)
      .maybeSingle();

    if (existing.data?.id) {
      const updateRes = await supabase
        .from('marketing_assets')
        .update({
          result: { workspaceData: body.data ?? {} },
          created_at: now,
        })
        .eq('id', existing.data.id)
        .eq('user_id', auth.userId);

      if (updateRes.error) {
        return NextResponse.json({ success: false, error: updateRes.error.message }, { status: 500 });
      }
      return NextResponse.json({ success: true, updatedAt: now });
    }

    const insertRes = await supabase.from('marketing_assets').insert({
      user_id: auth.userId,
      tool: toolName,
      title: `Workspace: ${key}`,
      language: 'English',
      inputs: { key },
      brand_snapshot: {},
      result: { workspaceData: body.data ?? {} },
      created_at: now,
    });

    if (insertRes.error) {
      return NextResponse.json({ success: false, error: insertRes.error.message }, { status: 500 });
    }
    return NextResponse.json({ success: true, updatedAt: now });
  }

  return NextResponse.json({ success: false, error: error.message }, { status: 500 });
}

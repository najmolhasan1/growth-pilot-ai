import { NextResponse } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase';
import { getRequestUserId } from '@/lib/supabase-auth';

const FALLBACK_TOOL = 'keyword_report';

function isMissingColumnError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  return error.code === '42703' || Boolean(error.message?.toLowerCase().includes('user_id'));
}

function attachOwnerTag(reportData: unknown, userId: string) {
  if (reportData && typeof reportData === 'object' && !Array.isArray(reportData)) {
    return { ...(reportData as Record<string, unknown>), _owner_user_id: userId };
  }
  return { payload: reportData, _owner_user_id: userId };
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

  const collected: Array<{ id: string; keyword: string; date: string; createdAt?: string; data: unknown }> = [];

  const primary = await supabase
    .from('keyword_reports')
    .select('*')
    .eq('user_id', auth.userId)
    .order('created_at', { ascending: false })
    .limit(30);

  if (!primary.error && primary.data) {
    for (const row of primary.data) {
      collected.push({
        id: String(row.id),
        keyword: String(row.topic),
        date: row.created_at ? new Date(row.created_at).toLocaleString() : '',
        createdAt: row.created_at,
        data: row.report,
      });
    }
  } else if (isMissingColumnError(primary.error)) {
    const tagRes = await supabase
      .from('keyword_reports')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);

    if (!tagRes.error && tagRes.data) {
      for (const row of tagRes.data as Array<Record<string, unknown>>) {
        const rep = (row.report || {}) as Record<string, unknown>;
        if (rep._owner_user_id === auth.userId) {
          collected.push({
            id: String(row.id),
            keyword: String(row.topic),
            date: row.created_at ? new Date(String(row.created_at)).toLocaleString() : '',
            createdAt: String(row.created_at || ''),
            data: row.report,
          });
        }
      }
    }
  }

  // Merge resilient fallback rows in marketing_assets for this user
  const assetRes = await supabase
    .from('marketing_assets')
    .select('*')
    .eq('user_id', auth.userId)
    .eq('tool', FALLBACK_TOOL)
    .order('created_at', { ascending: false })
    .limit(30);

  if (!assetRes.error && assetRes.data) {
    const existingIds = new Set(collected.map((r) => r.id));
    for (const row of assetRes.data) {
      if (!existingIds.has(String(row.id))) {
        const inputs = (row.inputs || {}) as { keyword?: string };
        collected.push({
          id: String(row.id),
          keyword: String(inputs.keyword || row.title || ''),
          date: row.created_at ? new Date(row.created_at).toLocaleString() : '',
          createdAt: row.created_at,
          data: row.result,
        });
      }
    }
  }

  collected.sort(
    (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
  );

  return NextResponse.json({
    success: true,
    reports: collected.slice(0, 30),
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

  const body = (await request.json()) as { keyword?: string; language?: string; data?: unknown };
  if (!body.keyword || !body.data) {
    return NextResponse.json({ success: false, error: 'Keyword and report data are required.' }, { status: 400 });
  }

  const taggedReport = attachOwnerTag(body.data, auth.userId);
  const insertRow: Record<string, unknown> = {
    user_id: auth.userId,
    topic: body.keyword,
    language: body.language || null,
    report: taggedReport,
  };

  let { data, error } = await supabase
    .from('keyword_reports')
    .insert(insertRow)
    .select('*')
    .single();

  if (error && isMissingColumnError(error)) {
    delete insertRow.user_id;
    const retry = await supabase
      .from('keyword_reports')
      .insert(insertRow)
      .select('*')
      .single();
    data = retry.data;
    error = retry.error;
  }

  if (error || !data) {
    // Fallback strictly per-user inside marketing_assets
    const assetInsert = await supabase
      .from('marketing_assets')
      .insert({
        user_id: auth.userId,
        tool: FALLBACK_TOOL,
        title: body.keyword,
        language: body.language || 'English',
        inputs: { keyword: body.keyword },
        brand_snapshot: {},
        result: taggedReport,
      })
      .select('*')
      .single();

    if (assetInsert.error || !assetInsert.data) {
      return NextResponse.json(
        { success: false, error: assetInsert.error?.message || error?.message || 'Save failed' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      report: {
        id: assetInsert.data.id,
        keyword: body.keyword,
        date: assetInsert.data.created_at
          ? new Date(assetInsert.data.created_at).toLocaleString()
          : '',
        data: assetInsert.data.result,
      },
    });
  }

  return NextResponse.json({
    success: true,
    report: {
      id: data.id,
      keyword: data.topic,
      date: data.created_at ? new Date(data.created_at).toLocaleString() : '',
      data: data.report,
    },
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

  const { id } = (await request.json()) as { id?: string };
  if (!id) {
    return NextResponse.json({ success: false, error: 'Report id is required.' }, { status: 400 });
  }

  const primaryDel = await supabase
    .from('keyword_reports')
    .delete()
    .eq('id', id)
    .eq('user_id', auth.userId);

  if (primaryDel.error && isMissingColumnError(primaryDel.error)) {
    await supabase
      .from('keyword_reports')
      .delete()
      .eq('id', id)
      .eq('report->>_owner_user_id', auth.userId);
  }

  await supabase
    .from('marketing_assets')
    .delete()
    .eq('id', id)
    .eq('user_id', auth.userId)
    .eq('tool', FALLBACK_TOOL);

  return NextResponse.json({ success: true });
}

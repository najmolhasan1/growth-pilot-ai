'use client';

import Link from 'next/link';
import { AlertTriangle, ArrowLeft, RotateCcw, Settings } from 'lucide-react';

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="min-h-screen bg-background text-foreground p-4 sm:p-8 flex items-center justify-center">
      <div className="max-w-md w-full overflow-hidden rounded-3xl border border-border bg-card text-center shadow-2xl">
        <div className="h-1.5 w-full bg-gradient-to-r from-[#FF473A] via-[#FF622E] to-[#FF8526]" />
        <div className="p-6 sm:p-8">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-amber-500/12 border border-amber-500/25 flex items-center justify-center text-amber-500 mb-4">
            <AlertTriangle size={22} />
          </div>

          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-500/10 border border-amber-500/20 text-amber-700 dark:text-amber-300 mb-2">
            Workspace Warning
          </span>
          <h2 className="text-lg font-black text-foreground">Something Interrupted This View</h2>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            {error?.message
              ? error.message
              : 'This dashboard page encountered a temporary issue while loading your workspace.'}
          </p>

          <div className="mt-6 flex flex-col sm:flex-row items-center gap-2.5">
            <button
              type="button"
              onClick={() => reset()}
              className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-xs font-black bg-gradient-to-r from-[#FF473A] via-[#FF622E] to-[#FF8526] hover:brightness-110 text-white shadow-lg shadow-[#FF5533]/25 transition cursor-pointer"
            >
              <RotateCcw size={14} />
              <span>Try Again</span>
            </button>

            <Link
              href="/dashboard/settings"
              className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-xs font-bold bg-orange-500/10 hover:bg-orange-500/20 border border-orange-500/25 text-[#d93818] dark:text-[#FF7A45] transition"
            >
              <Settings size={14} />
              <span>Account Settings</span>
            </Link>
          </div>

          <Link
            href="/dashboard"
            className="mt-3 inline-flex items-center justify-center gap-1.5 text-xs font-bold text-muted-foreground hover:text-foreground transition"
          >
            <ArrowLeft size={13} />
            <span>Back to Dashboard</span>
          </Link>
        </div>
      </div>
    </div>
  );
}

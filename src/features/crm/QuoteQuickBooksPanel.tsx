import { useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { auth } from "../../lib/firebase";

export type QuoteQboSync = {
  status?: string;
  id?: string;
  docNumber?: string | null;
  txnStatus?: string;
  lastSyncedAt?: string;
  error?: string | null;
};

/** Creates or updates the quote's QuickBooks Estimate. Admin only on the server. */
export async function syncQuoteToQuickBooks(quoteId: string): Promise<QuoteQboSync> {
  const token = await auth.currentUser?.getIdToken();
  const response = await fetch("/api/admin/quickbooks/status?operation=sync-quote", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ quoteId }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "QuickBooks sync failed.");
  return result.qboSync || {};
}

function when(iso?: string) {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function QuoteQuickBooksPanel({ quoteId, qboSync }: { quoteId: string; qboSync?: QuoteQboSync }) {
  // Remember which quote a fresh sync result belongs to, so switching quotes never shows the wrong one.
  const [fresh, setFresh] = useState<{ quoteId: string; sync: QuoteQboSync } | null>(null);
  const sync = fresh?.quoteId === quoteId ? fresh.sync : undefined;
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const current = sync || qboSync;
  const linked = Boolean(current?.id);

  const run = async () => {
    setWorking(true);
    setError("");
    try {
      setFresh({ quoteId, sync: await syncQuoteToQuickBooks(quoteId) });
    } catch (err) {
      setError(err instanceof Error ? err.message : "QuickBooks sync failed.");
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="mt-6 border-t border-crm-hairline-soft pt-5">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-[9px] font-bold uppercase text-crm-muted">QuickBooks estimate</p>
        <button
          type="button"
          onClick={run}
          disabled={working}
          className="inline-flex items-center gap-1 text-[9px] font-bold text-crm-ink disabled:opacity-50"
        >
          {working ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
          {linked ? "Update in QuickBooks" : "Send to QuickBooks"}
        </button>
      </div>
      {linked ? (
        <p className="text-xs text-crm-body">
          Estimate {current?.docNumber || `#${current?.id}`} · {current?.txnStatus || "Pending"}
          {current?.lastSyncedAt ? <span className="text-crm-muted"> · synced {when(current.lastSyncedAt)}</span> : null}
        </p>
      ) : (
        <p className="text-[11px] text-crm-muted">Not in QuickBooks yet. It's added automatically when the quote is emailed.</p>
      )}
      {!error && current?.status === "error" && current.error ? (
        <p className="mt-1 text-[11px] text-red-600">Last sync failed: {current.error}</p>
      ) : null}
      {error ? <p className="mt-1 text-[11px] text-red-600">{error}</p> : null}
    </div>
  );
}

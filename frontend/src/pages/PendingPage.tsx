import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Hourglass, Loader2, RefreshCw, Wand2, XCircle, Ban } from 'lucide-react';
import { useApp } from '../hooks/useApp';
import { cancelPending, errorMessage, fetchPending, type PendingRequest, type PendingStatus } from '../lib/api';
import { ConfirmModal, DifficultyBadge, EmptyState, SubjectDot, TypeBadge } from '../components/ui';

// How often the list refreshes by itself while something is still waiting.
const REFRESH_MS = 15_000;

const STATUS: Record<PendingStatus, { label: string; className: string; icon: React.ReactNode }> = {
  pending: {
    label: 'Waiting for the AI',
    className: 'bg-amber-50 text-amber-700 border-amber-200',
    icon: <Hourglass className="w-3.5 h-3.5" />,
  },
  done: {
    label: 'Created',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    icon: <CheckCircle2 className="w-3.5 h-3.5" />,
  },
  failed: {
    label: 'Failed',
    className: 'bg-red-50 text-red-700 border-red-200',
    icon: <XCircle className="w-3.5 h-3.5" />,
  },
  cancelled: {
    label: 'Cancelled',
    className: 'bg-slate-100 text-slate-600 border-slate-200',
    icon: <Ban className="w-3.5 h-3.5" />,
  },
};

/** "in about 5 min" / "any moment now" for the next attempt. */
function nextTry(iso: string | null): string {
  if (!iso) return 'Retrying shortly';
  const minutes = Math.round((new Date(iso).getTime() - Date.now()) / 60_000);
  if (minutes <= 1) return 'Next try: any moment now';
  if (minutes < 60) return `Next try: in about ${minutes} min`;
  const hours = Math.round(minutes / 60);
  return `Next try: in about ${hours} hour${hours === 1 ? '' : 's'}`;
}

function PendingCard({ item, onCancel }: { item: PendingRequest; onCancel: (item: PendingRequest) => void }) {
  const status = STATUS[item.status];
  const percent = item.requested > 0 ? Math.min(100, Math.round((item.fulfilled / item.requested) * 100)) : 0;
  const open = item.status === 'pending';

  return (
    <li className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <SubjectDot subject={item.subject} />
            <h3 className="text-sm font-semibold text-slate-900 truncate">{item.chapter}</h3>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mt-2">
            <TypeBadge type={item.type} />
            <span className="px-2 py-0.5 text-xs rounded-full bg-slate-100 text-slate-600 font-medium">
              {item.marks} mark{item.marks === 1 ? '' : 's'}
            </span>
            <DifficultyBadge difficulty={item.difficulty} />
            <span className="px-2 py-0.5 text-xs rounded-full bg-slate-100 text-slate-600 font-medium">
              Grade {item.grade}
            </span>
            {item.topic && (
              <span className="px-2 py-0.5 text-xs rounded-full bg-slate-100 text-slate-600 font-medium truncate max-w-[12rem]">
                {item.topic}
              </span>
            )}
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-full border ${status.className}`}
        >
          {status.icon}
          {status.label}
        </span>
      </div>

      <div>
        <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
          <span>
            {item.fulfilled} of {item.requested} created
          </span>
          <span>{percent}%</span>
        </div>
        <div
          className="h-2 rounded-full bg-slate-100 overflow-hidden"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={item.requested}
          aria-valuenow={item.fulfilled}
          aria-label={`${item.fulfilled} of ${item.requested} questions created`}
        >
          <div
            className={`h-full rounded-full transition-all ${item.status === 'done' ? 'bg-emerald-500' : 'bg-indigo-500'}`}
            style={{ width: `${percent}%` }}
          />
        </div>
      </div>

      {open && (
        <p className="text-xs text-slate-500">
          {nextTry(item.nextAttemptAt)}
          {item.attempts > 0 && ` · ${item.attempts} attempt${item.attempts === 1 ? '' : 's'} so far`}
        </p>
      )}
      {item.lastError && item.status !== 'done' && (
        <p className="flex items-start gap-1.5 text-xs text-slate-500">
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-500" />
          <span className="break-words">Last problem: {item.lastError}</span>
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="text-xs text-slate-400">Requested {new Date(item.createdAt).toLocaleString()}</span>
        {open ? (
          <button
            type="button"
            onClick={() => onCancel(item)}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
          >
            Cancel
          </button>
        ) : item.status === 'done' ? (
          <Link
            to="/generate"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-700 border border-indigo-200 bg-indigo-50 rounded-lg hover:bg-indigo-100 transition-colors"
          >
            <Wand2 className="w-3.5 h-3.5" />
            Generate this chapter to use them
          </Link>
        ) : null}
      </div>
    </li>
  );
}

export default function PendingPage() {
  const { showToast } = useApp();
  const [items, setItems] = useState<PendingRequest[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [toCancel, setToCancel] = useState<PendingRequest | null>(null);

  const load = useCallback(
    async (manual = false) => {
      if (manual) setRefreshing(true);
      try {
        setItems(await fetchPending());
      } catch (err) {
        // A background refresh that fails keeps the last list on screen.
        if (manual || items === null) showToast(errorMessage(err), 'error');
        setItems((prev) => prev ?? []);
      } finally {
        if (manual) setRefreshing(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showToast],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const waiting = items?.filter((i) => i.status === 'pending') ?? [];
  const history = items?.filter((i) => i.status !== 'pending') ?? [];

  // Keep the progress fresh while anything is waiting, and when the tab regains focus.
  useEffect(() => {
    if (waiting.length === 0) return;
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [waiting.length, load]);

  const confirmCancel = async () => {
    const item = toCancel;
    setToCancel(null);
    if (!item) return;
    try {
      const updated = await cancelPending(item.id);
      setItems((prev) => prev?.map((i) => (i.id === updated.id ? updated : i)) ?? prev);
      showToast('Request cancelled.', 'info');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="flex-1">
          <h2 className="text-xl font-bold text-slate-900">Pending Questions</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            When the AI has no credits, your request waits here and the questions are created automatically.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load(true)}
          disabled={refreshing}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-60 transition-colors"
        >
          {refreshing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          Refresh
        </button>
      </div>

      {items === null ? (
        <div role="status" className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading…
        </div>
      ) : items.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm">
          <EmptyState
            icon={<Hourglass className="w-6 h-6" />}
            title="Nothing is waiting"
            description="If the AI runs out of credits while you generate questions, the missing ones will show up here and be created automatically."
            action={
              <Link
                to="/generate"
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg transition-colors shadow-sm"
              >
                <Wand2 className="w-4 h-4" />
                Generate questions
              </Link>
            }
          />
        </div>
      ) : (
        <>
          {waiting.length > 0 && (
            <section aria-labelledby="pending-waiting" className="space-y-3">
              <h3 id="pending-waiting" className="text-sm font-semibold text-slate-700">
                Waiting ({waiting.length})
              </h3>
              <ul className="space-y-3">
                {waiting.map((item) => (
                  <PendingCard key={item.id} item={item} onCancel={setToCancel} />
                ))}
              </ul>
            </section>
          )}
          {history.length > 0 && (
            <section aria-labelledby="pending-history" className="space-y-3">
              <h3 id="pending-history" className="text-sm font-semibold text-slate-700">
                History
              </h3>
              <ul className="space-y-3">
                {history.map((item) => (
                  <PendingCard key={item.id} item={item} onCancel={setToCancel} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <ConfirmModal
        open={toCancel !== null}
        title="Cancel this request?"
        message={
          toCancel
            ? `The ${toCancel.missing} question${toCancel.missing === 1 ? '' : 's'} still waiting for ${toCancel.chapter} will not be created.`
            : ''
        }
        confirmLabel="Cancel request"
        danger
        onConfirm={() => void confirmCancel()}
        onCancel={() => setToCancel(null)}
      />
    </div>
  );
}

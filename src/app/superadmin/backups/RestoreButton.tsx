"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Loader2, RotateCcw } from "lucide-react";

type Preview = {
  schoolName: string;
  backupCreatedAt: string;
  schoolExists: boolean;
  backup: Record<string, number>;
  current: Record<string, number> | null;
};

const LABELS: Record<string, string> = { students: "Students", parents: "Parents", staff: "Staff" };

function when(iso: string) {
  return new Date(iso).toLocaleString("en-GH", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** "Restore" for one backup: preview, type the school's name, restore. */
export default function RestoreButton({ backupId }: { backupId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function openDialog() {
    setOpen(true);
    setLoading(true);
    setPreview(null);
    setTyped("");
    setError(null);
    setDone(null);
    try {
      const res = await fetch(`/api/superadmin/backups/${backupId}/restore`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) setError(body.error ?? "Could not load the backup");
      else setPreview(body);
    } catch {
      setError("Network error, try again");
    }
    setLoading(false);
  }

  function close() {
    if (busy) return;
    setOpen(false);
    if (done) router.refresh();
  }

  async function restore() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/superadmin/backups/${backupId}/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmName: typed }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) setError(body.error ?? "Restore failed");
      else
        setDone(
          `Restored ${body.counts?.students ?? 0} students, ${body.counts?.parents ?? 0} parents and ${body.counts?.staff ?? 0} staff.` +
            (body.safetyBackupId ? " A safety backup of the previous data was kept for 30 days." : "")
        );
    } catch {
      setError("Network error. Check the school before trying again.");
    }
    setBusy(false);
  }

  const matches = !!preview && typed.trim().toLowerCase() === preview.schoolName.trim().toLowerCase();

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 hover:text-red-700"
      >
        <RotateCcw className="w-3.5 h-3.5" />
        Restore
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Restore a school from a backup"
          onClick={close}
        >
          <div
            className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl p-5 sm:p-6 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {loading && (
              <div className="py-10 flex justify-center">
                <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
              </div>
            )}

            {!loading && !preview && (
              <>
                <p className="text-sm text-red-600">{error}</p>
                <button type="button" onClick={close} className="mt-4 text-sm font-semibold text-slate-600">
                  Close
                </button>
              </>
            )}

            {preview && done && (
              <>
                <h3 className="text-lg font-bold text-slate-900 mb-2">Restore finished</h3>
                <p className="text-sm text-slate-600">{done}</p>
                <button
                  type="button"
                  onClick={close}
                  className="mt-5 w-full bg-blue-600 text-white rounded-xl px-4 py-2.5 text-sm font-semibold"
                >
                  Done
                </button>
              </>
            )}

            {preview && !done && (
              <>
                <div className="flex items-start gap-3 mb-4">
                  <AlertTriangle className="w-6 h-6 text-red-500 shrink-0" />
                  <div>
                    <h3 className="text-lg font-bold text-slate-900">Restore {preview.schoolName}?</h3>
                    <p className="text-sm text-slate-600 mt-1">
                      This replaces {preview.schoolExists ? "all of this school's current data" : "this deleted school"} with
                      the backup from {when(preview.backupCreatedAt)}. Anything added or changed since then (new students,
                      pickups, payments) is lost from the live data.
                    </p>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-100 text-sm mb-4 overflow-hidden">
                  <div className="grid grid-cols-3 bg-slate-50 text-xs font-semibold text-slate-500 px-3 py-2">
                    <span />
                    <span>Now</span>
                    <span>After restore</span>
                  </div>
                  {Object.keys(LABELS).map((key) => (
                    <div key={key} className="grid grid-cols-3 px-3 py-2 border-t border-slate-50">
                      <span className="text-slate-600">{LABELS[key]}</span>
                      <span className="text-slate-900">{preview.current ? preview.current[key] : "—"}</span>
                      <span className="font-semibold text-slate-900">{preview.backup[key]}</span>
                    </div>
                  ))}
                </div>

                <p className="text-xs text-slate-500 mb-4">
                  {preview.schoolExists
                    ? "A safety backup of the current data is taken first, and kept for 30 days. If anything fails, nothing is changed. "
                    : ""}
                  Photos and logos are not part of the backup file; the images already in storage stay as they are.
                </p>

                <label className="block mb-4">
                  <span className="block text-sm font-semibold text-slate-800 mb-1">
                    Type <span className="font-bold">{preview.schoolName}</span> to confirm
                  </span>
                  <input
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    autoComplete="off"
                    className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </label>

                {error && <p className="text-sm text-red-600 mb-3 break-words">{error}</p>}

                <div className="flex flex-col-reverse sm:flex-row gap-3 sm:justify-end">
                  <button
                    type="button"
                    onClick={close}
                    disabled={busy}
                    className="px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 rounded-xl disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={restore}
                    disabled={!matches || busy}
                    className="inline-flex items-center justify-center gap-2 bg-red-600 text-white hover:bg-red-700 px-5 py-2.5 rounded-xl text-sm font-semibold disabled:opacity-50"
                  >
                    {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                    {busy ? "Restoring…" : "Restore this backup"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

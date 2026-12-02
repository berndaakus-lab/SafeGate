"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { DatabaseBackup, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/** "Back up now" for one school (schoolId) or for every school (no schoolId). */
export default function BackupButton({ schoolId, primary = false }: { schoolId?: string; primary?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  async function run() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/superadmin/backups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(schoolId ? { schoolId } : {}),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage({ text: body.error ?? "Backup failed", error: true });
      } else if (schoolId) {
        setMessage({ text: "Backed up" });
      } else {
        const parts = [`${body.done} backed up`];
        if (body.failed) parts.push(`${body.failed} failed`);
        if (body.remaining) parts.push(`${body.remaining} left, press again to continue`);
        setMessage({ text: parts.join(" · "), error: body.failed > 0 });
      }
    } catch {
      setMessage({ text: "Network error, try again", error: true });
    }
    setBusy(false);
    router.refresh();
  }

  return (
    <div className={cn("flex flex-col gap-1", primary ? "items-stretch sm:items-end" : "items-end")}>
      <button
        type="button"
        onClick={run}
        disabled={busy}
        className={cn(
          "inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-colors disabled:opacity-60",
          primary
            ? "bg-blue-600 text-white hover:bg-blue-700 px-4 py-2.5 text-sm"
            : "border border-slate-200 text-slate-700 hover:bg-slate-50 px-3 py-1.5 text-xs"
        )}
      >
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <DatabaseBackup className="w-4 h-4" />}
        {busy ? "Backing up…" : primary ? "Back up all schools now" : "Back up now"}
      </button>
      {message && (
        <p className={cn("text-xs", message.error ? "text-red-600" : "text-green-700")}>{message.text}</p>
      )}
    </div>
  );
}

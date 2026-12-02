import { AlertTriangle, CheckCircle2, Download, Lock, XCircle } from "lucide-react";
import { supabaseAdmin } from "@/lib/supabase";
import { formatDate, formatTime } from "@/lib/utils";
import { getBackupConfig } from "@/lib/backups";
import { encryptionStatus } from "@/lib/backup-crypto";
import { type BackupConfig, WEEKDAYS, lastScheduledAt, nextScheduledAt } from "@/lib/backup-config";
import BackupButton from "./BackupButton";
import BackupSettingsForm from "./BackupSettingsForm";
import RestoreButton from "./RestoreButton";

export const dynamic = "force-dynamic";

const STALE_GRACE_MS = 12 * 60 * 60 * 1000;

function scheduleText(config: BackupConfig) {
  if (config.frequency === "daily") return "once a day";
  if (config.frequency === "weekly") return `every ${WEEKDAYS[config.weekday - 1]}`;
  return `on day ${config.monthDay} of every month`;
}

function retentionText(config: BackupConfig) {
  const parts = [`the last ${config.keepRecent} backup${config.keepRecent === 1 ? "" : "s"}`];
  if (config.keepWeekly) parts.push(`one a week for ${config.keepWeekly} week${config.keepWeekly === 1 ? "" : "s"}`);
  if (config.keepMonthly) parts.push(`one a month for ${config.keepMonthly} month${config.keepMonthly === 1 ? "" : "s"}`);
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

type BackupRow = {
  id: string;
  school_id: string | null;
  school_name: string;
  trigger: "auto" | "manual" | "pre-restore";
  status: "success" | "failed";
  size_bytes: number | null;
  row_counts: Record<string, number>;
  error: string | null;
  created_at: string;
};

type RestoreRow = {
  id: string;
  school_name: string;
  restored_by: string | null;
  status: "success" | "failed";
  error: string | null;
  created_at: string;
};

const TRIGGER_LABELS = { auto: "Automatic", manual: "Manual", "pre-restore": "Before a restore" } as const;

function formatSize(bytes: number | null) {
  if (bytes == null) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function when(iso: string) {
  return `${formatDate(iso)}, ${formatTime(iso)}`;
}

/**
 * The scheduled moment a school's latest backup should be at least as new as.
 * For the first 12 hours after a scheduled moment the run may still be under
 * way, so the one before it is used.
 */
function overdueCutoff(config: BackupConfig) {
  const now = new Date();
  const last = lastScheduledAt(config, now);
  if (now.getTime() - last.getTime() >= STALE_GRACE_MS) return last;
  return lastScheduledAt(config, new Date(last.getTime() - 1));
}

/** Each school's latest backup attempt, latest successful backup, and whether it's overdue. */
function summarizeBySchool(
  schools: { id: string; name: string; is_active: boolean }[],
  backups: BackupRow[],
  config: BackupConfig
) {
  const cutoff = overdueCutoff(config).getTime();
  const bySchool = new Map<string, BackupRow[]>();
  for (const b of backups) {
    if (!b.school_id) continue;
    const list = bySchool.get(b.school_id) ?? [];
    list.push(b);
    bySchool.set(b.school_id, list);
  }

  return schools.map((school) => {
    const list = bySchool.get(school.id) ?? [];
    const successes = list.filter((b) => b.status === "success");
    const latest = list[0];
    const latestOk = successes[0];
    const stale = !latestOk || new Date(latestOk.created_at).getTime() < cutoff;
    return { school, latest, latestOk, successes, stale };
  });
}

function DownloadLink({ id, label = "Download" }: { id: string; label?: string }) {
  return (
    <a
      href={`/api/superadmin/backups/${id}/download`}
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700"
    >
      <Download className="w-3.5 h-3.5" />
      {label}
    </a>
  );
}

/** One backup in a list: what it is, plus Download and (when allowed) Restore. */
function BackupLine({ b, restoreEnabled, showSchool }: { b: BackupRow; restoreEnabled: boolean; showSchool?: boolean }) {
  return (
    <div className="px-4 sm:px-6 py-3 flex items-center gap-3">
      {b.status === "success" ? (
        <CheckCircle2 className="w-4 h-4 text-green-600 shrink-0" />
      ) : (
        <XCircle className="w-4 h-4 text-red-500 shrink-0" />
      )}
      <div className="flex-1 min-w-0">
        {showSchool && (
          <p className="text-sm text-slate-900 truncate">
            {b.school_name}
            {!b.school_id && <span className="text-xs text-slate-400"> (deleted school)</span>}
          </p>
        )}
        <p className={`text-xs break-words ${showSchool ? "text-slate-500" : "text-slate-700"}`}>
          {when(b.created_at)} · {TRIGGER_LABELS[b.trigger] ?? b.trigger}
          {b.status === "success" ? ` · ${formatSize(b.size_bytes)}` : ` · ${b.error}`}
        </p>
      </div>
      {b.status === "success" && (
        <div className="flex items-center gap-4 shrink-0">
          <DownloadLink id={b.id} />
          {restoreEnabled && <RestoreButton backupId={b.id} />}
        </div>
      )}
    </div>
  );
}

export default async function BackupsPage() {
  const [config, { data: schools }, { data: backupData, error }, { data: restoreData }] = await Promise.all([
    getBackupConfig(),
    supabaseAdmin.from("schools").select("id, name, is_active").order("name"),
    supabaseAdmin
      .from("backups")
      .select("id, school_id, school_name, trigger, status, size_bytes, row_counts, error, created_at")
      .order("created_at", { ascending: false })
      .limit(2000),
    supabaseAdmin
      .from("backup_restores")
      .select("id, school_name, restored_by, status, error, created_at")
      .order("created_at", { ascending: false })
      .limit(10),
  ]);
  const backups = (backupData ?? []) as BackupRow[];
  const restores = (restoreData ?? []) as RestoreRow[];

  if (error) {
    return (
      <div className="p-6 max-w-4xl">
        <h1 className="text-2xl font-bold text-slate-900">Backups</h1>
        <div className="mt-6 bg-red-50 border border-red-100 text-red-700 rounded-2xl p-5 text-sm">
          Could not load backups: {error.message}. Have migrations 018_backups.sql and 019_backup_restore.sql been run on
          this database?
        </div>
      </div>
    );
  }

  const encryption = encryptionStatus();
  const rows = summarizeBySchool(schools ?? [], backups, config);
  const nextRun = formatDate(nextScheduledAt(config));
  const staleCount = rows.filter((r) => r.stale).length;
  const failedCount = rows.filter((r) => r.latest?.status === "failed").length;
  const totalSize = backups.reduce((sum, b) => sum + (b.status === "success" ? b.size_bytes ?? 0 : 0), 0);
  const recent = backups.slice(0, 30);
  const deletedSchoolBackups = backups.filter((b) => !b.school_id && b.status === "success");

  return (
    <div className="p-4 sm:p-6 max-w-5xl">
      <div className="mb-6 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Backups</h1>
          <p className="text-slate-500 mt-1 max-w-xl">
            Every school is backed up {scheduleText(config)}. Each school keeps {retentionText(config)}.{" "}
            {formatSize(totalSize)} stored.
          </p>
        </div>
        <BackupButton primary />
      </div>

      {(staleCount > 0 || failedCount > 0) && (
        <div className="mb-6 flex items-start gap-3 bg-amber-50 border border-amber-200 text-amber-800 rounded-2xl p-4 text-sm">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
          <p>
            {failedCount > 0 && <>The last backup failed for {failedCount} school{failedCount === 1 ? "" : "s"}. </>}
            {staleCount > 0 && (
              <>
                {staleCount} school{staleCount === 1 ? " has" : "s have"} missed the last scheduled backup.
              </>
            )}{" "}
            Use &ldquo;Back up now&rdquo; and check the error below.
          </p>
        </div>
      )}

      {encryption === "on" ? (
        <div className="mb-6 flex items-start gap-3 bg-green-50 border border-green-100 text-green-900 rounded-2xl p-4 text-sm">
          <Lock className="w-5 h-5 shrink-0 mt-0.5" />
          <p>
            New backups are encrypted before they are stored. Downloads are decrypted for you. Keep a copy of the{" "}
            <code className="font-semibold">BACKUP_KEY</code> setting somewhere safe: without it, encrypted backups cannot be
            opened.
          </p>
        </div>
      ) : (
        <div className="mb-6 flex items-start gap-3 bg-amber-50 border border-amber-200 text-amber-800 rounded-2xl p-4 text-sm">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
          <p>
            {encryption === "weak" ? (
              <>
                <code className="font-semibold">BACKUP_KEY</code> is too short, so backups are failing. Use at least 16
                random characters.
              </>
            ) : (
              <>
                Backups are stored <span className="font-semibold">unencrypted</span>. To encrypt them, add a{" "}
                <code className="font-semibold">BACKUP_KEY</code> environment variable (a long random string, 32+
                characters) in Vercel and redeploy. Only new backups are encrypted.
              </>
            )}
          </p>
        </div>
      )}

      <div className="mb-6 bg-blue-50 border border-blue-100 text-blue-900 rounded-2xl p-4 text-sm">
        Backups are stored in the same Supabase project as the live data. Once a week, download each school&apos;s
        latest backup and keep it somewhere else (your computer or Google Drive), so a copy survives even if the
        project is lost. Downloaded files contain parent phone numbers and password hashes and are not encrypted, so keep
        them private.
      </div>

      <BackupSettingsForm initial={config} nextRun={nextRun} />

      <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide mb-3">Schools</h2>
      <div className="bg-white rounded-2xl border border-slate-100 divide-y divide-slate-50 mb-8">
        {!rows.length && <p className="p-6 text-slate-400 text-sm">No schools yet.</p>}
        {rows.map(({ school, latest, latestOk, successes, stale }) => (
          <div key={school.id}>
            <div className="px-4 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="font-semibold text-slate-900 truncate">{school.name}</p>
                  {!school.is_active && (
                    <span className="text-xs bg-slate-100 text-slate-500 px-2 py-0.5 rounded-full">Inactive</span>
                  )}
                </div>
                <p className={`text-xs mt-1 ${stale ? "text-amber-700" : "text-slate-500"}`}>
                  {latestOk
                    ? `Last backup ${when(latestOk.created_at)} · ${formatSize(latestOk.size_bytes)} · ${latestOk.row_counts?.students ?? 0} students · ${successes.length} stored`
                    : "Never backed up"}
                </p>
                {latest?.status === "failed" && (
                  <p className="text-xs text-red-600 mt-1 break-words">
                    Failed {when(latest.created_at)}: {latest.error}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-4 sm:justify-end">
                {latestOk && <DownloadLink id={latestOk.id} label="Latest" />}
                <BackupButton schoolId={school.id} />
              </div>
            </div>
            {successes.length > 0 && (
              <details className="border-t border-slate-50 group">
                <summary className="px-4 sm:px-6 py-2 text-xs font-semibold text-slate-500 cursor-pointer hover:text-slate-700">
                  All {successes.length} backup{successes.length === 1 ? "" : "s"} of this school
                </summary>
                <div className="bg-slate-50/50 divide-y divide-slate-100">
                  {successes.map((b) => (
                    <BackupLine key={b.id} b={b} restoreEnabled={config.restoreEnabled} />
                  ))}
                </div>
              </details>
            )}
          </div>
        ))}
      </div>

      {deletedSchoolBackups.length > 0 && (
        <>
          <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide mb-3">Deleted schools</h2>
          <div className="bg-white rounded-2xl border border-slate-100 divide-y divide-slate-50 mb-8">
            {deletedSchoolBackups.slice(0, 50).map((b) => (
              <BackupLine key={b.id} b={b} restoreEnabled={config.restoreEnabled} showSchool />
            ))}
          </div>
        </>
      )}

      <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide mb-3">Recent backups</h2>
      <div className="bg-white rounded-2xl border border-slate-100 divide-y divide-slate-50 mb-8">
        {!recent.length && (
          <p className="p-6 text-slate-400 text-sm">
            No backups yet. The first one runs automatically within a day, or press &ldquo;Back up all schools now&rdquo;.
          </p>
        )}
        {recent.map((b) => (
          <BackupLine key={b.id} b={b} restoreEnabled={config.restoreEnabled} showSchool />
        ))}
      </div>

      {restores.length > 0 && (
        <>
          <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide mb-3">Restore history</h2>
          <div className="bg-white rounded-2xl border border-slate-100 divide-y divide-slate-50">
            {restores.map((r) => (
              <div key={r.id} className="px-4 sm:px-6 py-3 flex items-start gap-3">
                {r.status === "success" ? (
                  <CheckCircle2 className="w-4 h-4 text-green-600 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <p className="text-sm text-slate-900 truncate">{r.school_name}</p>
                  <p className="text-xs text-slate-500 break-words">
                    {when(r.created_at)}
                    {r.restored_by ? ` · by ${r.restored_by}` : ""}
                    {r.status === "success" ? " · restored" : ` · failed: ${r.error}`}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

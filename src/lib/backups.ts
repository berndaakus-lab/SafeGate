import { gzipSync } from "node:zlib";
import { supabaseAdmin } from "./supabase";
import { encryptBackup } from "./backup-crypto";
import { BACKUP_SETTINGS_KEY, lastScheduledAt, parseBackupConfig, type BackupConfig } from "./backup-config";

// Per-school backups, stored as gzipped JSON in the private "backups" bucket
// (see supabase/migrations/018_backups.sql). They run on the schedule set on
// Superadmin → Backups (daily, weekly or monthly; see backup-config.ts),
// started by app traffic and the daily cron, and on demand from that page.

export const BACKUP_BUCKET = "backups";
export const BACKUP_FORMAT = "verifygate-school-backup";

const PAGE_SIZE = 1000; // Supabase returns at most 1000 rows per request
const ID_CHUNK = 150; // keeps ".in(...)" filters well under URL length limits
const CLAIM_INTERVAL_MS = 60 * 60 * 1000;
const MANUAL_REPEAT_MS = 10 * 60 * 1000;

// Retention, per school (the recent/weekly/monthly counts come from the settings)
const KEEP_MANUAL_MS = 7 * 24 * 60 * 60 * 1000;
const KEEP_PRE_RESTORE_MS = 30 * 24 * 60 * 60 * 1000;
const KEEP_FAILED_MS = 30 * 24 * 60 * 60 * 1000;

type Row = Record<string, any>;
export type BackupTrigger = "auto" | "manual" | "pre-restore";

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

async function fetchAll(table: string, filter: (q: any) => any, order: string[]): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    let q = filter(supabaseAdmin.from(table).select("*"));
    for (const col of order) q = q.order(col);
    const { data, error } = await q.range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) return rows;
  }
}

async function fetchByIds(table: string, column: string, ids: string[], order: string[] = ["id"]) {
  const rows: Row[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const chunk = ids.slice(i, i + ID_CHUNK);
    rows.push(...(await fetchAll(table, (q) => q.in(column, chunk), order)));
  }
  return rows;
}

function mergeById(...lists: Row[][]) {
  const byId = new Map<string, Row>();
  for (const list of lists) for (const row of list) byId.set(row.id, row);
  return [...byId.values()];
}

/** Every row that belongs to one school, table by table. */
export async function exportSchool(schoolId: string) {
  const [school] = await fetchAll("schools", (q) => q.eq("id", schoolId), ["id"]);
  if (!school) throw new Error("School not found");

  const bySchool = (table: string, order = ["id"]) => fetchAll(table, (q) => q.eq("school_id", schoolId), order);
  const [staff, parents, students, schoolClasses, payments, reminders, corrections, approvals] = await Promise.all([
    bySchool("staff"),
    bySchool("parents"),
    bySchool("students"),
    bySchool("school_classes"),
    bySchool("payments"),
    bySchool("subscription_reminders", ["kind", "period_end", "days_before"]),
    bySchool("student_corrections"),
    bySchool("pickup_approvals"),
  ]);

  const parentIds = parents.map((p) => p.id);
  const studentIds = students.map((s) => s.id);

  const [authorizedPersons, pushSubs, codesByParent, codesByStudent, notesByParent, notesByStudent, pickupLogs] =
    await Promise.all([
      fetchByIds("authorized_persons", "parent_id", parentIds),
      fetchByIds("push_subscriptions", "parent_id", parentIds),
      fetchByIds("pickup_codes", "parent_id", parentIds),
      fetchByIds("pickup_codes", "student_id", studentIds),
      fetchByIds("notification_logs", "parent_id", parentIds),
      fetchByIds("notification_logs", "student_id", studentIds),
      fetchByIds("pickup_logs", "student_id", studentIds),
    ]);

  const standingPassChildren = await fetchByIds(
    "standing_pass_children",
    "person_id",
    authorizedPersons.map((p) => p.id),
    ["person_id", "student_id"]
  );

  const tables: Record<string, Row[]> = {
    schools: [school],
    staff,
    parents,
    students,
    school_classes: schoolClasses,
    authorized_persons: authorizedPersons,
    standing_pass_children: standingPassChildren,
    pickup_codes: mergeById(codesByParent, codesByStudent),
    pickup_logs: pickupLogs,
    pickup_approvals: approvals,
    student_corrections: corrections,
    notification_logs: mergeById(notesByParent, notesByStudent),
    push_subscriptions: pushSubs,
    payments,
    subscription_reminders: reminders,
  };

  return { school, tables };
}

/* ------------------------------------------------------------------ */
/* Backing up                                                          */
/* ------------------------------------------------------------------ */

export type BackupResult =
  | { ok: true; id: string; schoolName: string; sizeBytes: number }
  | { ok: false; schoolName: string; error: string };

/** Exports one school, uploads the file and records the attempt (success or failure). */
export async function backupSchool(schoolId: string, trigger: BackupTrigger): Promise<BackupResult> {
  const createdAt = new Date();
  let schoolName = "Unknown school";

  try {
    const { school, tables } = await exportSchool(schoolId);
    schoolName = school.name ?? schoolName;

    const rowCounts = Object.fromEntries(Object.entries(tables).map(([t, rows]) => [t, rows.length]));
    const payload = {
      format: BACKUP_FORMAT,
      version: 1,
      created_at: createdAt.toISOString(),
      trigger,
      school: { id: school.id, name: school.name },
      row_counts: rowCounts,
      tables,
    };
    const zipped = gzipSync(Buffer.from(JSON.stringify(payload)));
    const encryptedFile = encryptBackup(zipped); // null when BACKUP_KEY isn't set
    const file = encryptedFile ?? zipped;
    const encrypted = encryptedFile !== null;
    const path = `${schoolId}/${createdAt.toISOString().replace(/[:.]/g, "-")}-${trigger}.json.gz${encrypted ? ".enc" : ""}`;

    const { error: uploadError } = await supabaseAdmin.storage.from(BACKUP_BUCKET).upload(path, file, {
      contentType: encrypted ? "application/octet-stream" : "application/gzip",
      upsert: false,
    });
    if (uploadError) throw new Error(`Upload failed: ${uploadError.message}`);

    const { data: row, error: insertError } = await supabaseAdmin
      .from("backups")
      .insert({
        school_id: schoolId,
        school_name: schoolName,
        trigger,
        status: "success",
        path,
        encrypted,
        size_bytes: file.length,
        row_counts: rowCounts,
        created_at: createdAt.toISOString(),
      })
      .select("id")
      .single();
    if (insertError || !row) {
      // Don't leave an untracked file behind
      await supabaseAdmin.storage.from(BACKUP_BUCKET).remove([path]);
      throw new Error(`Could not record backup: ${insertError?.message ?? "no row"}`);
    }

    return { ok: true, id: row.id, schoolName, sizeBytes: file.length };
  } catch (err: any) {
    const error = String(err?.message ?? err).slice(0, 500);
    console.error(`[backups] ${schoolName} (${schoolId}) failed:`, error);
    await supabaseAdmin
      .from("backups")
      .insert({ school_id: schoolId, school_name: schoolName, trigger, status: "failed", error })
      .then(({ error: e }) => e && console.error("[backups] could not record failure:", e.message));
    return { ok: false, schoolName, error };
  }
}

/** Backup schedule and retention from the settings table (defaults if never saved). */
export async function getBackupConfig(): Promise<BackupConfig> {
  const { data } = await supabaseAdmin.from("settings").select("value").eq("key", BACKUP_SETTINGS_KEY).maybeSingle();
  return parseBackupConfig(data?.value);
}

/** Ids of schools with a successful backup at or after `since` (of the given trigger, if set). */
async function schoolsBackedUpSince(since: Date, trigger?: BackupTrigger) {
  let q = supabaseAdmin
    .from("backups")
    .select("school_id")
    .eq("status", "success")
    .gte("created_at", since.toISOString());
  if (trigger) q = q.eq("trigger", trigger);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return new Set((data ?? []).map((r) => r.school_id as string));
}

async function allSchools() {
  const { data, error } = await supabaseAdmin.from("schools").select("id, name").order("name");
  if (error) throw new Error(error.message);
  return data ?? [];
}

export type BackupRunSummary = {
  skipped?: boolean;
  done: number;
  failed: number;
  remaining: number;
  pruned?: number;
  errors: string[];
};

async function backupMany(
  schoolIds: string[],
  trigger: BackupTrigger,
  deadline: number
): Promise<BackupRunSummary> {
  const summary: BackupRunSummary = { done: 0, failed: 0, remaining: 0, errors: [] };
  for (let i = 0; i < schoolIds.length; i++) {
    if (Date.now() > deadline) {
      summary.remaining = schoolIds.length - i;
      break;
    }
    const result = await backupSchool(schoolIds[i], trigger);
    if (result.ok) summary.done++;
    else {
      summary.failed++;
      summary.errors.push(`${result.schoolName}: ${result.error}`);
    }
  }
  return summary;
}

/**
 * The scheduled backup. Backs up every school with no successful backup
 * since the last scheduled moment (today, this week's backup day or this
 * month's backup date, at midnight UTC), stopping before `budgetMs` runs
 * out; any schools left over are picked up by the next run. Without `force` it runs
 * at most once an hour across all servers (job_runs claim).
 */
export async function runScheduledBackups({ force = false, budgetMs = 20_000 } = {}): Promise<BackupRunSummary> {
  const deadline = Date.now() + budgetMs;
  const nowIso = new Date().toISOString();

  if (!force) {
    const cutoff = new Date(Date.now() - CLAIM_INTERVAL_MS).toISOString();
    const { data: claimed } = await supabaseAdmin
      .from("job_runs")
      .update({ last_run_at: nowIso })
      .eq("name", "backups")
      .lt("last_run_at", cutoff)
      .select("name");
    if (!claimed?.length) return { skipped: true, done: 0, failed: 0, remaining: 0, errors: [] };
  } else {
    await supabaseAdmin.from("job_runs").update({ last_run_at: nowIso }).eq("name", "backups");
  }

  const config = await getBackupConfig();
  const [schools, fresh] = await Promise.all([allSchools(), schoolsBackedUpSince(lastScheduledAt(config))]);
  const due = schools.filter((s) => !fresh.has(s.id)).map((s) => s.id);
  const summary = await backupMany(due, "auto", deadline);

  // Prune only after a run that backed something up and finished, so a slow
  // day never deletes more than it adds
  if (summary.done > 0 && summary.remaining === 0) summary.pruned = await pruneBackups(config);
  return summary;
}

/**
 * "Back up all now" from the superadmin page. Schools backed up manually in
 * the last 10 minutes are skipped, so pressing it again continues where a
 * timed-out run stopped.
 */
export async function runManualBackupAll(budgetMs: number): Promise<BackupRunSummary> {
  const deadline = Date.now() + budgetMs;
  const [schools, recent] = await Promise.all([allSchools(), schoolsBackedUpSince(new Date(Date.now() - MANUAL_REPEAT_MS), "manual")]);
  const due = schools.filter((s) => !recent.has(s.id)).map((s) => s.id);
  return backupMany(due, "manual", deadline);
}

/* ------------------------------------------------------------------ */
/* Retention                                                           */
/* ------------------------------------------------------------------ */

function isoWeekStart(d: Date) {
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
  return monday.toISOString().slice(0, 10);
}

/**
 * Which of one school's successful backups to keep: the newest backup of
 * each of its last `keepRecent` backup days, last `keepWeekly` weeks and
 * last `keepMonthly` months, plus every manual backup from the last 7 days
 * and every pre-restore safety backup from the last 30. `rows` must be newest first.
 */
export function backupsToKeep(
  rows: { id: string; created_at: string; trigger: string }[],
  config: Pick<BackupConfig, "keepRecent" | "keepWeekly" | "keepMonthly">,
  now = Date.now()
) {
  const keep = new Set<string>();
  const days = new Set<string>();
  const weeks = new Set<string>();
  const months = new Set<string>();

  for (const row of rows) {
    const d = new Date(row.created_at);
    const dayKey = row.created_at.slice(0, 10);
    const weekKey = isoWeekStart(d);
    const monthKey = row.created_at.slice(0, 7);

    if (row.trigger === "pre-restore") {
      // Safety backups taken before a restore: kept for 30 days, outside the daily/weekly/monthly slots
      if (now - d.getTime() < KEEP_PRE_RESTORE_MS) keep.add(row.id);
      continue;
    }
    if (row.trigger === "manual" && now - d.getTime() < KEEP_MANUAL_MS) keep.add(row.id);
    if (!days.has(dayKey) && days.size < config.keepRecent) {
      days.add(dayKey);
      keep.add(row.id);
    }
    if (!weeks.has(weekKey) && weeks.size < config.keepWeekly) {
      weeks.add(weekKey);
      keep.add(row.id);
    }
    if (!months.has(monthKey) && months.size < config.keepMonthly) {
      months.add(monthKey);
      keep.add(row.id);
    }
  }
  return keep;
}

/** Deletes backups outside the retention rules (files first, then rows). Returns how many were removed. */
export async function pruneBackups(config?: BackupConfig) {
  config ??= await getBackupConfig();
  const { data: rows, error } = await supabaseAdmin
    .from("backups")
    .select("id, school_id, trigger, status, path, created_at")
    .order("created_at", { ascending: false })
    .limit(10000);
  if (error) {
    console.error("[backups] prune: could not list backups:", error.message);
    return 0;
  }

  const now = Date.now();
  const toDelete: { id: string; path: string | null }[] = [];
  const successBySchool = new Map<string, typeof rows>();

  for (const row of rows ?? []) {
    if (row.status === "failed") {
      if (now - new Date(row.created_at).getTime() > KEEP_FAILED_MS) toDelete.push(row);
      continue;
    }
    // Backups of a deleted school are never pruned automatically
    if (!row.school_id) continue;
    const list = successBySchool.get(row.school_id) ?? [];
    list.push(row);
    successBySchool.set(row.school_id, list);
  }

  for (const list of successBySchool.values()) {
    const keep = backupsToKeep(list, config, now);
    for (const row of list) if (!keep.has(row.id)) toDelete.push(row);
  }
  if (!toDelete.length) return 0;

  const paths = toDelete.map((r) => r.path).filter((p): p is string => !!p);
  for (let i = 0; i < paths.length; i += 100) {
    const { error: removeError } = await supabaseAdmin.storage.from(BACKUP_BUCKET).remove(paths.slice(i, i + 100));
    if (removeError) {
      // Keep the rows so the files stay tracked; try again next run
      console.error("[backups] prune: could not delete files:", removeError.message);
      return 0;
    }
  }
  const ids = toDelete.map((r) => r.id);
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    await supabaseAdmin.from("backups").delete().in("id", ids.slice(i, i + ID_CHUNK));
  }
  return toDelete.length;
}

/** File name offered when downloading, e.g. verifygate-greenfield-academy-2026-12-02-0700.json.gz */
export function backupFileName(schoolName: string, createdAt: string) {
  const slug = schoolName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "school";
  const stamp = createdAt.slice(0, 16).replace("T", "-").replace(":", "");
  return `verifygate-${slug}-${stamp}.json.gz`;
}

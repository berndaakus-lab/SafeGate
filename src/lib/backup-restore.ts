import { gunzipSync } from "node:zlib";
import { supabaseAdmin } from "./supabase";
import { decryptBackup, isEncrypted } from "./backup-crypto";
import { BACKUP_BUCKET, BACKUP_FORMAT, backupSchool, getBackupConfig } from "./backups";

// Reading backups back and restoring a school from one. The data swap itself
// is a single database transaction: restore_school_backup() in
// supabase/migrations/019_backup_restore.sql.

type Row = Record<string, any>;

export type BackupPayload = {
  format: string;
  version: number;
  created_at: string;
  school: { id: string; name: string };
  row_counts: Record<string, number>;
  tables: Record<string, Row[]>;
};

/** Downloads a backup file, decrypting it if needed, and returns the plain gzip bytes. */
export async function readBackupFile(path: string): Promise<Buffer> {
  const { data, error } = await supabaseAdmin.storage.from(BACKUP_BUCKET).download(path);
  if (error || !data) throw new Error(`Could not read backup file: ${error?.message ?? "not found"}`);
  const file = Buffer.from(await data.arrayBuffer());
  return isEncrypted(file) ? decryptBackup(file) : file;
}

/** Reads and checks a backup's contents. */
export async function readBackup(path: string): Promise<BackupPayload> {
  const payload = JSON.parse(gunzipSync(await readBackupFile(path)).toString("utf8"));
  if (payload?.format !== BACKUP_FORMAT || payload.version !== 1 || !payload.school?.id || !payload.tables) {
    throw new Error("This file is not a valid VerifyGate backup");
  }
  return payload as BackupPayload;
}

export type RestorePreview = {
  schoolId: string;
  schoolName: string;
  backupCreatedAt: string;
  schoolExists: boolean;
  backup: Record<string, number>;
  current: Record<string, number> | null;
};

const PREVIEW_TABLES = ["students", "parents", "staff"] as const;

/** What a restore would replace: the backup's row counts next to the school's current ones. */
export async function getRestorePreview(backupId: string): Promise<RestorePreview | null> {
  const { data: backup } = await supabaseAdmin
    .from("backups")
    .select("path, school_name, row_counts, created_at, status")
    .eq("id", backupId)
    .maybeSingle();
  if (!backup?.path || backup.status !== "success") return null;

  const schoolId = backup.path.split("/")[0];
  const { data: school } = await supabaseAdmin.from("schools").select("id").eq("id", schoolId).maybeSingle();

  let current: Record<string, number> | null = null;
  if (school) {
    current = {};
    for (const table of PREVIEW_TABLES) {
      const { count } = await supabaseAdmin
        .from(table)
        .select("*", { count: "exact", head: true })
        .eq("school_id", schoolId);
      current[table] = count ?? 0;
    }
  }

  const counts: Record<string, number> = {};
  for (const table of PREVIEW_TABLES) counts[table] = backup.row_counts?.[table] ?? 0;

  return {
    schoolId,
    schoolName: backup.school_name,
    backupCreatedAt: backup.created_at,
    schoolExists: !!school,
    backup: counts,
    current,
  };
}

export type RestoreResult =
  | { ok: true; schoolName: string; counts: Record<string, number>; safetyBackupId: string | null }
  | { ok: false; status: number; error: string };

/**
 * Restores one school from a backup. Refuses unless "Allow restoring" is on,
 * the typed name matches the school, and (for a school that still exists) a
 * safety backup of its current data was taken first. If the database step
 * fails, nothing is changed.
 */
export async function restoreFromBackup(
  backupId: string,
  confirmName: string,
  restoredBy: string | null
): Promise<RestoreResult> {
  const config = await getBackupConfig();
  if (!config.restoreEnabled) {
    return { ok: false, status: 403, error: "Restoring is switched off. Turn on Allow restoring in the backup settings." };
  }

  const { data: backup } = await supabaseAdmin
    .from("backups")
    .select("id, path, school_name, status")
    .eq("id", backupId)
    .maybeSingle();
  if (!backup?.path || backup.status !== "success") {
    return { ok: false, status: 404, error: "Backup not found" };
  }

  let payload: BackupPayload;
  try {
    payload = await readBackup(backup.path);
  } catch (err: any) {
    return { ok: false, status: 500, error: String(err?.message ?? err) };
  }
  const schoolId = payload.school.id;
  const schoolName = payload.school.name ?? backup.school_name;

  if (confirmName.trim().toLowerCase() !== schoolName.trim().toLowerCase()) {
    return { ok: false, status: 400, error: "The school name you typed does not match" };
  }

  const record = (status: "success" | "failed", extra: Record<string, unknown>) =>
    supabaseAdmin
      .from("backup_restores")
      .insert({
        backup_id: backupId,
        school_id: schoolId,
        school_name: schoolName,
        restored_by: restoredBy,
        status,
        ...extra,
      })
      .then(({ error }) => error && console.error("[backups] could not record restore:", error.message));

  // Safety backup of what is there now, so a wrong restore can be undone
  let safetyBackupId: string | null = null;
  const { data: existing } = await supabaseAdmin.from("schools").select("id").eq("id", schoolId).maybeSingle();
  if (existing) {
    const safety = await backupSchool(schoolId, "pre-restore");
    if (!safety.ok) {
      await record("failed", { error: `Safety backup failed: ${safety.error}`.slice(0, 500) });
      return { ok: false, status: 500, error: `Nothing was changed: the safety backup failed (${safety.error})` };
    }
    safetyBackupId = safety.id;
  }

  const { data: counts, error } = await supabaseAdmin.rpc("restore_school_backup", {
    p_school_id: schoolId,
    p_data: payload.tables,
  });
  if (error) {
    console.error(`[backups] restore of ${schoolName} (${schoolId}) failed:`, error.message);
    await record("failed", { safety_backup_id: safetyBackupId, error: error.message.slice(0, 500) });
    return { ok: false, status: 500, error: `Restore failed and nothing was changed: ${error.message}` };
  }

  await record("success", { safety_backup_id: safetyBackupId, row_counts: counts ?? {} });
  return { ok: true, schoolName, counts: (counts ?? {}) as Record<string, number>, safetyBackupId };
}

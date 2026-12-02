import { z } from "zod";

// Backup schedule and retention, set on Superadmin → Backups and stored as
// JSON in the settings table under BACKUP_SETTINGS_KEY. Safe to import from
// client components (no server imports here).

export const BACKUP_SETTINGS_KEY = "backup_settings";

export const backupConfigSchema = z.object({
  frequency: z.enum(["daily", "weekly", "monthly"]),
  /** Weekly backups: 1 = Monday … 7 = Sunday */
  weekday: z.number().int().min(1).max(7),
  /** Monthly backups: day of the month (1–28, so every month has it) */
  monthDay: z.number().int().min(1).max(28),
  /** Most recent backups to keep (at most one per day) */
  keepRecent: z.number().int().min(1).max(60),
  /** Also keep the newest backup of each of the last N weeks */
  keepWeekly: z.number().int().min(0).max(52),
  /** Also keep the newest backup of each of the last N months */
  keepMonthly: z.number().int().min(0).max(24),
  /** Safety switch: the Restore button only works while this is on */
  restoreEnabled: z.boolean(),
});

export type BackupConfig = z.infer<typeof backupConfigSchema>;

export const DEFAULT_BACKUP_CONFIG: BackupConfig = {
  frequency: "daily",
  weekday: 1,
  monthDay: 1,
  keepRecent: 7,
  keepWeekly: 4,
  keepMonthly: 3,
  restoreEnabled: false,
};

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** Parses the stored settings value; anything missing or invalid falls back to the defaults. */
export function parseBackupConfig(raw: string | null | undefined): BackupConfig {
  try {
    const parsed = backupConfigSchema.safeParse({ ...DEFAULT_BACKUP_CONFIG, ...JSON.parse(raw ?? "{}") });
    if (parsed.success) return parsed.data;
  } catch {
    // fall through
  }
  return DEFAULT_BACKUP_CONFIG;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function utcMidnight(d: Date) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/**
 * The most recent scheduled backup moment at or before `now` (midnight UTC,
 * which is midnight in Ghana). A school is due for a backup if it has no
 * successful backup since this moment, so a missed day is caught up later.
 */
export function lastScheduledAt(config: BackupConfig, now = new Date()): Date {
  const today = utcMidnight(now);
  if (config.frequency === "daily") return today;
  if (config.frequency === "weekly") {
    const isoDay = ((today.getUTCDay() + 6) % 7) + 1; // Monday = 1
    const back = (isoDay - config.weekday + 7) % 7;
    return new Date(today.getTime() - back * DAY_MS);
  }
  const thisMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), config.monthDay));
  return thisMonth <= today
    ? thisMonth
    : new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, config.monthDay));
}

/** The next scheduled backup moment after the current one. */
export function nextScheduledAt(config: BackupConfig, now = new Date()): Date {
  const last = lastScheduledAt(config, now);
  if (config.frequency === "daily") return new Date(last.getTime() + DAY_MS);
  if (config.frequency === "weekly") return new Date(last.getTime() + 7 * DAY_MS);
  return new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() + 1, config.monthDay));
}

/** Upper bound on how many backup files each school keeps. */
export function maxKeptPerSchool(config: BackupConfig) {
  return config.keepRecent + config.keepWeekly + config.keepMonthly;
}

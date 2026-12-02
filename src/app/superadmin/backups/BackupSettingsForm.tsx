"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Settings2 } from "lucide-react";
import {
  type BackupConfig,
  DEFAULT_BACKUP_CONFIG,
  WEEKDAYS,
  backupConfigSchema,
  maxKeptPerSchool,
} from "@/lib/backup-config";

const inputClass =
  "w-full border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500";

function ordinal(n: number) {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${s}`;
}

function NumberField({
  label,
  hint,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
}) {
  return (
    <label className="block">
      <span className="block text-sm font-semibold text-slate-800 mb-1">{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={Number.isNaN(value) ? "" : value}
        onChange={(e) => onChange(e.target.valueAsNumber)}
        className={inputClass}
      />
      <span className="block text-xs text-slate-500 mt-1">{hint}</span>
    </label>
  );
}

export default function BackupSettingsForm({ initial, nextRun }: { initial: BackupConfig; nextRun: string }) {
  const router = useRouter();
  const [config, setConfig] = useState<BackupConfig>(initial);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  const set = <K extends keyof BackupConfig>(key: K, value: BackupConfig[K]) => {
    setConfig((c) => ({ ...c, [key]: value }));
    setMessage(null);
  };

  const changed = JSON.stringify(config) !== JSON.stringify(initial);
  const valid = backupConfigSchema.safeParse(config).success;

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/superadmin/backups/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(config),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) setMessage({ text: body.error ?? "Could not save", error: true });
      else {
        setMessage({ text: "Saved" });
        router.refresh();
      }
    } catch {
      setMessage({ text: "Network error, try again", error: true });
    }
    setSaving(false);
  }

  const unit = config.frequency === "daily" ? "day" : config.frequency === "weekly" ? "week" : "month";

  return (
    <div className="bg-white rounded-2xl border border-slate-100 p-4 sm:p-6 mb-8">
      <div className="flex items-center gap-2 mb-1">
        <Settings2 className="w-5 h-5 text-slate-500" />
        <h2 className="font-bold text-slate-900">Backup settings</h2>
      </div>
      <p className="text-sm text-slate-500 mb-5">
        Applies to all schools. Next automatic backup: <span className="font-semibold text-slate-700">{nextRun}</span>{" "}
        (runs in the early morning).
      </p>

      <div className="grid gap-4 sm:grid-cols-2 mb-6">
        <label className="block">
          <span className="block text-sm font-semibold text-slate-800 mb-1">How often</span>
          <select
            value={config.frequency}
            onChange={(e) => set("frequency", e.target.value as BackupConfig["frequency"])}
            className={inputClass}
          >
            <option value="daily">Every day (recommended)</option>
            <option value="weekly">Once a week</option>
            <option value="monthly">Once a month</option>
          </select>
        </label>

        {config.frequency === "weekly" && (
          <label className="block">
            <span className="block text-sm font-semibold text-slate-800 mb-1">On</span>
            <select value={config.weekday} onChange={(e) => set("weekday", Number(e.target.value))} className={inputClass}>
              {WEEKDAYS.map((d, i) => (
                <option key={d} value={i + 1}>
                  {d}
                </option>
              ))}
            </select>
          </label>
        )}

        {config.frequency === "monthly" && (
          <label className="block">
            <span className="block text-sm font-semibold text-slate-800 mb-1">On the</span>
            <select value={config.monthDay} onChange={(e) => set("monthDay", Number(e.target.value))} className={inputClass}>
              {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>
                  {ordinal(d)} of the month
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <p className="text-sm font-semibold text-slate-500 uppercase tracking-wide mb-3">How many to keep, per school</p>
      <div className="grid gap-4 sm:grid-cols-3">
        <NumberField
          label="Most recent backups"
          hint={`The last ${config.keepRecent || "…"} backups (one per ${unit}). 1–60.`}
          value={config.keepRecent}
          min={1}
          max={60}
          onChange={(n) => set("keepRecent", n)}
        />
        <NumberField
          label="Weekly copies"
          hint={`Also keep one backup per week for ${config.keepWeekly || 0} weeks. 0–52.`}
          value={config.keepWeekly}
          min={0}
          max={52}
          onChange={(n) => set("keepWeekly", n)}
        />
        <NumberField
          label="Monthly copies"
          hint={`Also keep one backup per month for ${config.keepMonthly || 0} months. 0–24.`}
          value={config.keepMonthly}
          min={0}
          max={24}
          onChange={(n) => set("keepMonthly", n)}
        />
      </div>
      <p className="text-xs text-slate-500 mt-3">
        At most {maxKeptPerSchool(config) || "…"} files per school (often fewer, as one backup can count as recent, weekly
        and monthly at once). Manual backups are always kept for 7 days. Older backups are removed after the next
        automatic backup.
      </p>

      <label className="flex items-start gap-3 mt-6 p-4 rounded-xl border border-red-100 bg-red-50/50 cursor-pointer">
        <input
          type="checkbox"
          checked={config.restoreEnabled}
          onChange={(e) => set("restoreEnabled", e.target.checked)}
          className="mt-1 w-4 h-4 accent-red-600"
        />
        <span>
          <span className="block text-sm font-semibold text-slate-900">Allow restoring backups</span>
          <span className="block text-xs text-slate-600 mt-0.5">
            Off by default. While off, the Restore buttons are hidden and the server refuses restores. Turn it on only
            when you need to restore a school, then turn it off again.
          </span>
        </span>
      </label>

      <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-3 mt-6">
        {!valid && <p className="text-sm text-red-600">Fill in each number within its range.</p>}
        {message && (
          <p className={`text-sm ${message.error ? "text-red-600" : "text-green-700"}`}>{message.text}</p>
        )}
        <button
          type="button"
          onClick={() => {
            setConfig(DEFAULT_BACKUP_CONFIG);
            setMessage(null);
          }}
          className="px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 rounded-xl"
        >
          Reset to recommended
        </button>
        <button
          type="button"
          onClick={save}
          disabled={saving || !changed || !valid}
          className="inline-flex items-center justify-center gap-2 bg-blue-600 text-white hover:bg-blue-700 px-5 py-2.5 rounded-xl text-sm font-semibold disabled:opacity-50"
        >
          {saving && <Loader2 className="w-4 h-4 animate-spin" />}
          Save settings
        </button>
      </div>
    </div>
  );
}

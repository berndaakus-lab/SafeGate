import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase";
import { parseBody } from "@/lib/validate";
import { BACKUP_SETTINGS_KEY, backupConfigSchema } from "@/lib/backup-config";

// Saves the backup schedule and retention. Takes effect on the next scheduled
// run; lowering what is kept deletes older backups only after that run.
export async function PUT(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if ((session?.user as any)?.role !== "superadmin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const parsed = await parseBody(req, backupConfigSchema);
  if (parsed.error) return parsed.error;

  const { error } = await supabaseAdmin
    .from("settings")
    .upsert({ key: BACKUP_SETTINGS_KEY, value: JSON.stringify(parsed.data) }, { onConflict: "key" });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true, config: parsed.data });
}

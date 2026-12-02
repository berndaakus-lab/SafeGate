import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase";
import { BACKUP_BUCKET, backupFileName } from "@/lib/backups";
import { readBackupFile } from "@/lib/backup-restore";

export const maxDuration = 60;

// Unencrypted backups: sends the superadmin to a one-minute signed link.
// Encrypted backups: decrypted here, so the download is an ordinary .json.gz.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if ((session?.user as any)?.role !== "superadmin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const { data: backup } = await supabaseAdmin
    .from("backups")
    .select("path, school_name, created_at, status, encrypted")
    .eq("id", id)
    .maybeSingle();
  if (!backup?.path || backup.status !== "success") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const fileName = backupFileName(backup.school_name, backup.created_at);

  if (backup.encrypted) {
    try {
      const plain = await readBackupFile(backup.path);
      return new Response(new Uint8Array(plain), {
        headers: {
          "Content-Type": "application/gzip",
          "Content-Disposition": `attachment; filename="${fileName}"`,
          "Cache-Control": "no-store",
        },
      });
    } catch (err: any) {
      console.error("[superadmin/backups] download:", err?.message);
      return NextResponse.json({ error: String(err?.message ?? "Could not read backup") }, { status: 500 });
    }
  }

  const { data, error } = await supabaseAdmin.storage
    .from(BACKUP_BUCKET)
    .createSignedUrl(backup.path, 60, { download: fileName });
  if (error || !data?.signedUrl) {
    return NextResponse.json({ error: "Could not create download link" }, { status: 500 });
  }

  return NextResponse.redirect(data.signedUrl);
}

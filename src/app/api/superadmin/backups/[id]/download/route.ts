import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase";
import { BACKUP_BUCKET, backupFileName } from "@/lib/backups";

// Sends the superadmin to a one-minute signed link for the backup file.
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
    .select("path, school_name, created_at, status")
    .eq("id", id)
    .maybeSingle();
  if (!backup?.path || backup.status !== "success") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const { data, error } = await supabaseAdmin.storage
    .from(BACKUP_BUCKET)
    .createSignedUrl(backup.path, 60, { download: backupFileName(backup.school_name, backup.created_at) });
  if (error || !data?.signedUrl) {
    return NextResponse.json({ error: "Could not create download link" }, { status: 500 });
  }

  return NextResponse.redirect(data.signedUrl);
}

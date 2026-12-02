import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { parseBody } from "@/lib/validate";
import { getRestorePreview, restoreFromBackup } from "@/lib/backup-restore";

export const maxDuration = 120;

async function requireSuperadmin() {
  const session = await getServerSession(authOptions);
  if ((session?.user as any)?.role !== "superadmin") return null;
  return session;
}

const idSchema = z.string().uuid();

// What a restore would replace (backup's row counts next to the school's current ones).
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireSuperadmin())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { id } = await params;
  if (!idSchema.safeParse(id).success) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const preview = await getRestorePreview(id);
  if (!preview) return NextResponse.json({ error: "Backup not found" }, { status: 404 });
  return NextResponse.json(preview);
}

const bodySchema = z.object({ confirmName: z.string().min(1).max(200) });

// Restores the school from this backup. Needs "Allow restoring" on in the backup settings.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSuperadmin();
  if (!session) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { id } = await params;
  if (!idSchema.safeParse(id).success) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const parsed = await parseBody(req, bodySchema);
  if (parsed.error) return parsed.error;

  const user = session.user as any;
  const result = await restoreFromBackup(id, parsed.data.confirmName, user?.email ?? user?.name ?? null);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}

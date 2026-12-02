import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { parseBody } from "@/lib/validate";
import { backupSchool, runManualBackupAll } from "@/lib/backups";

export const maxDuration = 60;
const ALL_BUDGET_MS = 45_000;

// { schoolId } backs up one school; {} backs up every school (as many as fit
// in one request; pressing again continues with the rest).
const schema = z.object({ schoolId: z.string().uuid().optional() });

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if ((session?.user as any)?.role !== "superadmin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const parsed = await parseBody(req, schema);
  if (parsed.error) return parsed.error;

  if (parsed.data.schoolId) {
    const result = await backupSchool(parsed.data.schoolId, "manual");
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 500 });
    return NextResponse.json(result);
  }

  try {
    return NextResponse.json(await runManualBackupAll(ALL_BUDGET_MS));
  } catch (err: any) {
    console.error("[superadmin/backups]", err?.message);
    return NextResponse.json({ error: "Backup failed" }, { status: 500 });
  }
}

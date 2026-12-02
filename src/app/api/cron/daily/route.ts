import { NextRequest, NextResponse } from "next/server";
import { runSubscriptionJobs } from "@/lib/jobs";
import { runScheduledBackups } from "@/lib/backups";

// Backing up every school can take a while; stop starting new ones well
// before this limit (anything left is picked up by app traffic later).
export const maxDuration = 300;
const BACKUP_BUDGET_MS = 230_000;

// Daily safety net (vercel.json). The same jobs normally run from app traffic
// via scheduleBackgroundJobs(); this covers days with no traffic at all.
// Vercel sends "Authorization: Bearer <CRON_SECRET>" when CRON_SECRET is set.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let subscriptions: unknown;
  let ok = true;
  try {
    subscriptions = await runSubscriptionJobs({ force: true });
  } catch (err: any) {
    console.error("[cron/daily] subscriptions", err?.message);
    subscriptions = { error: "Job failed" };
    ok = false;
  }

  let backups: unknown;
  try {
    backups = await runScheduledBackups({ force: true, budgetMs: BACKUP_BUDGET_MS });
  } catch (err: any) {
    console.error("[cron/daily] backups", err?.message);
    backups = { error: "Job failed" };
    ok = false;
  }

  return NextResponse.json({ subscriptions, backups }, { status: ok ? 200 : 500 });
}

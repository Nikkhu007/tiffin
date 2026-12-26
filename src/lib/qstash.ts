import { Client } from "@upstash/qstash";
import { withResilience } from "./resilience";
import { log } from "./logger";

export interface ReminderPayload {
  kind: "subscription_expiring" | "menu_unpublished" | "payment_failed";
  userId: string;
  title: string;
  body: string;
}

/**
 * Publishes reminder jobs to Upstash QStash so notifications run asynchronously.
 * Leaves a clear no-op log when QSTASH_TOKEN is not configured yet.
 */
export async function enqueueReminder(payload: ReminderPayload): Promise<boolean> {
  const token = process.env.QSTASH_TOKEN;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (!token || !appUrl) {
    // TODO(QStash): Set QSTASH_TOKEN and NEXT_PUBLIC_APP_URL to deliver queued reminders.
    log("info", "reminder_queued_skipped_unconfigured", {
      kind: payload.kind,
      userId: payload.userId,
    });
    return false;
  }
  const client = new Client({ token });
  await withResilience("qstash", async () => {
    await client.publishJSON({
      url: `${appUrl.replace(/\/$/, "")}/api/internal/notify`,
      body: payload,
      retries: 3,
    });
  });
  return true;
}

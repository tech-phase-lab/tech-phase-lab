import { redirect } from "next/navigation";
import { auth } from "@clerk/nextjs/server";
import { getMembership } from "@/lib/membership/server";
import { getResoluteEntitlementsForSession } from "@/lib/resolute/server";
import { proPageAllowed } from "@/lib/membership/pro-access";
import { notificationPageAccess, resoluteNotificationUntil } from "@/lib/research/push-resolute-access";
import { cookies } from "next/headers";
import { NOTIFICATION_VIEW_COOKIE, parseDeviceView } from "@/lib/research/notification-device-view";
import NotificationsView from "./notifications-view";
export const dynamic = "force-dynamic";

/** Owner pack account-bottom-1203: the member's access is decided here, before anything is drawn, so a FREE member never sees the
 * PRO page even for a moment. FREE without RESOLUTE goes back to the account page; FREE with RESOLUTE sees the RESOLUTE row only.
 * PRO members and either owner account (proPageAllowed) see the full page. */
export default async function NotificationsPage() {
  const member = await getMembership().catch(() => ({ status: "unavailable", plan: "free" }) as const);
  const until = member.status === "signed-in" && !proPageAllowed(member) ? await resoluteNotificationUntil(member.userId, async () => {
    const token = await (await auth()).getToken();
    if (!token) throw new Error("Authentication unavailable");
    return getResoluteEntitlementsForSession(token);
  }) : undefined;
  const access = notificationPageAccess(member, until);
  if (access === "account") redirect("/research/account");
  // This device's last settled view (the page's own cookie, display only): the first HTML draws the settings as they will stay (speed, Dec 10).
  const device = parseDeviceView((await cookies()).get(NOTIFICATION_VIEW_COOKIE)?.value);
  return <NotificationsView access={access ?? undefined} device={device} />;
}

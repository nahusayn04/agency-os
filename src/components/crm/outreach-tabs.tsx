import Link from "next/link";
import { requireUserProfile } from "@/lib/auth/session";
import { getTodayCallsCount } from "@/lib/crm/today-calls";
import { getTodayVisitsCount } from "@/lib/visits/data";

export async function OutreachTabs({ active }: { active: "calls" | "visits" }) {
  const profile = await requireUserProfile();
  const [calls, visits] = await Promise.all([getTodayCallsCount(profile.id), getTodayVisitsCount(profile.id)]);
  const tabs = [
    { key: "calls", href: "/crm/today", label: "Calls", count: calls },
    { key: "visits", href: "/crm/visits", label: "Visits", count: visits },
  ];
  return (
    <nav aria-label="Outreach" className="grid grid-cols-2 gap-1 rounded-full border bg-card p-1 sm:max-w-xs">
      {tabs.map((t) => (
        <Link key={t.key} href={t.href} aria-current={active === t.key ? "page" : undefined}
          className={"rounded-full py-2 text-center text-sm font-semibold " + (active === t.key ? "bg-primary text-primary-foreground" : "text-muted-foreground")}>
          {t.label} {t.count}
        </Link>
      ))}
    </nav>
  );
}

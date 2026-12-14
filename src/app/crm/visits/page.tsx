import { OutreachTabs } from "@/components/crm/outreach-tabs";
import { createClient } from "@/lib/supabase/server";
import Link from "next/link";
import { requireUserProfile } from "@/lib/auth/session";
import { getTodayVisits, type Visit } from "@/lib/visits/data";
import { VisitList } from "@/components/visits/visit-list";

export const dynamic = "force-dynamic";

export default async function VisitsPage({ searchParams }: { searchParams: { all?: string } }) {
  const profile = await requireUserProfile();
  const admin = ["admin", "super_admin"].includes(profile.role || "");
  const all = admin && searchParams.all === "1";
  let visits: Visit[] = [];
  let failed = "";
  try {
    visits = await getTodayVisits(profile.id, all);
  } catch (e) {
    failed = (e as Error).message;
  }

  let members: { id: string; name: string }[] = [];
  if (admin) {
    const { data } = await createClient().from("users").select("id,name").order("name");
    members = data ?? [];
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-bold">Outreach</h1>
        {admin && <Link className="text-sm font-semibold text-primary" href={all ? "/crm/visits" : "/crm/visits?all=1"}>{all ? "Show mine" : "Show everyone"}</Link>}
      </div>
      <OutreachTabs active="visits" />
      <p className="text-sm text-muted-foreground">{visits.filter((v) => !v.done).length} pending, {visits.filter((v) => v.done).length} done</p>
      {failed ? (
        <p role="alert" className="text-sm text-red-600">Could not load visits. Run migration 029_visits.sql in Supabase. ({failed})</p>
      ) : (
        <>
          {visits.every((v) => v.done) && <p className="text-sm text-muted-foreground">Nothing pending. Tap the location icon on a CRM lead to add one.</p>}
          <VisitList visits={visits} showWho={all} members={members} />
        </>
      )}
    </div>
  );
}

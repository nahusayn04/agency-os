import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { getTodayDateString } from "@/lib/auth/attendance";
import type { LeadStage } from "@/lib/types/crm";
import { istDayRange } from "@/lib/crm/today-calls";

export interface Visit {
  id: string;
  name: string;
  address: string;
  phone: string | null;
  at: string;
  meeting: boolean;
  overdue: boolean;
  done: boolean;
  stage: LeadStage;
  memberId: string;
  who: string | null;
}

export async function getTodayVisits(userId: string, everyone = false): Promise<Visit[]> {
  const supabase = createClient();
  const { start, end } = istDayRange(getTodayDateString());
  const s = start.toISOString();
  const e = end.toISOString();
  let q = supabase
    .from("leads")
    .select("id,name,business_name,phone,stage,meeting_datetime,assigned_to,visit_at,visit_to,visit_done_at")
    .is("deleted_at", null)
    .not("stage", "in", "(deal_won,deal_lost)")
    .or(`and(stage.eq.meeting,meeting_datetime.gte.${s},meeting_datetime.lt.${e}),and(visit_at.lt.${e},or(visit_done_at.is.null,visit_done_at.gte.${s}))`)
    .limit(200);
  if (!everyone) q = q.or(`visit_to.eq.${userId},and(visit_to.is.null,assigned_to.eq.${userId})`);
  const { data, error } = await q;
  if (error) throw new Error(error.message);

  const names = new Map<string, string>();
  if (everyone) {
    const { data: users } = await supabase.from("users").select("id,name");
    (users ?? []).forEach((u) => names.set(u.id, u.name));
  }

  return (data ?? [])
    .map((l) => {
      const meeting = l.stage === "meeting" && l.meeting_datetime >= s && new Date(l.meeting_datetime) < end;
      const at: string = meeting ? l.meeting_datetime : l.visit_at;
      return {
        id: l.id,
        name: l.name,
        address: (l.business_name ?? "").replace(/["“”]/g, ""),
        phone: l.phone,
        at,
        meeting,
        stage: l.stage,
        memberId: l.visit_to ?? l.assigned_to,
        overdue: new Date(at) < start,
        done: !!l.visit_done_at && new Date(l.visit_done_at) >= start,
        who: names.get(l.visit_to ?? l.assigned_to) ?? null,
      };
    })
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
}

// Counted in the database (no rows fetched); cache() runs it once per page request.
export const getTodayVisitsCount = cache(async (userId: string): Promise<number> => {
  const { start, end } = istDayRange(getTodayDateString());
  const s = start.toISOString();
  const e = end.toISOString();
  const { count } = await createClient()
    .from("leads")
    .select("id", { count: "exact", head: true })
    .is("deleted_at", null)
    .not("stage", "in", "(deal_won,deal_lost)")
    .or(`and(stage.eq.meeting,meeting_datetime.gte.${s},meeting_datetime.lt.${e},or(visit_done_at.is.null,visit_done_at.lt.${s})),and(visit_at.lt.${e},visit_done_at.is.null)`)
    .or(`visit_to.eq.${userId},and(visit_to.is.null,assigned_to.eq.${userId})`);
  return count ?? 0;
});

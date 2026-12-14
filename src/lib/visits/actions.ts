"use server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireUserProfile } from "@/lib/auth/session";
import { updateLeadStageAction } from "@/lib/crm/actions";
import { notifyUser } from "@/lib/notifications/notify";

async function update(id: string, values: Record<string, unknown>) {
  const { data, error } = await createClient().from("leads").update(values).eq("id", id).select("id");
  if (error || !data?.length) return { error: error?.message ?? "You cannot update this lead." };
  revalidatePath("/crm/visits");
  return {};
}

export async function scheduleVisit(leadId: string, localDateTime: string, memberId?: string) {
  const profile = await requireUserProfile();
  const admin = ["admin", "super_admin"].includes(profile.role || "");
  const to = admin && memberId ? memberId : profile.id;
  const at = new Date(`${localDateTime}:00+05:30`);
  if (isNaN(at.getTime())) return { error: "Pick a date and time." };

  const { data: lead } = await createClient().from("leads").select("name").eq("id", leadId).single();
  const res = await update(leadId, { visit_at: at.toISOString(), visit_to: to, visit_done_at: null });
  if (!res.error && to !== profile.id) {
    await notifyUser({
      userId: to,
      title: "New visit",
      message: `${lead?.name ?? "A lead"}: ${at.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}`,
      link: "/crm/visits",
    }).catch(() => {});
  }
  return res;
}

export async function markVisited(leadId: string) {
  await requireUserProfile();
  const now = new Date().toISOString();
  // A meeting-only visit has no visit date; give it one so it stays listed after the stage changes.
  await createClient().from("leads").update({ visit_at: now }).eq("id", leadId).is("visit_at", null);
  return update(leadId, { visit_done_at: now });
}

export async function updateLeadText(leadId: string, field: "name" | "business_name", value: string) {
  await requireUserProfile();
  const text = value.trim().slice(0, 200);
  if (field !== "name" && field !== "business_name") return { error: "Cannot edit this field." };
  if (field === "name" && !text) return { error: "Name cannot be empty." };
  const res = await update(leadId, { [field]: text || null });
  if (!res.error) revalidatePath("/crm");
  return res;
}

export async function setCallback(leadId: string, iso: string) {
  await requireUserProfile();
  const { data: lead } = await createClient().from("leads").select("stage").eq("id", leadId).single();
  // Today's Calls ignores callbacks on Meeting leads, and new leads become Call Pending.
  if (lead && ["meeting", "new_lead"].includes(lead.stage)) {
    const res = await updateLeadStageAction(leadId, "call_pending");
    if (res?.error) return { error: res.error };
  }
  const res = await update(leadId, { next_followup: iso });
  if (!res.error) revalidatePath("/crm/today");
  return res;
}

export async function addVisit(leadId: string) {
  const profile = await requireUserProfile();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const { data: lead } = await createClient().from("leads").select("visit_at,visit_done_at").eq("id", leadId).single();
  // Already waiting in Visits: keep the time that was set.
  if (lead?.visit_at && !lead.visit_done_at && new Date(lead.visit_at) >= new Date(`${today}T00:00:00+05:30`)) return {};
  // 23:59 means "no time set yet", so it sorts below the timed visits.
  return update(leadId, { visit_at: new Date(`${today}T23:59:00+05:30`).toISOString(), visit_to: profile.id, visit_done_at: null });
}

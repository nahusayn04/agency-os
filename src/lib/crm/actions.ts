"use server";

import "server-only";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUserProfile } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { notifyUser, notifyUsers } from "@/lib/notifications/notify";
import {
  ASSIGNEE_CHANGEABLE_STAGES,
  LEAD_STAGES,
  LEAD_STAGE_LABELS,
  LEAD_TEXT_MAX_LENGTH,
  type LeadEditableField,
  type LeadStage,
  type MeetingHistoryEntry,
} from "@/lib/types/crm";
import { normalizeCategory } from "@/lib/crm/lead-category";
import {
  DUPLICATE_DB_MESSAGE,
  duplicateMessage,
  findLeadByPhone,
  isDuplicateError,
  phoneKey,
} from "@/lib/crm/lead-phone";
import {
  sanitizeChecklist,
  sanitizeCompetitors,
  sanitizeOnlinePresence,
  type ChecklistItem,
  type Competitor,
  type OnlinePresence,
} from "@/lib/crm/prospect-research";

function serializeValue(value: unknown): string | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  return String(value);
}

type AuditRow = {
  lead_id: string;
  changed_by: string;
  field_changed: string;
  old_value: string | null;
  new_value: string | null;
};

async function insertAuditRows(
  supabase: ReturnType<typeof createClient>,
  rows: AuditRow[]
) {
  if (rows.length === 0) {
    return;
  }

  const { error } = await supabase.from("lead_audit").insert(rows);

  if (error) {
    throw new Error(error.message);
  }
}

async function writeLeadAuditEntries(
  supabase: ReturnType<typeof createClient>,
  params: {
    leadId: string;
    userId: string;
    changes: Array<{
      field: string;
      oldValue: string | null;
      newValue: string | null;
    }>;
  }
) {
  const rows: AuditRow[] = params.changes.map((change) => ({
    lead_id: params.leadId,
    changed_by: params.userId,
    field_changed: change.field,
    old_value: change.oldValue,
    new_value: change.newValue,
  }));

  await insertAuditRows(supabase, rows);
}

export async function createLeadFormAction(formData: FormData): Promise<void> {
  const result = await createLeadAction(formData);
  if (result?.error) {
    redirect(`/crm?error=${encodeURIComponent(result.error)}`);
  }
}

export async function createLeadAction(formData: FormData) {
  const profile = await requireUserProfile();

  if (profile.role === "member") {
    return { error: "Only admins can create leads." };
  }

  const businessName = String(formData.get("business_name") ?? "").trim();
  const phone = String(formData.get("phone") ?? "").trim();
  const assignedTo =
    String(formData.get("assigned_to") ?? "").trim() || profile.id;
  const stage = (String(formData.get("stage") ?? "").trim() ||
    "new_lead") as LeadStage;
  const nameInput = String(formData.get("name") ?? "").trim();
  const dealValueInput = String(formData.get("deal_value") ?? "").trim();
  const notesInput = String(formData.get("notes") ?? "").trim();

  if (!nameInput || !businessName || !phone) {
    return { error: "Name, address and phone are required." };
  }

  if (
    nameInput.length > LEAD_TEXT_MAX_LENGTH ||
    businessName.length > LEAD_TEXT_MAX_LENGTH
  ) {
    return {
      error: `Name and address can be at most ${LEAD_TEXT_MAX_LENGTH} characters each.`,
    };
  }

  if (phone.replace(/\D/g, "").length < 10) {
    return { error: "Enter a valid phone number." };
  }

  const duplicate = await findLeadByPhone(phone);
  if (duplicate) {
    return { error: duplicateMessage(duplicate) };
  }

  let dealValue: number | null = null;
  if (dealValueInput) {
    dealValue = Number(dealValueInput);
    if (!Number.isFinite(dealValue) || dealValue < 0) {
      return { error: "Deal value must be a valid number." };
    }
  }

  if (!LEAD_STAGES.includes(stage)) {
    return { error: "Invalid stage." };
  }

  const supabase = createClient();

  const assigneeError = await validateLeadAssignee(supabase, assignedTo);
  if (assigneeError) {
    return { error: assigneeError };
  }

  const { data: lead, error } = await supabase
    .from("leads")
    .insert({
      name: nameInput,
      business_name: businessName,
      phone,
      email: String(formData.get("email") ?? "").trim() || null,
      stage,
      deal_value: dealValue,
      assigned_to: assignedTo,
      notes: notesInput || null,
      last_contact: formData.get("last_contact")
        ? new Date(String(formData.get("last_contact"))).toISOString()
        : null,
      next_followup: formData.get("next_followup")
        ? new Date(String(formData.get("next_followup"))).toISOString()
        : null,
    })
    .select("id")
    .single();

  if (error || !lead) {
    if (isDuplicateError(error)) return { error: DUPLICATE_DB_MESSAGE };
    return { error: error?.message ?? "Failed to create lead." };
  }

  await writeLeadAuditEntries(supabase, {
    leadId: lead.id,
    userId: profile.id,
    changes: [{ field: "stage", oldValue: null, newValue: stage }],
  });

  revalidatePath("/crm");
  return { success: true };
}

export async function updateLeadStageAction(
  leadId: string,
  newStage: LeadStage,
  meetingInfo?: { datetime: string; note: string }
) {
  const profile = await requireUserProfile();
  const supabase = createClient();

  const { data: lead, error: fetchError } = await supabase
    .from("leads")
    .select("id, stage, assigned_to, business_name, meeting_history")
    .eq("id", leadId)
    .single();

  if (fetchError || !lead) {
    return { error: "Lead not found." };
  }

  if (profile.role === "member" && lead.assigned_to !== profile.id) {
    return { error: "You can only move your own leads." };
  }

  const oldStage = lead.stage as LeadStage;
  if (oldStage === newStage) {
    return { success: true };
  }

  // Moving a lead INTO Meeting is a gated transition: date + time are
  // mandatory (checked here again, never trust the client-side popup
  // alone). Moving OUT of Meeting to anything else needs no extra data.
  const dbUpdates: Record<string, unknown> = { stage: newStage };

  if (newStage === "meeting") {
    if (!meetingInfo?.datetime) {
      return { error: "Meeting date and time are required to move to this stage." };
    }
    const dt = new Date(meetingInfo.datetime);
    if (isNaN(dt.getTime())) {
      return { error: "Invalid meeting date/time." };
    }
    dbUpdates.meeting_datetime = dt.toISOString();
    dbUpdates.meeting_note = meetingInfo.note?.trim() || null;
    dbUpdates.meeting_reminder_sent = false;
  }

  const { error: updateError } = await supabase
    .from("leads")
    .update(dbUpdates)
    .eq("id", leadId);

  if (updateError) {
    return { error: updateError.message };
  }

  try {
    await writeLeadAuditEntries(supabase, {
      leadId,
      userId: profile.id,
      changes: [
        {
          field: "stage",
          oldValue: oldStage,
          newValue: newStage,
        },
      ],
    });
  } catch (err) {
    const rollback: Record<string, unknown> = { stage: oldStage };
    if (newStage === "meeting") {
      rollback.meeting_datetime = null;
      rollback.meeting_note = null;
    }
    await supabase.from("leads").update(rollback).eq("id", leadId);
    return {
      error: err instanceof Error ? err.message : "Failed to write audit.",
    };
  }

  revalidatePath("/crm");
  revalidatePath(`/crm/${leadId}`);

  const stageChangeMessage =
    newStage === "meeting" && meetingInfo
      ? `${profile.name} scheduled a meeting for lead "${lead.business_name}" on ${new Date(meetingInfo.datetime).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.`
      : `${profile.name} updated the stage of lead "${lead.business_name}" from "${oldStage}" to "${newStage}".`;

  // Whoever didn't make the change gets notified (the assignee, if someone
  // else moved their lead).
  if (lead.assigned_to !== profile.id) {
    await notifyUser({
      userId: lead.assigned_to,
      title: "Lead stage updated",
      message: stageChangeMessage,
      link: `/crm/${leadId}`,
      type: "lead_stage_change",
      referenceId: leadId,
      group: {
        key: "lead-stage-mine",
        mode: "count",
        title: (n) => `${n} leads updated`,
        message: (n) => `Stage changed on ${n} of your leads.`,
      },
    });
  }

  // Founder always gets a separate copy for visibility, unless the founder
  // is the one who made the change themself.
  if (profile.role !== "super_admin") {
    const { data: founders } = await supabase
      .from("users")
      .select("id")
      .eq("role", "super_admin")
      .eq("is_active", true);

    if (founders?.length) {
      await notifyUsers(
        founders.map((f) => f.id),
        {
          title: "Lead stage updated",
          message: stageChangeMessage,
          link: `/crm/${leadId}`,
          type: "lead_stage_change",
          referenceId: leadId,
          group: {
            key: "lead-stage-founder",
            mode: "count",
            title: (n) => `${n} lead stages updated`,
            message: (n) => `Stage changed on ${n} leads.`,
          },
        }
      );
    }
  }

  return { success: true };
}

/**
 * Toggle the "hot lead" star — a flag independent of pipeline stage, for
 * leads the team judges as high-potential and wants to prioritize.
 */
export async function toggleLeadHotAction(leadId: string, hot: boolean) {
  const profile = await requireUserProfile();
  const supabase = createClient();

  const { data: lead, error: fetchError } = await supabase
    .from("leads")
    .select("id, assigned_to, business_name, is_hot_lead")
    .eq("id", leadId)
    .single();

  if (fetchError || !lead) {
    return { error: "Lead not found." };
  }

  if (profile.role === "member" && lead.assigned_to !== profile.id) {
    return { error: "You can only update your own leads." };
  }

  if (lead.is_hot_lead === hot) {
    return { success: true };
  }

  const { error: updateError } = await supabase
    .from("leads")
    .update({ is_hot_lead: hot })
    .eq("id", leadId);

  if (updateError) {
    return { error: updateError.message };
  }

  await writeLeadAuditEntries(supabase, {
    leadId,
    userId: profile.id,
    changes: [
      {
        field: "is_hot_lead",
        oldValue: lead.is_hot_lead ? "true" : "false",
        newValue: hot ? "true" : "false",
      },
    ],
  });

  revalidatePath("/crm");
  revalidatePath(`/crm/${leadId}`);

  return { success: true };
}

/**
 * Soft-delete a lead: sets `deleted_at` so it disappears from every CRM
 * view, instead of a real hard DELETE. A true hard delete can't work here
 * — lead_audit rows are permanently immutable (see 005_crm.sql's
 * lead_audit_prevent_delete trigger), and that trigger fires even on the
 * CASCADE delete a parent-row delete would trigger, so it always blocks
 * it. Soft-delete keeps the full audit trail intact and is reversible
 * (clear deleted_at to restore). Members can only soft-delete their own
 * leads; admins/super_admins can soft-delete any. Triggered from the
 * card's 9-second long-press delete option.
 */
export async function deleteLeadAction(leadId: string) {
  const profile = await requireUserProfile();
  const supabase = createClient();

  const { data: lead, error: fetchError } = await supabase
    .from("leads")
    .select("id, assigned_to, business_name, name")
    .eq("id", leadId)
    .single();

  if (fetchError || !lead) {
    return { error: "Lead not found." };
  }

  if (profile.role === "member" && lead.assigned_to !== profile.id) {
    return { error: "You can only delete your own leads." };
  }

  const { error: updateError } = await supabase
    .from("leads")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", leadId);

  if (updateError) {
    return { error: updateError.message };
  }

  revalidatePath("/crm");

  return { success: true };
}

/**
 * Reschedule the meeting for a lead that is already in the "meeting"
 * stage (same popup, reused). The previous meeting_datetime/note gets
 * pushed into meeting_history first, so multi-meeting leads keep a
 * trail ("2nd meeting", "3rd meeting", ...).
 */
export async function rescheduleMeetingAction(
  leadId: string,
  datetime: string,
  note: string
) {
  const profile = await requireUserProfile();
  const supabase = createClient();

  const { data: lead, error: fetchError } = await supabase
    .from("leads")
    .select("id, stage, assigned_to, business_name, meeting_datetime, meeting_note, meeting_history")
    .eq("id", leadId)
    .single();

  if (fetchError || !lead) {
    return { error: "Lead not found." };
  }

  if (lead.stage !== "meeting") {
    return { error: "Lead is not in the Meeting stage." };
  }

  if (profile.role === "member" && lead.assigned_to !== profile.id) {
    return { error: "You can only update your own leads." };
  }

  const dt = new Date(datetime);
  if (isNaN(dt.getTime())) {
    return { error: "Invalid meeting date/time." };
  }

  const history: MeetingHistoryEntry[] = Array.isArray(lead.meeting_history)
    ? lead.meeting_history
    : [];

  // Only log the previous meeting into history if one actually existed.
  const nextHistory = lead.meeting_datetime
    ? [
        ...history,
        {
          datetime: lead.meeting_datetime,
          note: lead.meeting_note ?? null,
          logged_at: new Date().toISOString(),
        },
      ]
    : history;

  const { error: updateError } = await supabase
    .from("leads")
    .update({
      meeting_datetime: dt.toISOString(),
      meeting_note: note?.trim() || null,
      meeting_history: nextHistory,
      meeting_reminder_sent: false,
    })
    .eq("id", leadId);

  if (updateError) {
    return { error: updateError.message };
  }

  await writeLeadAuditEntries(supabase, {
    leadId,
    userId: profile.id,
    changes: [
      {
        field: "meeting_datetime",
        oldValue: lead.meeting_datetime,
        newValue: dt.toISOString(),
      },
    ],
  });

  revalidatePath("/crm");
  revalidatePath(`/crm/${leadId}`);

  const meetingNo = nextHistory.length + 1;
  const message = `${profile.name} rescheduled the meeting (#${meetingNo}) for lead "${lead.business_name}" to ${dt.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.`;

  if (lead.assigned_to !== profile.id) {
    await notifyUser({
      userId: lead.assigned_to,
      title: "Meeting rescheduled",
      message,
      link: `/crm/${leadId}`,
      type: "lead_stage_change",
      referenceId: leadId,
    });
  }

  return { success: true };
}

export async function updateLeadAssigneeAction(
  leadId: string,
  newAssigneeId: string
) {
  const profile = await requireUserProfile();

  if (profile.role === "member") {
    return { error: "Only admins can reassign leads." };
  }

  const supabase = createClient();

  const { data: lead, error: fetchError } = await supabase
    .from("leads")
    .select("id, assigned_to, business_name, stage")
    .eq("id", leadId)
    .single();

  if (fetchError || !lead) {
    return { error: "Lead not found." };
  }

  const oldAssigneeId = lead.assigned_to as string;
  if (oldAssigneeId === newAssigneeId) {
    return { success: true };
  }

  if (!ASSIGNEE_CHANGEABLE_STAGES.includes(lead.stage as LeadStage)) {
    return {
      error: `Assignee is locked once a lead leaves ${LEAD_STAGE_LABELS.call_pending}. This lead is in "${LEAD_STAGE_LABELS[lead.stage as LeadStage]}".`,
    };
  }

  const assigneeError = await validateLeadAssignee(supabase, newAssigneeId);
  if (assigneeError) {
    return { error: assigneeError };
  }

  const { error: updateError } = await supabase
    .from("leads")
    .update({ assigned_to: newAssigneeId })
    .eq("id", leadId);

  if (updateError) {
    return { error: updateError.message };
  }

  try {
    await writeLeadAuditEntries(supabase, {
      leadId,
      userId: profile.id,
      changes: [
        {
          field: "assigned_to",
          oldValue: oldAssigneeId,
          newValue: newAssigneeId,
        },
      ],
    });
  } catch (err) {
    await supabase
      .from("leads")
      .update({ assigned_to: oldAssigneeId })
      .eq("id", leadId);
    return {
      error: err instanceof Error ? err.message : "Failed to write audit.",
    };
  }

  revalidatePath("/crm");
  revalidatePath(`/crm/${leadId}`);

  const reassignMessage = `${profile.name} assigned lead "${lead.business_name}" to you.`;

  if (newAssigneeId !== profile.id) {
    await notifyUser({
      userId: newAssigneeId,
      title: "Lead assigned to you",
      message: reassignMessage,
      link: `/crm/${leadId}`,
      type: "lead_reassigned",
      referenceId: leadId,
      group: {
        key: "lead-assigned-to-me",
        mode: "count",
        title: (n) => `${n} leads assigned to you`,
        message: (n) => `${n} new leads were assigned to you.`,
      },
    });
  }

  if (profile.role !== "super_admin") {
    const { data: founders } = await supabase
      .from("users")
      .select("id")
      .eq("role", "super_admin")
      .eq("is_active", true);

    if (founders?.length) {
      await notifyUsers(
        founders.map((f) => f.id),
        {
          title: "Lead reassigned",
          message: `${profile.name} reassigned lead "${lead.business_name}".`,
          link: `/crm/${leadId}`,
          type: "lead_reassigned",
          referenceId: leadId,
          group: {
            key: "lead-reassigned-founder",
            mode: "count",
            title: (n) => `${n} leads reassigned`,
            message: (n) => `${n} leads were reassigned.`,
          },
        }
      );
    }
  }

  return { success: true };
}

export async function updateLeadAction(
  leadId: string,
  updates: Partial<Record<LeadEditableField, string | number | null>>
) {
  const profile = await requireUserProfile();
  const supabase = createClient();

  const { data: lead, error: fetchError } = await supabase
    .from("leads")
    .select("*")
    .eq("id", leadId)
    .single();

  if (fetchError || !lead) {
    return { error: "Lead not found." };
  }

  if (profile.role === "member" && lead.assigned_to !== profile.id) {
    return { error: "You can only edit your own leads." };
  }

  if (
    "assigned_to" in updates &&
    updates.assigned_to !== lead.assigned_to &&
    !ASSIGNEE_CHANGEABLE_STAGES.includes(lead.stage as LeadStage)
  ) {
    return {
      error: `Assignee is locked once a lead leaves ${LEAD_STAGE_LABELS.call_pending}.`,
    };
  }

  // A lead can only carry stage="meeting" if it already has a meeting
  // date/time (set via the kanban popup or reschedule action). This
  // form has no date picker for it, so block the switch here — same
  // mandatory rule, no bypass route.
  if (
    "stage" in updates &&
    updates.stage === "meeting" &&
    lead.stage !== "meeting" &&
    !lead.meeting_datetime
  ) {
    return {
      error: "Set a meeting date/time from the CRM board's Move button to use this stage.",
    };
  }

  // Phone number must stay unique across all leads.
  if ("phone" in updates) {
    const nextPhone = String(updates.phone ?? "").trim();
    if (nextPhone && phoneKey(nextPhone) !== phoneKey(String(lead.phone ?? ""))) {
      if (phoneKey(nextPhone).length !== 10) {
        return { error: "Enter a valid phone number." };
      }
      const duplicate = await findLeadByPhone(nextPhone, leadId);
      if (duplicate) {
        return { error: duplicateMessage(duplicate) };
      }
    }
  }

  const dbUpdates: Record<string, unknown> = {};
  const changes: Array<{
    field: string;
    oldValue: string | null;
    newValue: string | null;
  }> = [];

  for (const [field, rawValue] of Object.entries(updates)) {
    const oldValue = serializeValue(lead[field as keyof typeof lead]);
    let newValue: string | null;

    if (field === "deal_value") {
      const num =
        rawValue === null || rawValue === "" ? null : Number(rawValue);
      dbUpdates.deal_value = num;
      newValue = serializeValue(num);
    } else if (field === "last_contact" || field === "next_followup") {
      const iso =
        rawValue === null || rawValue === ""
          ? null
          : new Date(String(rawValue)).toISOString();
      dbUpdates[field] = iso;
      newValue = serializeValue(iso);
    } else {
      const val =
        rawValue === null || rawValue === "" ? null : String(rawValue);
      // Older leads may already be longer than the limit; they can still be
      // edited as long as this particular field is left unchanged.
      if (
        (field === "name" || field === "business_name") &&
        val !== null &&
        val.length > LEAD_TEXT_MAX_LENGTH &&
        val !== lead[field as keyof typeof lead]
      ) {
        return {
          error: `Name and address can be at most ${LEAD_TEXT_MAX_LENGTH} characters each.`,
        };
      }
      dbUpdates[field] = val;
      newValue = serializeValue(val);
    }

    if (oldValue !== newValue) {
      changes.push({ field, oldValue, newValue });
    }
  }

  if (changes.length === 0) {
    return { success: true };
  }

  const { error: updateError } = await supabase
    .from("leads")
    .update(dbUpdates)
    .eq("id", leadId);

  if (updateError) {
    if (isDuplicateError(updateError)) return { error: DUPLICATE_DB_MESSAGE };
    return { error: updateError.message };
  }

  try {
    await writeLeadAuditEntries(supabase, {
      leadId,
      userId: profile.id,
      changes,
    });
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "Failed to write audit.",
    };
  }

  revalidatePath("/crm");
  revalidatePath(`/crm/${leadId}`);
  return { success: true };
}

/**
 * Bulk move: same permission rule as the single-lead move (members can only
 * move their own leads; admins/super_admins can move any). Every affected
 * assignee gets exactly ONE notification summarising how many of their leads
 * moved (never one notification per lead), and founders get one combined
 * summary too, unless the founder is the one who made the change.
 */
export async function bulkUpdateLeadStageAction(
  leadIds: string[],
  newStage: LeadStage
) {
  const profile = await requireUserProfile();

  if (!leadIds.length) {
    return { error: "No leads selected." };
  }
  if (!LEAD_STAGES.includes(newStage)) {
    return { error: "Invalid stage." };
  }

  const supabase = createClient();

  const { data: leads, error: fetchError } = await supabase
    .from("leads")
    .select("id, stage, assigned_to, business_name")
    .in("id", leadIds);

  if (fetchError || !leads?.length) {
    return { error: "Leads not found." };
  }

  if (profile.role === "member") {
    const notOwned = leads.some((l) => l.assigned_to !== profile.id);
    if (notOwned) {
      return { error: "You can only move your own leads." };
    }
  }

  const toUpdate = leads.filter((l) => l.stage !== newStage);
  if (!toUpdate.length) {
    return { success: true, moved: 0 };
  }

  const { error: updateError } = await supabase
    .from("leads")
    .update({ stage: newStage })
    .in(
      "id",
      toUpdate.map((l) => l.id)
    );

  if (updateError) {
    return { error: updateError.message };
  }

  try {
    await insertAuditRows(
      supabase,
      toUpdate.map((l) => ({
        lead_id: l.id,
        changed_by: profile.id,
        field_changed: "stage",
        old_value: l.stage,
        new_value: newStage,
      }))
    );
  } catch (err) {
    // best-effort rollback — each lead goes back to its own previous stage
    await Promise.all(
      toUpdate.map((l) =>
        supabase.from("leads").update({ stage: l.stage }).eq("id", l.id)
      )
    );
    return {
      error: err instanceof Error ? err.message : "Failed to write audit.",
    };
  }

  revalidatePath("/crm");

  const stageLabel = LEAD_STAGE_LABELS[newStage];

  // One combined notification per assignee (not one per lead).
  const byAssignee = new Map<string, number>();
  for (const l of toUpdate) {
    if (l.assigned_to === profile.id) continue; // actor doesn't need a notification about their own action
    byAssignee.set(l.assigned_to, (byAssignee.get(l.assigned_to) ?? 0) + 1);
  }

  await Promise.all(
    Array.from(byAssignee.entries()).map(([userId, count]) =>
      notifyUser({
        userId,
        title: "Leads moved",
        message: `${profile.name} moved ${count} of your lead${count !== 1 ? "s" : ""} to "${stageLabel}".`,
        link: "/crm",
        type: "lead_stage_change",
      })
    )
  );

  if (profile.role !== "super_admin") {
    const { data: founders } = await supabase
      .from("users")
      .select("id")
      .eq("role", "super_admin")
      .eq("is_active", true);

    if (founders?.length) {
      await notifyUsers(
        founders.map((f) => f.id),
        {
          title: "Leads moved (bulk)",
          message: `${profile.name} moved ${toUpdate.length} lead${toUpdate.length !== 1 ? "s" : ""} to "${stageLabel}".`,
          link: "/crm",
          type: "lead_stage_change",
        }
      );
    }
  }

  return { success: true, moved: toUpdate.length };
}

/**
 * Bulk reassign: admins/super_admins only, same as single-lead reassign.
 * The new assignee gets ONE combined notification for the whole batch, and
 * founders get one combined summary, unless the founder made the change.
 */
export async function bulkUpdateLeadAssigneeAction(
  leadIds: string[],
  newAssigneeId: string
) {
  const profile = await requireUserProfile();

  if (profile.role === "member") {
    return { error: "Only admins can reassign leads." };
  }
  if (!leadIds.length) {
    return { error: "No leads selected." };
  }

  const supabase = createClient();

  const assigneeError = await validateLeadAssignee(supabase, newAssigneeId);
  if (assigneeError) {
    return { error: assigneeError };
  }

  const { data: leads, error: fetchError } = await supabase
    .from("leads")
    .select("id, assigned_to, business_name, stage")
    .in("id", leadIds);

  if (fetchError || !leads?.length) {
    return { error: "Leads not found." };
  }

  const eligible = leads.filter((l) => l.assigned_to !== newAssigneeId);
  const locked = eligible.filter(
    (l) => !ASSIGNEE_CHANGEABLE_STAGES.includes(l.stage as LeadStage)
  );
  const toUpdate = eligible.filter(
    (l) => ASSIGNEE_CHANGEABLE_STAGES.includes(l.stage as LeadStage)
  );

  if (!toUpdate.length) {
    return {
      error: locked.length
        ? `Assignee is locked for ${locked.length} of the selected lead${locked.length !== 1 ? "s" : ""} — they've moved past Call Pending.`
        : undefined,
      success: true,
      reassigned: 0,
    };
  }

  const { error: updateError } = await supabase
    .from("leads")
    .update({ assigned_to: newAssigneeId })
    .in(
      "id",
      toUpdate.map((l) => l.id)
    );

  if (updateError) {
    return { error: updateError.message };
  }

  try {
    await insertAuditRows(
      supabase,
      toUpdate.map((l) => ({
        lead_id: l.id,
        changed_by: profile.id,
        field_changed: "assigned_to",
        old_value: l.assigned_to,
        new_value: newAssigneeId,
      }))
    );
  } catch (err) {
    await Promise.all(
      toUpdate.map((l) =>
        supabase
          .from("leads")
          .update({ assigned_to: l.assigned_to })
          .eq("id", l.id)
      )
    );
    return {
      error: err instanceof Error ? err.message : "Failed to write audit.",
    };
  }

  revalidatePath("/crm");

  if (newAssigneeId !== profile.id) {
    await notifyUser({
      userId: newAssigneeId,
      title: "Leads assigned to you",
      message: `${profile.name} assigned ${toUpdate.length} lead${toUpdate.length !== 1 ? "s" : ""} to you.`,
      link: "/crm",
      type: "lead_reassigned",
    });
  }

  if (profile.role !== "super_admin") {
    const { data: founders } = await supabase
      .from("users")
      .select("id")
      .eq("role", "super_admin")
      .eq("is_active", true);

    if (founders?.length) {
      await notifyUsers(
        founders.map((f) => f.id),
        {
          title: "Leads reassigned (bulk)",
          message: `${profile.name} reassigned ${toUpdate.length} lead${toUpdate.length !== 1 ? "s" : ""}.`,
          link: "/crm",
          type: "lead_reassigned",
        }
      );
    }
  }

  return {
    success: true,
    reassigned: toUpdate.length,
    lockedSkipped: locked.length || undefined,
  };
}

/**
 * Bulk soft-delete: same permission rule as the single-lead soft-delete
 * (members can only soft-delete their own leads; admins/super_admins can
 * soft-delete any). See deleteLeadAction's comment for why this can't be
 * a real hard delete. Triggered from the CRM bulk-selection toolbar's
 * "Delete" action.
 */
export async function bulkDeleteLeadsAction(leadIds: string[]) {
  const profile = await requireUserProfile();

  if (!leadIds.length) {
    return { error: "No leads selected." };
  }

  const supabase = createClient();

  const { data: leads, error: fetchError } = await supabase
    .from("leads")
    .select("id, assigned_to")
    .in("id", leadIds);

  if (fetchError || !leads?.length) {
    return { error: "Leads not found." };
  }

  if (profile.role === "member") {
    const notOwned = leads.some((l) => l.assigned_to !== profile.id);
    if (notOwned) {
      return { error: "You can only delete your own leads." };
    }
  }

  const ids = leads.map((l) => l.id);

  const { error: updateError } = await supabase
    .from("leads")
    .update({ deleted_at: new Date().toISOString() })
    .in("id", ids);

  if (updateError) {
    return { error: updateError.message };
  }

  revalidatePath("/crm");

  return { success: true, deleted: ids.length };
}

async function validateLeadAssignee(
  supabase: ReturnType<typeof createClient>,
  assignedTo: string
): Promise<string | null> {  const { data: assignee, error } = await supabase
    .from("users")
    .select("id, is_active")
    .eq("id", assignedTo)
    .single();

  if (error || !assignee) {
    return "Assignee not found.";
  }

  if (!assignee.is_active) {
    return "Leads can only be assigned to active users.";
  }

  return null;
}

export async function getAssignableUsers() {
  const profile = await requireUserProfile();
  const supabase = createClient();

  if (profile.role === "member") {
    return [];
  }

  const { data } = await supabase
    .from("users")
    .select("id, name, email, role")
    .eq("is_active", true)
    .order("name");

  const users = data ?? [];

  if (!users.some((user) => user.id === profile.id)) {
    const { data: self } = await supabase
      .from("users")
      .select("id, name, email, role")
      .eq("id", profile.id)
      .eq("is_active", true)
      .single();

    if (self) {
      return [self, ...users].sort((a, b) => a.name.localeCompare(b.name));
    }
  }

  return users;
}

export interface LeadSnapshot {
  id: string;
  name: string;
  business_name: string | null;
  phone: string | null;
  stage: LeadStage;
  notes: string | null;
  next_followup: string | null;
}

/**
 * Light read used by the post-call popup. RLS + the explicit member check
 * mean a member can only open popups for their own leads.
 */
export async function getLeadSnapshotAction(
  leadId: string
): Promise<{ lead: LeadSnapshot } | { error: string }> {
  const profile = await requireUserProfile();
  const supabase = createClient();

  const { data: lead, error } = await supabase
    .from("leads")
    .select("id, name, business_name, phone, stage, notes, next_followup, assigned_to, deleted_at")
    .eq("id", leadId)
    .single();

  if (error || !lead || lead.deleted_at) {
    return { error: "Lead not found (it may have been deleted)." };
  }
  if (profile.role === "member" && lead.assigned_to !== profile.id) {
    return { error: "This lead is not assigned to you." };
  }

  return {
    lead: {
      id: lead.id,
      name: lead.name,
      business_name: lead.business_name,
      phone: lead.phone,
      stage: lead.stage as LeadStage,
      notes: lead.notes,
      next_followup: lead.next_followup,
    },
  };
}


/**
 * Save the Prospect research panel data (Online Presence / Competitors /
 * Checklist). Any subset of the three can be sent. Same permission rule as
 * other lead edits: members only on their own leads, admins on any.
 */
export async function saveProspectResearchAction(
  leadId: string,
  patch: {
    online_presence?: OnlinePresence;
    competitors?: Competitor[];
    checklist?: ChecklistItem[];
  }
) {
  const profile = await requireUserProfile();
  const supabase = createClient();

  const { data: lead, error: fetchError } = await supabase
    .from("leads")
    .select("id, assigned_to")
    .eq("id", leadId)
    .is("deleted_at", null)
    .single();

  if (fetchError || !lead) {
    return { error: "Lead not found." };
  }

  if (profile.role === "member" && lead.assigned_to !== profile.id) {
    return { error: "You can only update your own leads." };
  }

  const update: Record<string, unknown> = {};
  if (patch.online_presence !== undefined) {
    update.online_presence = sanitizeOnlinePresence(patch.online_presence);
  }
  if (patch.competitors !== undefined) {
    update.competitors = sanitizeCompetitors(patch.competitors);
  }
  if (patch.checklist !== undefined) {
    update.checklist = sanitizeChecklist(patch.checklist);
  }

  if (Object.keys(update).length === 0) {
    return { success: true };
  }

  const { error: updateError } = await supabase
    .from("leads")
    .update(update)
    .eq("id", leadId);

  if (updateError) {
    return { error: updateError.message };
  }

  revalidatePath("/crm");
  return { success: true, saved: update };
}


/**
 * One-tap "send to Prospects" toggle on a lead card.
 * - toProspect = true: moves the lead into the Prospects stage (hot_lead).
 * - toProspect = false: moves it back to the stage it was in before it was
 *   sent to Prospects (read from the audit trail; falls back to New Lead if
 *   that can't be determined). Goes through updateLeadStageAction, so the
 *   permission check, audit row and notifications are identical to a normal
 *   Move.
 */
export async function toggleLeadProspectAction(
  leadId: string,
  toProspect: boolean
): Promise<{ success: true; stage: LeadStage } | { error: string }> {
  const supabase = createClient();

  const { data: lead, error: fetchError } = await supabase
    .from("leads")
    .select("id, stage, meeting_datetime, meeting_note")
    .eq("id", leadId)
    .single();

  if (fetchError || !lead) {
    return { error: "Lead not found." };
  }

  let target: LeadStage = "hot_lead";
  let meetingInfo: { datetime: string; note: string } | undefined;

  if (!toProspect) {
    target = "new_lead";

    const { data: audit } = await supabase
      .from("lead_audit")
      .select("old_value")
      .eq("lead_id", leadId)
      .eq("field_changed", "stage")
      .eq("new_value", "hot_lead")
      .order("changed_at", { ascending: false })
      .limit(1);

    const prev = audit?.[0]?.old_value as LeadStage | null | undefined;
    if (prev && prev !== "hot_lead" && LEAD_STAGES.includes(prev)) {
      if (prev === "meeting") {
        // Meeting needs a date; reuse the one still on the lead, else New Lead.
        if (lead.meeting_datetime) {
          target = "meeting";
          meetingInfo = {
            datetime: lead.meeting_datetime,
            note: lead.meeting_note ?? "",
          };
        }
      } else {
        target = prev;
      }
    }
  }

  const result = await updateLeadStageAction(leadId, target, meetingInfo);
  if (result && "error" in result && result.error) {
    return { error: result.error };
  }
  return { success: true, stage: target };
}


/**
 * Set (or clear) the manual category tag of a lead. null / empty = back to the
 * automatic guess. Same permission rule as other lead edits.
 */
export async function setLeadCategoryAction(
  leadId: string,
  category: string | null
) {
  const profile = await requireUserProfile();
  const supabase = createClient();

  const { data: lead, error: fetchError } = await supabase
    .from("leads")
    .select("id, assigned_to")
    .eq("id", leadId)
    .is("deleted_at", null)
    .single();

  if (fetchError || !lead) {
    return { error: "Lead not found." };
  }

  if (profile.role === "member" && lead.assigned_to !== profile.id) {
    return { error: "You can only update your own leads." };
  }

  const value = normalizeCategory(category);

  const { error: updateError } = await supabase
    .from("leads")
    .update({ category: value })
    .eq("id", leadId);

  if (updateError) {
    return { error: updateError.message };
  }

  revalidatePath("/crm");
  return { success: true, category: value };
}

// Takes leads off the Calls or Visits list. The stage is never changed.
export async function removeFromListAction(ids: string[], list: "calls" | "visits") {
  const profile = await requireUserProfile();
  const supabase = createClient();

  const { data: leads, error } = await supabase
    .from("leads")
    .select("id, stage, assigned_to, next_followup, meeting_datetime, visit_at")
    .in("id", ids);
  if (error || !leads?.length) return { error: error?.message ?? "Lead not found." };

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  let failed = ids.length - leads.length;

  for (const lead of leads) {
    if (list === "calls" && profile.role === "member" && lead.assigned_to !== profile.id) {
      failed++;
      continue;
    }

    const values: Record<string, null> = {};
    if (list === "visits") {
      values.visit_at = null;
      // A meeting today also puts the lead in Visits.
      const meetingDay = lead.meeting_datetime
        ? new Date(lead.meeting_datetime).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })
        : "";
      if (lead.stage === "meeting" && meetingDay === today) values.meeting_datetime = null;
    } else if (lead.stage === "meeting") {
      values.meeting_datetime = null;
    } else {
      values.next_followup = null;
    }

    const { data: saved, error: updateError } = await supabase
      .from("leads")
      .update(values)
      .eq("id", lead.id)
      .select("id");
    if (updateError || !saved?.length) {
      failed++;
      continue;
    }

    await writeLeadAuditEntries(supabase, {
      leadId: lead.id,
      userId: profile.id,
      changes: Object.keys(values).map((field) => ({
        field,
        oldValue: (lead as Record<string, string | null>)[field] ?? null,
        newValue: null,
      })),
    }).catch(() => {});
  }

  revalidatePath("/crm");
  revalidatePath("/crm/today");
  revalidatePath("/crm/visits");
  return failed ? { error: `${failed} lead(s) could not be removed.` } : {};
}

import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";

/** Last 10 digits of a phone number (handles +91, 0, spaces, dashes). */
export function phoneKey(phone: string | null | undefined): string {
  const d = String(phone ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : d;
}

export type DuplicateLead = { id: string; name: string; assigneeName: string | null };

/**
 * Finds an existing (not deleted) lead with the same phone number.
 * Uses the admin client so a member can't create a duplicate of a lead
 * they are not allowed to see.
 */
export async function findLeadByPhone(
  phone: string,
  excludeLeadId?: string
): Promise<DuplicateLead | null> {
  const key = phoneKey(phone);
  if (key.length !== 10) return null;

  const admin = createAdminClient();
  const { data } = await admin
    .from("leads")
    .select("id, name, phone, assigned_to")
    .is("deleted_at", null)
    .not("phone", "is", null)
    .limit(20000);

  const hit = (data ?? []).find(
    (r) => r.id !== excludeLeadId && phoneKey(r.phone) === key
  );
  if (!hit) return null;

  const { data: user } = await admin
    .from("users")
    .select("name")
    .eq("id", hit.assigned_to)
    .maybeSingle();

  return { id: hit.id, name: hit.name, assigneeName: user?.name ?? null };
}

export function duplicateMessage(d: DuplicateLead): string {
  return `This number already exists: ${d.name}${d.assigneeName ? ` (assigned to ${d.assigneeName})` : ""}.`;
}

export const DUPLICATE_DB_MESSAGE = "This number already exists in the CRM.";

/** Postgres unique-violation (the DB index is the last safety net). */
export function isDuplicateError(err: { code?: string } | null | undefined): boolean {
  return err?.code === "23505";
}

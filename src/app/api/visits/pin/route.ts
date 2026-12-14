import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireUserProfile } from "@/lib/auth/session";
import { guessPin } from "@/lib/visits/geocode";

// Runs after the visit is saved, so the slow map lookup never blocks the user.
export async function POST(req: Request) {
  await requireUserProfile();
  const { leadId, near, force } = await req.json();
  const supabase = createClient();
  const { data: lead } = await supabase.from("leads").select("business_name,visit_lat").eq("id", leadId).single();
  let found = false;
  if (lead && (force || lead.visit_lat == null)) {
    const pin = await guessPin(lead.business_name ?? "", near);
    found = "visit_lat" in pin;
    if (found) {
      let q = supabase.from("leads").update(pin).eq("id", leadId);
      // Without force, never overwrite a pin placed by hand while we were searching.
      if (!force) q = q.is("visit_lat", null);
      await q;
    }
  }
  return NextResponse.json({ found });
}

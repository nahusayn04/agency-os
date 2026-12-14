"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, MapPin } from "lucide-react";
import { addVisit } from "@/lib/visits/actions";

// One tap: the lead goes straight into Visits. Time is set there.
export function VisitButton({ leadId }: { leadId: string }) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "busy" | "added">("idle");
  const [error, setError] = useState("");

  async function add() {
    setState("busy");
    const res = await addVisit(leadId);
    setError(res.error ?? "");
    setState(res.error ? "idle" : "added");
    if (!res.error) router.refresh();
  }

  return (
    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
      {error && <span role="alert" className="text-xs text-red-600">{error}</span>}
      <button type="button" aria-label={state === "added" ? "Added to visits" : "Add to visits"} disabled={state === "busy"} onClick={add} className={"flex h-8 w-8 items-center justify-center rounded-full disabled:opacity-50 " + (state === "added" ? "bg-green-600 text-white" : "bg-accent text-primary")}>
        {state === "added" ? <Check size={16} /> : <MapPin size={16} />}
      </button>
    </div>
  );
}

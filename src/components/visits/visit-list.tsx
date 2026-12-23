"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { Visit } from "@/lib/visits/data";
import { markVisited } from "@/lib/visits/actions";
import { TimeSheet } from "@/components/visits/time-sheet";
import { CardTools, SelectionBar, useListRemove } from "@/components/crm/list-remove";
import { NextStep } from "@/components/visits/next-step";
import { EditLead } from "@/components/visits/edit-field";

export function VisitList({ visits, showWho, members }: { visits: Visit[]; showWho: boolean; members: { id: string; name: string }[] }) {
  const router = useRouter();
  const tools = useListRemove("visits");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [asking, setAsking] = useState<Visit | null>(null);
  const [timing, setTiming] = useState<Visit | null>(null);
  const btn = "rounded-lg px-3 py-2 text-center text-xs font-bold";
  const timed = (v: Visit) => new Date(v.at).toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }) !== "23:59";
  const time = (v: Visit) => new Date(v.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", ...(v.overdue ? { day: "numeric", month: "short" } : { timeStyle: "short" }) });

  async function done(v: Visit) {
    setBusy(v.id);
    const res = await markVisited(v.id);
    if (!res.error) setAsking(v);
    setError(res.error ?? "");
    setBusy("");
    router.refresh();
  }

  return (
    <div className="space-y-3">
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <SelectionBar tools={tools} />
      {asking && <NextStep visit={asking} onClose={() => setAsking(null)} />}
      {timing && <TimeSheet visit={timing} timed={timed(timing)} members={members} onClose={() => setTiming(null)} />}
      {visits.filter((v) => !v.done).map((v) => (
        <div key={v.id} className={`space-y-3 rounded-2xl bg-card p-4 shadow-card`}>
          <div className="flex items-start gap-2">
            <EditLead leadId={v.id} name={v.name} address={v.address} />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{v.name}</p>
              <p className="text-xs text-muted-foreground">{v.address || "No address"}</p>
              {showWho && v.who && <p className="text-xs text-muted-foreground">{v.who}</p>}
            </div>
            <button type="button" onClick={() => setTiming(v)} className={`shrink-0 rounded-lg bg-muted px-2 py-1 text-right text-xs font-semibold ${v.overdue ? "text-red-600" : ""}`}>
              {v.overdue || timed(v) ? time(v) : "Set time"}
              {v.meeting && <span className="block">Meeting</span>}
            </button>
            <CardTools id={v.id} tools={tools} />
          </div>
          <div className="grid grid-cols-3 gap-2">
            {v.address ? (
              <a className={`${btn} bg-primary text-primary-foreground`} target="_blank" rel="noopener noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(v.address)}`}>Navigate</a>
            ) : <span />}
            {v.phone ? <a className={`${btn} bg-muted`} href={`tel:${v.phone}`}>Call</a> : <span />}
            <button className={`${btn} bg-green-600 text-white disabled:opacity-50`} disabled={busy === v.id} onClick={() => done(v)}>Visited</button>
          </div>
        </div>
      ))}
    </div>
  );
}

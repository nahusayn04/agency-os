"use client";
import { useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { DateStrip, TimeWheel, dateToStr, buildDate, type TimeState } from "@/components/crm/datetime-steps";
import { rescheduleMeetingAction, updateLeadStageAction } from "@/lib/crm/actions";
import { LEAD_STAGES, LEAD_STAGE_LABELS } from "@/lib/types/crm";
import { scheduleVisit, setCallback } from "@/lib/visits/actions";
import type { Visit } from "@/lib/visits/data";
import type { LeadStage } from "@/lib/types/crm";

type Next = "none" | "visit" | "callback";

export function NextStep({ visit, onClose }: { visit: Visit; onClose: () => void }) {
  const router = useRouter();
  // A meeting that just happened should move on, so suggest Interested.
  const [stage, setStage] = useState<LeadStage>(visit.stage === "meeting" ? "interested" : visit.stage);
  const [next, setNext] = useState<Next>("none");
  const [date, setDate] = useState(() => dateToStr(new Date(Date.now() + 86400000)));
  const [time, setTime] = useState<TimeState>({ h: 10, m: 0, pm: false });
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const meeting = stage === "meeting";

  async function apply(): Promise<{ error?: string } | undefined> {
    const d = buildDate(date, time);
    if (stage !== visit.stage) {
      const res = await updateLeadStageAction(visit.id, stage, meeting ? { datetime: d.toISOString(), note: "" } : undefined);
      if (res?.error) return res;
    } else if (meeting) {
      return rescheduleMeetingAction(visit.id, d.toISOString(), "");
    }
    if (meeting || next === "none") return {};
    if (next === "callback") return setCallback(visit.id, d.toISOString());
    const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    return scheduleVisit(visit.id, `${date}T${hm}`, visit.memberId);
  }

  async function save() {
    setBusy(true);
    const res = await apply();
    setBusy(false);
    if (res?.error) return setMsg(res.error);
    router.refresh();
    onClose();
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center">
      <div role="dialog" aria-label="Next step" className="max-h-[90vh] w-full max-w-sm space-y-3 overflow-y-auto rounded-2xl bg-card p-4 text-foreground shadow-card">
        <h2 className="text-sm font-semibold">Visited {visit.name}. What next?</h2>
        <label className="block text-xs font-semibold text-muted-foreground">
          Stage
          <select value={stage} onChange={(e) => setStage(e.target.value as LeadStage)} className="mt-1 w-full rounded-lg border bg-background px-3 py-2 text-sm text-foreground">
            {LEAD_STAGES.map((s) => <option key={s} value={s}>{LEAD_STAGE_LABELS[s]}</option>)}
          </select>
        </label>
        {!meeting && (
          <div className="grid grid-cols-3 gap-2">
            {([["none", "No date"], ["visit", "Next visit"], ["callback", "Callback"]] as const).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={next === key} onClick={() => setNext(key)} className={`rounded-lg py-2 text-xs font-bold ${next === key ? "bg-primary text-primary-foreground" : "bg-muted"}`}>{label}</button>
            ))}
          </div>
        )}
        {(meeting || next !== "none") && (
          <>
            {meeting && <p className="text-xs font-semibold">Meeting date and time</p>}
            <DateStrip value={date} onPick={setDate} />
            <TimeWheel value={time} onChange={setTime} />
          </>
        )}
        {msg && <p role="alert" className="text-xs text-red-600">{msg}</p>}
        <div className="flex justify-end gap-2 text-sm font-semibold">
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-2">Skip</button>
          <button type="button" disabled={busy} onClick={save} className="rounded-lg bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50">{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

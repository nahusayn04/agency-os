"use client";
import { useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { DateStrip, TimeWheel, dateToStr, dateToTimeState, defaultTimeFor, buildDate } from "@/components/crm/datetime-steps";
import { rescheduleMeetingAction } from "@/lib/crm/actions";
import { scheduleVisit } from "@/lib/visits/actions";
import type { Visit } from "@/lib/visits/data";

export function TimeSheet({ visit, timed, members, onClose }: { visit: Visit; timed: boolean; members: { id: string; name: string }[]; onClose: () => void }) {
  const router = useRouter();
  const start = visit.overdue ? new Date() : new Date(visit.at);
  const [date, setDate] = useState(dateToStr(start));
  const [time, setTime] = useState(() => (timed && !visit.overdue ? dateToTimeState(start) : defaultTimeFor(dateToStr(start))));
  const [to, setTo] = useState(visit.memberId);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const d = buildDate(date, time);
    const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    const res = visit.meeting
      ? await rescheduleMeetingAction(visit.id, d.toISOString(), "")
      : await scheduleVisit(visit.id, `${date}T${hm}`, to);
    setBusy(false);
    if (res?.error) return setMsg(res.error);
    router.refresh();
    onClose();
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-label="Set time" className="max-h-[90vh] w-full max-w-sm space-y-3 overflow-y-auto rounded-2xl bg-card p-4 text-foreground shadow-card" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-sm font-semibold">{visit.meeting ? "Meeting" : "Visit"} time: {visit.name}</h2>
        <DateStrip value={date} onPick={setDate} />
        <TimeWheel value={time} onChange={setTime} />
        {!visit.meeting && members.length > 0 && (
          <select aria-label="Who will go" value={to} onChange={(e) => setTo(e.target.value)} className="w-full rounded-lg border bg-background px-3 py-2 text-sm">
            {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        )}
        {msg && <p role="alert" className="text-xs text-red-600">{msg}</p>}
        <div className="flex justify-end gap-2 text-sm font-semibold">
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-2">Close</button>
          <button type="button" disabled={busy} onClick={save} className="rounded-lg bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50">{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

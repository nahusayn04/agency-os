"use client";

import { SelectionBar, useListRemove, type ListRemove } from "@/components/crm/list-remove";
import { TodayCallRow } from "@/components/crm/today-call-row";
import type { TodayCallLead } from "@/lib/crm/today-calls";

function Section({
  title,
  tone,
  leads,
  kind,
  showAssignee,
  tools,
}: {
  title: string;
  tone?: "red";
  leads: TodayCallLead[];
  kind: "overdue" | "callback" | "meeting";
  showAssignee: boolean;
  tools: ListRemove;
}) {
  if (leads.length === 0) return null;
  return (
    <section className="space-y-2">
      <h2
        className={
          "text-sm font-semibold " + (tone === "red" ? "text-red-600 dark:text-red-400" : "")
        }
      >
        {title} <span className="font-normal text-muted-foreground">({leads.length})</span>
      </h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {leads.map((l) => (
          <TodayCallRow key={l.id} lead={l} kind={kind} showAssignee={showAssignee} tools={tools} />
        ))}
      </div>
    </section>
  );
}

export function CallSections({
  overdue,
  callbacks,
  meetings,
  showAssignee,
  filters,
}: {
  filters?: React.ReactNode;
  overdue: TodayCallLead[];
  callbacks: TodayCallLead[];
  meetings: TodayCallLead[];
  showAssignee: boolean;
}) {
  const tools = useListRemove("calls");
  return (
    <>
      <SelectionBar tools={tools} left={filters} />
      <Section title="Overdue" tone="red" leads={overdue} kind="overdue" showAssignee={showAssignee} tools={tools} />
      <Section title="Callbacks" leads={callbacks} kind="callback" showAssignee={showAssignee} tools={tools} />
      <Section title="Meetings" leads={meetings} kind="meeting" showAssignee={showAssignee} tools={tools} />
    </>
  );
}

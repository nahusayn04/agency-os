"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { removeFromListAction } from "@/lib/crm/actions";

export function useListRemove(list: "calls" | "visits") {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  const toggle = (id: string) =>
    setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  function remove(ids: string[]) {
    const what = list === "calls" ? "calls" : "visits";
    if (!window.confirm(`Remove ${ids.length} lead(s) from ${what}?`)) return;
    startTransition(async () => {
      const res = await removeFromListAction(ids, list);
      setError("error" in res ? res.error ?? "" : "");
      setSelected((cur) => cur.filter((x) => !ids.includes(x)));
      if (ids.length > 1) setSelecting(false);
      router.refresh();
    });
  }

  const start = () => setSelecting(true);
  const stop = () => {
    setSelecting(false);
    setSelected([]);
  };

  return { selecting, selected, toggle, remove, start, stop, error, pending };
}

export type ListRemove = ReturnType<typeof useListRemove>;

export function CardTools({ id, tools }: { id: string; tools: ListRemove }) {
  if (tools.selecting) {
    return (
      <input
        type="checkbox"
        aria-label="Select lead"
        checked={tools.selected.includes(id)}
        onChange={() => tools.toggle(id)}
        className="h-5 w-5 shrink-0 accent-primary"
      />
    );
  }
  return (
    <button
      type="button"
      aria-label="Cancel"
      title="Cancel"
      disabled={tools.pending}
      onClick={() => tools.remove([id])}
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted disabled:opacity-50"
    >
      <X size={15} />
    </button>
  );
}

export function SelectionBar({ tools }: { tools: ListRemove }) {
  return (
    <>
      {tools.error && <p role="alert" className="text-sm text-red-600">{tools.error}</p>}
      {tools.selecting ? (
        <div className="sticky top-2 z-20 flex items-center justify-between rounded-xl border bg-card px-3 py-2 text-sm shadow-card">
          <span>{tools.selected.length} selected</span>
          <div className="flex gap-4 font-semibold">
            <button type="button" onClick={tools.stop} className="text-muted-foreground">Done</button>
            <button type="button" disabled={tools.pending || !tools.selected.length} onClick={() => tools.remove(tools.selected)} className="text-red-600 disabled:opacity-50">Cancel selected</button>
          </div>
        </div>
      ) : (
        <div className="flex justify-end">
          <button type="button" onClick={tools.start} className="rounded-xl border bg-card px-4 py-2 text-sm font-semibold text-muted-foreground">Select</button>
        </div>
      )}
    </>
  );
}

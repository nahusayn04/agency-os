"use client";

import { useState, useTransition, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { removeFromListAction } from "@/lib/crm/actions";

export function useListRemove(list: "calls" | "visits") {
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [confirmIds, setConfirmIds] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  const toggle = (id: string) =>
    setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  // Opens the confirm box; confirm() does the actual removal.
  const remove = (ids: string[]) => setConfirmIds(ids);

  function confirm() {
    const ids = confirmIds;
    if (!ids) return;
    setConfirmIds(null);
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

  return { list, selecting, selected, toggle, remove, confirm, confirmIds, dismiss: () => setConfirmIds(null), start, stop, error, pending };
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

export function SelectionBar({ tools, left }: { tools: ListRemove; left?: ReactNode }) {
  return (
    <>
      {tools.error && <p role="alert" className="text-sm text-red-600">{tools.error}</p>}
      {tools.confirmIds &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={tools.dismiss}>
            <div role="dialog" aria-modal="true" aria-label="Confirm removal" className="w-full max-w-xs space-y-3 rounded-2xl bg-card p-4 text-foreground shadow-card" onClick={(e) => e.stopPropagation()}>
              <h2 className="text-sm font-semibold">Remove from {tools.list}?</h2>
              <p className="text-sm text-muted-foreground">
                {tools.confirmIds.length === 1 ? "This lead" : `${tools.confirmIds.length} leads`} will leave the list. The stage stays the same.
              </p>
              <div className="flex justify-end gap-2 text-sm font-semibold">
                <button type="button" onClick={tools.dismiss} className="rounded-lg px-3 py-2">Keep</button>
                <button type="button" onClick={tools.confirm} className="rounded-lg bg-primary px-4 py-2 text-primary-foreground">Remove</button>
              </div>
            </div>
          </div>,
          document.body
        )}
      {left && tools.selecting && left}
      {tools.selecting ? (
        <div className="sticky top-2 z-20 flex items-center justify-between rounded-xl border bg-card px-3 py-2 text-sm shadow-card">
          <span>{tools.selected.length} selected</span>
          <div className="flex gap-4 font-semibold">
            <button type="button" onClick={tools.stop} className="text-muted-foreground">Done</button>
            <button type="button" disabled={tools.pending || !tools.selected.length} onClick={() => tools.remove(tools.selected)} className="text-red-600 disabled:opacity-50">Cancel selected</button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <div>{left}</div>
          <button type="button" onClick={tools.start} className="rounded-full border bg-card px-3.5 py-1.5 text-xs font-medium text-muted-foreground">Select</button>
        </div>
      )}
    </>
  );
}

"use client";
import { useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import { updateLeadText } from "@/lib/visits/actions";

export function EditLead({ leadId, name, address, light }: { leadId: string; name: string; address: string; light?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState(name);
  const [newAddress, setNewAddress] = useState(address);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    let res = newName.trim() === name.trim() ? {} as { error?: string } : await updateLeadText(leadId, "name", newName);
    if (!res.error) res = await updateLeadText(leadId, "business_name", newAddress);
    if (res.error) {
      setMsg(res.error);
      setBusy(false);
      return;
    }
    setBusy(false);
    router.refresh();
    setOpen(false);
  }

  return (
    <span className="inline-flex shrink-0" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
      <button type="button" aria-label="Edit name and address" onClick={() => { setNewName(name); setNewAddress(address); setMsg(""); setOpen(true); }} className={"flex h-9 w-7 items-center justify-center " + (light ? "text-white" : "text-foreground")}>
        <Pencil size={17} strokeWidth={2.5} />
      </button>
      {open && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setOpen(false)}>
          <div role="dialog" aria-label="Edit lead" className="w-full max-w-sm space-y-3 rounded-2xl bg-card p-4 text-foreground shadow-card" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-sm font-semibold">Edit lead</h2>
            <input aria-label="Name" placeholder="Name" value={newName} onChange={(e) => setNewName(e.target.value)} className="w-full rounded-lg border bg-background px-3 py-2 text-sm" />
            <input aria-label="Address" placeholder="Address" value={newAddress} onChange={(e) => setNewAddress(e.target.value)} className="w-full rounded-lg border bg-background px-3 py-2 text-sm" />
            {msg && <p role="alert" className="text-xs">{msg}</p>}
            <div className="flex justify-end gap-2 text-sm font-semibold">
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg px-3 py-2">Close</button>
              <button type="button" disabled={busy || !newName.trim()} onClick={save} className="rounded-lg bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50">{busy ? "Saving…" : "Save"}</button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </span>
  );
}

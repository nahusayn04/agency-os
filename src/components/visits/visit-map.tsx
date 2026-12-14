"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Visit } from "@/lib/visits/data";
import { EditLead } from "@/components/visits/edit-field";
import { markVisited, setVisitPin } from "@/lib/visits/actions";

const COLORS = ["#22c55e", "#facc15", "#fb5a6a", "#8b5cf6", "#38bdf8"];

function km(a: [number, number], b: [number, number]) {
  const r = Math.PI / 180;
  const h = Math.sin(((b[1] - a[1]) * r) / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(((b[0] - a[0]) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

export function VisitMap({ visits, showWho }: { visits: Visit[]; showWho: boolean }) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const [me, setMe] = useState<[number, number] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState("");
  const current = visits.find((v) => v.id === picked) ?? visits.find((v) => !v.done);

  useEffect(() => {
    const m = new maplibregl.Map({ container: box.current!, style: "https://tiles.openfreemap.org/styles/liberty", center: [86.98, 25.25], zoom: 12 });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-left");
    m.on("load", () => setReady(true));
    map.current = m;
    const watch = navigator.geolocation?.watchPosition((p) => setMe([p.coords.longitude, p.coords.latitude]), () => {}, { enableHighAccuracy: true });
    return () => {
      if (watch !== undefined) navigator.geolocation.clearWatch(watch);
      m.remove();
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const pinned = visits.filter((v) => v.lat != null && v.lng != null);
    const markers = pinned.map((v) => {
      const n = visits.indexOf(v);
      const el = document.createElement("button");
      el.textContent = String(n + 1);
      el.setAttribute("aria-label", v.name);
      el.style.cssText = `width:30px;height:30px;border-radius:50%;border:2px solid #fff;font-weight:700;color:#000;background:${v.done ? "#94a3b8" : COLORS[n % COLORS.length]}`;
      el.onclick = () => setPicked(v.id);
      const marker = new maplibregl.Marker({ element: el, draggable: true }).setLngLat([v.lng!, v.lat!]).addTo(m);
      marker.on("dragend", () => {
        const p = marker.getLngLat();
        setPicked(v.id);
        run(setVisitPin(v.id, p.lat, p.lng));
      });
      return marker;
    });
    const data = { type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: pinned.filter((v) => !v.done).map((v) => [v.lng!, v.lat!]) } };
    const source = m.getSource("order") as maplibregl.GeoJSONSource | undefined;
    if (source) source.setData(data);
    else {
      m.addSource("order", { type: "geojson", data });
      m.addLayer({ id: "order", type: "line", source: "order", paint: { "line-color": "#3b82f6", "line-width": 4, "line-dasharray": [2, 1] } });
      if (pinned.length) {
        const bounds = new maplibregl.LngLatBounds();
        pinned.forEach((v) => bounds.extend([v.lng!, v.lat!]));
        m.fitBounds(bounds, { padding: 60, maxZoom: 14 });
      }
    }
    return () => markers.forEach((x) => x.remove());
  }, [visits, ready]);

  useEffect(() => {
    if (!map.current || !me) return;
    const el = document.createElement("div");
    el.style.cssText = "width:18px;height:18px;border-radius:50%;background:#3b82f6;border:3px solid #fff;box-shadow:0 0 0 10px #3b82f64d";
    const marker = new maplibregl.Marker({ element: el }).setLngLat(me).addTo(map.current);
    return () => void marker.remove();
  }, [me]);

  async function run(action: Promise<{ error?: string }>) {
    const res = await action;
    setError(res.error ?? "");
    if (!res.error) router.refresh();
  }

  useEffect(() => {
    const m = map.current;
    if (!m || !placing || !current) return;
    const click = (e: maplibregl.MapMouseEvent) => {
      setPlacing(false);
      run(setVisitPin(current.id, e.lngLat.lat, e.lngLat.lng));
    };
    m.once("click", click);
    return () => void m.off("click", click);
  }, [placing, current?.id]);

  const away = (v: Visit) => (v.lat == null ? "No pin yet" : me ? `about ${km(me, [v.lng!, v.lat]).toFixed(1)} km` : "");
  const time = (v: Visit) => new Date(v.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", ...(v.overdue ? { day: "numeric", month: "short" } : { timeStyle: "short" }) });
  const btn = "rounded-lg px-3 py-2 text-center text-xs font-bold";

  return (
    <div className="space-y-3">
      <ul className="space-y-2">
        {visits.map((v, i) => (
          <li key={v.id}>
            <button onClick={() => { setPicked(v.id); if (v.lat != null) map.current?.flyTo({ center: [v.lng!, v.lat], zoom: 15 }); box.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }} className={`flex w-full items-center gap-3 rounded-xl bg-card p-3 text-left shadow-card ${v.done ? "opacity-50" : ""}`}>
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-black" style={{ background: COLORS[i % COLORS.length] }}>{i + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{v.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{v.address}</span>
              </span>
              <span className={`text-right text-xs ${v.overdue ? "text-red-600" : ""}`}>{time(v)}<br />{v.done ? "Visited" : v.meeting ? "Meeting" : away(v)}</span>
            </button>
          </li>
        ))}
      </ul>
      <div ref={box} className="h-[55vh] w-full overflow-hidden rounded-2xl" />
      {placing && <p role="status" className="text-sm font-semibold text-primary">Tap the map where {current?.name} is.</p>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {current && (
        <div className="space-y-2 rounded-2xl bg-card p-4 shadow-card">
          <div className="flex items-center gap-2">
            <EditLead key={current.id} leadId={current.id} name={current.name} address={current.address} />
            <div className="min-w-0">
              <p className="font-semibold">{current.name}</p>
              <p className="text-xs text-muted-foreground">{current.address || "No address"}</p>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{[away(current), showWho ? current.who : null].filter(Boolean).join(", ")}</p>
          <div className="grid grid-cols-4 gap-2">
            <a className={`${btn} bg-primary text-primary-foreground`} target="_blank" rel="noopener noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(current.lat != null ? `${current.lat},${current.lng}` : current.address)}`}>Navigate</a>
            {current.phone ? <a className={`${btn} bg-muted`} href={`tel:${current.phone}`}>Call</a> : <span />}
            <button className={`${btn} bg-muted`} onClick={() => setPlacing(!placing)}>{placing ? "Cancel" : "Set pin"}</button>
            <button className={`${btn} bg-green-600 text-white disabled:opacity-50`} disabled={current.done} onClick={() => { setPicked(null); run(markVisited(current.id)); }}>Visited</button>
          </div>
        </div>
      )}
    </div>
  );
}

import "server-only";

export type Point = { lat: number; lng: number };
const ROADISH = /\b(road|rd|chowk|gali|lane|near|market|bazar|bazaar|path|marg)\b/i;

async function search(q: string): Promise<Point[]> {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=10&countrycodes=in&q=${encodeURIComponent(q)}`,
      { headers: { "User-Agent": "Nexone-Visits/1.0" }, signal: AbortSignal.timeout(5000) }
    );
    const hits: { lat: string; lon: string }[] = await res.json();
    return hits.map((h) => ({ lat: Number(h.lat), lng: Number(h.lon) }));
  } catch {
    return [];
  } finally {
    await new Promise((r) => setTimeout(r, 1100)); // service allows 1 request/second
  }
}

// Rough distance, good enough to rank matches.
const far = (a: Point, b: Point) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * 0.9) * 111;

// A long road has pieces far apart, so take the piece nearest the town (else nearest the user).
export async function guessPin(address: string, near?: Point) {
  const parts = address
    .replace(/["“”]/g, "")
    .split("—").slice(-1)[0]
    .split(",")
    .map((p) => p.replace(/\b\d{6}\b/g, "").trim())
    .filter((p) => p && !/^(bihar|india)$/i.test(p));
  if (!parts.length) return {};
  const last = parts[parts.length - 1];
  const word = last.split(/\s+/).pop()!;
  const town = !ROADISH.test(last) ? last : !ROADISH.test(word) ? word : "";
  const anchor = (town ? (await search(`${town}, Bihar`))[0] : undefined) ?? near;

  for (const q of [parts.slice(-2).join(", "), parts[0]]) {
    const hits = await search(`${q}, Bihar`);
    if (anchor) hits.sort((a, b) => far(a, anchor) - far(b, anchor));
    if (hits[0] && (!anchor || far(hits[0], anchor) <= 10)) return { visit_lat: hits[0].lat, visit_lng: hits[0].lng };
  }
  return anchor ? { visit_lat: anchor.lat, visit_lng: anchor.lng } : {};
}

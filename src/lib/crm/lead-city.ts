// City tag for a lead (Bhagalpur, Katihar, ...), used by the CRM city filter.
//
// No city list. How a city is told apart from a locality (mohalla):
// 1) The city is the place written right before the state / pincode in the
//    address (comma or bracket - "Mayaganj (Bhagalpur), Bihar"), or in the
//    "Source: Google Maps (query, City)" note.
// 2) A name that is the city on 2 or more cards is a "known city". If a card's
//    address holds a known city AND some other name (a mohalla), the known
//    city wins - wherever it is written (comma, bracket, no separator).
// 3) Spellings that differ a little (Purnea / Purnia, Kathiar / Katihar) are
//    merged into the spelling used most often.
// 4) A card with no city at all -> "Other".

export const OTHER_CITY = "Other";

// Only used to cut the state out of an address ("Katihar, Bihar 854105").
const STATES = new Set([
  "andhra pradesh", "arunachal pradesh", "assam", "bihar", "chhattisgarh", "goa",
  "gujarat", "haryana", "himachal pradesh", "jharkhand", "karnataka", "kerala",
  "madhya pradesh", "maharashtra", "manipur", "meghalaya", "mizoram", "nagaland",
  "odisha", "orissa", "punjab", "rajasthan", "sikkim", "tamil nadu", "telangana",
  "tripura", "uttar pradesh", "uttarakhand", "west bengal",
  "jammu and kashmir", "jammu & kashmir", "ladakh", "puducherry",
  "andaman and nicobar islands", "lakshadweep",
]);

const GENERIC =
  /\b(road|rd|street|st|lane|nagar|chowk|market|near|nr|opp|opposite|beside|behind|floor|building|complex|plaza|colony|marg|bazar|bazaar|gali|mohalla|tola|ward|block|sector|house|shop|office|gate|plot|flat|hospital|clinic|school|college|mall|hotel|tower|towers|apartment|apartments|park|square|stand|station|crossing|bypass|highway|nh|phase|floor|campus|chambers)\b/i;

// "Near Alwar", "Opp. Axis Bank" - a landmark prefix in front of the place.
const LANDMARK_PREFIX = /^(near|nr|nearby|opp|opposite|beside|behind|next to|in front of|at|in)\b\.?\s*/i;

const letters = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

/** Damerau-Levenshtein (a swap of two letters counts as 1), stops early above `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = [];
  for (let i = 0; i <= a.length; i++) d[i] = [i];
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, d[i - 2][j - 2] + 1);
      }
      d[i][j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

/** How many letters may differ for two spellings to count as the same city. */
function maxDistance(len: number): number {
  return len < 5 ? 0 : len < 7 ? 1 : 2;
}

function sameCity(a: string, b: string): boolean {
  const x = letters(a);
  const y = letters(b);
  if (!x || !y || x[0] !== y[0]) return false;
  const max = maxDistance(Math.max(x.length, y.length));
  return distance(x, y, max) <= max;
}

export function cityKey(city: string): string {
  return city.toLowerCase();
}

function stripPin(s: string): string {
  return s
    .replace(/\b\d{6}\b/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–.]+|[\s\-–.]+$/g, "")
    .trim();
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** Remove pincode, "India", "District" and any state name ("Katihar Bihar 854105" -> "Katihar"). */
function stripNoise(raw: string): string {
  let s = stripPin(raw).replace(/\b(district|dist\.?|india)\b/gi, " ");
  STATES.forEach((st) => {
    s = s.replace(new RegExp("\\b" + st.replace(/[&]/g, "\\&") + "\\b", "gi"), " ");
  });
  return s.replace(/[,.]/g, " ").replace(/\s+/g, " ").replace(/^[\s\-–]+|[\s\-–]+$/g, "").trim();
}

function cleanCityText(raw: string, stripLandmark: boolean): string | null {
  let s = stripNoise(raw.replace(/[.…]{2,}|…/g, " "));
  if (stripLandmark) s = s.replace(LANDMARK_PREFIX, "").trim();
  if (!/^[A-Za-z][A-Za-z .'-]{1,29}$/.test(s) || GENERIC.test(s)) return null;
  return titleCase(s);
}

/** Text in brackets: "Mayaganj (Bhagalpur)" -> ["Bhagalpur"]. */
function bracketParts(raw: string): string[] {
  const out: string[] = [];
  const re = /\(([^)]*)\)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) out.push(m[1]);
  return out;
}

function withoutBrackets(raw: string): string {
  return raw.replace(/\([^)]*\)?/g, " ").replace(/\s+/g, " ").trim();
}

/** Text that is supposed to be a city -> clean city name, or null. */
function toCity(raw: string | null | undefined, stripLandmark = true): string | null {
  if (!raw) return null;
  // A city written in brackets counts ("Mayaganj (Bhagalpur)"); short acronyms
  // like (Mfg) or (PCMC) do not.
  for (const inner of bracketParts(raw)) {
    const t = inner.trim();
    if (letters(t).length < 4 || /^[A-Z]{2,6}$/.test(t)) continue;
    const c = cleanCityText(t, stripLandmark);
    if (c) return c;
  }
  return cleanCityText(withoutBrackets(raw), stripLandmark);
}

function cityFromAddress(address: string | null | undefined): string | null {
  if (!address) return null;
  const segs = address.split(",").map((x) => x.trim()).filter(Boolean);
  if (segs.length === 0) return null;

  // 1) City is the segment just before the state ("..., Bhagalpur, Bihar 812001").
  for (let i = segs.length - 1; i >= 0; i--) {
    if (STATES.has(stripPin(segs[i]).toLowerCase())) {
      for (let j = i - 1; j >= 0 && j >= i - 2; j--) {
        const c = toCity(segs[j]);
        if (c) return c;
        if (stripNoise(withoutBrackets(segs[j])) !== "") break; // real text but not a city -> stop
      }
      break;
    }
  }

  // 2) A segment that holds a pincode ("Katihar 854105" / "..., Katihar, 854105").
  for (let i = segs.length - 1; i >= 0; i--) {
    if (/\b\d{6}\b/.test(segs[i])) {
      const same = toCity(segs[i]);
      if (same) return same;
      if (i > 0) return toCity(segs[i - 1]);
      break;
    }
  }
  return null;
}

function cityFromSourceNote(notes: string | null | undefined): string | null {
  if (!notes) return null;
  const m = notes.match(/Source:\s*Google Maps\s*\(([^)]*)\)/i);
  if (!m) return null;
  const parts = m[1].split(",");
  return toCity(parts[parts.length - 1]);
}

/**
 * Address with no state / pincode ("Pune, PCMC", "Dankuni", "Mayaganj (Bhagalpur)"):
 * the last piece (comma part or bracket text) that really looks like a place
 * name. Landmarks ("Near ..."), house numbers, road / building words and short
 * acronyms are skipped.
 */
function cityFromPlainAddress(address: string | null | undefined): string | null {
  if (!address) return null;
  const pieces: string[] = [];
  for (const seg of address.split(",")) {
    pieces.push(withoutBrackets(seg));
    for (const inner of bracketParts(seg)) pieces.push(inner);
  }
  for (let i = pieces.length - 1; i >= 0; i--) {
    const seg = pieces[i].replace(/[.…]+$/g, "").trim();
    if (letters(seg).length < 4 || /\d/.test(seg)) continue;
    if (LANDMARK_PREFIX.test(seg)) continue;
    if (/^[A-Z]{2,6}$/.test(seg)) continue; // PCMC, MG, ...
    const c = toCity(seg, false);
    if (c && c.split(" ").length <= 2) return c;
  }
  return null;
}

type Hit = { city: string; pos: number };

/** Every city from `known` that is written (maybe misspelt) in this text. */
function knownHits(
  text: string | null | undefined,
  known: string[],
  cache: Map<string, string | null>
): Hit[] {
  const hits: Hit[] = [];
  if (!text || known.length === 0) return hits;
  const words = text.match(/[A-Za-z]+/g) ?? [];
  for (let i = 0; i < words.length; i++) {
    const grams = [words[i], i + 1 < words.length ? words[i] + words[i + 1] : ""];
    let hit: string | null = null;
    let skip = 0;
    for (let g = 0; g < grams.length && !hit; g++) {
      const k = letters(grams[g]);
      if (k.length < 4) continue;
      if (!cache.has(k)) cache.set(k, known.find((c) => sameCity(k, c)) ?? null);
      hit = cache.get(k)!;
      if (hit && g === 1) skip = 1;
    }
    if (hit) hits.push({ city: hit, pos: i });
    i += skip;
  }
  return hits;
}

type CityLead = {
  id: string;
  name: string;
  business_name: string | null;
  notes: string | null;
};

/** lead id -> city (display name) for every lead. */
export function buildCityMap(leads: CityLead[]): Map<string, string> {
  // 1) City straight from the address (or the Google Maps source note).
  const raw = new Map<string, string>();
  const pending: CityLead[] = [];
  for (const l of leads) {
    const c = cityFromAddress(l.business_name) ?? cityFromSourceNote(l.notes);
    if (c) raw.set(l.id, c);
    else pending.push(l);
  }

  // 2) Merge near-identical spellings; the most frequent spelling wins.
  const counts = new Map<string, number>();
  raw.forEach((c) => counts.set(c, (counts.get(c) ?? 0) + 1));
  const heads: string[] = [];
  const headOf = new Map<string, string>();
  const headCount = new Map<string, number>();
  Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .forEach(([name, n]) => {
      const head = heads.find((h) => sameCity(h, name));
      if (head) {
        headOf.set(name, head);
        headCount.set(head, (headCount.get(head) ?? 0) + n);
      } else {
        heads.push(name);
        headOf.set(name, name);
        headCount.set(name, n);
      }
    });

  // A "known city" is the city on 2+ cards. When a card also names something
  // else (a mohalla), the known city wins.
  const strong = heads.filter((h) => (headCount.get(h) ?? 0) >= 2);
  const strongCache = new Map<string, string | null>();
  const pickBest = (hits: Hit[]): string | null => {
    if (hits.length === 0) return null;
    return hits
      .slice()
      .sort(
        (a, b) =>
          (headCount.get(b.city) ?? 0) - (headCount.get(a.city) ?? 0) || b.pos - a.pos
      )[0].city;
  };

  const byId = new Map(leads.map((l) => [l.id, l]));
  const result = new Map<string, string>();
  raw.forEach((c, id) => {
    let city = headOf.get(c) ?? c;
    const weak = (headCount.get(city) ?? 0) < 2 || city.includes(" ");
    if (weak && strong.length > 0) {
      const others = strong.filter((s) => s !== city);
      const hit = pickBest(knownHits(byId.get(id)?.business_name, others, new Map(strongCache)));
      if (hit) city = hit;
    }
    result.set(id, city);
  });

  // 3) Cards without a readable city: a known city written anywhere in the card
  //    (address, notes, name); else the last real place name in the address;
  //    else "Other".
  const cache = new Map<string, string | null>();
  for (const l of pending) {
    const city =
      pickBest(knownHits(l.business_name, strong, cache)) ??
      pickBest(knownHits(l.business_name, heads, new Map())) ??
      pickBest(knownHits(l.notes, strong, cache)) ??
      pickBest(knownHits(l.name, strong, cache)) ??
      cityFromPlainAddress(l.business_name);
    if (city) {
      const known = heads.find((h) => sameCity(h, city));
      if (known) result.set(l.id, known);
      else {
        heads.push(city);
        headCount.set(city, 1);
        result.set(l.id, city);
      }
    } else {
      result.set(l.id, OTHER_CITY);
    }
  }
  return result;
}

const COLOR_HISTORY_KEY = "adi:colorHistory";
const LAST_COLOR_KEY = "adi:lastColor";
const LAST_INSPECT_KEY = "adi:lastInspect";

export type ColorHistoryItem = { hex: string; ts: number };

export type StoredColorFormat = { hex: string; rgb: string; hsl: string };
export type StoredInspectResult = {
  width: number;
  height: number;
  selector: string;
  margin: string;
  padding: string;
  fontFamily: string;
  fontSize: string;
  textColor: string;
  backgroundColor: string;
  borderRadius: string;
  boxShadow: string;
  ts: number;
};

type ChromeStorageArea = {
  get: (key: string) => Promise<Record<string, unknown>>;
  set: (items: Record<string, unknown>) => Promise<void>;
  remove: (key: string) => Promise<void>;
};

function getChromeStorageLocal(): ChromeStorageArea | null {
  const chromeObj = (
    globalThis as unknown as {
      chrome?: { storage?: { local?: Partial<ChromeStorageArea> } };
    }
  ).chrome;
  const local = chromeObj?.storage?.local;
  if (!local) return null;
  if (typeof local.get !== "function") return null;
  if (typeof local.set !== "function") return null;
  if (typeof local.remove !== "function") return null;
  return local as ChromeStorageArea;
}

async function getValue(key: string): Promise<unknown> {
  const local = getChromeStorageLocal();
  if (local) {
    const result = await local.get(key);
    return result[key];
  }
  const raw = globalThis.localStorage?.getItem(key) ?? null;
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

async function setValue(key: string, value: unknown): Promise<void> {
  const local = getChromeStorageLocal();
  if (local) {
    await local.set({ [key]: value });
    return;
  }
  if (!globalThis.localStorage) return;
  globalThis.localStorage.setItem(key, JSON.stringify(value));
}

async function removeValue(key: string): Promise<void> {
  const local = getChromeStorageLocal();
  if (local) {
    await local.remove(key);
    return;
  }
  globalThis.localStorage?.removeItem(key);
}

export async function loadColorHistory(
  limit = 24,
): Promise<ColorHistoryItem[]> {
  const raw = await getValue(COLOR_HISTORY_KEY);
  if (!Array.isArray(raw)) return [];
  const items = raw
    .filter((x) => x && typeof x.hex === "string" && typeof x.ts === "number")
    .sort((a, b) => b.ts - a.ts) as ColorHistoryItem[];
  return items.slice(0, limit);
}

export async function addColorToHistory(
  hex: string,
  limit = 24,
): Promise<ColorHistoryItem[]> {
  const previous = await loadColorHistory(limit);
  const next: ColorHistoryItem[] = [
    { hex: hex.toUpperCase(), ts: Date.now() },
    ...previous,
  ];
  const deduped = Array.from(
    new Map(next.map((x) => [x.hex, x])).values(),
  ).slice(0, limit);
  await setValue(COLOR_HISTORY_KEY, deduped);
  return deduped;
}

export async function saveLastColor(
  color: StoredColorFormat | null,
): Promise<void> {
  if (!color) {
    await removeValue(LAST_COLOR_KEY);
    return;
  }
  await setValue(LAST_COLOR_KEY, { ...color, hex: color.hex.toUpperCase() });
}

export async function loadLastColor(): Promise<StoredColorFormat | null> {
  const raw = await getValue(LAST_COLOR_KEY);
  if (!raw || typeof raw !== "object") return null;
  const c = raw as { hex?: unknown; rgb?: unknown; hsl?: unknown };
  if (
    typeof c.hex !== "string" ||
    typeof c.rgb !== "string" ||
    typeof c.hsl !== "string"
  )
    return null;
  return { hex: c.hex.toUpperCase(), rgb: c.rgb, hsl: c.hsl };
}

export async function saveLastInspect(
  result: Omit<StoredInspectResult, "ts"> | null,
): Promise<void> {
  if (!result) {
    await removeValue(LAST_INSPECT_KEY);
    return;
  }
  await setValue(LAST_INSPECT_KEY, { ...result, ts: Date.now() });
}

export async function loadLastInspect(): Promise<StoredInspectResult | null> {
  const raw = await getValue(LAST_INSPECT_KEY);
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<StoredInspectResult>;
  const selector = typeof r.selector === "string" ? r.selector : "";
  if (
    typeof r.width !== "number" ||
    typeof r.height !== "number" ||
    typeof r.margin !== "string" ||
    typeof r.padding !== "string" ||
    typeof r.fontFamily !== "string" ||
    typeof r.fontSize !== "string" ||
    typeof r.textColor !== "string" ||
    typeof r.backgroundColor !== "string" ||
    typeof r.borderRadius !== "string" ||
    typeof r.boxShadow !== "string" ||
    typeof r.ts !== "number"
  )
    return null;
  return { ...(r as StoredInspectResult), selector };
}

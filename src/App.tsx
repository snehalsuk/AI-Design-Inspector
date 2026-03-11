import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  Badge,
  Box,
  Button,
  Flex,
  HStack,
  Image,
  Input,
  SimpleGrid,
  Select,
  Tab,
  TabList,
  TabPanel,
  TabPanels,
  Tabs,
  Text,
  Textarea,
  VStack,
} from "@chakra-ui/react";
import type {
  ColorFormat,
  DesignSystemReport,
  ElementInspectResult,
  NetworkEntry,
  RuntimeMessage,
  TraceSessionInfo,
} from "./shared/messages";
import {
  addColorToHistory,
  loadColorHistory,
  loadLastColor,
  loadLastInspect,
  type ColorHistoryItem,
} from "./shared/storage";
import { getActiveTabId } from "./shared/tabs.ts";
import {
  exportPaletteCssVariables,
  generatePalette,
  type Harmony,
} from "./utils/palette";
import { formatFromHex, relativeLuminanceFromHex } from "./utils/color";

type RuntimeLike = {
  sendMessage: (msg: unknown) => Promise<unknown>;
  onMessage: {
    addListener: (cb: (msg: RuntimeMessage) => void) => void;
    removeListener: (cb: (msg: RuntimeMessage) => void) => void;
  };
};

function getRuntimeLike(): RuntimeLike | null {
  const chromeObj = (
    globalThis as unknown as {
      chrome?: {
        runtime?: {
          sendMessage?: unknown;
          onMessage?: { addListener?: unknown; removeListener?: unknown };
        };
      };
    }
  ).chrome;
  const runtime = chromeObj?.runtime;
  if (!runtime) return null;
  if (typeof runtime.sendMessage !== "function") return null;
  if (typeof runtime.onMessage?.addListener !== "function") return null;
  if (typeof runtime.onMessage?.removeListener !== "function") return null;
  return runtime as unknown as RuntimeLike;
}

function getAssetUrl(path: string): string {
  try {
    const c = (
      globalThis as unknown as {
        chrome?: { runtime?: { getURL?: (p: string) => string } };
      }
    ).chrome;
    const url = c?.runtime?.getURL?.(path);
    return url ?? path;
  } catch {
    return path;
  }
}

function cssColorToHexForInput(input: string): string {
  const s = input.trim();
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toUpperCase();
  const m =
    /^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)(?:\s*[/,]\s*([0-9.]+))?\s*\)$/i.exec(
      s,
    );
  if (!m) return "#000000";
  const r = Math.max(0, Math.min(255, Math.round(Number(m[1]))));
  const g = Math.max(0, Math.min(255, Math.round(Number(m[2]))));
  const b = Math.max(0, Math.min(255, Math.round(Number(m[3]))));
  const a = m[4] != null ? Number(m[4]) : undefined;
  if ([r, g, b, a].some((v) => (v != null ? Number.isNaN(v) : false)))
    return "#000000";
  if (a != null && a === 0) return "#000000";
  const toHex = (n: number) => n.toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function parsePxNumber(input: string): string {
  const n = Number.parseFloat(input);
  if (Number.isNaN(n) || !Number.isFinite(n)) return "";
  return String(Math.max(0, Math.round(n)));
}

function normalizeNumericValue(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return "";
  if (/^-?\d*\.?\d+$/.test(trimmed)) return `${trimmed}px`;
  return trimmed;
}

function normalizeSpacingValue(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return "";
  if (trimmed.includes("/")) return trimmed;
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (!parts.length) return "";
  return parts
    .map((part) => (/^-?\d*\.?\d+$/.test(part) ? `${part}px` : part))
    .join(" ");
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const copy = async () => navigator.clipboard.writeText(value);
  return (
    <Flex
      align="center"
      justify="space-between"
      gap="2"
      borderRadius="2xl"
      bg="blackAlpha.400"
      px="3"
      py="2"
      border="1px"
      borderColor="whiteAlpha.300"
    >
      <Box minW={0}>
        <Text
          fontSize="xs"
          textTransform="uppercase"
          letterSpacing="wide"
          color="whiteAlpha.700"
        >
          {label}
        </Text>
        <Text
          noOfLines={1}
          fontFamily="mono"
          fontSize="sm"
          color="whiteAlpha.900"
        >
          {value}
        </Text>
      </Box>
      <Button size="sm" onClick={() => void copy()}>
        Copy
      </Button>
    </Flex>
  );
}

function Swatch({ hex, onClick }: { hex: string; onClick?: () => void }) {
  return (
    <Box
      as="button"
      type="button"
      onClick={onClick}
      display="flex"
      alignItems="center"
      gap="2"
      borderRadius="2xl"
      bg="blackAlpha.400"
      px="3"
      py="2"
      border="1px"
      borderColor="whiteAlpha.300"
      textAlign="left"
    >
      <Box
        w="6"
        h="6"
        borderRadius="xl"
        border="1px"
        borderColor="whiteAlpha.300"
        boxShadow="0 10px 24px rgba(0,0,0,0.35)"
        style={{ backgroundColor: hex }}
      />
      <Text
        noOfLines={1}
        flex="1"
        minW={0}
        fontFamily="mono"
        fontSize="sm"
        color="whiteAlpha.900"
      >
        {hex}
      </Text>
      <Badge
        fontSize="xs"
        borderRadius="full"
        bg="whiteAlpha.200"
        border="1px"
        borderColor="whiteAlpha.300"
        color="whiteAlpha.800"
      >
        Use
      </Badge>
    </Box>
  );
}

function Card({ children }: { children: ReactNode }) {
  return (
    <Box
      bg="whiteAlpha.200"
      border="1px"
      borderColor="whiteAlpha.300"
      borderRadius="18px"
      p="4"
      backdropFilter="blur(18px)"
    >
      {children}
    </Box>
  );
}

function App() {
  const runtime = useMemo(() => getRuntimeLike(), []);
  const canSendMessage = runtime != null;

  const [tabId, setTabId] = useState<number | null>(null);
  const [selected, setSelected] = useState<ColorFormat | null>(null);
  const [history, setHistory] = useState<ColorHistoryItem[]>([]);
  const [harmony, setHarmony] = useState<Harmony>("analogous");
  const [palette, setPalette] = useState<string[]>([]);
  const [redesignState, setRedesignState] = useState<
    "idle" | "applying" | "applied"
  >("idle");
  const [inspect, setInspect] = useState<ElementInspectResult | null>(null);
  const [inspectFontSizePx, setInspectFontSizePx] = useState<string>("");
  const [inspectTextColorHex, setInspectTextColorHex] =
    useState<string>("#000000");
  const [inspectBackgroundHex, setInspectBackgroundHex] =
    useState<string>("#000000");
  const [inspectFontFamily, setInspectFontFamily] = useState<string>("");
  const [inspectBorderRadius, setInspectBorderRadius] = useState<string>("");
  const [inspectBoxShadow, setInspectBoxShadow] = useState<string>("");
  const [inspectMargin, setInspectMargin] = useState<string>("");
  const [inspectPadding, setInspectPadding] = useState<string>("");

  const [networkEntries, setNetworkEntries] = useState<NetworkEntry[]>([]);
  const [networkFilter, setNetworkFilter] = useState("");
  const networkOnlyFetchXhr = true;
  const [networkCaptureEnabled, setNetworkCaptureEnabled] =
    useState<boolean>(false);
  const [networkGroupBy, setNetworkGroupBy] = useState<
    "none" | "type" | "initiator" | "status"
  >("none");
  const [traceGroupBy, setTraceGroupBy] = useState<
    "none" | "type" | "initiator" | "status"
  >("initiator");
  const [traces, setTraces] = useState<
    Array<{ session: TraceSessionInfo; entries: NetworkEntry[] }>
  >([]);
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);
  const [selectedNetworkEntryId, setSelectedNetworkEntryId] = useState<
    string | null
  >(null);
  const [selectedTraceEntryId, setSelectedTraceEntryId] = useState<
    string | null
  >(null);

  const [uiMessage, setUiMessage] = useState<string | null>(null);
  const [ping, setPing] = useState<{
    tabId: number;
    ok: boolean;
    reason?: string;
  } | null>(null);

  const showUiMessage = (msg: string) => {
    setUiMessage(msg);
    window.setTimeout(() => setUiMessage(null), 3500);
  };

  const getInitiatorLabel = useCallback((entry: NetworkEntry): string => {
    const raw = entry.initiatorUrl;
    if (!raw) return entry.initiatorType ?? "unknown";
    try {
      const url = new URL(raw);
      return url.host || raw;
    } catch {
      return raw;
    }
  }, []);

  const isFetchXhrType = useCallback((type?: string): boolean => {
    const t = (type ?? "").toLowerCase();
    return t === "fetch" || t === "xhr" || t === "xmlhttprequest";
  }, []);

  const formatHeaders = (
    headers?: Array<{ name: string; value?: string }>,
  ): string => {
    if (!headers?.length) return "";
    return headers.map((h) => `${h.name}: ${h.value ?? ""}`.trim()).join("\n");
  };

  const groupEntries = useCallback(
    (
      entries: NetworkEntry[],
      groupBy: "none" | "type" | "initiator" | "status",
    ): Array<{ key: string; items: NetworkEntry[] }> => {
      if (groupBy === "none") return [{ key: "All", items: entries }];
      const groups = new Map<string, NetworkEntry[]>();
      for (const entry of entries) {
        let key = "unknown";
        if (groupBy === "type") key = entry.type || "other";
        if (groupBy === "initiator") key = getInitiatorLabel(entry);
        if (groupBy === "status")
          key =
            entry.error != null
              ? "error"
              : typeof entry.statusCode === "number"
                ? String(entry.statusCode)
                : "pending";
        const list = groups.get(key) ?? [];
        list.push(entry);
        groups.set(key, list);
      }
      return Array.from(groups.entries()).map(([key, items]) => ({
        key,
        items,
      }));
    },
    [getInitiatorLabel],
  );

  const refreshActiveTab = async () => {
    setPing(null);
    const nextTabId = await getActiveTabId();
    setTabId(nextTabId);
    if (nextTabId == null)
      showUiMessage("No active tab detected. Focus a page tab and reopen.");
  };

  const connection = useMemo(() => {
    if (!runtime) return "preview";
    if (tabId == null) return "no-tab";
    if (!ping || ping.tabId !== tabId) return "connecting";
    return ping.ok ? "connected" : "blocked";
  }, [runtime, tabId, ping]);

  useEffect(() => {
    if (!runtime || tabId == null) return;
    let cancelled = false;
    void runtime
      .sendMessage({
        type: "adi:tab:send",
        tabId,
        message: { type: "adi:ping" },
      })
      .then((res) => {
        if (cancelled) return;
        const r = res as { ok: true } | { ok: false; reason?: string };
        if (r.ok) setPing({ tabId, ok: true });
        else setPing({ tabId, ok: false, reason: r.reason });
      })
      .catch(() => {
        if (cancelled) return;
        setPing({ tabId, ok: false, reason: "runtime-error" });
      });
    return () => {
      cancelled = true;
    };
  }, [runtime, tabId]);

  useEffect(() => {
    void (async () => {
      setTabId(await getActiveTabId());
      setHistory(await loadColorHistory());
      setSelected(await loadLastColor());
      const lastInspect = await loadLastInspect();
      if (lastInspect) {
        const nextInspect: ElementInspectResult = {
          width: lastInspect.width,
          height: lastInspect.height,
          selector: lastInspect.selector,
          margin: lastInspect.margin,
          padding: lastInspect.padding,
          fontFamily: lastInspect.fontFamily,
          fontSize: lastInspect.fontSize,
          textColor: lastInspect.textColor,
          backgroundColor: lastInspect.backgroundColor,
          borderRadius: lastInspect.borderRadius,
          boxShadow: lastInspect.boxShadow,
        };
        setInspect(nextInspect);
        setInspectFontSizePx(parsePxNumber(nextInspect.fontSize));
        setInspectTextColorHex(cssColorToHexForInput(nextInspect.textColor));
        setInspectBackgroundHex(
          cssColorToHexForInput(nextInspect.backgroundColor),
        );
        setInspectFontFamily(nextInspect.fontFamily);
        setInspectBorderRadius(nextInspect.borderRadius);
        setInspectBoxShadow(nextInspect.boxShadow);
        setInspectMargin(nextInspect.margin);
        setInspectPadding(nextInspect.padding);
      }
    })();
  }, []);

  const acceptPickedColor = async (formats: ColorFormat) => {
    setSelected(formats);
    setPalette([]);
    const next = await addColorToHistory(formats.hex);
    setHistory(next);
  };

  useEffect(() => {
    const onMessage = (msg: RuntimeMessage) => {
      if (msg.type === "adi:event:color-picked")
        void acceptPickedColor(msg.formats);
      if (msg.type === "adi:event:inspect-selected") {
        setInspect(msg.result);
        setInspectFontSizePx(parsePxNumber(msg.result.fontSize));
        setInspectTextColorHex(cssColorToHexForInput(msg.result.textColor));
        setInspectBackgroundHex(
          cssColorToHexForInput(msg.result.backgroundColor),
        );
        setInspectFontFamily(msg.result.fontFamily);
        setInspectBorderRadius(msg.result.borderRadius);
        setInspectBoxShadow(msg.result.boxShadow);
        setInspectMargin(msg.result.margin);
        setInspectPadding(msg.result.padding);
      }
      if (msg.type === "adi:event:network-entry") {
        if (tabId != null && msg.tabId === tabId) {
          setNetworkEntries((prev) => {
            const idx = prev.findIndex((e) => e.id === msg.entry.id);
            if (idx === -1) {
              const next = [...prev, msg.entry];
              return next.length > 500 ? next.slice(next.length - 500) : next;
            }
            const next = [...prev];
            next[idx] = { ...next[idx], ...msg.entry };
            return next;
          });
        }
      }
      if (msg.type === "adi:event:trace-start") {
        if (tabId != null && msg.tabId === tabId) {
          setTraces((prev) => {
            const next = [...prev, { session: msg.session, entries: [] }];
            return next.length > 10 ? next.slice(next.length - 10) : next;
          });
          setSelectedTraceId(msg.session.id);
          setSelectedTraceEntryId(null);
        }
      }
      if (msg.type === "adi:event:trace-entry") {
        if (tabId != null && msg.tabId === tabId) {
          setTraces((prev) =>
            prev.map((trace) => {
              if (trace.session.id !== msg.traceId) return trace;
              const idx = trace.entries.findIndex((e) => e.id === msg.entry.id);
              if (idx === -1)
                return { ...trace, entries: [...trace.entries, msg.entry] };
              const nextEntries = [...trace.entries];
              nextEntries[idx] = { ...nextEntries[idx], ...msg.entry };
              return { ...trace, entries: nextEntries };
            }),
          );
        }
      }
      if (msg.type === "adi:event:trace-clear") {
        if (tabId != null && msg.tabId === tabId) {
          setTraces((prev) =>
            prev.filter((trace) => trace.session.id !== msg.traceId),
          );
        }
      }
    };
    if (!runtime) return;
    runtime.onMessage.addListener(onMessage);
    return () => runtime.onMessage.removeListener(onMessage);
  }, [runtime, tabId]);

  useEffect(() => {
    if (!runtime) return;
    if (tabId == null) return;
    if (!canSendMessage) return;
    if (connection !== "connected") return;
    void runtime
      .sendMessage({ type: "adi:network:get", tabId })
      .then((res) => {
        const r = res as
          | {
              ok: true;
              entries: NetworkEntry[];
              traces: Array<{
                session: TraceSessionInfo;
                entries: NetworkEntry[];
              }>;
            }
          | { ok: false };
        if (!r.ok) return;
        setNetworkEntries(r.entries);
        setTraces(r.traces);
        setSelectedTraceId((prev) => {
          if (r.traces.length === 0) return null;
          if (prev && r.traces.some((t) => t.session.id === prev)) return prev;
          return r.traces[r.traces.length - 1].session.id;
        });
      })
      .catch(() => {});
  }, [runtime, tabId, canSendMessage, connection]);

  useEffect(() => {
    if (!runtime) return;
    if (tabId == null) return;
    if (!canSendMessage) return;
    if (connection !== "connected") return;
    void runtime
      .sendMessage({
        type: "adi:network:capture",
        tabId,
        enabled: networkCaptureEnabled,
      })
      .catch(() => {});
  }, [runtime, tabId, canSendMessage, connection, networkCaptureEnabled]);

  const pickWithEyeDropper = async () => {
    const EyeDropperCtor = (
      window as unknown as {
        EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> };
      }
    ).EyeDropper;
    if (!EyeDropperCtor) return;
    const result = await new EyeDropperCtor().open();
    const formats = formatFromHex(result.sRGBHex);
    if (!formats) return;
    await acceptPickedColor(formats);
  };

  const startZoomPicker = async () => {
    if (tabId == null) {
      showUiMessage("No active tab detected. Focus a page tab and reopen.");
      return;
    }
    if (!canSendMessage) {
      showUiMessage("Extension APIs are not available in this context.");
      return;
    }
    const res = (await runtime.sendMessage({
      type: "adi:tab:send",
      tabId,
      message: { type: "adi:zoom:start" },
    })) as { ok: true; response?: unknown } | { ok: false; reason?: string };
    if (!res.ok) {
      if (res.reason === "restricted")
        showUiMessage(
          "This page blocks extensions (chrome://, web store, etc).",
        );
      else if (res.reason === "not-ready")
        showUiMessage(
          "Not connected to the page. Refresh the page and try again.",
        );
      else showUiMessage("Pixel Zoom failed to start. Refresh and try again.");
    }
  };

  const startInspector = async () => {
    if (tabId == null) {
      showUiMessage("No active tab detected. Focus a page tab and reopen.");
      return;
    }
    if (!canSendMessage) {
      showUiMessage("Extension APIs are not available in this context.");
      return;
    }
    const res = (await runtime.sendMessage({
      type: "adi:tab:send",
      tabId,
      message: { type: "adi:inspect:start" },
    })) as { ok: true; response?: unknown } | { ok: false; reason?: string };
    if (!res.ok) {
      if (res.reason === "restricted")
        showUiMessage(
          "This page blocks extensions (chrome://, web store, etc).",
        );
      else if (res.reason === "not-ready")
        showUiMessage(
          "Not connected to the page. Refresh the page and try again.",
        );
      else showUiMessage("Inspector failed to start. Refresh and try again.");
    }
  };

  const applyInspectEdits = async () => {
    if (tabId == null) return;
    if (!canSendMessage) return;
    const patch: {
      fontSize?: string;
      textColor?: string;
      backgroundColor?: string;
      fontFamily?: string;
      borderRadius?: string;
      boxShadow?: string;
      margin?: string;
      padding?: string;
    } = {};
    const fs = inspectFontSizePx.trim();
    if (fs !== "") patch.fontSize = normalizeNumericValue(fs);
    const tc = inspectTextColorHex.trim();
    if (tc !== "") patch.textColor = tc;
    const bg = inspectBackgroundHex.trim();
    if (bg !== "") patch.backgroundColor = bg;
    const ff = inspectFontFamily.trim();
    if (ff !== "") patch.fontFamily = ff;
    const br = inspectBorderRadius.trim();
    if (br !== "") patch.borderRadius = normalizeSpacingValue(br);
    const sh = inspectBoxShadow.trim();
    if (sh !== "") patch.boxShadow = sh;
    const m = inspectMargin.trim();
    if (m !== "") patch.margin = normalizeSpacingValue(m);
    const p = inspectPadding.trim();
    if (p !== "") patch.padding = normalizeSpacingValue(p);
    const res = (await runtime.sendMessage({
      type: "adi:tab:send",
      tabId,
      message: { type: "adi:inspect:apply", patch },
    })) as { ok: true } | { ok: false; reason?: string };
    if (!res.ok)
      showUiMessage("Could not apply styles. Re-open Inspect and try again.");
  };

  const resetInspectEdits = async () => {
    if (tabId == null) return;
    if (!canSendMessage) return;
    const res = (await runtime.sendMessage({
      type: "adi:tab:send",
      tabId,
      message: { type: "adi:inspect:reset" },
    })) as { ok: true } | { ok: false; reason?: string };
    if (!res.ok)
      showUiMessage("Could not reset styles. Re-open Inspect and try again.");
  };

  const clearNetwork = async () => {
    if (tabId == null) return;
    if (!canSendMessage) return;
    const res = (await runtime.sendMessage({
      type: "adi:network:clear",
      tabId,
    })) as { ok: true } | { ok: false };
    if (!res.ok) return;
    setNetworkEntries([]);
    setTraces([]);
    setSelectedTraceId(null);
    setSelectedNetworkEntryId(null);
    setSelectedTraceEntryId(null);
  };

  const exportTrace = (trace: {
    session: TraceSessionInfo;
    entries: NetworkEntry[];
  }) => {
    const sorted = [...trace.entries].sort(
      (a, b) => (a.startTime ?? 0) - (b.startTime ?? 0),
    );
    const entries = sorted.map((entry) => ({
      startedDateTime: new Date(entry.startTime).toISOString(),
      time: entry.durationMs ?? 0,
      request: {
        method: entry.method,
        url: entry.url,
        httpVersion: entry.protocol ?? "HTTP/1.1",
        headers: entry.requestHeaders ?? [],
        queryString: [],
        cookies: [],
        headersSize: -1,
        bodySize: entry.requestBody ? entry.requestBody.length : 0,
        postData: entry.requestBody
          ? { mimeType: "text/plain", text: entry.requestBody }
          : undefined,
      },
      response: {
        status: entry.statusCode ?? 0,
        statusText: entry.statusText ?? "",
        httpVersion: entry.protocol ?? "HTTP/1.1",
        headers: entry.responseHeaders ?? [],
        cookies: [],
        content: {
          size: entry.responseBody ? entry.responseBody.length : 0,
          mimeType: entry.mimeType ?? "text/plain",
          text: entry.responseBody,
          encoding: entry.responseBodyEncoding === "base64" ? "base64" : "utf8",
        },
        redirectURL: "",
        headersSize: -1,
        bodySize: entry.responseSize ?? 0,
      },
      cache: {},
      timings: {
        blocked: 0,
        dns: -1,
        connect: -1,
        send: 0,
        wait: entry.durationMs ?? 0,
        receive: 0,
        ssl: -1,
      },
      _initiator: {
        type: entry.initiatorType,
        url: entry.initiatorUrl,
      },
      _resourceType: entry.type,
    }));
    const har = {
      log: {
        version: "1.2",
        creator: { name: "AI Design Inspector", version: "0.1.0" },
        pages: [
          {
            id: trace.session.id,
            startedDateTime: new Date(trace.session.startedAt).toISOString(),
            title: trace.session.selector,
            pageTimings: {},
          },
        ],
        entries,
      },
    };
    const blob = new Blob([JSON.stringify(har, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeSelector = trace.session.selector
      .replace(/[^a-z0-9_-]+/gi, "-")
      .slice(0, 40);
    a.href = url;
    a.download = `adi-trace-${safeSelector || trace.session.id}.har.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const computedPalette = useMemo(() => {
    if (!selected) return null;
    return generatePalette(selected.hex, harmony);
  }, [selected, harmony]);

  const filteredNetworkEntries = useMemo(() => {
    const q = networkFilter.trim().toLowerCase();
    const base = networkOnlyFetchXhr
      ? networkEntries.filter((e) => isFetchXhrType(e.type))
      : networkEntries;
    if (!q) return base;
    return base.filter((e) => {
      const status = e.statusCode != null ? String(e.statusCode) : "";
      const initiator = (e.initiatorUrl ?? "").toLowerCase();
      return (
        e.url.toLowerCase().includes(q) ||
        e.method.toLowerCase().includes(q) ||
        e.type.toLowerCase().includes(q) ||
        status.includes(q) ||
        initiator.includes(q) ||
        (e.error ?? "").toLowerCase().includes(q)
      );
    });
  }, [networkEntries, networkFilter, networkOnlyFetchXhr, isFetchXhrType]);

  const selectedTrace = useMemo(() => {
    if (!selectedTraceId) return null;
    return traces.find((t) => t.session.id === selectedTraceId) ?? null;
  }, [traces, selectedTraceId]);

  const filteredTraceEntries = useMemo(() => {
    if (!selectedTrace) return [];
    const q = networkFilter.trim().toLowerCase();
    const items = [...selectedTrace.entries].sort((a, b) => {
      const aTime = a.startTime ?? 0;
      const bTime = b.startTime ?? 0;
      return aTime - bTime;
    });
    if (!q) return items;
    return items.filter((e) => {
      const status = e.statusCode != null ? String(e.statusCode) : "";
      const initiator = (e.initiatorUrl ?? "").toLowerCase();
      return (
        e.url.toLowerCase().includes(q) ||
        e.method.toLowerCase().includes(q) ||
        e.type.toLowerCase().includes(q) ||
        status.includes(q) ||
        initiator.includes(q) ||
        (e.error ?? "").toLowerCase().includes(q)
      );
    });
  }, [selectedTrace, networkFilter]);

  const selectedNetworkEntry = useMemo(() => {
    if (!selectedNetworkEntryId) return null;
    return networkEntries.find((e) => e.id === selectedNetworkEntryId) ?? null;
  }, [networkEntries, selectedNetworkEntryId]);

  const selectedTraceEntry = useMemo(() => {
    if (!selectedTraceEntryId || !selectedTrace) return null;
    return (
      selectedTrace.entries.find((e) => e.id === selectedTraceEntryId) ?? null
    );
  }, [selectedTrace, selectedTraceEntryId]);

  const groupedNetworkEntries = useMemo(() => {
    const items = [...filteredNetworkEntries].sort(
      (a, b) => (a.startTime ?? 0) - (b.startTime ?? 0),
    );
    return groupEntries(items, networkGroupBy);
  }, [filteredNetworkEntries, networkGroupBy, groupEntries]);

  const groupedTraceEntries = useMemo(() => {
    return groupEntries(filteredTraceEntries, traceGroupBy);
  }, [filteredTraceEntries, traceGroupBy, groupEntries]);

  const applyHarmonyPalette = () => {
    if (!computedPalette) return;
    setPalette(computedPalette.swatches);
  };

  const copyPalette = async () => {
    if (!palette.length) return;
    await navigator.clipboard.writeText(exportPaletteCssVariables(palette));
  };

  const applyRedesign = async () => {
    if (tabId == null) return;
    setRedesignState("applying");
    if (!canSendMessage) {
      setRedesignState("idle");
      return;
    }
    const res = (await runtime.sendMessage({
      type: "adi:scan:get",
      tabId,
    })) as { ok: true; report: DesignSystemReport } | { ok: false };
    if (!res.ok) {
      setRedesignState("idle");
      return;
    }

    const colors = res.report.colors
      .map((c) => c.value)
      .filter(Boolean)
      .slice(0, 18);
    const base = selected?.hex ?? colors[0];
    if (!base) {
      setRedesignState("idle");
      return;
    }

    const generated = generatePalette(base, "triadic");
    if (!generated) {
      setRedesignState("idle");
      return;
    }

    const oldSorted = [...colors].sort(
      (a, b) =>
        (relativeLuminanceFromHex(a) ?? 0) - (relativeLuminanceFromHex(b) ?? 0),
    );
    const newSorted = [...generated.swatches]
      .slice(0, oldSorted.length)
      .sort(
        (a, b) =>
          (relativeLuminanceFromHex(a) ?? 0) -
          (relativeLuminanceFromHex(b) ?? 0),
      );

    const mapping: Record<string, string> = {};
    oldSorted.forEach((from, i) => {
      mapping[from.toUpperCase()] = (
        newSorted[i] ?? newSorted[newSorted.length - 1]
      ).toUpperCase();
    });

    await runtime.sendMessage({
      type: "adi:tab:send",
      tabId,
      message: { type: "adi:redesign:apply", mapping },
    });
    setRedesignState("applied");
  };

  const clearRedesign = async () => {
    if (tabId == null) return;
    if (!canSendMessage) return;
    await runtime.sendMessage({
      type: "adi:tab:send",
      tabId,
      message: { type: "adi:redesign:clear" },
    });
    setRedesignState("idle");
  };

  return (
    <Box w="380px" p="4">
      <VStack
        spacing="4"
        maxH="620px"
        overflowY="auto"
        pr="1"
        pb="2"
        align="stretch"
      >
        <Card>
          <Flex align="flex-start" justify="space-between" gap="3">
            <HStack spacing="3" alignItems="flex-start">
              <VStack spacing="1.5" h={10} w={20}>
                <Image
                  src={getAssetUrl("icons/midnightsun_logo.png")}
                  alt="Extension Logo"
                  boxSize="20"
                  borderRadius="md"
                />
              </VStack>
              <Box>
                <Text
                  fontSize="md"
                  fontWeight="semibold"
                  color="whiteAlpha.900"
                >
                  AI Design Inspector
                </Text>
                <Text fontSize="xs" color="whiteAlpha.700">
                  Inspect colors and design systems
                </Text>
              </Box>
            </HStack>
            <VStack spacing="2" align="end">
              <HStack spacing="2">
                <Box
                  px="2.5"
                  py="1"
                  borderRadius="full"
                  bg="blackAlpha.500"
                  border="1px"
                  borderColor="whiteAlpha.300"
                >
                  <HStack spacing="1.5">
                    <Box
                      w="2"
                      h="2"
                      borderRadius="full"
                      bg={tabId == null ? "yellow.400" : "green.400"}
                    />
                    <Text fontSize="xs" color="whiteAlpha.800">
                      Tab {tabId ?? "—"}
                    </Text>
                  </HStack>
                </Box>
              </HStack>
              <Button
                size="sm"
                isDisabled={!canSendMessage}
                onClick={() => void refreshActiveTab()}
              >
                Refresh
              </Button>
              <Box
                px="2.5"
                py="1"
                borderRadius="full"
                bg="blackAlpha.500"
                border="1px"
                borderColor="whiteAlpha.300"
              >
                <HStack spacing="1.5">
                  <Box
                    w="2"
                    h="2"
                    borderRadius="full"
                    bg={
                      connection === "connected"
                        ? "green.400"
                        : connection === "connecting"
                          ? "yellow.400"
                          : connection === "preview" || connection === "no-tab"
                            ? "yellow.400"
                            : "red.400"
                    }
                  />
                  <Text fontSize="xs" color="whiteAlpha.800">
                    {connection === "connected"
                      ? "Connected"
                      : connection === "connecting"
                        ? "Connecting"
                        : connection === "no-tab"
                          ? "No tab"
                          : connection === "preview"
                            ? "Preview"
                            : "Blocked"}
                  </Text>
                </HStack>
              </Box>
              {(connection === "connecting" || connection === "blocked") && (
                <Text fontSize="xs" color="whiteAlpha.700" textAlign="right">
                  {connection === "connecting"
                    ? "Injecting into the page…"
                    : ping?.reason === "restricted"
                      ? "This page blocks extensions."
                      : ping?.reason === "not-ready"
                        ? "Page not ready. Refresh the tab."
                        : ping?.reason === "send-failed"
                          ? "Could not message the tab."
                          : ping?.reason === "runtime-error"
                            ? "Extension runtime error."
                            : "Not available on this page."}
                </Text>
              )}
            </VStack>
          </Flex>

          <SimpleGrid mt="3" columns={3} spacing="3">
            <Button
              size="sm"
              colorScheme="blue"
              onClick={() => void pickWithEyeDropper()}
            >
              Pick Color
            </Button>
            <Button
              size="sm"
              isDisabled={
                !canSendMessage || tabId == null || connection === "connecting"
              }
              onClick={() => void startZoomPicker()}
            >
              Pixel Zoom
            </Button>
            <Button
              size="sm"
              isDisabled={
                !canSendMessage || tabId == null || connection === "connecting"
              }
              onClick={() => void startInspector()}
            >
              Inspect
            </Button>
          </SimpleGrid>

          {uiMessage && (
            <Box
              mt="3"
              borderRadius="2xl"
              bg="blackAlpha.500"
              px="3"
              py="2"
              border="1px"
              borderColor="whiteAlpha.300"
            >
              <Text fontSize="xs" color="whiteAlpha.800">
                {uiMessage}
              </Text>
            </Box>
          )}

          {!canSendMessage && (
            <Box
              mt="3"
              borderRadius="2xl"
              bg="blackAlpha.500"
              px="3"
              py="2"
              border="1px"
              borderColor="whiteAlpha.300"
            >
              <Text fontSize="xs" fontWeight="semibold" color="whiteAlpha.900">
                Preview mode
              </Text>
              <Text mt="1" fontSize="xs" color="whiteAlpha.700">
                Pixel Zoom and Inspect require the extension popup. Load from{" "}
                <Text as="span" fontFamily="mono">
                  dist
                </Text>{" "}
                and open it from the toolbar.
              </Text>
            </Box>
          )}
        </Card>

        <Tabs
          mt="2"
          variant="enclosed"
          colorScheme="blue"
          isFitted
          borderColor="whiteAlpha.300"
        >
          <TabList>
            <Tab fontSize="sm">UI</Tab>
            <Tab fontSize="sm">Network</Tab>
          </TabList>
          <TabPanels mt="3">
            <TabPanel p="0">
              <VStack spacing="4" align="stretch">
                <Card>
                  <Flex mb="3" align="center" justify="space-between">
                    <Text
                      fontSize="sm"
                      fontWeight="semibold"
                      color="whiteAlpha.900"
                    >
                      Selected Color
                    </Text>
                    {selected && (
                      <Box
                        w="6"
                        h="6"
                        borderRadius="xl"
                        border="1px"
                        borderColor="whiteAlpha.300"
                        boxShadow="0 12px 30px rgba(0,0,0,0.35)"
                        style={{ backgroundColor: selected.hex }}
                      />
                    )}
                  </Flex>
                  {!selected && (
                    <Text fontSize="sm" color="whiteAlpha.700">
                      Pick a color to see formats and palettes.
                    </Text>
                  )}
                  {selected && (
                    <VStack spacing="2" align="stretch">
                      <CopyRow label="HEX" value={selected.hex} />
                      <CopyRow label="RGB" value={selected.rgb} />
                      <CopyRow label="HSL" value={selected.hsl} />
                    </VStack>
                  )}
                </Card>

                <Card>
                  <Flex mb="3" align="center" justify="space-between">
                    <Text
                      fontSize="sm"
                      fontWeight="semibold"
                      color="whiteAlpha.900"
                    >
                      Color History
                    </Text>
                    <Text fontSize="xs" color="whiteAlpha.700">
                      {history.length}
                    </Text>
                  </Flex>
                  <VStack
                    spacing="2"
                    align="stretch"
                    maxH="220px"
                    overflowY="auto"
                    pr="1"
                  >
                    {history.map((h) => (
                      <Swatch
                        key={h.ts}
                        hex={h.hex}
                        onClick={() => {
                          const f = formatFromHex(h.hex);
                          if (f) void acceptPickedColor(f);
                        }}
                      />
                    ))}
                  </VStack>
                </Card>

                <Card>
                  <Flex mb="3" align="center" justify="space-between" gap="3">
                    <Text
                      fontSize="sm"
                      fontWeight="semibold"
                      color="whiteAlpha.900"
                    >
                      Palette Generator
                    </Text>
                    <HStack spacing="2">
                      <Select
                        size="sm"
                        value={harmony}
                        onChange={(e) => setHarmony(e.target.value as Harmony)}
                        bg="blackAlpha.400"
                        borderColor="whiteAlpha.300"
                      >
                        <option value="analogous">Analogous</option>
                        <option value="complementary">Complementary</option>
                        <option value="triadic">Triadic</option>
                      </Select>
                      <Button
                        size="sm"
                        isDisabled={!computedPalette}
                        onClick={applyHarmonyPalette}
                      >
                        Generate
                      </Button>
                    </HStack>
                  </Flex>

                  {palette.length > 0 ? (
                    <Box>
                      <SimpleGrid columns={6} spacing="2">
                        {palette.slice(0, 30).map((hex) => (
                          <Box
                            key={hex}
                            h="9"
                            borderRadius="xl"
                            border="1px"
                            borderColor="whiteAlpha.300"
                            boxShadow="0 16px 38px rgba(0,0,0,0.28)"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </SimpleGrid>
                      <Flex mt="3" align="center" justify="space-between">
                        <Text fontSize="xs" color="whiteAlpha.700">
                          {palette.length} swatches
                        </Text>
                        <Button size="sm" onClick={() => void copyPalette()}>
                          Copy CSS Vars
                        </Button>
                      </Flex>
                    </Box>
                  ) : (
                    <Text fontSize="sm" color="whiteAlpha.700">
                      Select a base color then generate a harmony palette.
                    </Text>
                  )}
                </Card>

                <Card>
                  <Text
                    fontSize="sm"
                    fontWeight="semibold"
                    color="whiteAlpha.900"
                  >
                    Auto Website Color Redesign
                  </Text>
                  <Text mt="1" fontSize="xs" color="whiteAlpha.700">
                    Generates a new palette and maps detected colors using
                    injected CSS.
                  </Text>
                  <HStack mt="3" spacing="2">
                    <Button
                      size="sm"
                      colorScheme="blue"
                      isDisabled={
                        !canSendMessage ||
                        tabId == null ||
                        redesignState === "applying"
                      }
                      onClick={() => void applyRedesign()}
                    >
                      {redesignState === "applying"
                        ? "Applying…"
                        : redesignState === "applied"
                          ? "Re-apply"
                          : "Apply"}
                    </Button>
                    <Button
                      size="sm"
                      isDisabled={
                        !canSendMessage ||
                        tabId == null ||
                        redesignState !== "applied"
                      }
                      onClick={() => void clearRedesign()}
                    >
                      Clear
                    </Button>
                  </HStack>
                </Card>

                <Card>
                  <Text
                    fontSize="sm"
                    fontWeight="semibold"
                    color="whiteAlpha.900"
                  >
                    Last Inspected Element
                  </Text>
                  {!inspect ? (
                    <Text mt="2" fontSize="sm" color="whiteAlpha.700">
                      Click “Inspect Element” then click an element on the page.
                    </Text>
                  ) : (
                    <VStack mt="2" spacing="3" align="stretch">
                      <VStack
                        spacing="2"
                        align="stretch"
                        maxH="170px"
                        overflowY="auto"
                        pr="1"
                      >
                        <Flex align="center" justify="space-between" gap="3">
                          <Text fontSize="xs" color="whiteAlpha.700">
                            Size
                          </Text>
                          <Text
                            fontSize="xs"
                            fontFamily="mono"
                            color="whiteAlpha.900"
                          >
                            {inspect.width}×{inspect.height}
                          </Text>
                        </Flex>
                        <Flex align="center" justify="space-between" gap="3">
                          <Text fontSize="xs" color="whiteAlpha.700">
                            Margin
                          </Text>
                          <Text
                            fontSize="xs"
                            fontFamily="mono"
                            color="whiteAlpha.900"
                            noOfLines={1}
                            maxW="230px"
                            textAlign="right"
                          >
                            {inspect.margin}
                          </Text>
                        </Flex>
                        <Flex align="center" justify="space-between" gap="3">
                          <Text fontSize="xs" color="whiteAlpha.700">
                            Padding
                          </Text>
                          <Text
                            fontSize="xs"
                            fontFamily="mono"
                            color="whiteAlpha.900"
                            noOfLines={1}
                            maxW="230px"
                            textAlign="right"
                          >
                            {inspect.padding}
                          </Text>
                        </Flex>
                        <Flex align="center" justify="space-between" gap="3">
                          <Text fontSize="xs" color="whiteAlpha.700">
                            Font
                          </Text>
                          <Text
                            fontSize="xs"
                            fontFamily="mono"
                            color="whiteAlpha.900"
                            noOfLines={1}
                            maxW="230px"
                            textAlign="right"
                          >
                            {inspect.fontFamily}
                          </Text>
                        </Flex>
                        <Flex align="center" justify="space-between" gap="3">
                          <Text fontSize="xs" color="whiteAlpha.700">
                            Font Size
                          </Text>
                          <Text
                            fontSize="xs"
                            fontFamily="mono"
                            color="whiteAlpha.900"
                          >
                            {inspect.fontSize}
                          </Text>
                        </Flex>
                        <Flex align="center" justify="space-between" gap="3">
                          <Text fontSize="xs" color="whiteAlpha.700">
                            Text
                          </Text>
                          <Text
                            fontSize="xs"
                            fontFamily="mono"
                            color="whiteAlpha.900"
                            noOfLines={1}
                            maxW="230px"
                            textAlign="right"
                          >
                            {inspect.textColor}
                          </Text>
                        </Flex>
                        <Flex align="center" justify="space-between" gap="3">
                          <Text fontSize="xs" color="whiteAlpha.700">
                            Background
                          </Text>
                          <Text
                            fontSize="xs"
                            fontFamily="mono"
                            color="whiteAlpha.900"
                            noOfLines={1}
                            maxW="230px"
                            textAlign="right"
                          >
                            {inspect.backgroundColor}
                          </Text>
                        </Flex>
                        <Flex align="center" justify="space-between" gap="3">
                          <Text fontSize="xs" color="whiteAlpha.700">
                            Radius
                          </Text>
                          <Text
                            fontSize="xs"
                            fontFamily="mono"
                            color="whiteAlpha.900"
                            noOfLines={1}
                            maxW="230px"
                            textAlign="right"
                          >
                            {inspect.borderRadius}
                          </Text>
                        </Flex>
                        <Flex align="center" justify="space-between" gap="3">
                          <Text fontSize="xs" color="whiteAlpha.700">
                            Shadow
                          </Text>
                          <Text
                            fontSize="xs"
                            fontFamily="mono"
                            color="whiteAlpha.900"
                            noOfLines={1}
                            maxW="230px"
                            textAlign="right"
                          >
                            {inspect.boxShadow}
                          </Text>
                        </Flex>
                      </VStack>

                      <Box
                        borderTop="1px"
                        borderColor="whiteAlpha.300"
                        pt="3"
                        mt="3"
                      >
                        <Text
                          fontSize="xs"
                          fontWeight="semibold"
                          color="whiteAlpha.900"
                        >
                          Advanced
                        </Text>
                        <VStack mt="2" spacing="2" align="stretch">
                          <Flex align="center" justify="space-between" gap="3">
                            <Text fontSize="xs" color="whiteAlpha.700">
                              Font family
                            </Text>
                            <Input
                              size="sm"
                              value={inspectFontFamily}
                              onChange={(e) =>
                                setInspectFontFamily(e.target.value)
                              }
                              placeholder="e.g., Inter, ui-sans-serif"
                              bg="blackAlpha.400"
                              borderColor="whiteAlpha.300"
                            />
                          </Flex>
                          <Flex align="center" justify="space-between" gap="3">
                            <Text fontSize="xs" color="whiteAlpha.700">
                              Font size (px)
                            </Text>
                            <Input
                              size="sm"
                              type="number"
                              value={inspectFontSizePx}
                              onChange={(e) =>
                                setInspectFontSizePx(e.target.value)
                              }
                              w="28"
                              bg="blackAlpha.400"
                              borderColor="whiteAlpha.300"
                            />
                          </Flex>
                          <Flex align="center" justify="space-between" gap="3">
                            <Text fontSize="xs" color="whiteAlpha.700">
                              Margin
                            </Text>
                            <Input
                              size="sm"
                              value={inspectMargin}
                              onChange={(e) => setInspectMargin(e.target.value)}
                              placeholder="e.g., 8px 12px 8px 12px"
                              bg="blackAlpha.400"
                              borderColor="whiteAlpha.300"
                            />
                          </Flex>
                          <Flex align="center" justify="space-between" gap="3">
                            <Text fontSize="xs" color="whiteAlpha.700">
                              Padding
                            </Text>
                            <Input
                              size="sm"
                              value={inspectPadding}
                              onChange={(e) =>
                                setInspectPadding(e.target.value)
                              }
                              placeholder="e.g., 8px 12px"
                              bg="blackAlpha.400"
                              borderColor="whiteAlpha.300"
                            />
                          </Flex>
                          <SimpleGrid columns={2} spacing="2">
                            <Box>
                              <Text fontSize="xs" color="whiteAlpha.700">
                                Text color
                              </Text>
                              <HStack mt="1" spacing="2">
                                <Input
                                  size="sm"
                                  type="color"
                                  value={inspectTextColorHex}
                                  onChange={(e) =>
                                    setInspectTextColorHex(
                                      e.target.value.toUpperCase(),
                                    )
                                  }
                                  w="14"
                                  p="0"
                                  bg="transparent"
                                  borderColor="whiteAlpha.300"
                                />
                                <Text
                                  fontSize="xs"
                                  fontFamily="mono"
                                  color="whiteAlpha.800"
                                >
                                  {inspectTextColorHex}
                                </Text>
                              </HStack>
                            </Box>
                            <Box>
                              <Text fontSize="xs" color="whiteAlpha.700">
                                Background
                              </Text>
                              <HStack mt="1" spacing="2">
                                <Input
                                  size="sm"
                                  type="color"
                                  value={inspectBackgroundHex}
                                  onChange={(e) =>
                                    setInspectBackgroundHex(
                                      e.target.value.toUpperCase(),
                                    )
                                  }
                                  w="14"
                                  p="0"
                                  bg="transparent"
                                  borderColor="whiteAlpha.300"
                                />
                                <Text
                                  fontSize="xs"
                                  fontFamily="mono"
                                  color="whiteAlpha.800"
                                >
                                  {inspectBackgroundHex}
                                </Text>
                              </HStack>
                            </Box>
                          </SimpleGrid>
                          <Flex align="center" justify="space-between" gap="3">
                            <Text fontSize="xs" color="whiteAlpha.700">
                              Border radius
                            </Text>
                            <Input
                              size="sm"
                              value={inspectBorderRadius}
                              onChange={(e) =>
                                setInspectBorderRadius(e.target.value)
                              }
                              placeholder="e.g., 8px"
                              bg="blackAlpha.400"
                              borderColor="whiteAlpha.300"
                            />
                          </Flex>
                          <Box>
                            <Text fontSize="xs" color="whiteAlpha.700">
                              Box shadow
                            </Text>
                            <Textarea
                              mt="1"
                              size="sm"
                              value={inspectBoxShadow}
                              onChange={(e) =>
                                setInspectBoxShadow(e.target.value)
                              }
                              placeholder="e.g., 0 4px 12px rgba(0,0,0,.2)"
                              fontSize="xs"
                              bg="blackAlpha.400"
                              borderColor="whiteAlpha.300"
                            />
                          </Box>
                          <HStack spacing="2" justify="flex-end" pt="1">
                            <Button
                              size="sm"
                              isDisabled={
                                !canSendMessage ||
                                tabId == null ||
                                connection !== "connected"
                              }
                              onClick={() => void resetInspectEdits()}
                            >
                              Reset
                            </Button>
                            <Button
                              size="sm"
                              colorScheme="blue"
                              isDisabled={
                                !canSendMessage ||
                                tabId == null ||
                                connection !== "connected"
                              }
                              onClick={() => void applyInspectEdits()}
                            >
                              Apply
                            </Button>
                          </HStack>
                        </VStack>
                      </Box>
                    </VStack>
                  )}
                </Card>
              </VStack>
            </TabPanel>
            <TabPanel p="0">
              <VStack spacing="4" align="stretch">
                <Card>
                  <Flex mb="3" align="center" justify="space-between" gap="3">
                    <Text
                      fontSize="sm"
                      fontWeight="semibold"
                      color="whiteAlpha.900"
                    >
                      Inspect → API Trace
                    </Text>
                    <Button
                      size="sm"
                      isDisabled={
                        !canSendMessage ||
                        tabId == null ||
                        connection === "connecting"
                      }
                      onClick={() => void clearNetwork()}
                    >
                      Clear
                    </Button>
                  </Flex>
                  {traces.length === 0 ? (
                    <Text fontSize="sm" color="whiteAlpha.700">
                      Click Inspect, then click an element. Network requests
                      from that interaction (about 5s) will appear here.
                    </Text>
                  ) : (
                    <VStack spacing="3" align="stretch">
                      <Flex gap="2" align="center" wrap="wrap">
                        <Select
                          size="sm"
                          value={selectedTraceId ?? ""}
                          onChange={(e) =>
                            setSelectedTraceId(e.target.value || null)
                          }
                          bg="blackAlpha.400"
                          borderColor="whiteAlpha.300"
                          maxW="280px"
                        >
                          {traces.map((t) => (
                            <option key={t.session.id} value={t.session.id}>
                              {t.session.selector || "unknown"}
                            </option>
                          ))}
                        </Select>
                        <Select
                          size="sm"
                          value={traceGroupBy}
                          onChange={(e) =>
                            setTraceGroupBy(
                              e.target.value as
                                | "none"
                                | "type"
                                | "initiator"
                                | "status",
                            )
                          }
                          bg="blackAlpha.400"
                          borderColor="whiteAlpha.300"
                          maxW="160px"
                        >
                          <option value="none">Group: none</option>
                          <option value="type">Group: type</option>
                          <option value="initiator">Group: initiator</option>
                          <option value="status">Group: status</option>
                        </Select>
                        <Button
                          size="sm"
                          onClick={() =>
                            selectedTrace ? exportTrace(selectedTrace) : null
                          }
                          isDisabled={!selectedTrace}
                        >
                          Export HAR
                        </Button>
                      </Flex>
                      {selectedTrace ? (
                        <VStack spacing="2" align="stretch">
                          <CopyRow
                            label="Element"
                            value={selectedTrace.session.selector || "unknown"}
                          />
                          <Text fontSize="xs" color="whiteAlpha.700">
                            {filteredTraceEntries.length} request(s)
                          </Text>
                          <Flex
                            fontSize="xs"
                            color="whiteAlpha.600"
                            textTransform="uppercase"
                            letterSpacing="0.08em"
                            gap="5px"
                          >
                            <Text w="64px">Method</Text>
                            <Text w="70px">Type</Text>
                            <Text w="60px">Status</Text>
                            <Text flex="1">URL</Text>
                            <Text w="140px">Initiator</Text>
                            <Text w="70px" textAlign="right">
                              Time
                            </Text>
                          </Flex>
                          <VStack
                            spacing="2"
                            align="stretch"
                            maxH="220px"
                            overflowY="auto"
                            pr="1"
                          >
                            {groupedTraceEntries.map((group) => (
                              <Box key={group.key}>
                                {traceGroupBy !== "none" ? (
                                  <Text
                                    fontSize="xs"
                                    color="whiteAlpha.600"
                                    mb="1"
                                  >
                                    {group.key} • {group.items.length}
                                  </Text>
                                ) : null}
                                {group.items.map((e) => (
                                  <Flex
                                    key={e.id}
                                    align="center"
                                    gap="2"
                                    px="2"
                                    py="1"
                                    borderRadius="8px"
                                    bg={
                                      selectedTraceEntryId === e.id
                                        ? "whiteAlpha.200"
                                        : "transparent"
                                    }
                                    cursor="pointer"
                                    onClick={() =>
                                      setSelectedTraceEntryId(e.id)
                                    }
                                  >
                                    <Text w="64px" fontSize="xs">
                                      {e.method}
                                    </Text>
                                    <Text w="70px" fontSize="xs">
                                      {e.type}
                                    </Text>
                                    <Text w="60px" fontSize="xs">
                                      {e.error ? "ERR" : (e.statusCode ?? "—")}
                                    </Text>
                                    <Text
                                      flex="1"
                                      fontSize="xs"
                                      color="whiteAlpha.900"
                                      noOfLines={1}
                                    >
                                      {e.url}
                                    </Text>
                                    <Text w="140px" fontSize="xs" noOfLines={1}>
                                      {getInitiatorLabel(e)}
                                    </Text>
                                    <Text
                                      w="70px"
                                      fontSize="xs"
                                      fontFamily="mono"
                                      color="whiteAlpha.700"
                                      textAlign="right"
                                    >
                                      {e.durationMs != null
                                        ? `${Math.round(e.durationMs)}ms`
                                        : ""}
                                    </Text>
                                  </Flex>
                                ))}
                              </Box>
                            ))}
                          </VStack>
                          {selectedTraceEntry ? (
                            <Box
                              borderTop="1px"
                              borderColor="whiteAlpha.300"
                              pt="3"
                            >
                              <Text
                                fontSize="xs"
                                fontWeight="semibold"
                                color="whiteAlpha.900"
                              >
                                Trace Detail
                              </Text>
                              <SimpleGrid columns={2} spacing="3" mt="2">
                                <Box>
                                  <Text fontSize="xs" color="whiteAlpha.700">
                                    Request
                                  </Text>
                                  <Text fontSize="xs" color="whiteAlpha.900">
                                    {selectedTraceEntry.method}{" "}
                                    {selectedTraceEntry.url}
                                  </Text>
                                  <Text fontSize="xs" color="whiteAlpha.700">
                                    Type: {selectedTraceEntry.type}
                                  </Text>
                                  <Text fontSize="xs" color="whiteAlpha.700">
                                    Status:{" "}
                                    {selectedTraceEntry.error
                                      ? "ERR"
                                      : (selectedTraceEntry.statusCode ?? "—")}
                                  </Text>
                                  <Text fontSize="xs" color="whiteAlpha.700">
                                    Initiator:{" "}
                                    {getInitiatorLabel(selectedTraceEntry)}
                                  </Text>
                                </Box>
                                <Box>
                                  <Text fontSize="xs" color="whiteAlpha.700">
                                    Timing
                                  </Text>
                                  <Text fontSize="xs" color="whiteAlpha.900">
                                    {selectedTraceEntry.durationMs != null
                                      ? `${Math.round(
                                          selectedTraceEntry.durationMs,
                                        )}ms`
                                      : "—"}
                                  </Text>
                                  <Text fontSize="xs" color="whiteAlpha.700">
                                    Size:{" "}
                                    {selectedTraceEntry.responseSize ?? "—"}
                                  </Text>
                                  <Text fontSize="xs" color="whiteAlpha.700">
                                    MIME: {selectedTraceEntry.mimeType ?? "—"}
                                  </Text>
                                </Box>
                              </SimpleGrid>
                              <SimpleGrid columns={2} spacing="3" mt="3">
                                <Box>
                                  <Text fontSize="xs" color="whiteAlpha.700">
                                    Request Headers
                                  </Text>
                                  <Textarea
                                    mt="1"
                                    size="sm"
                                    value={formatHeaders(
                                      selectedTraceEntry.requestHeaders,
                                    )}
                                    readOnly
                                    fontSize="xs"
                                    fontFamily="mono"
                                    bg="blackAlpha.400"
                                    borderColor="whiteAlpha.300"
                                    minH="90px"
                                  />
                                </Box>
                                <Box>
                                  <Text fontSize="xs" color="whiteAlpha.700">
                                    Response Headers
                                  </Text>
                                  <Textarea
                                    mt="1"
                                    size="sm"
                                    value={formatHeaders(
                                      selectedTraceEntry.responseHeaders,
                                    )}
                                    readOnly
                                    fontSize="xs"
                                    fontFamily="mono"
                                    bg="blackAlpha.400"
                                    borderColor="whiteAlpha.300"
                                    minH="90px"
                                  />
                                </Box>
                              </SimpleGrid>
                              <SimpleGrid columns={2} spacing="3" mt="3">
                                <Box>
                                  <Text fontSize="xs" color="whiteAlpha.700">
                                    Payload
                                  </Text>
                                  <Textarea
                                    mt="1"
                                    size="sm"
                                    value={selectedTraceEntry.requestBody ?? ""}
                                    readOnly
                                    fontSize="xs"
                                    fontFamily="mono"
                                    bg="blackAlpha.400"
                                    borderColor="whiteAlpha.300"
                                    minH="120px"
                                  />
                                </Box>
                                <Box>
                                  <Text fontSize="xs" color="whiteAlpha.700">
                                    Response
                                  </Text>
                                  <Textarea
                                    mt="1"
                                    size="sm"
                                    value={
                                      selectedTraceEntry.responseBody ?? ""
                                    }
                                    readOnly
                                    fontSize="xs"
                                    fontFamily="mono"
                                    bg="blackAlpha.400"
                                    borderColor="whiteAlpha.300"
                                    minH="120px"
                                  />
                                </Box>
                              </SimpleGrid>
                            </Box>
                          ) : null}
                        </VStack>
                      ) : null}
                    </VStack>
                  )}
                </Card>

                <Card>
                  <Flex mb="3" align="center" justify="space-between" gap="3">
                    <Text
                      fontSize="sm"
                      fontWeight="semibold"
                      color="whiteAlpha.900"
                    >
                      Network
                    </Text>
                    <HStack spacing="2">
                      <Text fontSize="xs" color="whiteAlpha.700">
                        {filteredNetworkEntries.length}
                      </Text>
                      <Button
                        size="sm"
                        variant={networkCaptureEnabled ? "solid" : "outline"}
                        colorScheme={networkCaptureEnabled ? "blue" : "gray"}
                        onClick={() =>
                          setNetworkCaptureEnabled(!networkCaptureEnabled)
                        }
                      >
                        {networkCaptureEnabled ? "Bodies: On" : "Bodies: Off"}
                      </Button>
                    </HStack>
                  </Flex>
                  <Flex gap="2" align="center" wrap="wrap">
                    <Input
                      size="sm"
                      value={networkFilter}
                      onChange={(e) => setNetworkFilter(e.target.value)}
                      placeholder="Filter by url, method, status, initiator..."
                      bg="blackAlpha.400"
                      borderColor="whiteAlpha.300"
                      maxW="320px"
                    />
                    <Select
                      size="sm"
                      value={networkGroupBy}
                      onChange={(e) =>
                        setNetworkGroupBy(
                          e.target.value as
                            | "none"
                            | "type"
                            | "initiator"
                            | "status",
                        )
                      }
                      bg="blackAlpha.400"
                      borderColor="whiteAlpha.300"
                      maxW="160px"
                    >
                      <option value="none">Group: none</option>
                      <option value="type">Group: type</option>
                      <option value="initiator">Group: initiator</option>
                      <option value="status">Group: status</option>
                    </Select>
                  </Flex>
                  <Text mt="2" fontSize="xs" color="whiteAlpha.600">
                    Response bodies require debugger capture and show the
                    browser banner.
                  </Text>
                  <Flex
                    mt="3"
                    fontSize="xs"
                    color="whiteAlpha.600"
                    textTransform="uppercase"
                    letterSpacing="0.08em"
                  >
                    <Text w="64px">Method</Text>
                    <Text w="70px">Type</Text>
                    <Text w="60px">Status</Text>
                    <Text flex="1">URL</Text>
                    <Text w="140px">Initiator</Text>
                    <Text w="70px" textAlign="right">
                      Time
                    </Text>
                  </Flex>
                  <VStack
                    mt="2"
                    spacing="2"
                    align="stretch"
                    maxH="360px"
                    overflowY="auto"
                    pr="1"
                  >
                    {groupedNetworkEntries.map((group) => (
                      <Box key={group.key}>
                        {networkGroupBy !== "none" ? (
                          <Text fontSize="xs" color="whiteAlpha.600" mb="1">
                            {group.key} • {group.items.length}
                          </Text>
                        ) : null}
                        {group.items.map((e) => (
                          <Flex
                            key={e.id}
                            align="center"
                            gap="2"
                            px="2"
                            py="1"
                            borderRadius="8px"
                            bg={
                              selectedNetworkEntryId === e.id
                                ? "whiteAlpha.200"
                                : "transparent"
                            }
                            cursor="pointer"
                            onClick={() => setSelectedNetworkEntryId(e.id)}
                          >
                            <Text w="64px" fontSize="xs">
                              {e.method}
                            </Text>
                            <Text w="70px" fontSize="xs">
                              {e.type}
                            </Text>
                            <Text w="60px" fontSize="xs">
                              {e.error ? "ERR" : (e.statusCode ?? "—")}
                            </Text>
                            <Text
                              flex="1"
                              fontSize="xs"
                              color="whiteAlpha.900"
                              noOfLines={1}
                            >
                              {e.url}
                            </Text>
                            <Text w="140px" fontSize="xs" noOfLines={1}>
                              {getInitiatorLabel(e)}
                            </Text>
                            <Text
                              w="70px"
                              fontSize="xs"
                              fontFamily="mono"
                              color="whiteAlpha.700"
                              textAlign="right"
                            >
                              {e.durationMs != null
                                ? `${Math.round(e.durationMs)}ms`
                                : ""}
                            </Text>
                          </Flex>
                        ))}
                      </Box>
                    ))}
                  </VStack>
                  {selectedNetworkEntry ? (
                    <Box
                      borderTop="1px"
                      borderColor="whiteAlpha.300"
                      pt="3"
                      mt="3"
                    >
                      <Text
                        fontSize="xs"
                        fontWeight="semibold"
                        color="whiteAlpha.900"
                      >
                        Request Detail
                      </Text>
                      <SimpleGrid columns={2} spacing="3" mt="2">
                        <Box>
                          <Text fontSize="xs" color="whiteAlpha.700">
                            Request
                          </Text>
                          <Text fontSize="xs" color="whiteAlpha.900">
                            {selectedNetworkEntry.method}{" "}
                            {selectedNetworkEntry.url}
                          </Text>
                          <Text fontSize="xs" color="whiteAlpha.700">
                            Type: {selectedNetworkEntry.type}
                          </Text>
                          <Text fontSize="xs" color="whiteAlpha.700">
                            Status:{" "}
                            {selectedNetworkEntry.error
                              ? "ERR"
                              : (selectedNetworkEntry.statusCode ?? "—")}
                          </Text>
                          <Text fontSize="xs" color="whiteAlpha.700">
                            Initiator: {getInitiatorLabel(selectedNetworkEntry)}
                          </Text>
                        </Box>
                        <Box>
                          <Text fontSize="xs" color="whiteAlpha.700">
                            Timing
                          </Text>
                          <Text fontSize="xs" color="whiteAlpha.900">
                            {selectedNetworkEntry.durationMs != null
                              ? `${Math.round(
                                  selectedNetworkEntry.durationMs,
                                )}ms`
                              : "—"}
                          </Text>
                          <Text fontSize="xs" color="whiteAlpha.700">
                            Size: {selectedNetworkEntry.responseSize ?? "—"}
                          </Text>
                          <Text fontSize="xs" color="whiteAlpha.700">
                            MIME: {selectedNetworkEntry.mimeType ?? "—"}
                          </Text>
                        </Box>
                      </SimpleGrid>
                      <SimpleGrid columns={2} spacing="3" mt="3">
                        <Box>
                          <Text fontSize="xs" color="whiteAlpha.700">
                            Request Headers
                          </Text>
                          <Textarea
                            mt="1"
                            size="sm"
                            value={formatHeaders(
                              selectedNetworkEntry.requestHeaders,
                            )}
                            readOnly
                            fontSize="xs"
                            fontFamily="mono"
                            bg="blackAlpha.400"
                            borderColor="whiteAlpha.300"
                            minH="90px"
                          />
                        </Box>
                        <Box>
                          <Text fontSize="xs" color="whiteAlpha.700">
                            Response Headers
                          </Text>
                          <Textarea
                            mt="1"
                            size="sm"
                            value={formatHeaders(
                              selectedNetworkEntry.responseHeaders,
                            )}
                            readOnly
                            fontSize="xs"
                            fontFamily="mono"
                            bg="blackAlpha.400"
                            borderColor="whiteAlpha.300"
                            minH="90px"
                          />
                        </Box>
                      </SimpleGrid>
                      <SimpleGrid columns={2} spacing="3" mt="3">
                        <Box>
                          <Text fontSize="xs" color="whiteAlpha.700">
                            Payload
                          </Text>
                          <Textarea
                            mt="1"
                            size="sm"
                            value={selectedNetworkEntry.requestBody ?? ""}
                            readOnly
                            fontSize="xs"
                            fontFamily="mono"
                            bg="blackAlpha.400"
                            borderColor="whiteAlpha.300"
                            minH="120px"
                          />
                        </Box>
                        <Box>
                          <Text fontSize="xs" color="whiteAlpha.700">
                            Response
                          </Text>
                          <Textarea
                            mt="1"
                            size="sm"
                            value={selectedNetworkEntry.responseBody ?? ""}
                            readOnly
                            fontSize="xs"
                            fontFamily="mono"
                            bg="blackAlpha.400"
                            borderColor="whiteAlpha.300"
                            minH="120px"
                          />
                        </Box>
                      </SimpleGrid>
                    </Box>
                  ) : null}
                </Card>
              </VStack>
            </TabPanel>
          </TabPanels>
        </Tabs>
      </VStack>
    </Box>
  );
}

export default App;

import {
  type NetworkEntry,
  type RuntimeMessage,
  type TraceSessionInfo,
} from "../../shared/messages";
import {
  addColorToHistory,
  saveLastColor,
  saveLastInspect,
} from "../../shared/storage";
import { getActiveTabId } from "../../shared/tabs.ts";

type RequestBody = NonNullable<
  chrome.webRequest.OnBeforeRequestDetails["requestBody"]
>;

const scanCacheByTabId = new Map<number, unknown>();
const networkByTabId = new Map<number, Map<string, NetworkEntry>>();
const networkLogByTabId = new Map<number, NetworkEntry[]>();
const lastInspectFrameByTabId = new Map<number, number>();
const debuggerPreferenceByTabId = new Map<number, boolean>();
const inFlightByRequestId = new Map<
  string,
  {
    tabId: number;
    url: string;
    method: string;
    type: string;
    startTime: number;
    requestHeaders?: Array<{ name: string; value?: string }>;
    responseHeaders?: Array<{ name: string; value?: string }>;
    statusCode?: number;
    statusText?: string;
    initiatorType?: string;
    initiatorUrl?: string;
    requestBody?: string;
  }
>();
const traceByTabId = new Map<
  number,
  {
    sessions: TraceSessionInfo[];
    entriesBySessionId: Map<string, Map<string, NetworkEntry>>;
    activeSession: TraceSessionInfo | null;
  }
>();
const debuggerByTabId = new Map<
  number,
  {
    attached: boolean;
    inflight: Map<string, NetworkEntry>;
    traceSessionId: string | null;
    captureNetwork: boolean;
  }
>();

function getTraceStore(tabId: number) {
  const existing = traceByTabId.get(tabId);
  if (existing) return existing;
  const next = {
    sessions: [],
    entriesBySessionId: new Map<string, Map<string, NetworkEntry>>(),
    activeSession: null,
  };
  traceByTabId.set(tabId, next);
  return next;
}

function normalizeHeaders(
  headers:
    | Array<{ name: string; value?: string }>
    | Record<string, string>
    | undefined,
): Array<{ name: string; value?: string }> | undefined {
  if (!headers) return undefined;
  if (Array.isArray(headers)) return headers;
  return Object.entries(headers).map(([name, value]) => ({
    name,
    value: String(value),
  }));
}

function clampText(
  input: string | undefined,
  limit = 120000,
): string | undefined {
  if (input == null) return undefined;
  if (input.length <= limit) return input;
  return `${input.slice(0, limit)}…`;
}

function isFetchXhrType(type: string | undefined): boolean {
  const t = (type ?? "").toLowerCase();
  return t === "xmlhttprequest" || t === "xhr" || t === "fetch";
}

function isNetworkCaptureEnabled(tabId: number): boolean {
  return debuggerByTabId.get(tabId)?.captureNetwork ?? false;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function serializeRequestBody(body?: RequestBody): string | undefined {
  if (!body) return undefined;
  if (body.formData) {
    const normalized = Object.fromEntries(
      Object.entries(body.formData).map(([key, values]) => [
        key,
        values.map((value) =>
          typeof value === "string" ? value : arrayBufferToBase64(value),
        ),
      ]),
    );
    return clampText(JSON.stringify(normalized));
  }
  if (body.raw && body.raw.length) {
    const decoder = new TextDecoder("utf-8");
    const combined = body.raw
      .map((part: { bytes?: ArrayBuffer }) =>
        part.bytes ? decoder.decode(part.bytes) : "",
      )
      .join("");
    return clampText(combined);
  }
  return undefined;
}

function upsertTraceEntry(
  tabId: number,
  sessionId: string,
  entry: NetworkEntry,
) {
  const store = getTraceStore(tabId);
  const entries =
    store.entriesBySessionId.get(sessionId) ?? new Map<string, NetworkEntry>();
  const prev = entries.get(entry.id);
  entries.set(entry.id, { ...(prev ?? {}), ...entry });
  store.entriesBySessionId.set(sessionId, entries);
  void chrome.runtime.sendMessage({
    type: "adi:event:trace-entry",
    tabId,
    traceId: sessionId,
    entry: entries.get(entry.id) as NetworkEntry,
  });
}

function upsertNetworkEntry(entry: NetworkEntry): boolean {
  const byId =
    networkByTabId.get(entry.tabId) ?? new Map<string, NetworkEntry>();
  const prev = byId.get(entry.id);
  const isNew = !prev;
  byId.set(entry.id, { ...(prev ?? {}), ...entry });
  if (byId.size > 600) {
    const items = Array.from(byId.values()).sort(
      (a, b) => (a.startTime ?? 0) - (b.startTime ?? 0),
    );
    const keep = items.slice(items.length - 500);
    networkByTabId.set(entry.tabId, new Map(keep.map((e) => [e.id, e])));
  } else {
    networkByTabId.set(entry.tabId, byId);
  }

  void chrome.runtime.sendMessage({
    type: "adi:event:network-entry",
    tabId: entry.tabId,
    entry: byId.get(entry.id) as NetworkEntry,
  });

  const trace = getTraceStore(entry.tabId);
  const session = trace.activeSession;
  if (
    session &&
    entry.startTime >= session.startedAt &&
    entry.startTime <= session.until
  ) {
    upsertTraceEntry(entry.tabId, session.id, entry);
  }

  return isNew;
}

function pushNetworkEntry(entry: NetworkEntry) {
  const isNew = upsertNetworkEntry(entry);
  if (!isNew) return;
  const list = networkLogByTabId.get(entry.tabId) ?? [];
  list.push(entry);
  const trimmed = list.length > 600 ? list.slice(list.length - 500) : list;
  networkLogByTabId.set(entry.tabId, trimmed);
}

function isRestrictedUrl(url: string): boolean {
  if (url.startsWith("chrome://")) return true;
  if (url.startsWith("edge://")) return true;
  if (url.startsWith("about:")) return true;
  if (url.startsWith("chrome-extension://")) return true;
  if (url.startsWith("https://chrome.google.com/webstore")) return true;
  if (url.startsWith("https://microsoftedge.microsoft.com/addons")) return true;
  return false;
}

async function getTabUrl(tabId: number): Promise<string | null> {
  try {
    const tab = await chrome.tabs.get(tabId);
    return tab?.url ?? null;
  } catch {
    return null;
  }
}

async function ensureContentScript(tabId: number): Promise<boolean> {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "adi:ping" });
    return true;
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        files: ["content.js"],
      });
      await chrome.tabs.sendMessage(tabId, { type: "adi:ping" });
      return true;
    } catch {
      return false;
    }
  }
}

function extractInitiatorInfo(initiator: {
  type?: string;
  url?: string;
  stack?: { callFrames?: Array<{ url?: string }> };
}): { initiatorType?: string; initiatorUrl?: string } {
  if (!initiator) return {};
  const stackUrl = initiator.stack?.callFrames?.[0]?.url;
  const url = typeof initiator.url === "string" ? initiator.url : stackUrl;
  return {
    initiatorType: initiator.type,
    initiatorUrl: url,
  };
}

async function ensureDebugger(tabId: number) {
  const existing = debuggerByTabId.get(tabId);
  if (existing?.attached) return existing;
  await chrome.debugger.attach({ tabId }, "1.3");
  const state = {
    attached: true,
    inflight: existing?.inflight ?? new Map<string, NetworkEntry>(),
    traceSessionId: existing?.traceSessionId ?? null,
    captureNetwork: existing?.captureNetwork ?? false,
  };
  debuggerByTabId.set(tabId, state);
  await chrome.debugger.sendCommand({ tabId }, "Network.enable");
  return state;
}

async function stopDebugger(tabId: number) {
  const existing = debuggerByTabId.get(tabId);
  if (!existing?.attached) return;
  try {
    await chrome.debugger.detach({ tabId });
  } catch {
    void 0;
  }
  debuggerByTabId.delete(tabId);
}

async function stopTraceCapture(tabId: number, sessionId: string) {
  const store = traceByTabId.get(tabId);
  if (store?.activeSession?.id === sessionId) {
    store.activeSession = null;
  }
  const debugState = debuggerByTabId.get(tabId);
  if (debugState?.traceSessionId === sessionId) {
    debugState.traceSessionId = null;
    if (!debugState.captureNetwork) await stopDebugger(tabId);
  }
}

async function startTraceCapture(tabId: number, session: TraceSessionInfo) {
  const store = getTraceStore(tabId);
  store.activeSession = session;
  if (debuggerPreferenceByTabId.get(tabId)) {
    try {
      const debugState = await ensureDebugger(tabId);
      if (debugState) debugState.traceSessionId = session.id;
    } catch {
      void 0;
    }
  }
  const duration = Math.max(0, session.until - Date.now());
  setTimeout(() => {
    void stopTraceCapture(tabId, session.id);
  }, duration);
}

async function setNetworkCapture(tabId: number, enabled: boolean) {
  debuggerPreferenceByTabId.set(tabId, enabled);
  if (enabled) {
    try {
      const debugState = await ensureDebugger(tabId);
      if (debugState) debugState.captureNetwork = true;
    } catch {
      void 0;
    }
    return;
  }
  const debugState = debuggerByTabId.get(tabId);
  if (!debugState) return;
  debugState.captureNetwork = false;
  if (!debugState.traceSessionId) await stopDebugger(tabId);
}

async function handleDebuggerEvent(
  source: chrome.debugger.Debuggee,
  method: string,
  params?: unknown,
) {
  const tabId = source.tabId;
  if (tabId == null) return;
  const debugState = debuggerByTabId.get(tabId);
  if (!debugState) return;
  const store = traceByTabId.get(tabId);
  const session = debugState.traceSessionId
    ? store?.sessions.find((s) => s.id === debugState.traceSessionId)
    : null;
  const captureNetwork = debugState.captureNetwork;
  if (!session && !captureNetwork) return;

  if (method === "Network.requestWillBeSent") {
    const p = params as {
      requestId: string;
      request: {
        url: string;
        method: string;
        headers?: Record<string, string>;
        postData?: string;
      };
      type?: string;
      wallTime?: number;
      initiator?: {
        type?: string;
        url?: string;
        stack?: { callFrames?: Array<{ url?: string }> };
      };
    };
    const startTime = p.wallTime ? p.wallTime * 1000 : Date.now();
    if (session && (startTime < session.startedAt || startTime > session.until))
      return;
    const initiator = extractInitiatorInfo(p.initiator ?? {});
    const type = typeof p.type === "string" ? p.type.toLowerCase() : "other";
    const shouldCaptureNetwork = captureNetwork && isFetchXhrType(type);
    const entry: NetworkEntry = {
      id: p.requestId,
      tabId,
      url: p.request.url,
      method: p.request.method,
      type,
      startTime,
      requestHeaders: normalizeHeaders(p.request.headers),
      requestBody: clampText(p.request.postData),
      initiatorType: initiator.initiatorType,
      initiatorUrl: initiator.initiatorUrl,
    };
    if (!session && !shouldCaptureNetwork) return;
    debugState.inflight.set(p.requestId, entry);
    if (session) upsertTraceEntry(tabId, session.id, entry);
    if (shouldCaptureNetwork) pushNetworkEntry(entry);
    return;
  }

  if (method === "Network.responseReceived") {
    const p = params as {
      requestId: string;
      response: {
        status: number;
        statusText?: string;
        headers?: Record<string, string>;
        mimeType?: string;
        protocol?: string;
        fromDiskCache?: boolean;
      };
    };
    const existing = debugState.inflight.get(p.requestId);
    if (!existing) return;
    const shouldCaptureNetwork =
      captureNetwork && isFetchXhrType(existing.type);
    if (!session && !shouldCaptureNetwork) return;
    const entry: NetworkEntry = {
      ...existing,
      statusCode: p.response.status,
      statusText: p.response.statusText,
      responseHeaders: normalizeHeaders(p.response.headers),
      mimeType: p.response.mimeType,
      protocol: p.response.protocol,
      fromCache: p.response.fromDiskCache,
    };
    debugState.inflight.set(p.requestId, entry);
    if (session) upsertTraceEntry(tabId, session.id, entry);
    if (shouldCaptureNetwork) pushNetworkEntry(entry);
    return;
  }

  if (method === "Network.loadingFinished") {
    const p = params as { requestId: string; encodedDataLength?: number };
    const existing = debugState.inflight.get(p.requestId);
    if (!existing) return;
    const shouldCaptureNetwork =
      captureNetwork && isFetchXhrType(existing.type);
    if (!session && !shouldCaptureNetwork) return;
    const endTime = Date.now();
    const entry: NetworkEntry = {
      ...existing,
      endTime,
      durationMs: Math.max(0, endTime - existing.startTime),
      responseSize: p.encodedDataLength,
    };
    debugState.inflight.set(p.requestId, entry);
    if (session) upsertTraceEntry(tabId, session.id, entry);
    if (shouldCaptureNetwork) pushNetworkEntry(entry);
    try {
      const body = (await chrome.debugger.sendCommand(
        { tabId },
        "Network.getResponseBody",
        { requestId: p.requestId },
      )) as { body?: string; base64Encoded?: boolean };
      if (body?.body) {
        const updated: NetworkEntry = {
          ...entry,
          responseBody: clampText(body.body),
          responseBodyEncoding: body.base64Encoded ? "base64" : "utf8",
        };
        debugState.inflight.set(p.requestId, updated);
        if (session) upsertTraceEntry(tabId, session.id, updated);
        if (shouldCaptureNetwork) pushNetworkEntry(updated);
      }
    } catch {
      void 0;
    }
    return;
  }

  if (method === "Network.loadingFailed") {
    const p = params as { requestId: string; errorText?: string };
    const existing = debugState.inflight.get(p.requestId);
    if (!existing) return;
    const shouldCaptureNetwork =
      captureNetwork && isFetchXhrType(existing.type);
    if (!session && !shouldCaptureNetwork) return;
    const endTime = Date.now();
    const entry: NetworkEntry = {
      ...existing,
      endTime,
      durationMs: Math.max(0, endTime - existing.startTime),
      error: p.errorText ?? "error",
    };
    debugState.inflight.set(p.requestId, entry);
    if (session) upsertTraceEntry(tabId, session.id, entry);
    if (shouldCaptureNetwork) pushNetworkEntry(entry);
  }
}

chrome.debugger.onEvent.addListener((source, method, params) => {
  void handleDebuggerEvent(source, method, params);
});

chrome.debugger.onDetach.addListener((source) => {
  if (source.tabId != null) debuggerByTabId.delete(source.tabId);
});

chrome.webRequest.onBeforeRequest.addListener(
  (details): chrome.webRequest.BlockingResponse | undefined => {
    if (typeof details.tabId !== "number" || details.tabId < 0)
      return undefined;
    const startTime =
      typeof details.timeStamp === "number" ? details.timeStamp : Date.now();
    const method = typeof details.method === "string" ? details.method : "GET";
    const url = typeof details.url === "string" ? details.url : "";
    const type = typeof details.type === "string" ? details.type : "other";
    const detailsAny = details as chrome.webRequest.OnBeforeRequestDetails & {
      documentUrl?: string;
      originUrl?: string;
    };
    const initiatorUrl =
      typeof details.initiator === "string"
        ? details.initiator
        : typeof detailsAny.documentUrl === "string"
          ? detailsAny.documentUrl
          : typeof detailsAny.originUrl === "string"
            ? detailsAny.originUrl
            : undefined;
    inFlightByRequestId.set(details.requestId, {
      tabId: details.tabId,
      url,
      method,
      type,
      startTime,
      initiatorType: initiatorUrl ? "document" : undefined,
      initiatorUrl,
      requestBody: serializeRequestBody(details.requestBody),
    });
    return undefined;
  },
  { urls: ["<all_urls>"] },
  ["requestBody"],
);

chrome.webRequest.onBeforeSendHeaders.addListener(
  (details): chrome.webRequest.BlockingResponse | undefined => {
    const inflight = inFlightByRequestId.get(details.requestId);
    if (!inflight) return undefined;
    inflight.requestHeaders = details.requestHeaders;
    return undefined;
  },
  { urls: ["<all_urls>"] },
  ["requestHeaders", "extraHeaders"],
);

chrome.webRequest.onHeadersReceived.addListener(
  (details): chrome.webRequest.BlockingResponse | undefined => {
    const inflight = inFlightByRequestId.get(details.requestId);
    if (!inflight) return undefined;
    inflight.responseHeaders = details.responseHeaders;
    inflight.statusCode =
      typeof details.statusCode === "number" ? details.statusCode : undefined;
    inflight.statusText =
      typeof details.statusLine === "string" ? details.statusLine : undefined;
    return undefined;
  },
  { urls: ["<all_urls>"] },
  ["responseHeaders", "extraHeaders"],
);

chrome.webRequest.onCompleted.addListener(
  (details) => {
    const inflight = inFlightByRequestId.get(details.requestId);
    if (!inflight) return;
    inFlightByRequestId.delete(details.requestId);
    if (
      isNetworkCaptureEnabled(inflight.tabId) &&
      isFetchXhrType(inflight.type)
    )
      return;
    const endTime =
      typeof details.timeStamp === "number" ? details.timeStamp : Date.now();
    const durationMs = Math.max(0, endTime - inflight.startTime);
    const entry: NetworkEntry = {
      id: details.requestId,
      tabId: inflight.tabId,
      url: inflight.url,
      method: inflight.method,
      type: inflight.type,
      statusCode:
        typeof details.statusCode === "number" ? details.statusCode : undefined,
      statusText: inflight.statusText,
      startTime: inflight.startTime,
      endTime,
      durationMs,
      requestHeaders: inflight.requestHeaders,
      responseHeaders: inflight.responseHeaders,
      initiatorType: inflight.initiatorType,
      initiatorUrl: inflight.initiatorUrl,
      requestBody: inflight.requestBody,
    };
    pushNetworkEntry(entry);
  },
  { urls: ["<all_urls>"] },
);

chrome.webRequest.onErrorOccurred.addListener(
  (details) => {
    const inflight = inFlightByRequestId.get(details.requestId);
    if (!inflight) return;
    inFlightByRequestId.delete(details.requestId);
    if (
      isNetworkCaptureEnabled(inflight.tabId) &&
      isFetchXhrType(inflight.type)
    )
      return;
    const endTime =
      typeof details.timeStamp === "number" ? details.timeStamp : Date.now();
    const durationMs = Math.max(0, endTime - inflight.startTime);
    const entry: NetworkEntry = {
      id: details.requestId,
      tabId: inflight.tabId,
      url: inflight.url,
      method: inflight.method,
      type: inflight.type,
      startTime: inflight.startTime,
      endTime,
      durationMs,
      error: typeof details.error === "string" ? details.error : "error",
      requestHeaders: inflight.requestHeaders,
      responseHeaders: inflight.responseHeaders,
      statusCode: inflight.statusCode,
      statusText: inflight.statusText,
      initiatorType: inflight.initiatorType,
      initiatorUrl: inflight.initiatorUrl,
      requestBody: inflight.requestBody,
    };
    pushNetworkEntry(entry);
  },
  { urls: ["<all_urls>"] },
);

chrome.runtime.onMessage.addListener(
  (message: RuntimeMessage, sender, sendResponse) => {
    void (async () => {
      if (!message || typeof message !== "object" || !("type" in message))
        return;

      switch (message.type) {
        case "adi:capture-visible-tab": {
          const tabId = await getActiveTabId();
          if (tabId == null) {
            sendResponse({ ok: false, reason: "no-tab" });
            return;
          }
          const url = await getTabUrl(tabId);
          if (url && isRestrictedUrl(url)) {
            sendResponse({ ok: false, reason: "restricted" });
            return;
          }
          try {
            const dataUrl = await chrome.tabs.captureVisibleTab({
              format: "png",
            });
            sendResponse({ ok: true, dataUrl });
          } catch {
            sendResponse({ ok: false, reason: "capture-failed" });
          }
          return;
        }
        case "adi:scan:updated": {
          const tabId = sender.tab?.id;
          if (tabId != null) {
            scanCacheByTabId.set(tabId, message.report);
            void chrome.runtime.sendMessage({
              type: "adi:event:scan-updated",
              tabId,
              report: message.report,
            });
          }
          sendResponse({ ok: true });
          return;
        }
        case "adi:scan:get": {
          const tabId = message.tabId;
          const cached = scanCacheByTabId.get(tabId);
          if (cached) {
            sendResponse({ ok: true, report: cached });
            return;
          }
          try {
            const ready = await ensureContentScript(tabId);
            if (!ready) {
              const url = await getTabUrl(tabId);
              if (url && isRestrictedUrl(url))
                sendResponse({ ok: false, reason: "restricted" });
              else sendResponse({ ok: false, reason: "not-ready" });
              return;
            }
            const report = await chrome.tabs.sendMessage(tabId, {
              type: "adi:scan:request",
            });
            scanCacheByTabId.set(tabId, report);
            sendResponse({ ok: true, report });
          } catch {
            sendResponse({ ok: false, reason: "send-failed" });
          }
          return;
        }
        case "adi:network:get": {
          const tabId = message.tabId;
          const entries = networkLogByTabId.get(tabId) ?? [];
          const trace = traceByTabId.get(tabId) ?? null;
          const traces = trace
            ? trace.sessions.map((session) => ({
                session,
                entries: Array.from(
                  trace.entriesBySessionId.get(session.id)?.values() ?? [],
                ),
              }))
            : [];
          sendResponse({
            ok: true,
            entries,
            traces,
          });
          return;
        }
        case "adi:network:capture": {
          const tabId = message.tabId;
          await setNetworkCapture(tabId, message.enabled);
          sendResponse({ ok: true });
          return;
        }
        case "adi:network:clear": {
          const tabId = message.tabId;
          networkLogByTabId.delete(tabId);
          networkByTabId.delete(tabId);
          traceByTabId.delete(tabId);
          lastInspectFrameByTabId.delete(tabId);
          debuggerPreferenceByTabId.delete(tabId);
          void stopDebugger(tabId);
          sendResponse({ ok: true });
          return;
        }
        case "adi:tab:send": {
          try {
            const ready = await ensureContentScript(message.tabId);
            if (!ready) {
              const url = await getTabUrl(message.tabId);
              if (url && isRestrictedUrl(url))
                sendResponse({ ok: false, reason: "restricted" });
              else sendResponse({ ok: false, reason: "not-ready" });
              return;
            }
            const inspectFrameId = lastInspectFrameByTabId.get(message.tabId);
            const useFrameId =
              message.message.type === "adi:inspect:apply" ||
              message.message.type === "adi:inspect:reset"
                ? inspectFrameId
                : undefined;
            const response = await chrome.tabs.sendMessage(
              message.tabId,
              message.message,
              useFrameId != null ? { frameId: useFrameId } : undefined,
            );
            sendResponse({ ok: true, response });
          } catch {
            sendResponse({ ok: false, reason: "send-failed" });
          }
          return;
        }
        case "adi:figma:fetch": {
          try {
            const res = await fetch(
              `https://api.figma.com/v1/files/${encodeURIComponent(message.fileId)}`,
              {
                headers: {
                  "X-Figma-Token": message.token,
                },
              },
            );
            if (!res.ok) {
              sendResponse({ ok: false, status: res.status });
              return;
            }
            const json = (await res.json()) as unknown;
            sendResponse({ ok: true, json });
          } catch {
            sendResponse({ ok: false });
          }
          return;
        }
        case "adi:event:color-picked": {
          await saveLastColor(message.formats);
          await addColorToHistory(message.formats.hex);
          sendResponse({ ok: true });
          return;
        }
        case "adi:event:inspect-selected": {
          const tabId = sender.tab?.id;
          await saveLastInspect(message.result);
          if (tabId != null) {
            if (typeof sender.frameId === "number")
              lastInspectFrameByTabId.set(tabId, sender.frameId);
            const id =
              typeof crypto?.randomUUID === "function"
                ? crypto.randomUUID()
                : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
            const startedAt = Date.now();
            const session: TraceSessionInfo = {
              id,
              tabId,
              selector: message.result.selector || "unknown",
              startedAt,
              until: startedAt + 5000,
            };
            const store = getTraceStore(tabId);
            const nextSessions = [...store.sessions, session];
            const trimmed =
              nextSessions.length > 10
                ? nextSessions.slice(nextSessions.length - 10)
                : nextSessions;
            store.sessions = trimmed;
            store.entriesBySessionId.set(session.id, new Map());
            store.activeSession = session;
            void chrome.runtime.sendMessage({
              type: "adi:event:trace-start",
              tabId,
              session,
            });
            void startTraceCapture(tabId, session);
          }
          sendResponse({ ok: true });
          return;
        }
        case "adi:event:scan-updated": {
          sendResponse({ ok: true });
          return;
        }
        case "adi:content:ready": {
          sendResponse({ ok: true });
          return;
        }
        default: {
          sendResponse({ ok: false });
        }
      }
    })();

    return true;
  },
);

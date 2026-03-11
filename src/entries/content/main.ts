import type {
  ContentMessage,
  DesignSystemReport,
  ElementInspectResult,
} from "../../shared/messages";

type CountMap = Map<string, number>;

type Rgb = { r: number; g: number; b: number; a?: number };

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function parseCssRgb(input: string): Rgb | null {
  const s = input.trim().toLowerCase();
  const m =
    /^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)(?:\s*[/,]\s*([0-9.]+))?\s*\)$/.exec(
      s,
    );
  if (!m) return null;
  const r = Number(m[1]);
  const g = Number(m[2]);
  const b = Number(m[3]);
  const a = m[4] != null ? Number(m[4]) : undefined;
  if ([r, g, b, a].some((v) => (v != null ? Number.isNaN(v) : false)))
    return null;
  return { r: clampByte(r), g: clampByte(g), b: clampByte(b), a };
}

function rgbToHex({ r, g, b }: Rgb): string {
  const toHex = (n: number) => clampByte(n).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function rgbToCss({ r, g, b, a }: Rgb): string {
  if (a == null || a >= 1)
    return `rgb(${clampByte(r)} ${clampByte(g)} ${clampByte(b)})`;
  return `rgba(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)}, ${Math.max(0, Math.min(1, a))})`;
}

function rgbToHsl({ r, g, b }: Rgb): { h: number; s: number; l: number } {
  const rn = clampByte(r) / 255;
  const gn = clampByte(g) / 255;
  const bn = clampByte(b) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    switch (max) {
      case rn:
        h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
        break;
      case gn:
        h = ((bn - rn) / d + 2) * 60;
        break;
      case bn:
        h = ((rn - gn) / d + 4) * 60;
        break;
    }
  }
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}

function cssColorToHex(input: string): string | null {
  const rgb = parseCssRgb(input);
  if (!rgb) return null;
  if (rgb.a != null && rgb.a === 0) return null;
  return rgbToHex(rgb);
}

function formatAll(
  inputCssRgb: string,
): { hex: string; rgb: string; hsl: string } | null {
  const rgb = parseCssRgb(inputCssRgb);
  if (!rgb) return null;
  const hex = rgbToHex(rgb);
  const rgbStr = rgbToCss(rgb);
  const { h, s, l } = rgbToHsl(rgb);
  const hslStr = `hsl(${h} ${s}% ${l}%)`;
  return { hex, rgb: rgbStr, hsl: hslStr };
}

function addCount(map: CountMap, value: string) {
  const key = value.trim();
  if (!key || key === "none") return;
  map.set(key, (map.get(key) ?? 0) + 1);
}

function topFromMap(
  map: CountMap,
  limit: number,
): Array<{ value: string; count: number }> {
  return [...map.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

function getSpacingValues(style: CSSStyleDeclaration): string[] {
  const props = [
    style.marginTop,
    style.marginRight,
    style.marginBottom,
    style.marginLeft,
    style.paddingTop,
    style.paddingRight,
    style.paddingBottom,
    style.paddingLeft,
    style.gap,
    style.rowGap,
    style.columnGap,
  ];
  return props.filter((v) => v && v !== "0px" && v !== "0");
}

function scanElementIntoMaps(
  el: Element,
  maps: {
    colors: CountMap;
    fonts: CountMap;
    spacing: CountMap;
    radii: CountMap;
    shadows: CountMap;
  },
) {
  const style = getComputedStyle(el as HTMLElement);

  const colorProps = [
    style.color,
    style.backgroundColor,
    style.borderTopColor,
    style.borderRightColor,
    style.borderBottomColor,
    style.borderLeftColor,
    style.outlineColor,
  ];

  for (const prop of colorProps) {
    const hex = cssColorToHex(prop);
    if (hex) addCount(maps.colors, hex);
  }

  addCount(maps.fonts, style.fontFamily);
  for (const v of getSpacingValues(style)) addCount(maps.spacing, v);

  const radius = style.borderRadius;
  if (radius && radius !== "0px") addCount(maps.radii, radius);

  const shadow = style.boxShadow;
  if (shadow && shadow !== "none") addCount(maps.shadows, shadow);
}

const state = {
  scanningScheduled: false,
  scanQueue: [] as Element[],
  scanSeen: new WeakSet<Element>(),
  maps: {
    colors: new Map<string, number>(),
    fonts: new Map<string, number>(),
    spacing: new Map<string, number>(),
    radii: new Map<string, number>(),
    shadows: new Map<string, number>(),
  },
  redesignStyleEl: null as HTMLStyleElement | null,
  redesignMapping: null as Record<string, string> | null,
};

function buildReport(): DesignSystemReport {
  return {
    colors: topFromMap(state.maps.colors, 300),
    fonts: topFromMap(state.maps.fonts, 100),
    spacing: topFromMap(state.maps.spacing, 200),
    radii: topFromMap(state.maps.radii, 200),
    shadows: topFromMap(state.maps.shadows, 100),
  };
}

function sendReportUpdate() {
  const report = buildReport();
  void chrome.runtime.sendMessage({ type: "adi:scan:updated", report });
}

function flushScanQueue(deadline?: IdleDeadline) {
  state.scanningScheduled = false;
  const start = performance.now();

  while (state.scanQueue.length) {
    if (deadline && deadline.timeRemaining() < 8) break;
    if (!deadline && performance.now() - start > 12) break;

    const el = state.scanQueue.shift();
    if (!el) break;
    if (state.scanSeen.has(el)) continue;
    state.scanSeen.add(el);
    scanElementIntoMaps(el, state.maps);
    applyRedesignAttributesForElement(el);
  }

  if (state.scanQueue.length) {
    scheduleScan();
  } else {
    sendReportUpdate();
  }
}

function scheduleScan() {
  if (state.scanningScheduled) return;
  state.scanningScheduled = true;
  const ric = (
    window as unknown as {
      requestIdleCallback?: (
        cb: (d: IdleDeadline) => void,
        opts?: { timeout?: number },
      ) => number;
    }
  ).requestIdleCallback;
  if (typeof ric === "function")
    ric((d) => flushScanQueue(d), { timeout: 200 });
  else setTimeout(() => flushScanQueue(), 20);
}

function enqueueTree(root: Node) {
  if (root.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
    root.childNodes.forEach((n) => enqueueTree(n));
    return;
  }
  if (!(root instanceof Element)) return;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  let current: Element | null = walker.currentNode as Element;
  while (current) {
    state.scanQueue.push(current);
    current = walker.nextNode() as Element | null;
    if (state.scanQueue.length > 5000) break;
  }
  scheduleScan();
}

function setupScanner() {
  enqueueTree(document.documentElement);
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === "childList") {
        m.addedNodes.forEach((n) => enqueueTree(n));
      } else if (m.type === "attributes" && m.target instanceof Element) {
        state.scanQueue.push(m.target);
      }
    }
    scheduleScan();
  });
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["class", "style"],
  });
}

let zoomCleanup: (() => void) | null = null;
let inspectCleanup: (() => void) | null = null;
let inspectTarget: {
  el: HTMLElement;
  selector: string;
  prev: {
    fontSize: string;
    color: string;
    backgroundColor: string;
    fontFamily: string;
    borderRadius: string;
    boxShadow: string;
    margin: string;
    padding: string;
  };
} | null = null;

async function startZoomPicker() {
  if (zoomCleanup) return;

  const captureRes = (await chrome.runtime.sendMessage({
    type: "adi:capture-visible-tab",
  })) as { ok: true; dataUrl: string } | { ok: false };

  if (!captureRes.ok) return;
  const img = new Image();
  img.src = captureRes.dataUrl;
  await img.decode();

  const overlay = document.createElement("div");
  overlay.style.position = "fixed";
  overlay.style.left = "16px";
  overlay.style.top = "16px";
  overlay.style.zIndex = "2147483647";
  overlay.style.pointerEvents = "none";
  overlay.style.background = "rgba(20,20,25,0.75)";
  overlay.style.border = "1px solid rgba(255,255,255,0.16)";
  overlay.style.borderRadius = "12px";
  overlay.style.backdropFilter = "blur(10px)";
  overlay.style.padding = "10px";
  overlay.style.boxShadow = "0 12px 30px rgba(0,0,0,0.35)";

  const canvas = document.createElement("canvas");
  canvas.width = 140;
  canvas.height = 140;
  canvas.style.display = "block";
  canvas.style.borderRadius = "10px";
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;

  const label = document.createElement("div");
  label.style.marginTop = "8px";
  label.style.font = "12px ui-sans-serif, system-ui";
  label.style.color = "rgba(255,255,255,0.9)";
  label.textContent = "Move cursor to zoom. Click to pick.";

  overlay.appendChild(canvas);
  overlay.appendChild(label);
  document.documentElement.appendChild(overlay);

  const dpr = window.devicePixelRatio || 1;
  const zoom = 10;
  const sampleSize = 14;

  const onMove = (ev: MouseEvent) => {
    const sx = Math.max(
      0,
      Math.min(img.width - 1, Math.round(ev.clientX * dpr)),
    );
    const sy = Math.max(
      0,
      Math.min(img.height - 1, Math.round(ev.clientY * dpr)),
    );
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(
      img,
      sx - sampleSize / 2,
      sy - sampleSize / 2,
      sampleSize,
      sampleSize,
      0,
      0,
      canvas.width,
      canvas.height,
    );

    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = 1;
    ctx.strokeRect(
      canvas.width / 2 - zoom / 2,
      canvas.height / 2 - zoom / 2,
      zoom,
      zoom,
    );

    const data = ctx.getImageData(
      canvas.width / 2,
      canvas.height / 2,
      1,
      1,
    ).data;
    const hex = rgbToHex({ r: data[0], g: data[1], b: data[2] });
    label.textContent = `${hex} — click to pick`;
  };

  const onClick = () => {
    const data = ctx.getImageData(
      canvas.width / 2,
      canvas.height / 2,
      1,
      1,
    ).data;
    const formats = formatAll(`rgb(${data[0]} ${data[1]} ${data[2]})`);
    if (formats)
      void chrome.runtime.sendMessage({
        type: "adi:event:color-picked",
        formats,
      });
    const hex =
      formats?.hex ?? rgbToHex({ r: data[0], g: data[1], b: data[2] });
    label.textContent = `${hex} saved — press Esc to close`;
    window.removeEventListener("mousemove", onMove, true);
    window.removeEventListener("click", onClick, true);
    const onKey = (kev: KeyboardEvent) => {
      if (kev.key === "Escape") stopZoomPicker();
    };
    window.addEventListener("keydown", onKey, true);
    const prevCleanup = zoomCleanup;
    zoomCleanup = () => {
      prevCleanup?.();
      window.removeEventListener("keydown", onKey, true);
    };
  };

  window.addEventListener("mousemove", onMove, true);
  window.addEventListener("click", onClick, true);

  zoomCleanup = () => {
    window.removeEventListener("mousemove", onMove, true);
    window.removeEventListener("click", onClick, true);
    overlay.remove();
  };
}

function stopZoomPicker() {
  zoomCleanup?.();
  zoomCleanup = null;
}

function buildCssSelector(el: Element): string {
  const escapeCss = (value: string) => {
    const cssObj = (
      globalThis as unknown as { CSS?: { escape?: (s: string) => string } }
    ).CSS;
    const esc = cssObj?.escape;
    return typeof esc === "function"
      ? esc(value)
      : value.replace(/[^a-zA-Z0-9_-]/g, "\\$&");
  };

  const node = el as HTMLElement;
  const id = node.id?.trim();
  if (id) {
    const selector = `#${escapeCss(id)}`;
    try {
      if (document.querySelectorAll(selector).length === 1) return selector;
    } catch {
      return selector;
    }
  }

  const parts: string[] = [];
  let current: Element | null = el;
  while (current && current.nodeType === Node.ELEMENT_NODE) {
    const htmlEl = current as HTMLElement;
    const tag = current.tagName.toLowerCase();
    const currentId = htmlEl.id?.trim();
    if (currentId) {
      parts.unshift(`${tag}#${escapeCss(currentId)}`);
      break;
    }
    const parentEl: HTMLElement | null = (current as Element).parentElement;
    if (!parentEl) {
      parts.unshift(tag);
      break;
    }
    const siblings = Array.from(parentEl.children) as Element[];
    const sameTag = siblings.filter((c) => c.tagName.toLowerCase() === tag);
    const index = sameTag.indexOf(current) + 1;
    parts.unshift(sameTag.length > 1 ? `${tag}:nth-of-type(${index})` : tag);
    current = parentEl;
    if (parts.length >= 6) break;
  }
  return parts.join(" > ");
}

function buildInspectResult(el: Element): ElementInspectResult {
  const rect = (el as HTMLElement).getBoundingClientRect();
  const style = getComputedStyle(el as HTMLElement);
  return {
    width: Math.round(rect.width),
    height: Math.round(rect.height),
    selector: buildCssSelector(el),
    margin: `${style.marginTop} ${style.marginRight} ${style.marginBottom} ${style.marginLeft}`,
    padding: `${style.paddingTop} ${style.paddingRight} ${style.paddingBottom} ${style.paddingLeft}`,
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    textColor: cssColorToHex(style.color) ?? style.color,
    backgroundColor:
      cssColorToHex(style.backgroundColor) ?? style.backgroundColor,
    borderRadius: style.borderRadius,
    boxShadow: style.boxShadow,
  };
}

function startInspector() {
  if (inspectCleanup) return;
  const highlight = document.createElement("div");
  highlight.style.position = "fixed";
  highlight.style.zIndex = "2147483646";
  highlight.style.pointerEvents = "none";
  highlight.style.border = "2px solid rgba(59,130,246,0.9)";
  highlight.style.background = "rgba(59,130,246,0.12)";
  highlight.style.borderRadius = "6px";

  const panel = document.createElement("div");
  panel.style.position = "fixed";
  panel.style.zIndex = "2147483647";
  panel.style.right = "16px";
  panel.style.top = "16px";
  panel.style.width = "320px";
  panel.style.pointerEvents = "none";
  panel.style.background = "rgba(20,20,25,0.78)";
  panel.style.border = "1px solid rgba(255,255,255,0.16)";
  panel.style.borderRadius = "12px";
  panel.style.backdropFilter = "blur(10px)";
  panel.style.padding = "10px 12px";
  panel.style.boxShadow = "0 12px 30px rgba(0,0,0,0.35)";
  panel.style.font = "12px ui-sans-serif, system-ui";
  panel.style.color = "rgba(255,255,255,0.92)";
  panel.textContent = "Hover an element, click to inspect.";

  document.documentElement.appendChild(highlight);
  document.documentElement.appendChild(panel);

  let lastEl: Element | null = null;

  const onMove = (ev: MouseEvent) => {
    const el = document.elementFromPoint(ev.clientX, ev.clientY);
    if (!el || el === highlight || el === panel) return;
    lastEl = el;
    const rect = (el as HTMLElement).getBoundingClientRect();
    highlight.style.left = `${rect.left}px`;
    highlight.style.top = `${rect.top}px`;
    highlight.style.width = `${rect.width}px`;
    highlight.style.height = `${rect.height}px`;
    const result = buildInspectResult(el);
    panel.textContent = `${result.width}×${result.height} • ${result.fontFamily.split(",")[0]} ${result.fontSize} • ${result.textColor}`;
  };

  const onClick = (ev: MouseEvent) => {
    const el = lastEl;
    if (!el) return;
    ev.preventDefault();
    ev.stopPropagation();
    const htmlEl = el as HTMLElement;
    const result = buildInspectResult(el);
    inspectTarget = {
      el: htmlEl,
      selector: result.selector,
      prev: {
        fontSize: htmlEl.style.fontSize,
        color: htmlEl.style.color,
        backgroundColor: htmlEl.style.backgroundColor,
        fontFamily: htmlEl.style.fontFamily,
        borderRadius: htmlEl.style.borderRadius,
        boxShadow: htmlEl.style.boxShadow,
        margin: htmlEl.style.margin,
        padding: htmlEl.style.padding,
      },
    };
    void chrome.runtime.sendMessage({
      type: "adi:event:inspect-selected",
      result,
    });
    window.removeEventListener("mousemove", onMove, true);
    window.removeEventListener("click", onClick, true);
    panel.style.whiteSpace = "pre-wrap";
    panel.textContent =
      `Size: ${result.width}×${result.height}\n` +
      `Margin: ${result.margin}\n` +
      `Padding: ${result.padding}\n` +
      `Font: ${result.fontFamily}\n` +
      `Font Size: ${result.fontSize}\n` +
      `Text: ${result.textColor}\n` +
      `Background: ${result.backgroundColor}\n` +
      `Radius: ${result.borderRadius}\n` +
      `Shadow: ${result.boxShadow}\n\n` +
      `Press Esc to close`;
    const onKey = (kev: KeyboardEvent) => {
      if (kev.key === "Escape") stopInspector();
    };
    window.addEventListener("keydown", onKey, true);
    const prevCleanup = inspectCleanup;
    inspectCleanup = () => {
      window.removeEventListener("keydown", onKey, true);
      prevCleanup?.();
    };
  };

  window.addEventListener("mousemove", onMove, true);
  window.addEventListener("click", onClick, true);

  inspectCleanup = () => {
    window.removeEventListener("mousemove", onMove, true);
    window.removeEventListener("click", onClick, true);
    highlight.remove();
    panel.remove();
  };
}

function stopInspector() {
  inspectCleanup?.();
  inspectCleanup = null;
}

function getInspectTarget(): {
  el: HTMLElement;
  prev: {
    fontSize: string;
    color: string;
    backgroundColor: string;
    fontFamily: string;
    borderRadius: string;
    boxShadow: string;
    margin: string;
    padding: string;
  };
} | null {
  if (inspectTarget?.el && inspectTarget.el.isConnected) return inspectTarget;
  const selector = inspectTarget?.selector;
  if (!selector) return null;
  const el = document.querySelector(selector);
  if (!(el instanceof HTMLElement)) return null;
  inspectTarget = {
    el,
    selector,
    prev: {
      fontSize: el.style.fontSize,
      color: el.style.color,
      backgroundColor: el.style.backgroundColor,
      fontFamily: el.style.fontFamily,
      borderRadius: el.style.borderRadius,
      boxShadow: el.style.boxShadow,
      margin: el.style.margin,
      padding: el.style.padding,
    },
  };
  return inspectTarget;
}

function applyInspectPatch(patch: {
  fontSize?: string;
  textColor?: string;
  backgroundColor?: string;
  fontFamily?: string;
  borderRadius?: string;
  boxShadow?: string;
  margin?: string;
  padding?: string;
}): { ok: true } | { ok: false; reason: string } {
  const target = getInspectTarget();
  if (!target?.el) return { ok: false, reason: "no-target" };
  const el = target.el;
  if (patch.fontSize != null)
    el.style.setProperty("font-size", patch.fontSize, "important");
  if (patch.textColor != null)
    el.style.setProperty("color", patch.textColor, "important");
  if (patch.backgroundColor != null)
    el.style.setProperty(
      "background-color",
      patch.backgroundColor,
      "important",
    );
  if (patch.fontFamily != null)
    el.style.setProperty("font-family", patch.fontFamily, "important");
  if (patch.borderRadius != null)
    el.style.setProperty("border-radius", patch.borderRadius, "important");
  if (patch.boxShadow != null)
    el.style.setProperty("box-shadow", patch.boxShadow, "important");
  if (patch.margin != null)
    el.style.setProperty("margin", patch.margin, "important");
  if (patch.padding != null)
    el.style.setProperty("padding", patch.padding, "important");
  return { ok: true };
}

function resetInspectPatch(): { ok: true } | { ok: false; reason: string } {
  const target = getInspectTarget();
  if (!target?.el) return { ok: false, reason: "no-target" };
  const el = target.el;
  const prev = target.prev;
  if (prev.fontSize) el.style.setProperty("font-size", prev.fontSize);
  else el.style.removeProperty("font-size");
  if (prev.color) el.style.setProperty("color", prev.color);
  else el.style.removeProperty("color");
  if (prev.backgroundColor)
    el.style.setProperty("background-color", prev.backgroundColor);
  else el.style.removeProperty("background-color");
  if (prev.fontFamily) el.style.setProperty("font-family", prev.fontFamily);
  else el.style.removeProperty("font-family");
  if (prev.borderRadius)
    el.style.setProperty("border-radius", prev.borderRadius);
  else el.style.removeProperty("border-radius");
  if (prev.boxShadow) el.style.setProperty("box-shadow", prev.boxShadow);
  else el.style.removeProperty("box-shadow");
  if (prev.margin) el.style.setProperty("margin", prev.margin);
  else el.style.removeProperty("margin");
  if (prev.padding) el.style.setProperty("padding", prev.padding);
  else el.style.removeProperty("padding");
  return { ok: true };
}

function ensureRedesignStyleEl() {
  if (state.redesignStyleEl) return state.redesignStyleEl;
  const el = document.createElement("style");
  el.setAttribute("data-adi", "redesign");
  document.documentElement.appendChild(el);
  state.redesignStyleEl = el;
  return el;
}

function applyRedesignMapping(mapping: Record<string, string>) {
  state.redesignMapping = {};
  for (const [from, to] of Object.entries(mapping)) {
    if (typeof from === "string" && typeof to === "string") {
      state.redesignMapping[from.toUpperCase()] = to.toUpperCase();
    }
  }

  const entries = Object.entries(state.redesignMapping);
  const varLines = entries.map(([, to], i) => `  --adi-map-${i}: ${to};`);
  const rules: string[] = [];
  entries.forEach(([from], i) => {
    rules.push(
      `[data-adi-color="${from}"]{color:var(--adi-map-${i})!important;}`,
    );
    rules.push(
      `[data-adi-bg="${from}"]{background-color:var(--adi-map-${i})!important;}`,
    );
    rules.push(
      `[data-adi-border="${from}"]{border-color:var(--adi-map-${i})!important;}`,
    );
  });

  ensureRedesignStyleEl().textContent = `:root{\n${varLines.join("\n")}\n}\n${rules.join("\n")}`;
  enqueueTree(document.documentElement);
}

function clearRedesignMapping() {
  state.redesignMapping = null;
  state.redesignStyleEl?.remove();
  state.redesignStyleEl = null;
}

function applyRedesignAttributesForElement(el: Element) {
  if (!state.redesignMapping) return;
  const style = getComputedStyle(el as HTMLElement);
  const textHex = cssColorToHex(style.color);
  if (textHex && state.redesignMapping[textHex])
    (el as HTMLElement).dataset.adiColor = textHex;

  const bgHex = cssColorToHex(style.backgroundColor);
  if (bgHex && state.redesignMapping[bgHex])
    (el as HTMLElement).dataset.adiBg = bgHex;

  const borderHex = cssColorToHex(style.borderTopColor);
  if (borderHex && state.redesignMapping[borderHex])
    (el as HTMLElement).dataset.adiBorder = borderHex;
}

chrome.runtime.onMessage.addListener(
  (message: ContentMessage, _sender, sendResponse) => {
    void (async () => {
      switch (message.type) {
        case "adi:ping":
          sendResponse({ ok: true });
          return;
        case "adi:zoom:start":
          await startZoomPicker();
          sendResponse({ ok: true });
          return;
        case "adi:zoom:stop":
          stopZoomPicker();
          sendResponse({ ok: true });
          return;
        case "adi:inspect:start":
          startInspector();
          sendResponse({ ok: true });
          return;
        case "adi:inspect:stop":
          stopInspector();
          sendResponse({ ok: true });
          return;
        case "adi:inspect:apply":
          sendResponse(applyInspectPatch(message.patch));
          return;
        case "adi:inspect:reset":
          sendResponse(resetInspectPatch());
          return;
        case "adi:redesign:apply":
          applyRedesignMapping(message.mapping);
          sendResponse({ ok: true });
          return;
        case "adi:redesign:clear":
          clearRedesignMapping();
          sendResponse({ ok: true });
          return;
        case "adi:scan:request":
          sendResponse(buildReport());
          return;
        default:
          sendResponse({ ok: false });
      }
    })();

    return true;
  },
);

setupScanner();

void chrome.runtime.sendMessage({ type: "adi:content:ready" });

type FigmaColor = { r: number; g: number; b: number; a?: number };

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

type AnyRecord = Record<string, unknown>;

function asRecord(v: unknown): AnyRecord | null {
  if (v && typeof v === "object" && !Array.isArray(v)) return v as AnyRecord;
  return null;
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function figmaColorToHex(c: FigmaColor): string {
  const r = clampByte(c.r * 255);
  const g = clampByte(c.g * 255);
  const b = clampByte(c.b * 255);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`.toUpperCase();
}

function slug(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function findFirstNodeWithStyle(
  node: unknown,
  predicate: (n: AnyRecord) => boolean,
): AnyRecord | null {
  const rec = asRecord(node);
  if (!rec) return null;
  if (predicate(rec)) return rec;
  const children = asArray(rec.children);
  for (const c of children) {
    const found = findFirstNodeWithStyle(c, predicate);
    if (found) return found;
  }
  return null;
}

export function figmaFileToCssClasses(fileJson: unknown): string {
  const file = asRecord(fileJson);
  if (!file) return "";
  const components = asRecord(file.components);
  const document = asRecord(file.document);
  if (!components || !document) return "";

  const componentNodesById = new Map<string, AnyRecord>();

  const indexNodes = (node: unknown) => {
    const rec = asRecord(node);
    if (!rec) return;
    if (typeof rec.id === "string") componentNodesById.set(rec.id, rec);
    const children = asArray(rec.children);
    for (const c of children) indexNodes(c);
  };
  indexNodes(document);

  const lines: string[] = [];

  for (const compUnknown of Object.values(components)) {
    const comp = asRecord(compUnknown);
    if (!comp) continue;
    const nodeId = typeof comp.node_id === "string" ? comp.node_id : null;
    if (!nodeId) continue;
    const node = componentNodesById.get(nodeId);
    if (!node) continue;
    const name =
      typeof comp.name === "string"
        ? comp.name
        : typeof comp.key === "string"
          ? comp.key
          : "component";
    const className = `figma-${slug(name)}`;

    const textNode = findFirstNodeWithStyle(
      node,
      (n) => n.type === "TEXT" && !!n.style,
    );
    const rectNode = findFirstNodeWithStyle(
      node,
      (n) =>
        (n.type === "RECTANGLE" || n.type === "FRAME") &&
        (n.fills != null || n.cornerRadius != null),
    );

    const props: string[] = [];

    if (rectNode) {
      const fills = asArray(rectNode.fills)
        .map(asRecord)
        .filter(Boolean) as AnyRecord[];
      const fill0 = fills[0];
      if (fill0?.type === "SOLID") {
        const color = asRecord(fill0.color) as unknown as FigmaColor | null;
        if (
          color &&
          typeof color.r === "number" &&
          typeof color.g === "number" &&
          typeof color.b === "number"
        ) {
          props.push(`  background-color: ${figmaColorToHex(color)};`);
        }
      }

      if (typeof rectNode.cornerRadius === "number")
        props.push(`  border-radius: ${Math.round(rectNode.cornerRadius)}px;`);

      const effects = asArray(rectNode.effects)
        .map(asRecord)
        .filter(Boolean) as AnyRecord[];
      const dropShadow = effects.find(
        (e) => e.type === "DROP_SHADOW" && e.visible !== false,
      );
      if (dropShadow) {
        const color = asRecord(
          dropShadow.color,
        ) as unknown as FigmaColor | null;
        const offset = asRecord(dropShadow.offset);
        if (
          color &&
          typeof color.r === "number" &&
          typeof color.g === "number" &&
          typeof color.b === "number" &&
          offset &&
          typeof offset.x === "number" &&
          typeof offset.y === "number"
        ) {
          const c = figmaColorToHex(color);
          const x = Math.round(offset.x);
          const y = Math.round(offset.y);
          const blur =
            typeof dropShadow.radius === "number"
              ? Math.round(dropShadow.radius)
              : 0;
          props.push(`  box-shadow: ${x}px ${y}px ${blur}px ${c};`);
        }
      }
    }

    if (textNode) {
      const s = asRecord(textNode.style);
      if (s) {
        if (typeof s.fontFamily === "string")
          props.push(`  font-family: ${JSON.stringify(s.fontFamily)};`);
        if (typeof s.fontSize === "number")
          props.push(`  font-size: ${Math.round(s.fontSize)}px;`);
        if (typeof s.fontWeight === "number")
          props.push(`  font-weight: ${s.fontWeight};`);
        if (typeof s.letterSpacing === "number")
          props.push(`  letter-spacing: ${Math.round(s.letterSpacing)}px;`);
        if (typeof s.lineHeightPx === "number")
          props.push(`  line-height: ${Math.round(s.lineHeightPx)}px;`);
      }

      const fills = asArray(textNode.fills)
        .map(asRecord)
        .filter(Boolean) as AnyRecord[];
      const fill = fills.find((f) => f.type === "SOLID" && f.visible !== false);
      if (fill) {
        const color = asRecord(fill.color) as unknown as FigmaColor | null;
        if (
          color &&
          typeof color.r === "number" &&
          typeof color.g === "number" &&
          typeof color.b === "number"
        ) {
          props.push(`  color: ${figmaColorToHex(color)};`);
        }
      }
    }

    lines.push(`.${className} {\n${props.join("\n")}\n}`);
  }

  return lines.join("\n\n");
}

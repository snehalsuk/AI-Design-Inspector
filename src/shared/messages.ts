export type ColorFormat = {
  hex: string;
  rgb: string;
  hsl: string;
};

export type ElementInspectResult = {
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
};

export type DesignSystemReport = {
  colors: Array<{ value: string; count: number }>;
  fonts: Array<{ value: string; count: number }>;
  spacing: Array<{ value: string; count: number }>;
  radii: Array<{ value: string; count: number }>;
  shadows: Array<{ value: string; count: number }>;
};

export type NetworkEntry = {
  id: string;
  tabId: number;
  url: string;
  method: string;
  type: string;
  statusCode?: number;
  statusText?: string;
  startTime: number;
  endTime?: number;
  durationMs?: number;
  error?: string;
  requestHeaders?: Array<{ name: string; value?: string }>;
  responseHeaders?: Array<{ name: string; value?: string }>;
  requestBody?: string;
  responseBody?: string;
  responseBodyEncoding?: "base64" | "utf8";
  responseSize?: number;
  initiatorType?: string;
  initiatorUrl?: string;
  mimeType?: string;
  protocol?: string;
  fromCache?: boolean;
};

export type TraceSessionInfo = {
  id: string;
  tabId: number;
  selector: string;
  startedAt: number;
  until: number;
};

export type ContentMessage =
  | { type: "adi:ping" }
  | { type: "adi:zoom:start" }
  | { type: "adi:zoom:stop" }
  | { type: "adi:inspect:start" }
  | { type: "adi:inspect:stop" }
  | {
      type: "adi:inspect:apply";
      patch: {
        fontSize?: string;
        textColor?: string;
        backgroundColor?: string;
        fontFamily?: string;
        borderRadius?: string;
        boxShadow?: string;
        margin?: string;
        padding?: string;
      };
    }
  | { type: "adi:inspect:reset" }
  | { type: "adi:redesign:apply"; mapping: Record<string, string> }
  | { type: "adi:redesign:clear" }
  | { type: "adi:scan:request" };

export type RuntimeMessage =
  | { type: "adi:capture-visible-tab" }
  | { type: "adi:scan:updated"; report: DesignSystemReport }
  | { type: "adi:scan:get"; tabId: number }
  | { type: "adi:network:get"; tabId: number }
  | { type: "adi:network:capture"; tabId: number; enabled: boolean }
  | { type: "adi:network:clear"; tabId: number }
  | { type: "adi:tab:send"; tabId: number; message: ContentMessage }
  | { type: "adi:figma:fetch"; fileId: string; token: string }
  | { type: "adi:event:color-picked"; formats: ColorFormat }
  | { type: "adi:event:inspect-selected"; result: ElementInspectResult }
  | { type: "adi:event:network-entry"; tabId: number; entry: NetworkEntry }
  | { type: "adi:event:trace-start"; tabId: number; session: TraceSessionInfo }
  | {
      type: "adi:event:trace-entry";
      tabId: number;
      traceId: string;
      entry: NetworkEntry;
    }
  | { type: "adi:event:trace-clear"; tabId: number; traceId: string }
  | {
      type: "adi:event:scan-updated";
      tabId: number;
      report: DesignSystemReport;
    }
  | { type: "adi:content:ready" };

export async function getActiveTabId(): Promise<number | null> {
  const chromeObj = (
    globalThis as unknown as { chrome?: { tabs?: { query?: unknown } } }
  ).chrome;
  const tabsApi = chromeObj?.tabs as { query?: unknown } | undefined;
  if (!tabsApi || typeof tabsApi.query !== "function") return null;

  const queryInfo: chrome.tabs.QueryInfo = {
    active: true,
    lastFocusedWindow: true,
  };

  const queryFn = tabsApi.query as unknown as (
    q: chrome.tabs.QueryInfo,
    cb?: (tabs: chrome.tabs.Tab[]) => void,
  ) => unknown;

  try {
    const maybePromise = queryFn(queryInfo);
    if (
      maybePromise &&
      typeof (maybePromise as { then?: unknown }).then === "function"
    ) {
      const tabs = (await (maybePromise as Promise<chrome.tabs.Tab[]>)) ?? [];
      const tabId = tabs[0]?.id;
      return typeof tabId === "number" ? tabId : null;
    }
  } catch {
    void 0;
  }

  return await new Promise<number | null>((resolve) => {
    try {
      queryFn(queryInfo, (tabs) => {
        const tabId = tabs?.[0]?.id;
        resolve(typeof tabId === "number" ? tabId : null);
      });
    } catch {
      resolve(null);
    }
  });
}

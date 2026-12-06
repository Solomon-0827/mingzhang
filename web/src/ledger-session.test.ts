// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLedgerSession, type LedgerSessionDeps } from "./ledger-session";
import { canOpenCachedLedgerBeforeAuthentication } from "./startup-policy";
import type { QueueAction } from "./sync-queue";
import { api, type State } from "./types";

const snapshot: State = {
  accounts: [], entries: [], account_groups: [], demo: false, assets: 0, liabilities: 0,
  net_assets: 0, receivable: 0, payable: 0, imports: [], backup_date: null, server_time: "",
};
const refreshed = { snapshot, reconciled: true };
const target = {
  id: "change", createdAt: 1, type: "entry.delete", path: "/entries/entry/delete", method: "POST", body: { version: 1 },
} as const;
const action: QueueAction = { kind: "retry", target };

function setup({ desktop = false, cached = false } = {}) {
  const view: ReturnType<LedgerSessionDeps["queue"]["view"]> = {
    items: [target], count: 1, blocked: null, snapshot: cached ? snapshot : null,
    state: cached ? snapshot : null, fallback: false, memoryCount: 0, statusUnsaved: false,
    storageError: false, headSending: false,
  };
  const queue = {
    view: vi.fn(() => view),
    load: vi.fn(async () => {}),
    refresh: vi.fn<LedgerSessionDeps["queue"]["refresh"]>().mockResolvedValue(refreshed),
    flush: vi.fn<LedgerSessionDeps["queue"]["flush"]>().mockResolvedValue("idle"),
    blocked: vi.fn<LedgerSessionDeps["queue"]["blocked"]>().mockReturnValue(null),
    hasReadyHead: vi.fn(() => false),
    enqueue: vi.fn(async () => {}),
    enqueueMany: vi.fn(async () => {}),
    retryStorage: vi.fn(async () => {}),
    subscribe: vi.fn(() => () => {}),
  };
  const report = { error: vi.fn(), notice: vi.fn(), clearConnectionError: vi.fn() };
  const onSignedOut = vi.fn();
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => Response.json({ ok: true }));
  vi.stubGlobal("fetch", fetch);
  const session = createLedgerSession({
    queue, report, onSignedOut,
    timers: {
      setTimeout: (callback, delay) => Number(setTimeout(callback, delay)),
      clearTimeout: timer => clearTimeout(timer),
    },
    isOnline: () => true,
    now: Date.now,
    canOpenLocalFirst: () => canOpenCachedLedgerBeforeAuthentication(desktop, Boolean(queue.view().state)),
  });
  disposals.push(session.dispose);
  return { session, queue, report, onSignedOut, fetch };
}

const disposals: (() => void)[] = [];
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  for (const dispose of disposals.splice(0)) dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(accept => { resolve = accept; });
  return { promise, resolve };
}

function unauthorizedResponse(detail = "密码不正确") {
  return Response.json({ detail }, { status: 401 });
}

async function expectNextFlush(queue: ReturnType<typeof setup>["queue"], delay: number) {
  const count = queue.flush.mock.calls.length;
  await vi.advanceTimersByTimeAsync(delay - 1);
  expect(queue.flush).toHaveBeenCalledTimes(count);
  await vi.advanceTimersByTimeAsync(1);
  expect(queue.flush).toHaveBeenCalledTimes(count + 1);
}

describe("ledger session startup", () => {
  it.each([true, false])("finishes the startup check when sign-in refresh finishes first: %s", async signInFirst => {
    const { session, queue } = setup();
    const initial = deferred<typeof refreshed>();
    const signedIn = deferred<typeof refreshed>();
    queue.refresh.mockReturnValueOnce(initial.promise).mockReturnValueOnce(signedIn.promise);
    const startup = session.start();
    await vi.advanceTimersByTimeAsync(0);
    const login = session.signIn("password");
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.refresh).toHaveBeenCalledTimes(2);

    if (signInFirst) {
      signedIn.resolve(refreshed);
      await login;
      expect(session.status()).toMatchObject({ logged: true, checked: true });
      initial.resolve(refreshed);
    } else {
      initial.resolve(refreshed);
      await startup;
      expect(session.status()).toMatchObject({ logged: false, checked: true });
      signedIn.resolve(refreshed);
    }
    await Promise.all([startup, login]);
    expect(session.status()).toMatchObject({ logged: true, checked: true });
  });

  it("opens a cached desktop ledger before checking auth and closes silently on 401", async () => {
    const { session, queue, fetch, report, onSignedOut } = setup({ desktop: true, cached: true });
    const response = deferred<Response>();
    fetch.mockReturnValueOnce(response.promise);
    queue.refresh.mockImplementationOnce(() => api("/sync-state", {}));
    const startup = session.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(session.status()).toMatchObject({ logged: true, checked: true, queueView: { state: snapshot } });
    expect(fetch).toHaveBeenCalledTimes(1);
    response.resolve(unauthorizedResponse());
    await startup;
    expect(session.status()).toMatchObject({ logged: false, checked: true });
    expect(report.error.mock.calls).toEqual([[""]]);
    expect(onSignedOut).toHaveBeenCalledOnce();
  });

  it("keeps a cached desktop ledger open when startup refresh cannot connect", async () => {
    const { session, queue, fetch, report } = setup({ desktop: true, cached: true });
    fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    queue.refresh.mockImplementationOnce(() => api("/sync-state", {}));
    await session.start();
    expect(session.status()).toMatchObject({ logged: true, checked: true });
    expect(report.error).toHaveBeenLastCalledWith("当前使用本机账本，恢复联网后会自动同步。");
  });

  it("shows connection failures on the web login screen", async () => {
    const { session, queue, fetch, report } = setup();
    fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    queue.refresh.mockImplementationOnce(() => api("/sync-state", {}));
    await session.start();
    expect(session.status()).toMatchObject({ logged: false, checked: true });
    expect(report.error).toHaveBeenLastCalledWith("无法连接账本服务，请检查网络后重试。");
  });

  it("shows the web login screen without an error on 401", async () => {
    const { session, queue, fetch, report, onSignedOut } = setup();
    fetch.mockResolvedValueOnce(unauthorizedResponse());
    queue.refresh.mockImplementationOnce(() => api("/sync-state", {}));
    await session.start();
    expect(session.status()).toMatchObject({ logged: false, checked: true });
    expect(report.error).not.toHaveBeenCalled();
    expect(onSignedOut).not.toHaveBeenCalled();
    expect(queue.flush).not.toHaveBeenCalled();
  });
});

describe("ledger session authentication", () => {
  it("completes logout when the server session has already expired", async () => {
    const { session, fetch, report, onSignedOut } = setup();
    await session.start();
    fetch.mockResolvedValueOnce(unauthorizedResponse());
    await expect(session.signOut()).resolves.toBe(true);
    expect(session.status().logged).toBe(false);
    expect(report.error.mock.calls).toEqual([["请重新登录"]]);
    expect(onSignedOut).toHaveBeenCalledOnce();
  });

  it("ignores a 401 from a background request started during login", async () => {
    const { session, queue, fetch, report, onSignedOut } = setup();
    await session.start();
    await session.signOut();
    const loginResponse = deferred<Response>();
    const backgroundResponse = deferred<Response>();
    fetch.mockReturnValueOnce(loginResponse.promise).mockReturnValueOnce(backgroundResponse.promise);
    queue.refresh.mockImplementationOnce(() => api("/sync-state", {}));
    const login = session.signIn("password");
    session.setOnline(true);
    expect(fetch).toHaveBeenLastCalledWith("/api/sync-state", expect.anything());
    loginResponse.resolve(Response.json({ ok: true }));
    await expect(login).resolves.toEqual(refreshed);

    backgroundResponse.resolve(unauthorizedResponse());
    await vi.advanceTimersByTimeAsync(0);
    expect(session.status()).toMatchObject({ logged: true, checked: true });
    expect(onSignedOut).toHaveBeenCalledOnce();
    expect(report.error.mock.calls).toEqual([[""]]);
  });

  it("ignores late refresh results and skips recovery callbacks after logout", async () => {
    const { session, queue, fetch, report } = setup();
    await session.start();
    const late = deferred<typeof refreshed>();
    queue.refresh.mockReturnValue(late.promise);
    const onSnapshot = vi.fn();
    const refresh = session.refresh();
    const recovery = session.withFreshSnapshot(onSnapshot);
    const clears = report.clearConnectionError.mock.calls.length;
    expect(await session.signOut()).toBe(true);
    expect(fetch).toHaveBeenLastCalledWith("/api/logout", expect.objectContaining({ method: "POST" }));
    late.resolve(refreshed);
    await expect(refresh).resolves.toBeUndefined();
    await recovery;
    expect(session.status().logged).toBe(false);
    expect(onSnapshot).not.toHaveBeenCalled();
    expect(report.clearConnectionError).toHaveBeenCalledTimes(clears);
  });

  it.each(["/imports/upload", "/imports/1/preview", "/imports/1/commit", "/imports/1/rollback", "/password"])(
    "signs out once for an unauthorized %s request",
    async path => {
      const { session, fetch, report, onSignedOut, queue } = setup();
      await session.start();
      fetch.mockImplementation(async () => unauthorizedResponse());
      await expect(api(path, {})).rejects.toThrow("请重新登录");
      expect(session.status().logged).toBe(false);
      expect(onSignedOut).toHaveBeenCalledOnce();
      expect(report.error.mock.calls).toEqual([["请重新登录"]]);
      expect(session.status().queueView.items).toEqual(queue.view().items);
      await expect(api(path, {})).rejects.toThrow("请重新登录");
      expect(onSignedOut).toHaveBeenCalledOnce();
      expect(report.error).toHaveBeenCalledOnce();
    },
  );

  it("passes through the server login detail without invoking the handler", async () => {
    const { session, fetch, report, onSignedOut } = setup();
    await session.start();
    fetch.mockImplementation(async () => unauthorizedResponse());
    await expect(api("/login", { password: "wrong" })).rejects.toThrow("密码不正确");
    expect(session.status().logged).toBe(true);
    expect(onSignedOut).not.toHaveBeenCalled();
    session.passwordChanged();
    expect(report.notice).toHaveBeenCalledWith("密码已修改，请使用新密码登录。");
    await session.signIn("wrong");
    expect(report.error).toHaveBeenLastCalledWith("密码不正确");
  });

  it("ignores an expired API response from before a new sign-in", async () => {
    const { session, fetch, onSignedOut } = setup();
    await session.start();
    const response = deferred<Response>();
    fetch.mockReturnValueOnce(response.promise);
    const rejected = expect(api("/password", {})).rejects.toThrow("请重新登录");
    await session.signOut();
    await session.signIn("new password");
    response.resolve(unauthorizedResponse());
    await rejected;
    expect(session.status().logged).toBe(true);
    expect(onSignedOut).toHaveBeenCalledOnce();
  });

  it("reports a background refresh 401 once", async () => {
    const { session, queue, fetch, report, onSignedOut } = setup();
    await session.start();
    fetch.mockResolvedValueOnce(unauthorizedResponse());
    queue.refresh.mockImplementationOnce(() => api("/sync-state", {}));
    session.refreshInBackground();
    await vi.advanceTimersByTimeAsync(0);
    expect(session.status().logged).toBe(false);
    expect(onSignedOut).toHaveBeenCalledOnce();
    expect(report.error.mock.calls).toEqual([["请重新登录"]]);
  });
});

describe("ledger session sync", () => {
  it("asks the user to log in before a signed-out snapshot action without refreshing", async () => {
    const { session, queue, fetch, report } = setup();
    fetch.mockResolvedValueOnce(unauthorizedResponse());
    queue.refresh.mockImplementationOnce(() => api("/sync-state", {}));
    await session.start();

    const onSnapshot = vi.fn();
    await session.withFreshSnapshot(onSnapshot);
    expect(report.error.mock.calls).toEqual([["请重新登录"]]);
    expect(queue.refresh).toHaveBeenCalledOnce();
    expect(onSnapshot).not.toHaveBeenCalled();
  });

  it("reports an expired snapshot action even while cached startup is pending", async () => {
    const { session, queue, fetch, report } = setup({ desktop: true, cached: true });
    const initial = deferred<typeof refreshed>();
    queue.refresh.mockReturnValueOnce(initial.promise).mockImplementationOnce(() => api("/sync-state", {}));
    const startup = session.start();
    await vi.advanceTimersByTimeAsync(0);
    fetch.mockResolvedValueOnce(unauthorizedResponse());

    const onSnapshot = vi.fn();
    await session.withFreshSnapshot(onSnapshot);
    initial.resolve(refreshed);
    await startup;
    expect(report.error.mock.calls).toEqual([["请重新登录"]]);
    expect(session.status().logged).toBe(false);
    expect(onSnapshot).not.toHaveBeenCalled();
  });

  it("reports a signed-out queue action and silently skips a flush without an action", async () => {
    const { session, queue, fetch, report } = setup();
    fetch.mockResolvedValueOnce(unauthorizedResponse());
    queue.refresh.mockImplementationOnce(() => api("/sync-state", {}));
    await session.start();
    expect(session.status()).toMatchObject({ logged: false, checked: true });

    await session.retryStorage();
    expect(queue.retryStorage).toHaveBeenCalledOnce();
    expect(queue.flush).not.toHaveBeenCalled();
    expect(report.error).not.toHaveBeenCalled();

    await session.act(action);
    expect(report.error.mock.calls).toEqual([["请重新登录"]]);
    expect(queue.flush).not.toHaveBeenCalled();
  });

  it("backs off from 5 seconds to 60 seconds and resets after a successful flush", async () => {
    const { session, queue, report } = setup();
    queue.flush.mockResolvedValue("retryable");
    await session.start();
    expect(report.error).toHaveBeenLastCalledWith("暂时无法同步，稍后会自动重试。");
    for (const delay of [5000, 10000, 20000, 40000, 60000, 60000]) {
      await expectNextFlush(queue, delay);
    }
    queue.flush.mockResolvedValueOnce("synced");
    await expectNextFlush(queue, 60000);
    await session.act(action);
    await expectNextFlush(queue, 5000);
  });

  it.each(["in-flight", "no-snapshot", "receipt-unavailable", "changed"] as const)(
    "preserves retry backoff when a queue action throws for %s",
    async result => {
      const { session, queue } = setup();
      queue.flush.mockResolvedValue("retryable");
      await session.start();
      await expectNextFlush(queue, 5000);
      queue.flush.mockResolvedValueOnce(result);
      await expect(session.act(action)).rejects.toThrow();
      await session.act(action);
      await expectNextFlush(queue, 20000);
    },
  );

  it.each(["retry", "sending"] as const)("waits until the queue's %s deadline", async wait => {
    const { session, queue, report } = setup();
    queue.flush.mockResolvedValueOnce({ wait, until: Date.now() + 1234 });
    await session.start();
    if (wait === "sending") expect(report.error).not.toHaveBeenCalled();
    await expectNextFlush(queue, 1234);
  });

  it("signs out and cancels retry on an unauthorized flush result", async () => {
    const { session, queue, report, onSignedOut } = setup();
    await session.start();
    const unauthorized = deferred<"unauthorized">();
    queue.flush.mockReturnValueOnce(unauthorized.promise).mockResolvedValueOnce("retryable");
    const attempted = session.act(action);
    await session.act(action);
    expect(vi.getTimerCount()).toBe(1);
    unauthorized.resolve("unauthorized");
    await attempted;
    expect(session.status().logged).toBe(false);
    expect(onSignedOut).toHaveBeenCalledOnce();
    expect(report.error).toHaveBeenLastCalledWith("请重新登录");
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60000);
    expect(queue.flush).toHaveBeenCalledTimes(3);
  });

  it("flushes a ready tail and debounces refresh until two seconds after the latest sync", async () => {
    const { session, queue, report } = setup();
    queue.flush.mockResolvedValueOnce("synced");
    queue.hasReadyHead.mockReturnValueOnce(true);
    await session.start();
    expect(queue.flush).toHaveBeenCalledTimes(2);
    expect(queue.refresh).toHaveBeenCalledOnce();
    expect(report.clearConnectionError).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1000);
    queue.flush.mockResolvedValueOnce("synced");
    await session.act(action);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(1999);
    expect(queue.refresh).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(queue.refresh).toHaveBeenCalledTimes(2);
  });
});

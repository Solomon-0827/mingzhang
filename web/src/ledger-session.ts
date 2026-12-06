// Results that arrive after the sign-in epoch changes are ignored.
import type { NewMutation } from "./mutations";
import type { QueueAction, SyncQueue, SyncSnapshot } from "./sync-queue";
import { api, isUnauthorized, setUnauthorizedHandler, type State } from "./types";

type SessionQueue = Pick<SyncQueue,
  "load" | "view" | "refresh" | "flush" | "enqueue" | "enqueueMany" |
  "blocked" | "hasReadyHead" | "retryStorage" | "subscribe"
>;

export type LedgerSessionDeps = {
  queue: SessionQueue;
  timers: {
    setTimeout(callback: () => void, delay: number): number;
    clearTimeout(timer: number): void;
  };
  isOnline(): boolean;
  now(): number;
  canOpenLocalFirst(): boolean;
  report: {
    error(message: string): void;
    notice(message: string): void;
    clearConnectionError(): void;
  };
  onSignedOut(): void;
};

const initialRetryDelay = 5000;

export function createLedgerSession({
  queue, timers, isOnline, now, canOpenLocalFirst, report, onSignedOut,
}: LedgerSessionDeps) {
  let status = { logged: false, checked: false, online: isOnline(), lastSync: "", queueView: queue.view() };
  const listeners = new Set<() => void>();
  let epoch = 0;
  let active = false;
  let starting = false;
  let unregisterUnauthorized: (() => void) | undefined;
  let unsubscribeQueue: (() => void) | undefined;
  let pendingFlush = 0;
  let pendingSnapshotRefreshes = 0;
  // The user asked to leave, so an expired session needs no "sign in again" message.
  let signingOut = false;
  let retryTimer: number | undefined;
  let refreshTimer: number | undefined;
  let retryDelay = initialRetryDelay;

  function update(change: Partial<typeof status>) {
    status = { ...status, ...change };
    for (const listener of listeners) listener();
  }

  function isCurrent(startedIn: number) {
    return active && startedIn === epoch;
  }

  function cancelRetry() {
    if (retryTimer !== undefined) timers.clearTimeout(retryTimer);
    retryTimer = undefined;
  }

  function cancelRefresh() {
    if (refreshTimer !== undefined) timers.clearTimeout(refreshTimer);
    refreshTimer = undefined;
  }

  function advanceEpoch() {
    epoch += 1;
    pendingSnapshotRefreshes = 0;
    cancelRetry();
    cancelRefresh();
    retryDelay = initialRetryDelay;
    unregisterUnauthorized?.();
    // Each registration belongs to the API requests started in this epoch.
    unregisterUnauthorized = active ? setUnauthorizedHandler(() => unauthorized()) : undefined;
  }

  function close() {
    advanceEpoch();
    starting = false;
    onSignedOut();
    update({ logged: false, checked: true });
  }

  function unauthorized() {
    if (!status.logged) return;
    // A user waiting on a queue action needs feedback even during startup.
    const silent = signingOut || (starting && pendingSnapshotRefreshes === 0);
    close();
    report.error(silent ? "" : "请重新登录");
  }

  function reportFailure(error: unknown, startedIn: number) {
    if (isCurrent(startedIn)) report.error((error as Error).message);
  }

  function flushInBackground() {
    const startedIn = epoch;
    void flush().catch(error => reportFailure(error, startedIn));
  }

  function scheduleRefresh() {
    cancelRefresh();
    refreshTimer = timers.setTimeout(() => {
      refreshTimer = undefined;
      refreshInBackground();
    }, 2000);
  }

  async function flush(action?: QueueAction) {
    if (!active) return;
    if (!status.logged) {
      if (action) report.error("请重新登录");
      return;
    }
    if (!action && (!isOnline() || pendingFlush || retryTimer !== undefined)) return;
    if (action) cancelRetry();
    pendingFlush += 1;
    const startedIn = epoch;
    let checkTail = false;
    try {
      const result = await queue.flush(action, () => isCurrent(startedIn) && isOnline());
      if (!isCurrent(startedIn)) return;
      checkTail = result === "idle" || result === "synced" || result === "changed" ||
        result === "already-synced" || result === "discarded-elsewhere" || result === "cancelled";
      const wait = typeof result === "object" ? result : null;
      if (result === "in-flight") throw new Error("这条修改正在同步，请等本次同步结束。");
      if (result === "no-snapshot") throw new Error("联网后才能放弃这条修改");
      if (result === "receipt-unavailable") throw new Error("暂时无法核对同步状态，请刷新后重试。");
      if (result === "already-synced") report.notice("这条修改已同步到服务器。");
      if (result === "discarded-elsewhere") report.notice("这条修改已在其他窗口放弃。");
      if (result === "changed" && action) throw new Error("这条修改已在其他窗口处理，请查看当前待处理内容。");
      if (result === "retryable" || wait) {
        const needsManualRetry = Boolean(queue.blocked());
        if (wait?.wait !== "sending")
          report.error(needsManualRetry ? "暂时无法同步，修改仍在本机，请稍后重试。" : "暂时无法同步，稍后会自动重试。");
        if (!needsManualRetry || (!action && wait?.wait === "sending")) {
          cancelRetry();
          const delay = wait ? Math.max(0, wait.until - now()) : retryDelay;
          retryTimer = timers.setTimeout(() => {
            retryTimer = undefined;
            if (isCurrent(startedIn)) flushInBackground();
          }, Math.min(delay, 2_147_483_647));
          if (!wait) retryDelay = Math.min(retryDelay * 2, 60000);
        }
        return;
      }
      retryDelay = initialRetryDelay;
      if (result === "unauthorized") {
        unauthorized();
        return;
      }
      if (result === "synced" || result === "discarded-elsewhere" || action?.kind === "discard") scheduleRefresh();
      if (result === "synced") report.clearConnectionError();
    } catch (error) {
      if (isCurrent(startedIn)) throw error;
    } finally {
      pendingFlush -= 1;
      if ((checkTail || !isCurrent(startedIn)) && queue.hasReadyHead()) flushInBackground();
    }
  }

  function readQueue() {
    const previous = status.queueView;
    const view = queue.view();
    if (view === previous) return;
    update({ queueView: view });
    if (!status.logged || !status.online || !view.count || !queue.hasReadyHead()) return;
    if (view.count === previous.count && view.blocked?.id === previous.blocked?.id &&
        view.headSending === previous.headSending) return;
    if (view.blocked && !view.headSending) cancelRetry();
    flushInBackground();
  }

  async function refreshLedger(localFallback: boolean, signingIn = false) {
    if (!active) return;
    const startedIn = epoch;
    try {
      const result = await queue.refresh({ localFallback });
      if (!isCurrent(startedIn)) return;
      const wasLogged = status.logged;
      if (result.reconciled) report.clearConnectionError();
      update({
        logged: true,
        checked: status.checked || signingIn,
        lastSync: result.reconciled
          ? new Date(now()).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
          : status.lastSync,
      });
      if (!wasLogged) flushInBackground();
      return result;
    } catch (error) {
      if (!isCurrent(startedIn)) return;
      if (isUnauthorized(error)) {
        unauthorized();
        if (!signingIn) return;
      }
      throw error;
    }
  }

  function refreshInBackground() {
    const startedIn = epoch;
    void refreshLedger(true).catch(error => reportFailure(error, startedIn));
  }

  async function start() {
    if (active) return;
    active = true;
    starting = true;
    advanceEpoch();
    const startedIn = epoch;
    unsubscribeQueue = queue.subscribe(readQueue);
    try {
      await queue.load();
      if (!isCurrent(startedIn)) return;
      readQueue();
      if (canOpenLocalFirst()) {
        update({ logged: true, checked: true });
        flushInBackground();
      }
      await refreshLedger(true);
    } catch (error) {
      if (!isCurrent(startedIn)) return;
      if (canOpenLocalFirst()) {
        const wasLogged = status.logged;
        readQueue();
        update({ logged: true });
        report.error("当前使用本机账本，恢复联网后会自动同步。");
        if (!wasLogged) flushInBackground();
      } else {
        reportFailure(error, startedIn);
      }
    } finally {
      if (active) {
        starting = false;
        update({ checked: true });
      }
    }
  }

  async function signIn(password: string) {
    if (!active) return;
    starting = false;
    let startedIn = epoch;
    report.error("");
    try {
      await api("/login", { password });
      if (!isCurrent(startedIn)) return;
      advanceEpoch();
      startedIn = epoch;
      return await refreshLedger(false, true);
    } catch (error) {
      reportFailure(error, startedIn);
    }
  }

  async function signOut() {
    if (!active || !status.logged) return false;
    const startedIn = epoch;
    signingOut = true;
    try {
      await api("/logout", {});
    } catch (error) {
      if (isUnauthorized(error) && active && !status.logged) return true;
      throw error;
    } finally {
      signingOut = false;
    }
    if (!isCurrent(startedIn)) return false;
    close();
    return true;
  }

  async function enqueue(value: NewMutation | NewMutation[]) {
    const startedIn = epoch;
    if (Array.isArray(value)) await queue.enqueueMany(value);
    else await queue.enqueue(value);
    if (!isCurrent(startedIn)) return;
    report.error("");
    flushInBackground();
  }

  return {
    start, signIn, signOut, refreshInBackground, enqueue,
    refresh: (localFallback = false) => refreshLedger(localFallback),
    act: (action: QueueAction) => flush(action),
    passwordChanged() {
      close();
      report.notice("密码已修改，请使用新密码登录。");
    },
    async withFreshSnapshot(fn: (snapshot: State) => void | Promise<void>) {
      if (!status.logged) {
        report.error("请重新登录");
        return;
      }
      const startedIn = epoch;
      pendingSnapshotRefreshes += 1;
      const result = await refreshLedger(false).finally(() => {
        if (startedIn === epoch) pendingSnapshotRefreshes -= 1;
      });
      if (result && isCurrent(startedIn)) await fn(result.snapshot);
    },
    async retryStorage() {
      const startedIn = epoch;
      try {
        await queue.retryStorage();
        if (isCurrent(startedIn)) await flush();
      } catch (error) {
        reportFailure(error, startedIn);
      }
    },
    async load(snapshot?: SyncSnapshot) {
      const startedIn = epoch;
      try { await queue.load(snapshot); }
      catch (error) { reportFailure(error, startedIn); }
    },
    setOnline(online: boolean) {
      update({ online });
      if (!online) return;
      readQueue();
      refreshInBackground();
      cancelRetry();
      flushInBackground();
    },
    status: () => status,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    dispose() {
      active = false;
      advanceEpoch();
      unsubscribeQueue?.();
    },
  };
}

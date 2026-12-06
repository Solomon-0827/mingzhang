import { useEffect, useState, useSyncExternalStore } from "react";
import { createLedgerSession, type LedgerSessionDeps } from "./ledger-session";
import { isQueueStorageKey, queueSignalKey } from "./mutation-store";
import { canOpenCachedLedgerBeforeAuthentication } from "./startup-policy";
import { createSyncQueue, type LedgerEpoch, type ReceiptStatus, type SyncSnapshot } from "./sync-queue";
import { api } from "./types";

const queueChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("mingzhang.mutations") : null;
const queue = createSyncQueue({
  storage: localStorage,
  database: window.indexedDB,
  locks: navigator.locks,
  send: item => api<LedgerEpoch>(item.path, item.body, item.method, item.id),
  fetchSnapshot: mutation_ids => api<SyncSnapshot>("/sync-state", { mutation_ids }),
  fetchReceipt: id => api<ReceiptStatus>(`/mutation-receipts/${encodeURIComponent(id)}`),
  cancelMutation: (id, ledger_epoch) => api<ReceiptStatus>(`/mutation-receipts/${encodeURIComponent(id)}/cancel`, { ledger_epoch }),
  onStoredChange: snapshot => {
    try {
      if (queueChannel) queueChannel.postMessage(snapshot ?? null);
      else localStorage.setItem(queueSignalKey, crypto.randomUUID());
    } catch { /* Other tabs also read the queue on focus and refresh. */ }
  },
});

export function useLedgerSession({ report, onSignedOut }: Pick<LedgerSessionDeps, "report" | "onSignedOut">) {
  const [session] = useState(() => createLedgerSession({
    queue, report, onSignedOut,
    timers: {
      setTimeout: (callback, delay) => window.setTimeout(callback, delay),
      clearTimeout: timer => window.clearTimeout(timer),
    },
    isOnline: () => navigator.onLine,
    now: Date.now,
    canOpenLocalFirst: () => canOpenCachedLedgerBeforeAuthentication(
      Boolean(window.mingzhangUpdate), Boolean(queue.view().state),
    ),
  }));
  const status = useSyncExternalStore(session.subscribe, session.status);

  useEffect(() => {
    const focus = () => {
      void session.load();
      if (session.status().logged) session.refreshInBackground();
    };
    const storage = (event: StorageEvent) => {
      if (event.storageArea === localStorage && isQueueStorageKey(event.key)) void session.load();
    };
    const receive = (event: MessageEvent<SyncSnapshot | null>) => { void session.load(event.data ?? undefined); };
    const online = () => session.setOnline(true);
    const offline = () => session.setOnline(false);

    window.addEventListener("focus", focus);
    window.addEventListener("storage", storage);
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    queueChannel?.addEventListener("message", receive);
    void session.start();
    return () => {
      window.removeEventListener("focus", focus);
      window.removeEventListener("storage", storage);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      queueChannel?.removeEventListener("message", receive);
      session.dispose();
    };
  }, [session]);

  useEffect(() => {
    if (!status.logged) return;
    const timer = window.setInterval(session.refreshInBackground, 30000);
    return () => window.clearInterval(timer);
  }, [session, status.logged]);

  return { session, ...status };
}

import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, BookOpen, ChartNoAxesCombined, Check, CircleAlert, ChevronLeft, ChevronRight, CircleArrowUp, Copy, Database, LayoutDashboard, LoaderCircle, LogIn, LogOut, PanelLeftClose, PanelLeftOpen, PencilLine, Plus, RotateCcw, Search, Settings, Trash2, Wallet, X } from "lucide-react";
import { DesktopDownloads } from "./desktop-downloads";
import { motion, MotionConfig } from "motion/react";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import { useFeedback } from "./feedback";
import { LedgerDialog as Modal } from "./ledger-dialog";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Account,
  Entry,
  Report,
  State,
  accountLabels,
  money,
  today,
} from "./types";
import { ControlTheme, StyledDate, StyledSelect } from "./controls";
import { allKindOptions, defaultCategories, kindLabel } from "./entry-kinds";
import { blankEntry, copyDraft, settlementDraft } from "./entry-draft";
import { AccountDialog } from "./account-dialog";
import { EntryDialog } from "./entry-dialog";
import { DataPage } from "./data-page";
import { Empty } from "./empty";
import { balanceTotal, emptyReport, entryMovement, outstandingEntries, periodTotals, projectReport } from "./ledger-projection";
import { BookList, AccountWorkspace } from "./ledger-views";
import "./style.css";
import "./paper-theme.css";
import { OrderSettings } from "./order-settings";
import {
  accountCreate, accountDelete, accountGroupCreate, accountGroupDelete, accountGroupRename, accountUpdate,
  categoryChange, entryCreate, entryDelete, entryRestore, entryUpdate, mutationTarget, orderUpdate,
} from "./mutations";
import type { BlockedMutation } from "./sync-queue";
import { BlockedSyncDetails, entryRecoveryChange, prepareEntryRecovery, queuedTitle, rebaseChange, recoverySettings, summarizeQueued } from "./blocked-sync";
import { useLedgerSession } from "./use-ledger-session";

type DesktopUpdateState = {
  status: "idle" | "available" | "downloading" | "installing";
  currentVersion: string;
  release?: { version: string };
  error?: string;
};
type NavigationSnapshot = {
  page: string;
  period: string;
  anchor: string;
  customStart: string;
  customEnd: string;
  bookMonth: string;
  curve: string;
  visibleCurves: { income: boolean; expense: boolean; cumulative: boolean };
  query: string;
  type: string;
  accountFilter: string;
  categoryFilter: string;
  day: string;
  trash: boolean;
  scrollY: number;
};
declare global {
  interface Window {
    mingzhangUpdate?: {
      getState(): Promise<DesktopUpdateState>;
      check(): Promise<DesktopUpdateState>;
      install(): Promise<boolean>;
      onState(listener: (state: DesktopUpdateState) => void): () => void;
    };
  }
}

function App() {
  const [password, setPassword] = useState(""),
    [busy, setBusy] = useState(false);
  const { setError, setNotice, clearConnectionError, toast } = useFeedback();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [bookMonth, setBookMonth] = useState(today().slice(0, 7));
  const [page, setPage] = useState("entry"),
    [period, setPeriod] = useState("month"),
    [anchor, setAnchor] = useState(today().slice(0, 7));
  const [customStart, setCustomStart] = useState(
      today().slice(0, 4) + "-01-01",
    ),
    [customEnd, setCustomEnd] = useState(today());
  const [report, setReport] = useState<Report>(emptyReport),
    [curve, setCurve] = useState("daily");
  const [visibleCurves, setVisibleCurves] = useState({income:true, expense:true, cumulative:true});
  const [query, setQuery] = useState(""),
    [type, setType] = useState(""),
    [accountFilter, setAccountFilter] = useState(""),
    [categoryFilter, setCategoryFilter] = useState(""),
    [day, setDay] = useState(""),
    [trash, setTrash] = useState(false);
  const [editor, setEditor] = useState<Entry | null>(null),
    [editorMode, setEditorMode] = useState<"new" | "copy" | "edit">("new"),
    [accountEditor, setAccountEditor] = useState<Account | null>(null);
  const [showBlocked, setShowBlocked] = useState(false);
  const [blockedEditor, setBlockedEditor] = useState<{ target: BlockedMutation } & ReturnType<typeof prepareEntryRecovery> | null>(null);
  const [settingsRecovery, setSettingsRecovery] = useState<{ id: string; section: "accounts" | "categories" } | null>(null);
  const { session, logged, checked, online, lastSync, queueView } = useLedgerSession({
    report: { error: setError, notice: setNotice, clearConnectionError },
    onSignedOut: () => {
      setBlockedEditor(null);
      setShowBlocked(false);
      setSettingsRecovery(null);
      setAccountEditor(null);
    },
  });
  const { count: pendingCount, blocked, snapshot: serverSnapshot, storageError, statusUnsaved, memoryCount, fallback } = queueView;
  const state = logged ? queueView.state : null;
  const { enqueue: queueMutation, act, refresh, retryStorage: retryQueueStorage } = session;
  const latestSettings = settingsRecovery?.id === blocked?.id ? settingsRecovery : null;
  useEffect(() => { if (!pendingCount) setShowBlocked(false); }, [pendingCount]);
  useEffect(() => {
    if (!memoryCount) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [memoryCount]);
  const backHistory = useRef<NavigationSnapshot[]>([]);
  const forwardHistory = useRef<NavigationSnapshot[]>([]);
  const pendingScrollRestore = useRef<number | null>(null);
  const [, setHistoryRevision] = useState(0);
  const [desktopUpdate, setDesktopUpdate] = useState<DesktopUpdateState | null>(null);
  const captureNavigation = useCallback((): NavigationSnapshot => ({
    page, period, anchor, customStart, customEnd, bookMonth, curve, visibleCurves,
    query, type, accountFilter, categoryFilter, day, trash, scrollY: window.scrollY,
  }), [page, period, anchor, customStart, customEnd, bookMonth, curve, visibleCurves, query, type, accountFilter, categoryFilter, day, trash]);
  const restoreNavigation = useCallback((snapshot: NavigationSnapshot) => {
    setPage(snapshot.page); setPeriod(snapshot.period); setAnchor(snapshot.anchor);
    setCustomStart(snapshot.customStart); setCustomEnd(snapshot.customEnd); setBookMonth(snapshot.bookMonth);
    setCurve(snapshot.curve); setVisibleCurves(snapshot.visibleCurves); setQuery(snapshot.query);
    setType(snapshot.type); setAccountFilter(snapshot.accountFilter); setCategoryFilter(snapshot.categoryFilter);
    setDay(snapshot.day); setTrash(snapshot.trash);
    pendingScrollRestore.current = snapshot.scrollY;
    const restore = () => window.scrollTo({top:snapshot.scrollY,behavior:"auto"});
    window.requestAnimationFrame(() => { restore(); window.setTimeout(restore, 80); window.setTimeout(restore, 280); });
    window.setTimeout(() => { if (pendingScrollRestore.current === snapshot.scrollY) pendingScrollRestore.current = null; }, 5000);
  }, []);
  const navigate = useCallback((nextPage: string, changes: Partial<NavigationSnapshot> = {}) => {
    const current = captureNavigation();
    const unchanged = Object.entries(changes).every(([key, value]) =>
      JSON.stringify(current[key as keyof NavigationSnapshot]) === JSON.stringify(value));
    if (nextPage === current.page && unchanged) return;
    backHistory.current = [...backHistory.current.slice(-19), current];
    forwardHistory.current = [];
    restoreNavigation({...current, ...changes, page:nextPage, scrollY:changes.scrollY ?? 0});
    setHistoryRevision(value => value + 1);
  }, [captureNavigation, restoreNavigation]);
  const travelHistory = useCallback((direction: "back" | "forward") => {
    const source = direction === "back" ? backHistory : forwardHistory;
    const destination = direction === "back" ? forwardHistory : backHistory;
    const target = source.current.at(-1);
    if (!target) return;
    source.current = source.current.slice(0, -1);
    destination.current = [...destination.current.slice(-19), captureNavigation()];
    restoreNavigation(target);
    setHistoryRevision(value => value + 1);
  }, [captureNavigation, restoreNavigation]);
  const resetHistory = useCallback(() => {
    backHistory.current = [];
    forwardHistory.current = [];
    setHistoryRevision(value => value + 1);
  }, []);
  useEffect(() => {
    const historyKey = (event: KeyboardEvent) => {
      const back = event.altKey && event.key === "ArrowLeft" || event.metaKey && event.key === "[";
      const forward = event.altKey && event.key === "ArrowRight" || event.metaKey && event.key === "]";
      if (!back && !forward) return;
      event.preventDefault();
      travelHistory(back ? "back" : "forward");
    };
    window.addEventListener("keydown", historyKey);
    return () => window.removeEventListener("keydown", historyKey);
  }, [travelHistory]);
  useEffect(() => {
    const cancelRestore = () => { pendingScrollRestore.current = null; };
    window.addEventListener("wheel", cancelRestore, {passive:true});
    window.addEventListener("touchmove", cancelRestore, {passive:true});
    return () => {
      window.removeEventListener("wheel", cancelRestore);
      window.removeEventListener("touchmove", cancelRestore);
    };
  }, []);
  const range = useMemo(() => {
    const [y, m] = anchor.split("-").map(Number);
    const startMonth =
      period === "year"
        ? 1
        : period === "quarter"
          ? Math.floor((m - 1) / 3) * 3 + 1
          : m;
    const endMonth =
      period === "year" ? 12 : period === "quarter" ? startMonth + 2 : m;
    return period === "custom"
      ? [customStart, customEnd]
      : [
          `${y}-${String(startMonth).padStart(2, "0")}-01`,
          `${y}-${String(endMonth).padStart(2, "0")}-${new Date(y, endMonth, 0).getDate()}`,
        ];
  }, [anchor, period, customStart, customEnd]);
  useEffect(() => {
    if (pendingScrollRestore.current === null) return;
    const top = pendingScrollRestore.current;
    window.requestAnimationFrame(() => window.scrollTo({top,behavior:"auto"}));
  }, [page, report]);
  useEffect(() => {
    const updater = window.mingzhangUpdate;
    if (!updater) return;
    const receive = (value: DesktopUpdateState) => setDesktopUpdate(value);
    const unsubscribe = updater.onState(receive);
    updater.getState().then(receive).then(() => updater.check()).then(receive).catch(() => undefined);
    return unsubscribe;
  }, []);
  useEffect(() => {
    if (!logged || !state || !["overview", "reports"].includes(page)) return;
    try {
      setReport(projectReport(state.entries, range[0], range[1]));
    } catch (error) {
      setReport(emptyReport);
      // Only the reports page lets the user pick the range, so only it reports an invalid one.
      if (page === "reports") setError((error as Error).message);
    }
  }, [logged, range, state, page, setError]);
  const openNew = useCallback(() => {
    if (!state?.accounts.length) {
      navigate("accounts");
      setNotice("先添加一个资金账户，再开始记账。");
      return;
    }
    if (page === "entry") {
      document.getElementById("home-amount")?.focus();
      return;
    }
    setEditor(blankEntry());
    setEditorMode("new");
  }, [state, page, navigate, setNotice]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "n") {
        e.preventDefault();
        if (logged) openNew();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [logged, openNew]);
  async function saveEntry(value: Entry, editing = false) {
    await queueMutation(editing ? entryUpdate(value) : entryCreate(value));
  }
  function openBlockedEditor(target: BlockedMutation) {
    return session.withFreshSnapshot(snapshot => {
      setBlockedEditor({ target, ...prepareEntryRecovery(target, snapshot, blankEntry()) });
    });
  }
  function rebaseBlocked(target: BlockedMutation) {
    return session.withFreshSnapshot(snapshot => act({ kind: "edit", target, change: rebaseChange(target, snapshot) }));
  }
  async function openLatestSettings(target: BlockedMutation) {
    const section = recoverySettings(target);
    if (!section) return;
    await session.withFreshSnapshot(snapshot => {
      if (session.status().queueView.blocked?.id !== target.id) return;
      setSettingsRecovery({ id: target.id, section });
      setShowBlocked(false);
      navigate("settings");
      if (target.type === "account.update") {
        const account = snapshot.accounts.find(value => value.id === mutationTarget(target));
        if (account) setAccountEditor(account);
      }
    });
  }
  const entries =
    page === "entry" || page === "overview"
      ? (state?.entries || []).filter((x) => !x.deleted)
      : (state?.entries || []).filter(
          (x) =>
            Boolean(x.deleted) === trash &&
            x.date >= range[0] &&
            x.date <= range[1] &&
            (!day || x.date === day) &&
            (!type || x.kind === type) &&
            (!accountFilter ||
              x.account_id === accountFilter ||
              x.to_account_id === accountFilter) &&
            (!categoryFilter || x.category === categoryFilter) &&
            (!query ||
              [x.category, x.merchant, x.memo, x.counterparty]
                .join(" ")
                .toLowerCase()
                .includes(query.toLowerCase())),
        );
  const accountName = (id: string | null) =>
    state?.accounts.find((x) => x.id === id)?.name || "—";
  function move(direction: number) {
    const [y, m] = anchor.split("-").map(Number);
    const d = new Date(
      y,
      m -
        1 +
        direction * (period === "year" ? 12 : period === "quarter" ? 3 : 1),
      1,
    );
    setAnchor(
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
    );
    setDay("");
  }
  const periodTitle =
    period === "year"
      ? `${anchor.slice(0, 4)} 年`
      : period === "quarter"
        ? `${anchor.slice(0, 4)} 年 · 第 ${Math.ceil(Number(anchor.slice(5)) / 3)} 季度`
        : period === "custom"
          ? "自定义时间"
          : `${anchor.slice(0, 4)} 年 ${Number(anchor.slice(5))} 月`;
  const overviewMonth = today().slice(0, 7);
  const overviewFlow = useMemo(() => periodTotals((state?.entries ?? []).filter(entry =>
    entry.date.startsWith(overviewMonth))), [state?.entries, overviewMonth]);
  const overviewAccounts = useMemo(() => (state?.account_groups || []).map(group => ({
    id: group.id,
    name: group.name,
    balance: balanceTotal((state?.accounts ?? []).filter(account => (account.group_id || account.kind) === group.id)),
  })).filter(group => (state?.accounts || []).some(account => (account.group_id || account.kind) === group.id)), [state?.account_groups, state?.accounts]);
  const queueNotice = blocked ? "有 1 项修改未能同步，点此处理" : `${pendingCount} 项等待同步，点此查看`;
  const queueHead = blocked ?? queueView.items[0];
  const storageNotice = (storageError || fallback) && <div className="queue-storage-notice" role={storageError ? "alert" : undefined}>
    {storageError && <>
      {memoryCount > 0 && <span>{memoryCount} 项修改只保留在此页面，请勿关闭或刷新。</span>}
      {statusUnsaved && <span>本机空间不足，同步状态暂时只保留在此页面。</span>}
      <button type="button" className="secondary" onClick={() => void retryQueueStorage()}>重试本机保存</button>
    </>}
    {fallback && <span>本机使用兼容存储，多窗口同步保护有限。</span>}
  </div>;
  const waitingCount = pendingCount - 1;
  const waitingLimit = 200;
  const queuePanel = showBlocked && pendingCount > 0 && !blockedEditor && (
    <Modal title={blocked ? "处理未同步的修改" : "等待同步的修改"}
      description={blocked
        ? `有 1 项修改未能同步${waitingCount > 0 ? `，后续 ${waitingCount} 项在等待` : ""}`
        : `共 ${pendingCount} 项，按顺序逐条同步`}
      className="sync-queue-dialog" onClose={() => setShowBlocked(false)}>
      <BlockedSyncDetails key={queueHead.id} item={queueHead} state={serverSnapshot} waiting={waitingCount}
        onRetry={() => act({ kind: "retry", target: queueHead })}
        onEdit={blocked ? () => openBlockedEditor(blocked) : undefined}
        onRebase={blocked ? () => rebaseBlocked(blocked) : undefined}
        onOpenSettings={blocked ? () => openLatestSettings(blocked) : undefined}
        onDiscard={confirm => act({ kind: "discard", target: queueHead, confirm })} />
      {!blocked && waitingCount > 0 && <section className="sync-queue-waiting">
        <p id="sync-queue-waiting-title">之后的 {waitingCount} 项</p>
        <ol role="list" aria-labelledby="sync-queue-waiting-title" tabIndex={0}>
          {queueView.items.slice(1, waitingLimit + 1).map(item => {
            const summary = summarizeQueued(item, serverSnapshot);
            return <li key={item.id}>
              <span>{queuedTitle(item)}</span>
              {summary && <span className="sync-queue-summary">{summary}</span>}
            </li>;
          })}
        </ol>
        {waitingCount > waitingLimit && <p>还有 {waitingCount - waitingLimit} 项未显示</p>}
      </section>}
    </Modal>
  );
  if (!checked && !pendingCount)
    return (
      <div className="loading">
        <BookOpen size={32} />
        正在打开账本…
      </div>
    );
  if (!logged)
    return (
      <div className="login">
        <div className="login-story">
          <div className="brand">
            <img src="/icon.png?v=paper-large" alt="" width={40} height={40} />
            明账 <span>MINGZHANG</span>
          </div>
          <div>
            <p className="eyebrow">YOUR MONEY, CLEARLY.</p>
            <h1>
              把日子过好，
              <br />
              把每一笔记清。
            </h1>
            <p>
              收支、账户与生活的轨迹，
              <br />
              在一个属于你的账本里。
            </p>
          </div>
          <small>私人账本 · 人民币 · 云端同步</small>
        </div>
        <form
          className="login-form"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              if (await session.signIn(password)) setPassword("");
            } finally {
              setBusy(false);
            }
          }}
        >
          <span className="pill">明账 / 个人版</span>
          <h2>欢迎回来</h2>
          <p>输入密码，继续记录你的生活。</p>
          <label>
            账本密码
            <input
              type="password"
              autoComplete="current-password"
              autoFocus
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          {toast}
          <button aria-label={busy ? "正在登录…" : "打开我的账本"} title={busy ? "正在登录…" : "打开我的账本"} className="primary" disabled={busy}><LogIn size={18} aria-hidden="true" /></button>
          <small>网页版、Mac 与 Windows 客户端使用同一个账本密码。</small>
          {pendingCount > 0 && <button type="button" className="secondary sync-blocked" onClick={() => setShowBlocked(true)}>{queueNotice}</button>}
          <DesktopDownloads />
        </form>
        {storageNotice}
        {queuePanel}
      </div>
    );
  return (
    <div className={`shell${sidebarCollapsed ? " sidebar-collapsed" : ""}`}>
      <aside aria-label="主导航">
        <button className="sidebar-toggle" type="button"
          aria-label={sidebarCollapsed ? "展开侧栏" : "收起侧栏"}
          title={sidebarCollapsed ? "展开侧栏" : "收起侧栏"}
          aria-expanded={!sidebarCollapsed} aria-controls="workspace-nav"
          onClick={() => setSidebarCollapsed(value => !value)}>
          {sidebarCollapsed ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
        </button>
        <div className="brand">
          <img src="/icon.png?v=paper-large" alt="" width={40} height={40} />
          <b className="brand-name">明账</b><span>个人账本</span>
        </div>
        <div className="sidebar-history" aria-label="页面历史">
          <button type="button" aria-label="返回上一个页面" title="返回上一个页面"
            disabled={!backHistory.current.length} onClick={() => travelHistory("back")}>
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <button type="button" aria-label="前进到下一个页面" title="前进到下一个页面"
            disabled={!forwardHistory.current.length} onClick={() => travelHistory("forward")}>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
          <span className="nav-text">页面历史</span>
        </div>
        <div className="workspace">
          <div className="avatar">S</div>
          <div>
            {state?.demo ? "演示账本（虚构数据）" : "我的生活账本"}
            <small>CNY · 人民币</small>
          </div>
        </div>
        <p className="nav-label">工作空间</p>
        <nav id="workspace-nav">
          {[
            ["entry", "记一笔", Plus],
            ["overview", "账本总览", LayoutDashboard],
            ["transactions", "全部流水", ArrowLeftRight],
            ["reports", "收支报表", ChartNoAxesCombined],
            ["accounts", "资金账户", Wallet],
            ["data", "数据管理", Database],
            ["settings", "设置", Settings],
          ].map(([id, label, Icon]) => (
            <button
              key={String(id)}
              aria-label={String(label)}
              title={String(label)}
              aria-current={page === id ? "page" : undefined}
              className={page === id ? "active" : ""}
              onClick={() => {
                navigate(String(id), {day:"",categoryFilter:""});
              }}
            >
              {page === id && <motion.span className="nav-selection" layoutId="main-navigation-active" transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }} />}
              {React.createElement(Icon as typeof Wallet, { size: 19 })}
              <span className="nav-text">{String(label)}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          {desktopUpdate && desktopUpdate.status !== "idle" && (
            <button
              className="desktop-update"
              data-mingzhang-update-action="install"
              aria-label={desktopUpdate.status === "available" ? `更新到明账 ${desktopUpdate.release?.version}` : "正在更新明账"}
              title={desktopUpdate.status === "available" ? `有新版本 ${desktopUpdate.release?.version}，点击自动更新` : "正在下载并安装更新"}
              disabled={desktopUpdate.status !== "available"}
              onClick={() => window.mingzhangUpdate?.install().catch((error: Error) => setError(error.message))}
            >
              {desktopUpdate.status === "available" ? <CircleArrowUp size={19} aria-hidden="true" /> : <LoaderCircle className="spin" size={19} aria-hidden="true" />}
              <span className="nav-text">{desktopUpdate.status === "available" ? `更新到 ${desktopUpdate.release?.version}` : "正在更新…"}</span>
            </button>
          )}
          {pendingCount > 0 ? (
            <button type="button" className="sync-blocked" aria-label={queueNotice}
              title={queueNotice} onClick={() => setShowBlocked(true)}>
              <CircleAlert size={18} aria-hidden="true" />
              <span className="nav-text">{queueNotice}</span>
              <span className="sync-blocked-short" aria-hidden="true">{blocked ? "待处理" : "待同步"}</span>
            </button>
          ) : (
            <div className={"sync " + (!online ? "offline" : "")} title={online ? `最近同步 ${lastSync}` : "当前离线"}>
              <i />
              <span className="nav-text">{online ? `最近同步 ${lastSync}` : "当前离线，修改会先保存到本机"}</span>
            </div>
          )}
          <button aria-label="退出账本" title="退出账本"
            onClick={() => {
              void session.signOut().then(signedOut => {
                if (signedOut) resetHistory();
              }).catch(() => undefined);
            }}
          ><LogOut size={18} aria-hidden="true" /></button>
          <small>明账 v0.1 · 让每一笔都有来处</small>
        </div>
      </aside>
      {pendingCount > 0 && <button type="button" className="sync-blocked-mobile" onClick={() => setShowBlocked(true)}>
        {queueNotice}
      </button>}
      {storageNotice}
      <motion.main key={page} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.22 }} className={page === "entry" ? "entry-workspace" : undefined}>
        {(page !== "entry" || !state?.accounts.length) && <header>
          <div>
            <p className="eyebrow">
              {page === "overview"
                ? "A CLEARER PICTURE"
                : "YOUR PERSONAL LEDGER"}
            </p>
            <h1>
              {
                {
                  entry: "记一笔",
                  overview: "账本总览",
                  transactions: "全部流水",
                  reports: "收支报表",
                  accounts: "资金账户",
                  data: "数据管理",
                  settings: "设置",
                }[page]
              }
            </h1>
            <p className="subtitle">
              {
                {
                  entry: "记下当下这一笔，让生活的收支清清楚楚。",
                  overview: "先看资产与本月状态，再决定下一步关注什么。",
                  transactions: "每一笔收支，都有清楚的来龙去脉。",
                  reports: "从每一天，到每一年。",
                  accounts: "账户余额与借贷往来，一起看清。",
                  data: "你的数据，由你掌握。",
                  settings: "按你的习惯整理分类和账户。",
                }[page]
              }
            </p>
          </div>
        </header>}
        {toast}
        {page === "entry" && state && (
          <section className="entry-home">
            {state.accounts.length ? (
              <EntryDialog
                inline
                onRefresh={() => refresh().then(result => { if (result) setNotice("已同步最新账本"); }).catch((e) => setError(e.message))}
                initial={blankEntry()}
                editing={false}
                state={state}
                onClose={() => {}}
                onSave={async (value) => {
                  await saveEntry(value);
                  setBookMonth(value.date.slice(0, 7));
                }}
              />
            ) : (
              <div className="entry-empty">
                <h2>从第一个账户开始</h2>
                <p>添加现金、银行卡或支付宝等账户，就可以记下第一笔收支。</p>
                <button aria-label="添加资金账户" title="添加资金账户" className="primary" onClick={() => navigate("accounts")}><Plus size={18} aria-hidden="true" /></button>
              </div>
            )}
          </section>
        )}
        {["transactions", "reports"].includes(page) && (
          <div className="period-bar">
            <div className="segments">
              {[
                ["month", "月度"],
                ["quarter", "季度"],
                ["year", "年度"],
                ["custom", "自定义"],
              ].map(([id, label]) => (
                <button
                  key={id}
                  className={period === id ? "selected" : ""}
                  onClick={() => {
                    setPeriod(id);
                    setDay("");
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="period-picker">
              {period !== "custom" ? (
                <>
                  <button aria-label="上一期" onClick={() => move(-1)}>
                    <ChevronLeft size={18} />
                  </button>
                  <strong>{periodTitle}</strong>
                  <StyledDate
                    aria-label="选择月份"
                    type="month"
                    value={anchor}
                    onChange={(e) => {
                      if (e.target.value) {
                        setAnchor(e.target.value);
                        setDay("");
                      }
                    }}
                  />
                  <button aria-label="下一期" onClick={() => move(1)}>
                    <ChevronRight size={18} />
                  </button>
                </>
              ) : (
                <>
                  <StyledDate
                    aria-label="开始日期"
                    type="date"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                  />
                  <span>至</span>
                  <StyledDate
                    aria-label="结束日期"
                    type="date"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                  />
                </>
              )}
            </div>
          </div>
        )}
        {page === "overview" && state && (
          <>
            <section className="overview-balance">
              <div className="overview-net">
                <span>当前净资产</span>
                <strong><small>¥</small>{money(state.net_assets)}</strong>
                <p>总资产减去总负债，包含债权与待还款项。</p>
              </div>
              <div className="overview-balance-grid">
                <div><span>总资产</span><b className="income-text">¥ {money(state.assets)}</b></div>
                <div><span>总负债</span><b className="expense-text">¥ {money(state.liabilities)}</b></div>
                <div><span>待收</span><b>¥ {money(state.receivable)}</b></div>
                <div><span>待还</span><b>¥ {money(state.payable)}</b></div>
              </div>
            </section>
            <div className="overview-columns">
              <section className="panel overview-cashflow">
                <div className="panel-head">
                  <div><h2>本月现金流</h2><p>{Number(overviewMonth.slice(5))} 月截至今天</p></div>
                  <button className="text-button" aria-label="查看收支报表" title="查看收支报表" onClick={() => navigate("reports")}><ArrowUpRight size={18} /></button>
                </div>
                <div className="overview-flow-values">
                  <div><span>收入</span><b className="income-text">+{money(overviewFlow.income)}</b></div>
                  <div><span>支出</span><b className="expense-text">−{money(overviewFlow.expense)}</b></div>
                  <div><span>结余</span><b>{overviewFlow.net >= 0 ? "+" : "−"}{money(Math.abs(overviewFlow.net))}</b></div>
                </div>
                <div className="overview-flow-bar" aria-label="本月收入与支出比例">
                  <i style={{width: `${overviewFlow.income + overviewFlow.expense > 0 ? overviewFlow.income / (overviewFlow.income + overviewFlow.expense) * 100 : 50}%`}} />
                </div>
                <small>收入与支出对比 · 转账及借还款本金不计入收支</small>
              </section>
              <section className="panel overview-account-groups">
                <div className="panel-head">
                  <div><h2>账户分布</h2><p>{state.accounts.length} 个账户</p></div>
                  <button className="text-button" aria-label="查看资金账户" title="查看资金账户" onClick={() => navigate("accounts")}><ArrowUpRight size={18} /></button>
                </div>
                <div className="overview-account-list">
                  {overviewAccounts.map(group => (
                    <div key={group.id}>
                      <span><Wallet size={15} />{group.name}</span>
                      <b className={group.balance < 0 ? "expense-text" : undefined}>¥ {money(group.balance)}</b>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </>
        )}
        {page === "reports" && (
          <>
            <div className="stats">
              <Metric
                label="本期收入"
                value={report.income}
                icon={<ArrowDownLeft />}
                tone="income"
              />
              <Metric
                label="本期支出"
                value={report.expense}
                icon={<ArrowUpRight />}
                tone="expense"
              />
              <Metric
                label="本期结余"
                value={report.net}
                note="收入 − 支出"
                tone="balance"
              />
            </div>
            <section className="panel chart-panel">
              <div className="panel-head">
                <div>
                  <h2>收支动态</h2>
                  <p>
                    {range[0]} — {range[1]} <span>· 点击曲线查看当天流水</span>
                  </p>
                </div>
                <div className="segments small">
                  <button
                    className={curve === "daily" ? "selected" : ""}
                    onClick={() => setCurve("daily")}
                  >
                    每日收支
                  </button>
                  <button
                    className={curve === "cumulative" ? "selected" : ""}
                    onClick={() => setCurve("cumulative")}
                  >
                    累计结余
                  </button>
                </div>
              </div>
              <div className="chart">
                <ResponsiveContainer width="100%" height="100%">
                  {curve === "daily" ? (
                    <LineChart
                      data={report.daily}
                      onClick={(s) => {
                        const label = s?.activeLabel;
                        if (label) {
                          navigate("transactions", {day:String(label),categoryFilter:""});
                        }
                      }}
                    >
                      <CartesianGrid
                        vertical={false}
                        stroke="#d9d2c3"
                        strokeDasharray="3 4"
                      />
                      <XAxis
                        dataKey="date"
                        tickFormatter={(v) => String(v).slice(5)}
                        tickLine={false}
                        axisLine={false}
                        minTickGap={35}
                      />
                      <YAxis
                        tickFormatter={(v) => `${Number(v) / 100}`}
                        tickLine={false}
                        axisLine={false}
                        width={65}
                      />
                      <Tooltip
                        formatter={(v) => `¥ ${money(Number(v))}`}
                        labelFormatter={(v) => String(v)}
                      />
                      <Line
                        name="收入"
                        hide={!visibleCurves.income}
                        type="monotone"
                        dataKey="income"
                        stroke="#4a5d4e"
                        strokeWidth={2.5}
                        dot={false}
                      />
                      <Line
                        name="支出"
                        hide={!visibleCurves.expense}
                        type="monotone"
                        dataKey="expense"
                        stroke="#a64036"
                        strokeWidth={2.5}
                        dot={false}
                      />
                    </LineChart>
                  ) : (
                    <AreaChart
                      data={report.daily}
                      onClick={(s) => {
                        if (s?.activeLabel) {
                          navigate("transactions", {day:String(s.activeLabel),categoryFilter:""});
                        }
                      }}
                    >
                      <defs>
                        <linearGradient
                          id="balanceFill"
                          x1="0"
                          y1="0"
                          x2="0"
                          y2="1"
                        >
                          <stop
                            offset="0%"
                            stopColor="#4a5d4e"
                            stopOpacity={0.22}
                          />
                          <stop
                            offset="100%"
                            stopColor="#4a5d4e"
                            stopOpacity={0}
                          />
                        </linearGradient>
                      </defs>
                      <CartesianGrid
                        vertical={false}
                        stroke="#d9d2c3"
                        strokeDasharray="3 4"
                      />
                      <XAxis
                        dataKey="date"
                        tickFormatter={(v) => String(v).slice(5)}
                        tickLine={false}
                        axisLine={false}
                        minTickGap={35}
                      />
                      <YAxis
                        tickFormatter={(v) => `${Number(v) / 100}`}
                        tickLine={false}
                        axisLine={false}
                        width={65}
                      />
                      <Tooltip formatter={(v) => `¥ ${money(Number(v))}`} />
                      <Area
                        name="累计结余"
                        hide={!visibleCurves.cumulative}
                        type="monotone"
                        dataKey="cumulative"
                        stroke="#4a5d4e"
                        fill="url(#balanceFill)"
                        strokeWidth={2.5}
                      />
                    </AreaChart>
                  )}
                </ResponsiveContainer>
              </div>
              <div className="chart-footer">
                <div className="chart-series-controls" role="group" aria-label="显示曲线">
                  <span>显示曲线</span>
                  {(curve === "daily" ? ["income", "expense"] as const : ["cumulative"] as const).map(key => (
                    <button type="button" key={key} aria-pressed={visibleCurves[key]}
                      className={visibleCurves[key] ? "selected" : ""}
                      title={`${visibleCurves[key] ? "隐藏" : "显示"}${key === "income" ? "收入" : key === "expense" ? "支出" : "累计结余"}曲线`}
                      onClick={() => setVisibleCurves(current => ({...current, [key]: !current[key]}))}>
                      <i className={key === "expense" ? "amber-dot" : "green-dot"}/>
                      {key === "income" ? "收入" : key === "expense" ? "支出" : "累计结余"}
                      {visibleCurves[key] ? <Check size={14}/> : <span className="curve-hidden-mark">—</span>}
                    </button>
                  ))}
                </div>
                {(curve === "daily" ? !visibleCurves.income && !visibleCurves.expense : !visibleCurves.cumulative) && <span className="chart-empty-hint" role="status">曲线已全部隐藏，点击项目重新显示</span>}
                <small>单位：人民币元 · 转账及借还款本金不计入收支</small>
              </div>
            </section>
            <div className="two-columns">
              <section className="panel">
                <div className="panel-head">
                  <h2>支出构成</h2>
                  <span className="muted">按净支出排序</span>
                </div>
                {report.categories.length ? (
                  report.categories.map(([name, amount], i) => (
                    <button
                      className="category-row"
                      key={name}
                      onClick={() => {
                        navigate("transactions", {categoryFilter:name,day:""});
                      }}
                    >
                      <span className="category-rank">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <div>
                        <strong>{name}</strong>
                        <div className="bar">
                          <i
                            style={{
                              width: `${(Math.max(0, amount) / Math.max(1, ...report.categories.map((x) => x[1]))) * 100}%`,
                            }}
                          />
                        </div>
                      </div>
                      <b>¥ {money(amount)}</b>
                      <small>
                        {report.expense > 0
                          ? ((amount / report.expense) * 100).toFixed(1) + "%"
                          : "—"}
                      </small>
                    </button>
                  ))
                ) : (
                  <Empty text="这段时间还没有支出" action={openNew} />
                )}
              </section>
              <section className="panel">
                <div className="panel-head">
                  <h2>月度明细</h2>
                  <span className="muted">精确到分</span>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>月份</th>
                        <th className="numeric">收入</th>
                        <th className="numeric">支出</th>
                        <th className="numeric">结余</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.months.map((m) => (
                        <tr
                          key={m.month}
                          onClick={() => {
                            navigate("transactions", {period:"month",anchor:m.month,day:"",categoryFilter:""});
                          }}
                          className="clickable"
                        >
                          <td>{m.month}</td>
                          <td className="numeric income-text">
                            {money(m.income)}
                          </td>
                          <td className="numeric">{money(m.expense)}</td>
                          <td className="numeric">
                            {money(m.income - m.expense)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          </>
        )}
        {page === "entry" && state && (
          <BookList
            state={state}
            month={bookMonth}
            onMonth={setBookMonth}
            onSave={async (entry) => {
              await saveEntry(entry, true);
            }}
            onBulkSave={async entries => {
              await queueMutation(entries.map(entryUpdate));
            }}
            onEdit={(entry) => {
              setEditor({ ...entry });
              setEditorMode("edit");
            }}
            onDelete={(entry) => {
              void queueMutation(entryDelete(entry)).catch(e => setError(e.message));
            }}
          />
        )}
        {(page === "overview" || page === "transactions") && (
          <section className="panel">
            <div className="panel-head">
              <h2>
                {page !== "transactions" ? "最近记录" : "交易明细"}{" "}
                <span className="count">{entries.length}</span>
              </h2>
              {page !== "transactions" ? (
                <button aria-label="查看全部" title="查看全部"
                  className="text-button"
                  onClick={() => navigate("transactions", {day:"",categoryFilter:""})}
                ><ArrowUpRight size={18} aria-hidden="true" /></button>
              ) : (
                <button aria-label={trash ? "返回正常流水" : "回收站"} title={trash ? "返回正常流水" : "回收站"}
                  className="text-button"
                  onClick={() => setTrash(!trash)}
                ><Trash2 size={18} aria-hidden="true" /></button>
              )}
            </div>
            {page === "transactions" && (
              <div className="filters">
                <label className="search">
                  <Search size={17} />
                  <input
                    placeholder="搜索分类、商家、备注或往来对象"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
                <StyledSelect
                  aria-label="交易类型筛选"
                  value={type}
                  onChange={(e) => setType(e.target.value)}
                >
                  <option value="">全部类型</option>
                  {allKindOptions.map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </StyledSelect>
                <StyledSelect
                  aria-label="账户筛选"
                  value={accountFilter}
                  onChange={(e) => setAccountFilter(e.target.value)}
                >
                  <option value="">全部账户</option>
                  {state?.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </StyledSelect>
                {(day || categoryFilter) && (
                  <button
                    className="chip"
                    onClick={() => {
                      setDay("");
                      setCategoryFilter("");
                    }}
                  >
                    {day || categoryFilter}
                    <X size={13} />
                  </button>
                )}
              </div>
            )}
            {entries.length ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>日期</th>
                      <th>交易 / 分类</th>
                      <th>账户</th>
                      <th className="numeric">金额</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entries
                      .slice(0, page === "overview" ? 6 : 500)
                      .map((x) => {
                        const movement = entryMovement(x.kind);
                        return (
                          <tr key={x.id}>
                            <td className="muted">
                              {x.date.slice(5)}
                              <small>{x.date.slice(0, 4)}</small>
                            </td>
                            <td>
                              <div className="transaction-title">
                                <span className={"transaction-icon " + x.kind}>
                                  {movement.direction === "in" ? (
                                    <ArrowDownLeft size={17} />
                                  ) : movement.direction === "transfer" ? (
                                    <ArrowLeftRight size={17} />
                                  ) : (
                                    <ArrowUpRight size={17} />
                                  )}
                                </span>
                                <div>
                                  <strong>{x.category || kindLabel(x.kind)}</strong>
                                  <small>
                                    {kindLabel(x.kind)}
                                    {x.merchant ? " · " + x.merchant : ""}
                                    {x.counterparty ? " · " + x.counterparty : ""}
                                  </small>
                                </div>
                              </div>
                            </td>
                            <td>
                              {accountName(x.account_id)}
                              {x.to_account_id && (
                                <small>{movement.targetSign < 0 ? "←" : "→"} {accountName(x.to_account_id)}</small>
                              )}
                            </td>
                            <td className={`numeric ${movement.tone}`}>
                              {movement.sign}
                              {money(x.amount_cents)}
                            </td>
                            <td>
                              <div className="row-actions">
                                {page === "transactions" && trash ? (
                                  <button aria-label="恢复交易" title="恢复交易"
                                    onClick={() =>
                                      void queueMutation(entryRestore(x)).catch(e => setError(e.message))
                                    }
                                  ><RotateCcw size={18} aria-hidden="true" /></button>
                                ) : (
                                  <>
                                    <button aria-label="编辑" title="编辑"
                                      onClick={() => {
                                        setEditor({ ...x });
                                        setEditorMode("edit");
                                      }}
                                    ><PencilLine size={18} aria-hidden="true" /></button>
                                    <button
                                      aria-label="复制交易" title="复制交易"
                                      onClick={() => {
                                        setEditor(copyDraft(x));
                                        setEditorMode("copy");
                                      }}
                                    >
                                      <Copy size={14} />
                                    </button>
                                    <button
                                      aria-label="删除交易" title="删除交易"
                                      onClick={() =>
                                        void queueMutation(entryDelete(x)).catch(e => setError(e.message))
                                      }
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
                {page === "transactions" && entries.length > 500 && (
                  <p className="muted">
                    当前展示前 500 笔，请缩小日期范围或使用搜索。
                  </p>
                )}
              </div>
            ) : (
              <Empty
                text={trash ? "回收站是空的" : "这段时间还没有匹配的流水"}
                action={trash ? undefined : openNew}
              />
            )}
          </section>
        )}
        {page === "accounts" && state && (
          <>
            <AccountWorkspace state={state} onEdit={setAccountEditor} onEditEntry={entry => {setEditor({...entry});setEditorMode("edit");}} />
            <section className="panel">
              <div className="panel-head">
                <h2>未结清往来</h2>
                <span className="muted">
                  待收 ¥ {money(state.receivable)} · 待还 ¥{" "}
                  {money(state.payable)}
                </span>
              </div>
              {outstandingEntries(state.entries)
                .map((x) => (
                  <div className="loan-row" key={x.id}>
                    <div>
                      <strong>{x.counterparty}</strong>
                      <small>
                        {x.date} · {kindLabel(x.kind)} ¥ {money(x.amount_cents)}
                      </small>
                    </div>
                    <span>
                      {x.remaining_cents < 0 ? "多" : "待"}{x.kind === "lend" ? "收" : "还"} ¥{" "}
                      {money(Math.abs(x.remaining_cents))}
                    </span>
                    {x.remaining_cents > 0 && <button aria-label={x.kind === "lend" ? "记录回款" : "记录还款"} title={x.kind === "lend" ? "记录回款" : "记录还款"}
                      className="text-button"
                      onClick={() => {
                        setEditor(settlementDraft(x));
                        setEditorMode("new");
                      }}
                    ><ArrowLeftRight size={18} aria-hidden="true" /></button>}
                  </div>
                ))}
            </section>
          </>
        )}
        {page === "settings" && state && <OrderSettings
          key={latestSettings?.id ?? "settings"} initialSection={latestSettings?.section}
          state={(latestSettings && serverSnapshot) || state} defaults={defaultCategories}
          onCategoryChange={value => queueMutation(categoryChange(value))}
          onPasswordChanged={() => { resetHistory(); session.passwordChanged(); setPassword(""); setPage("entry"); }}
          onEditAccount={setAccountEditor}
          onRenameAccountGroup={(id, name, expectedName) => queueMutation(accountGroupRename(id, name, expectedName))}
          onAccountGroupChange={async (id, value) => {
            if (id) await queueMutation(accountGroupDelete(id));
            else await queueMutation(accountGroupCreate({ ...value!, id: crypto.randomUUID() }));
          }}
          onDeleteAccount={account => queueMutation(accountDelete(account))}
          onSave={value => queueMutation(orderUpdate(value))} />}
        {page === "data" && state && (
          <DataPage
            state={state}
            onRefresh={async () => Boolean(await refresh())}
            onError={setError}
            onNotice={setNotice}
          />
        )}
        <footer>
          个人账本 · Asia/Shanghai <span>{storageError ? "有修改等待保存到本机" : blocked ? "有修改未能同步" : pendingCount ? `${pendingCount} 项已存本机，等待同步` : "本机与云端已同步"}</span>
          <DesktopDownloads />
        </footer>
      </motion.main>
      {queuePanel}
      {blockedEditor && state && (
        <EntryDialog
          key={blockedEditor.target.id}
          initial={blockedEditor.entry}
          editing={Boolean(blockedEditor.current)}
          recoveryQueued={blockedEditor.current ? blockedEditor.queued : undefined}
          recovering
          validationState={serverSnapshot ?? undefined}
          state={state}
          onClose={() => setBlockedEditor(null)}
          onSave={async value => {
            const change = entryRecoveryChange(blockedEditor.entry, Boolean(blockedEditor.current), value);
            await act({ kind: "edit", target: blockedEditor.target, change });
            setBlockedEditor(null);
          }}
        />
      )}
      {editor && state && (
        <EntryDialog
          key={editor.id}
          initial={editor}
          editing={editorMode === "edit"}
          copying={editorMode === "copy"}
          state={state}
          onClose={() => setEditor(null)}
          onSave={async (value) => {
            await saveEntry(value, editorMode === "edit");
            setEditor(null);
          }}
        />
      )}
      {accountEditor && (
        <AccountDialog
          initial={accountEditor}
          groups={((latestSettings && serverSnapshot) || state)?.account_groups ?? []}
          onClose={() => setAccountEditor(null)}
          onSave={async (value) => {
            const creating = !value.id;
            const account = creating ? {...value,id:crypto.randomUUID(),balance_cents:value.opening_cents} : {
              ...value,
              ...(value.target_balance_cents !== undefined && value.target_balance_cents !== value.expected_balance_cents
                ? {adjustment_id: crypto.randomUUID()} : {}),
            };
            await queueMutation(creating ? accountCreate(account) : accountUpdate(account));
            setAccountEditor(null);
          }}
        />
      )}
    </div>
  );
}
function Metric({
  label,
  value,
  note,
  tone,
  icon,
}: {
  label: string;
  value: number;
  note?: string;
  tone: string;
  icon?: React.ReactNode;
}) {
  return (
    <div className={"metric " + tone}>
      <div>
        <span>{label}</span>
        {icon}
      </div>
      <strong>
        <small>¥</small> {money(value)}
      </strong>
      <p>{note || "按交易实际发生日期统计"}</p>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <MotionConfig reducedMotion="user">
    <ControlTheme><App /></ControlTheme>
  </MotionConfig>,
);

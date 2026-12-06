import { RefreshCw } from "lucide-react";
import { motion } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import { EntryRecoveryComparison } from "./blocked-sync";
import { categoryLeaf } from "./category-groups";
import { AccountSelect, CategorySelect, StyledDate, StyledSelect } from "./controls";
import { afterInlineSave, parseAmount, submitDraft } from "./entry-draft";
import { categoryOptions, changeEntryKind, entryAccountOptions, entryRoles, initializeEntryDraft, kindLabel, kindOptions, referenceOptions } from "./entry-kinds";
import { LedgerDialog as Modal } from "./ledger-dialog";
import { money, today, type Entry, type State } from "./types";

export function EntryDialog({
  inline = false,
  recovering = false,
  copying = false,
  recoveryQueued,
  validationState,
  onRefresh,
  initial,
  editing,
  state,
  onClose,
  onSave,
}: {
  inline?: boolean;
  recovering?: boolean;
  copying?: boolean;
  recoveryQueued?: Entry;
  validationState?: State;
  onRefresh?: () => void;
  initial: Entry;
  editing: boolean;
  state: State;
  onClose: () => void;
  onSave: (entry: Entry) => Promise<void>;
}) {
  const { accounts, entries, category_catalog: catalog } = state;
  const favorites = state.ordering?.favorites ?? [];
  const newDraft = !editing && !recovering && !copying;
  const mode = copying ? "copy" : newDraft ? "new" : "edit";
  const [value, setValue] = useState(() => initializeEntryDraft(initial, state, mode)),
    [amount, setAmount] = useState(
      initial.amount_cents ? String(initial.amount_cents / 100) : "",
    ),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const kindMotionId = useId();
  const selectedAccount = accounts.find(account => account.id === value.account_id);
  const amountRef = useRef<HTMLInputElement>(null);
  const set = <K extends keyof Entry>(key: K, v: Entry[K]) =>
    setValue((old) => ({ ...old, [key]: v }));
  const roles = entryRoles(value);
  const options = categoryOptions(state, value);
  const sourceOptions = entryAccountOptions(state, value);
  useEffect(() => {
    if (!editing && !recovering && catalog && roles.category && !options.includes(value.category)) {
      setValue(old => ({ ...old, category: options[0] ?? "" }));
    }
  }, [catalog, value.kind, value.category, editing, recovering]);
  const amountField = (
      <label className="amount-input">
        金额（人民币）
        <div>
          <span>¥</span>
          <input
            aria-label="金额"
            id={inline ? "home-amount" : undefined}
            ref={amountRef}
            autoFocus
            required
            inputMode="decimal"
            placeholder="0.00"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
      </label>
  );
  let recoveryAmount = value.amount_cents;
  if (recoveryQueued) {
    const parsed = parseAmount(amount);
    if ("amountCents" in parsed) recoveryAmount = parsed.amountCents;
  }
  const saveLabel = recovering ? "保存并重新同步" : "记一笔";
  const form = (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        setBusy(true);
        try {
          const result = submitDraft({ draft: value, amountText: amount, state: validationState ?? state, mode });
          if ("error" in result) throw new Error(result.error);
          await onSave(result.entry);
          if (inline) {
            setValue(afterInlineSave(value));
            setAmount("");
            amountRef.current?.focus();
          }
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="entry-kinds">
        {inline && <h1 className="entry-inline-title">记一笔</h1>}
        {kindOptions(newDraft ? undefined : initial.kind).map(([k, v]) => (
          <button
            type="button"
            className={value.kind === k ? "selected" : ""}
            key={k}
            onClick={() => setValue(changeEntryKind(value, k, state))}
          >
            {value.kind === k && <motion.span className="kind-selection" layoutId={`entry-kind-${kindMotionId}`} transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }} />}
            <span className="kind-label">{v}</span>
          </button>
        ))}
      </div>
      {!inline && amountField}
        {roles.category && (
          <label className="entry-category">
            分类
            <CategorySelect options={options} value={value.category}
              onChange={e => set("category", e.target.value)} />
          </label>
        )}
      <div className="form-grid">
        <label>
          日期
          <StyledDate
            aria-label="日期"
            type="date"
            required
            max={today()}
            value={value.date}
            onChange={(e) => set("date", e.target.value)}
          />
        </label>
        <label>
          <span className="entry-account-heading">
            <span>{roles.account}</span>
            {selectedAccount && <span className="entry-account-balance" role="status" aria-live="polite"
              title={`${selectedAccount.name}当前余额`}>
              余额 <motion.strong key={`${selectedAccount.id}-${selectedAccount.balance_cents}`} initial={{ opacity: 0.35 }} animate={{ opacity: 1 }} transition={{ duration: 0.35 }} className={selectedAccount.balance_cents < 0 ? "negative-balance" : undefined}>
                ¥{money(selectedAccount.balance_cents)}
              </motion.strong>
            </span>}
          </span>
          <AccountSelect
            aria-label={roles.account}
            accounts={sourceOptions.accounts}
            groups={sourceOptions.accountGroups}
            value={value.account_id}
            onChange={(e) => set("account_id", e.target.value)}
          />
        </label>
        {roles.target && (
          <label className="full">
            {roles.target.label}
            <AccountSelect required aria-label={roles.target.label}
              accounts={entryAccountOptions(state, value, "to_account_id").accounts}
              groups={sourceOptions.accountGroups}
              value={value.to_account_id || ""} onChange={e => set("to_account_id", e.target.value)}
              placeholder={`请选择${roles.target.label}`} />
            <small>{roles.target.hint}</small>
          </label>
        )}
        {roles.legacySettlement && <small>此历史记录保留原借款关联，避免重复调整余额。</small>}
        {roles.reference && (
          <label className="full">
            关联原交易
            <StyledSelect
              required
              value={value.reference_id || ""}
              onChange={(e) => set("reference_id", e.target.value)}
            >
              <option value="">选择原始{kindLabel(roles.reference)}记录</option>
              {referenceOptions({ ...value, reference_id: initial.reference_id }, entries)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.date} · {x.counterparty || x.category} · ¥{" "}
                    {money(x.amount_cents)}
                  </option>
                ))}
            </StyledSelect>
            <small>退款在实际退款日抵扣原分类支出。</small>
          </label>
        )}
        {roles.counterparty && (
          <label className="full">
            往来对象
            <input
              required
              value={value.counterparty}
              onChange={(e) => set("counterparty", e.target.value)}
              placeholder="例如：张先生"
            />
          </label>
        )}
      </div>
      {inline && amountField}
      {inline && roles.category && favorites.some(p => options.includes(p)) && (
        <div className="favorite-shortcuts" role="group" aria-label="常用分类">
          <span className="favorite-caption">常用分类</span>
          {favorites.filter(p => options.includes(p)).slice(0, 9).map(path => (
            <button type="button" key={path} title={path} aria-pressed={value.category === path}
              className={value.category === path ? "selected" : ""}
              onClick={() => {set("category", path); amountRef.current?.focus();}}>
              {path.includes("/") ? categoryLeaf(path) : path}
            </button>
          ))}
        </div>
      )}
      {recovering && <label>备注<input value={value.memo} onChange={event => set("memo", event.target.value)} /></label>}
      {recovering && <label>商家<input value={value.merchant} onChange={event => set("merchant", event.target.value)} /></label>}
      {recoveryQueued && <EntryRecoveryComparison current={initial} queued={recoveryQueued}
        value={{ ...value, amount_cents: recoveryAmount }}
        accounts={accounts} entries={entries} onChoose={(key, source) => {
          if (key === "amount_cents") setAmount(String(source.amount_cents / 100));
          else set(key, source[key]);
        }} />}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="modal-footer">
        <small>
          {recovering && editing ? "保存后将用当前填写的内容更新服务器上的这笔流水。"
            : inline ? "Enter 保存 · 连续记账" : "保存失败时，输入内容会保留。"}
        </small>
        {inline && <button type="button" className="icon-button" aria-label="刷新账本" title="刷新账本" onClick={onRefresh}><RefreshCw size={18} /></button>}
        <button aria-label={busy ? "正在保存…" : saveLabel} title={busy ? "正在保存…" : saveLabel} className="primary" disabled={busy}>{busy ? "正在保存…" : saveLabel}</button>
      </div>
    </form>
  );
  return inline ? (
    form
  ) : (
    <Modal title={recovering ? "修改后重新同步" : editing ? "编辑交易" : "记一笔"} onClose={onClose}>
      {form}
    </Modal>
  );
}

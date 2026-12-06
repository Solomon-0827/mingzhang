import { Check } from "lucide-react";
import { useState } from "react";
import { StyledSelect } from "./controls";
import { LedgerDialog as Modal } from "./ledger-dialog";
import { cents, type Account } from "./types";

export function AccountDialog({
  initial,
  groups,
  onClose,
  onSave,
}: {
  initial: Account;
  groups: import("./types").AccountGroup[];
  onClose: () => void;
  onSave: (value: Account) => Promise<void>;
}) {
  const [value, setValue] = useState(() => {
    if (initial.id) return initial;
    const group = groups.find(g => g.id === initial.group_id) ?? groups.find(g => g.kind === initial.kind) ?? groups[0];
    return group ? {...initial,group_id:group.id,kind:group.kind} : initial;
  }),
    [amount, setAmount] = useState(String((initial.id ? initial.balance_cents : initial.opening_cents) / 100)),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <Modal title={initial.id ? "编辑账户" : "添加账户"} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!groups.length) return;
          setBusy(true);
          try {
            await onSave(initial.id
              ? { ...value, target_balance_cents: cents(amount), expected_balance_cents: initial.balance_cents }
              : { ...value, opening_cents: cents(amount) });
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          账户名称
          <input
            autoFocus
            required
            value={value.name}
            onChange={(e) => setValue({ ...value, name: e.target.value })}
            maxLength={60}
            placeholder="例如：招商银行"
          />
        </label>
        <label>
          账户类型
          <StyledSelect
            value={value.group_id || value.kind}
            onChange={(e) => {const group=groups.find(g=>g.id===e.target.value);if(group)setValue({ ...value, group_id:group.id, kind:group.kind });}}
          >
            {groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
          </StyledSelect>
        </label>
        <label>
          {initial.id ? "当前余额（元）" : "初始余额（元）"}
          <input
            required
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <small>
            填写账户实际余额，信用卡欠款填负数。修改后自动记录差额，不计入收入或支出。
          </small>
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {!groups.length && <p role="alert" className="error">请先在设置的账户管理中添加账户类型。</p>}
        <div className="modal-footer">
          <small>余额调整不计入收支，按回车保存。</small>
          <button aria-label="保存账户" title="保存账户" className="primary" disabled={busy || !groups.length}><Check size={18} aria-hidden="true" /></button>
        </div>
      </form>
    </Modal>
  );
}

import { ArrowLeftRight, Database, Download, FileUp, Import, ScanEye, Undo2 } from "lucide-react";
import { useState } from "react";
import { StyledSelect } from "./controls";
import { Empty } from "./empty";
import { api, money, type Entry, type State } from "./types";

type ImportInfo = {
  id: string;
  headers: string[];
  mapping: Record<string, string>;
  sample: string[][];
  count: number;
};
type Preview = {
  rows: {
    row: number;
    entry?: Entry;
    account?: string;
    duplicate: boolean;
    error: string;
  }[];
  new_accounts: Record<string, string>;
};
export function DataPage({
  state,
  onRefresh,
  onError,
  onNotice,
}: {
  state: State;
  onRefresh: () => Promise<boolean>;
  onError: (s: string) => void;
  onNotice: (s: string) => void;
}) {
  const [upload, setUpload] = useState<ImportInfo | null>(null),
    [preview, setPreview] = useState<Preview | null>(null),
    [selected, setSelected] = useState<number[]>([]),
    [busy, setBusy] = useState(false),
    [file, setFile] = useState<File | null>(null);
  async function action(fn: () => Promise<void>) {
    setBusy(true);
    onError("");
    try {
      await fn();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const fieldLabels: Record<string, string> = {
    date: "日期 *",
    kind: "收支类型 *",
    amount: "金额 *",
    account: "账户 *",
    to_account: "转入账户",
    category: "一级分类",
    subcategory: "二级分类",
    merchant: "商家",
    memo: "备注",
    currency: "币种",
  };
  return (
    <>
      <div className="two-columns">
        <section className="panel data-card">
          <span className="feature-icon">
            <Download />
          </span>
          <h2>导出与备份</h2>
          <p>
            CSV
            用于查看和分析；完整备份包含账户、流水、导入记录与账本密码的加密校验值。
          </p>
          <div className="button-row">
            <a className="secondary" href="/api/export.csv">
              <Download size={16} />
              导出流水 CSV
            </a>
            <a className="primary" href="/api/backup">
              <Database size={16} />
              下载完整备份
            </a>
          </div>
          <small>
            最近服务端备份：{state.backup_date || "尚未生成"}
            。请定期下载一份保存在其他设备。恢复需停止服务后执行恢复命令。
          </small>
        </section>
        <section className="panel data-card">
          <span className="feature-icon warm">
            <ArrowLeftRight />
          </span>
          <h2>迁入历史账本</h2>
          <p>
            支持 CSV /
            XLSX。先映射列、预览和排除重复，再确认导入。首版导入人民币收入、支出与转账。
          </p>
          <input
            aria-label="选择历史账单文件"
            type="file"
            accept=".csv,.xlsx"
            onChange={(e) => {
              setFile(e.target.files?.[0] || null);
              setUpload(null);
              setPreview(null);
            }}
          />
          <button aria-label={busy ? "正在处理…" : "读取文件"} title={busy ? "正在处理…" : "读取文件"}
            className="secondary"
            disabled={!file || busy}
            onClick={() =>
              action(async () => {
                const form = new FormData();
                form.append("file", file!);
                setUpload(await api<ImportInfo>("/imports/upload", form));
                setPreview(null);
              })
            }
          ><FileUp size={18} aria-hidden="true" /></button>
          <small>
            每次最多 5 MB、10,000 行。旧版 XLS 请先另存为 XLSX 或 CSV。
          </small>
        </section>
      </div>
      {upload && (
        <section className="panel">
          <div className="panel-head">
            <h2>1. 确认字段对应关系</h2>
            <span className="muted">识别到 {upload.count} 行</span>
          </div>
          <div className="mapping-grid">
            {Object.entries(fieldLabels).map(([key, label]) => (
              <label key={key}>
                {label}
                <StyledSelect
                  value={upload.mapping[key] || ""}
                  onChange={(e) => {
                    setUpload({
                      ...upload,
                      mapping: { ...upload.mapping, [key]: e.target.value },
                    });
                    setPreview(null);
                  }}
                >
                  <option value="">不导入此列</option>
                  {upload.headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </StyledSelect>
              </label>
            ))}
          </div>
          <div className="panel-actions">
            <button aria-label="生成导入预览" title="生成导入预览"
              className="primary"
              disabled={
                busy ||
                ["date", "kind", "amount", "account"].some(
                  (k) => !upload.mapping[k],
                )
              }
              onClick={() =>
                action(async () => {
                  const p = await api<Preview>(
                    `/imports/${upload.id}/preview`,
                    { mapping: upload.mapping },
                  );
                  setPreview(p);
                  setSelected(
                    p.rows
                      .filter((x) => !x.error && !x.duplicate)
                      .map((x) => x.row),
                  );
                })
              }
            ><ScanEye size={18} aria-hidden="true" /></button>
          </div>
        </section>
      )}
      {preview && upload && (
        <section className="panel">
          <div className="panel-head">
            <h2>2. 检查并确认导入</h2>
            <strong>已选 {selected.length} 笔</strong>
          </div>
          <div className="import-summary">
            重复 {preview.rows.filter((x) => x.duplicate).length} 笔 · 异常{" "}
            {preview.rows.filter((x) => x.error).length}{" "}
            笔。将按选中记录创建缺少的账户，期初余额为 0：
            {Object.keys(preview.new_accounts).join("、") || "无"}
            。同日同金额同内容的记录按疑似重复处理。
          </div>
          <div className="preview-table table-wrap">
            <table>
              <thead>
                <tr>
                  <th>选择</th>
                  <th>原行号</th>
                  <th>日期</th>
                  <th>账户 / 分类</th>
                  <th>金额</th>
                  <th>检查结果</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.row}>
                    <td>
                      <input
                        aria-label={`导入第${r.row}行`}
                        type="checkbox"
                        disabled={!!r.error || r.duplicate}
                        checked={selected.includes(r.row)}
                        onChange={(e) =>
                          setSelected(
                            e.target.checked
                              ? [...selected, r.row]
                              : selected.filter((x) => x !== r.row),
                          )
                        }
                      />
                    </td>
                    <td>{r.row}</td>
                    <td>{r.entry?.date || "—"}</td>
                    <td>
                      {r.account} / {r.entry?.category}
                    </td>
                    <td>{r.entry ? money(r.entry.amount_cents) : "—"}</td>
                    <td className={r.error ? "error" : "muted"}>
                      {r.error || (r.duplicate ? "疑似重复，已跳过" : "可导入")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="panel-actions">
            <button aria-label={`确认导入 ${selected.length} 笔`} title={`确认导入 ${selected.length} 笔`}
              className="primary"
              disabled={busy || !selected.length}
              onClick={() =>
                action(async () => {
                  const result = await api<{ count: number }>(
                    `/imports/${upload.id}/commit`,
                    { rows: selected },
                  );
                  setUpload(null);
                  setPreview(null);
                  if (!await onRefresh()) return;
                  onNotice(
                    `成功导入 ${result.count} 笔。可在下方撤销整个批次。`,
                  );
                })
              }
            ><Import size={18} aria-hidden="true" /></button>
          </div>
        </section>
      )}
      <section className="panel">
        <div className="panel-head">
          <h2>导入记录</h2>
          <span className="muted">撤销后流水进入回收站</span>
        </div>
        {state.imports.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>文件</th>
                  <th>时间（UTC）</th>
                  <th>状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {state.imports.map((x) => (
                  <tr key={x.id}>
                    <td>{x.name}</td>
                    <td>{x.created_at}</td>
                    <td>
                      {
                        {
                          preview: "未导入",
                          committed: "已导入",
                          rolled_back: "已撤销",
                        }[x.status]
                      }
                    </td>
                    <td>
                      {x.status === "committed" && (
                        <button aria-label="撤销此批次" title="撤销此批次"
                          className="text-button"
                          disabled={busy}
                          onClick={() =>
                            action(async () => {
                              await api(`/imports/${x.id}/rollback`, {});
                              if (!await onRefresh()) return;
                              onNotice("该批次已撤销；已创建的账户保留。");
                            })
                          }
                        ><Undo2 size={18} aria-hidden="true" /></button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty text="尚无历史账单导入记录" />
        )}
      </section>
    </>
  );
}

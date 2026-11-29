import React, { useState } from "react";
import { Cascader, ConfigProvider, DatePicker, Select } from "antd";
import { categoryGroups, categoryLeaf } from "./category-groups";
import { money } from "./types";
import type { Account, AccountGroup } from "./types";
import zhCN from "antd/locale/zh_CN";
import dayjs from "dayjs";
import "dayjs/locale/zh-cn";

dayjs.locale("zh-cn");

// Portalled menus must stay within the dialog's focus scope and outside its scrollable body.
function ledgerPopupContainer(trigger: HTMLElement) {
  return trigger.closest<HTMLElement>(".ledger-dialog-popup") ?? document.body;
}

export function ControlTheme({ children }: { children: React.ReactNode }) {
  return (
    <ConfigProvider
      locale={zhCN}
      theme={{
        token: {
          colorPrimary: "#4a5d4e",
          colorText: "#2a2724",
          colorBorder: "#d9d2c3",
          colorBgElevated: "#fffdf7",
          colorBgContainer: "#fffdf7",
          borderRadius: 10,
          controlHeight: 44,
          fontSize: 14,
          fontFamily: '"Playfair Display", "Noto Serif SC", "Songti SC", "STSong", serif',
          colorPrimaryBg: "#f3ecdd",
          boxShadowSecondary: "0 12px 36px rgba(51,45,30,.12)",
        },
        components: {
          Select: { optionSelectedBg: "#f3ecdd", optionHeight: 38 },
          DatePicker: { cellHeight: 34 },
        },
      }}
    >
      {children}
    </ConfigProvider>
  );
}

type Change = (event: { target: { value: string } }) => void;
export function StyledSelect({
  children,
  value,
  onChange,
  required,
  ...props
}: {
  children: React.ReactNode;
  value?: string;
  onChange: Change;
  required?: boolean;
  disabled?: boolean;
  size?: "small" | "middle" | "large";
  "aria-label"?: string;
}) {
  const options = React.Children.toArray(children)
    .filter(React.isValidElement)
    .map((child) => {
      const option = child as React.ReactElement<{
        value: string;
        children: React.ReactNode;
      }>;
      return { value: option.props.value, label: option.props.children };
    });
  return (
    <Select
      {...props}
      className="ledger-select"
      value={value}
      options={options}
      aria-required={required}
      virtual={false}
      onChange={(next) => onChange({ target: { value: next } })}
      getPopupContainer={(trigger) => trigger.parentElement!}
    />
  );
}

export function StyledDate({
  value,
  onChange,
  type,
  max,
  open,
  onOpenChange,
  ...props
}: {
  value: string;
  onChange: Change;
  type: "date" | "month";
  max?: string;
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  required?: boolean;
  size?: "small" | "middle" | "large";
  "aria-label"?: string;
}) {
  const [calendarOpen, setCalendarOpen] = useState(false);
  const changeCalendarOpen = (next: boolean) => {
    setCalendarOpen(next);
    onOpenChange?.(next);
  };
  const keepDialogOpen = (event: React.KeyboardEvent) => {
    if (event.key === "Escape" && (open ?? calendarOpen)) {
      event.stopPropagation();
    }
  };
  return (
    <DatePicker
      {...props}
      className="ledger-date"
      value={dayjs(value)}
      picker={type === "month" ? "month" : "date"}
      format={type === "month" ? "YYYY年MM月" : "YYYY年MM月DD日"}
      allowClear={false}
      inputReadOnly
      open={open}
      onOpenChange={changeCalendarOpen}
      onKeyDown={keepDialogOpen}
      panelRender={(panel) => (
        <div onClick={(event) => event.stopPropagation()}>{panel}</div>
      )}
      disabledDate={(date) => Boolean(max && date.format("YYYY-MM-DD") > max)}
      onChange={(date) => {
        if (date)
          onChange({
            target: {
              value: date.format(type === "month" ? "YYYY-MM" : "YYYY-MM-DD"),
            },
          });
      }}
      // Keep calendar clicks outside the surrounding label: otherwise native
      // label activation can focus the input and reopen the calendar.
      getPopupContainer={ledgerPopupContainer}
      styles={{ popup: { root: { zIndex: 1400 } } }}
    />
  );
}

export function CategorySelect({ options, value, onChange, disabled, "aria-label": label = "分类" }: {
  options: string[]; value: string; onChange: Change; disabled?: boolean; "aria-label"?: string;
}) {
  const groups = categoryGroups(options);
  const selected = groups.flatMap(group => group.items.map(item => ({
    group: group.name,
    item,
    standalone: group.items.length === 1 && !item.includes("/"),
  })))
    .find(item => item.item === value);
  return <Cascader
    className="ledger-select category-select category-cascader"
    popupClassName="category-cascader-popup"
    aria-label={label}
    value={selected ? selected.standalone ? [selected.item] : [selected.group, selected.item] : undefined}
    disabled={disabled}
    allowClear={false}
    expandTrigger="hover"
    showSearch
    placement="bottomLeft"
    options={groups.map(group => group.items.length === 1 && !group.items[0].includes("/")
      ? { value: group.items[0], label: group.items[0] }
      : {
          value: group.name,
          label: group.name,
          children: group.items.map(item => ({ value: item, label: categoryLeaf(item) })),
        })}
    displayRender={labels => labels.join(" / ")}
    onChange={next => {
      const item = next.at(-1);
      if (typeof item === "string") onChange({ target: { value: item } });
    }}
    getPopupContainer={ledgerPopupContainer}
    styles={{ popup: { root: { zIndex: 1400 } } }}
  />;
}

function categorySelectOptions(options: string[]) {
  return categoryGroups(options).map(group => ({ label: <strong className="category-heading">{group.name}</strong>,
      options: group.items.map(item => ({ value: item, searchText: item,
        label: <span className="category-option"><span className="category-parent">{group.name}</span><span>{categoryLeaf(item)}</span></span> })) }));
}

export function CategoryMultiSelect({ options, value, onChange }: {
  options: string[]; value: string[]; onChange: (value: string[]) => void;
}) {
  return <Select className="ledger-select category-select book-category-select"
    aria-label="清单分类" mode="multiple" size="small" placeholder="全部分类"
    value={value} onChange={onChange} options={categorySelectOptions(options)}
    allowClear maxTagCount="responsive" virtual={false} listHeight={420}
    showSearch optionFilterProp="searchText" popupMatchSelectWidth={300}
    getPopupContainer={trigger => trigger.parentElement!} />;
}

export function AccountSelect({ accounts, groups, value, onChange, disabled, required,
  "aria-label": label = "账户", placeholder = "请选择账户" }: {
  accounts: Account[];
  groups: AccountGroup[];
  value: string;
  onChange: Change;
  disabled?: boolean;
  required?: boolean;
  "aria-label"?: string;
  placeholder?: string;
}) {
  const availableGroups = groups.map(group => ({
    group,
    accounts: accounts.filter(account => (account.group_id || account.kind) === group.id),
  })).filter(group => group.accounts.length);
  const selectedGroup = availableGroups.find(group => group.accounts.some(account => account.id === value));
  return <Cascader
    className="ledger-select account-cascader"
    popupClassName="account-cascader-popup"
    aria-label={label}
    aria-required={required}
    value={selectedGroup ? [`group:${selectedGroup.group.id}`, value] : undefined}
    disabled={disabled}
    allowClear={false}
    expandTrigger="hover"
    showSearch={{
      filter: (query, path) => {
        return path.map(option => option.searchText).join(" ").toLowerCase().includes(query.trim().toLowerCase());
      },
      render: (_, path) => <>{path[0]?.label} / {path.at(-1)?.label}</>,
    }}
    placement="bottomLeft"
    placeholder={placeholder}
    options={availableGroups.map(({ group, accounts: children }) => ({
      value: `group:${group.id}`,
      label: group.name,
      searchText: group.name,
      children: children.map(account => ({
        value: account.id,
        searchText: account.name,
        label: <span className="account-cascade-option"><span>{account.name}</span><small>¥{money(account.balance_cents)}</small></span>,
      })),
    }))}
    displayRender={(_, selectedOptions) => {
      const account = accounts.find(item => item.id === selectedOptions?.at(-1)?.value);
      return account?.name || "";
    }}
    onChange={next => {
      const account = next.at(-1);
      if (typeof account === "string") onChange({ target: { value: account } });
    }}
    getPopupContainer={ledgerPopupContainer}
    styles={{ popup: { root: { zIndex: 1400 } } }}
  />;
}

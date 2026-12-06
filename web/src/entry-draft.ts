import { defaultCategories, entryError, initializeEntryDraft, validateEntries } from "./entry-kinds";
import { cents, today, type Entry } from "./types";

type DraftState = Parameters<typeof initializeEntryDraft>[1];
type DraftMode = Parameters<typeof initializeEntryDraft>[2];

export const blankEntry = (accountId = ""): Entry => ({
  id: crypto.randomUUID(),
  date: today(),
  kind: "expense",
  amount_cents: 0,
  account_id: accountId,
  to_account_id: null,
  category: defaultCategories[0],
  merchant: "",
  memo: "",
  counterparty: "",
  reference_id: null,
  version: 1,
  deleted: 0,
  remaining_cents: 0,
});

export function copyDraft(entry: Entry, state?: DraftState): Entry {
  const copy: Entry = { ...entry, id: crypto.randomUUID(), date: today(), version: 1 };
  // App assigns the identity on click. The dialog uses its snapshot to initialize the category when it opens.
  return state ? initializeEntryDraft(copy, state, "copy") : copy;
}

export function settlementDraft(outstanding: Pick<Entry, "id" | "kind" | "account_id" | "remaining_cents" | "counterparty">): Entry {
  return {
    ...blankEntry(outstanding.account_id),
    kind: outstanding.kind === "lend" ? "collect" : "repay",
    reference_id: outstanding.id,
    amount_cents: outstanding.remaining_cents,
    counterparty: outstanding.counterparty,
    category: "",
  };
}

export function afterInlineSave(saved: Entry): Entry {
  return {
    ...blankEntry(saved.account_id),
    kind: saved.kind,
    category: saved.category,
    date: saved.date,
  };
}

export function parseAmount(text: string): { amountCents: number } | { error: string } {
  try {
    return { amountCents: cents(text) };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

export function submitDraft({ draft, amountText, state, mode }: {
  draft: Entry;
  amountText?: string;
  state: DraftState;
  mode: DraftMode;
}): { entry: Entry } | { error: string } {
  const initialized = mode === "copy" ? initializeEntryDraft(draft, state, mode) : draft;
  const amount = amountText === undefined ? { amountCents: initialized.amount_cents } : parseAmount(amountText);
  if ("error" in amount) return amount;
  const entry = { ...initialized, amount_cents: amount.amountCents };
  const error = entryError(entry, state);
  return error ? { error } : { entry };
}

export function submitBulkDrafts(drafts: Entry[], amountText: string | undefined, state: DraftState):
  { entries: Entry[] } | { error: string } {
  let entries = drafts;
  if (amountText !== undefined && drafts.length) {
    const amount = parseAmount(amountText);
    if ("error" in amount) return amount;
    entries = drafts.map(entry => ({ ...entry, amount_cents: amount.amountCents }));
  }
  const error = validateEntries(entries, state);
  return error ? { error } : { entries };
}

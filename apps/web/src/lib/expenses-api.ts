import { apiFetch } from "./api";

export interface ExpenseCategory {
  id: string;
  name: string;
}

export interface ExpenseRecord {
  id: string;
  number: string;
  expenseDate: string;
  description: string;
  reference: string | null;
  amount: number;
  paymentMethod: string;
  paymentSourceId?: string | null;
  paymentSource?: "cash" | "bank";
  bankAccountId?: string | null;
  bankAccountName?: string | null;
  categoryId?: string | null;
  categoryName?: string | null;
  receiptPath?: string | null;
  hasReceipt?: boolean;
  noReceiptReason?: string | null;
  source?: "manual" | "reimbursement";
  expenseClaimId?: string | null;
  paymentSourceLabel?: string | null;
}

export interface ExpenseJournalLine {
  accountId: string;
  accountCode: string;
  accountName: string;
  label: string;
  debit: number;
  credit: number;
}

export interface ExpenseDetail extends ExpenseRecord {
  accountMoveId: string;
  paymentSource: "cash" | "bank";
  createdAt: string;
  updatedAt: string;
  recordedBy: { name: string | null; email: string | null } | null;
  reimbursement: {
    claimId: string;
    claimNumber: string | null;
    submitterName: string | null;
    submitterEmail: string | null;
    reimbursedByName: string | null;
    reimbursedByEmail: string | null;
    submittedAt: string | null;
    reimbursedAt: string | null;
  } | null;
  journal: {
    moveDate: string;
    name: string;
    reference: string | null;
    state: string;
    postedAt: string | null;
    journalCode: string;
    journalName: string;
    lines: ExpenseJournalLine[];
  } | null;
}

export interface ExpensesListResponse {
  summary: {
    monthTotal: number;
    monthCount: number;
    cashTotal: number;
    bankTotal: number;
  };
  expenses: ExpenseRecord[];
}

export function listExpenses() {
  return apiFetch<ExpensesListResponse>("/api/v1/expenses");
}

export function getExpense(id: string) {
  return apiFetch<ExpenseDetail>(`/api/v1/expenses/${id}`);
}

export function createExpense(input: {
  amount: number;
  expenseDate: string;
  description: string;
  paymentMethod: string;
  reference?: string;
    bankAccountId?: string;
    paymentSourceId?: string;
  categoryId?: string;
  noReceiptReason?: string;
}) {
  return apiFetch<{ id: string; number: string; reference: string | null }>(
    "/api/v1/expenses",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export function updateExpense(
  id: string,
  input: {
    amount?: number;
    expenseDate?: string;
    description?: string;
    paymentMethod?: string;
    reference?: string | null;
    bankAccountId?: string | null;
    paymentSourceId?: string | null;
    categoryId?: string | null;
    noReceiptReason?: string | null;
  },
) {
  return apiFetch<ExpenseRecord>(`/api/v1/expenses/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export interface ExpensePaymentSource {
  id: string;
  name: string;
  lastFour: string | null;
}

export const listExpensePaymentSources = () =>
  apiFetch<ExpensePaymentSource[]>("/api/v1/expense-payment-sources");
export const createExpensePaymentSource = (body: { name: string; lastFour?: string }) =>
  apiFetch<ExpensePaymentSource>("/api/v1/expense-payment-sources", { method: "POST", body: JSON.stringify(body) });
export const updateExpensePaymentSource = (id: string, body: { name: string; lastFour?: string }) =>
  apiFetch<ExpensePaymentSource>(`/api/v1/expense-payment-sources/${id}`, { method: "PATCH", body: JSON.stringify(body) });
export const deleteExpensePaymentSource = (id: string) =>
  apiFetch(`/api/v1/expense-payment-sources/${id}`, { method: "DELETE" });

export function deleteExpense(id: string) {
  return apiFetch(`/api/v1/expenses/${id}`, { method: "DELETE" });
}

export async function uploadExpenseReceipt(id: string, file: File) {
  const formData = new FormData();
  formData.append("receipt", file);

  const response = await fetch(`/api/v1/expenses/${id}/receipt`, {
    method: "POST",
    credentials: "include",
    body: formData,
  });

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const message =
      typeof body?.message === "string"
        ? body.message
        : response.statusText || "Upload failed";
    throw new Error(message);
  }

  return response.json() as Promise<{ receiptPath: string }>;
}

export function getExpenseReceiptUrl(id: string) {
  return `/api/v1/expenses/${id}/receipt`;
}

export function listExpenseCategories(params?: {
  search?: string;
  perPage?: number;
}) {
  const search = new URLSearchParams();
  if (params?.search) search.set("search", params.search);
  if (params?.perPage) search.set("perPage", String(params.perPage));
  const query = search.toString();
  return apiFetch<{
    data: ExpenseCategory[];
    meta: { page: number; perPage: number; total: number; totalPages: number };
  }>(`/api/v1/expense-categories${query ? `?${query}` : ""}`);
}

export function seedDefaultExpenseCategories() {
  return apiFetch<{ data: ExpenseCategory[] }>(
    "/api/v1/expense-categories/seed-default",
    { method: "POST" },
  );
}

export function createExpenseCategory(name: string) {
  return apiFetch<ExpenseCategory>("/api/v1/expense-categories", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export function updateExpenseCategory(id: string, name: string) {
  return apiFetch<ExpenseCategory>(`/api/v1/expense-categories/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ name }),
  });
}

export function archiveExpenseCategory(id: string) {
  return apiFetch<ExpenseCategory>(`/api/v1/expense-categories/${id}`, {
    method: "DELETE",
  });
}

export type CentralReceiptStatus =
  | "posted"
  | "submitted"
  | "approved"
  | "rejected"
  | "reimbursed";

export interface CentralReceiptRecord {
  id: string;
  recordType: "expense" | "expense_claim";
  source: "company_expense" | "staff_reimbursement";
  expenseId: string | null;
  expenseClaimId: string | null;
  number: string;
  claimNumber: string | null;
  expenseDate: string;
  description: string;
  reference: string | null;
  amount: number;
  categoryId: string | null;
  categoryName: string | null;
  paymentMethod: string | null;
  paymentSourceLabel: string | null;
  bankAccountName: string | null;
  status: CentralReceiptStatus;
  personName: string | null;
  personEmail: string | null;
  hasReceipt: boolean;
  receiptPath: string | null;
  receiptFileName: string | null;
  receiptKind: "image" | "pdf" | "other" | null;
  receiptUrl: string | null;
  downloadUrl: string | null;
  noReceiptReason: string | null;
  createdAt: string;
}

export interface CentralReceiptsResponse {
  summary: {
    totalRecords: number;
    withReceiptCount: number;
    missingReceiptCount: number;
    withReceiptAmount: number;
    missingReceiptAmount: number;
    companyExpenseReceiptsCount: number;
    staffClaimReceiptsCount: number;
  };
  receipts: CentralReceiptRecord[];
}

export function listCentralReceipts() {
  return apiFetch<CentralReceiptsResponse>("/api/v1/expenses/receipts");
}

export async function exportReceiptsZip(ids: string[]) {
  const response = await fetch("/api/v1/expenses/receipts/export-zip", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const message =
      typeof body?.message === "string"
        ? body.message
        : response.statusText || "Export failed";
    throw new Error(message);
  }

  const blob = await response.blob();
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const match = disposition.match(/filename="([^"]+)"/i);
  const fileName = match?.[1] ?? `receipts-${new Date().toISOString().slice(0, 10)}.zip`;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

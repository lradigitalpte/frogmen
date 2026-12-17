import { extname } from "node:path";
import AdmZip from "adm-zip";
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { alias } from "drizzle-orm/pg-core";
import { and, asc, desc, eq, isNotNull, isNull, ne, notInArray, sql } from "drizzle-orm";
import {
  accountMoveLines,
  accountMoves,
  bankAccounts,
  expenseCategories,
  expenseClaims,
  expensePaymentSources,
  expenses,
  glAccounts,
  journals,
  users,
  type Database,
} from "@frog1/db";
import { roundMoney } from "@frog1/shared";
import { AccountingService } from "../accounting/accounting.service";
import { DATABASE } from "../database/database.constants";
import { UploadsService } from "../uploads/uploads.service";
import { nextDocumentNumber } from "../sales/document-sequences";
import { ExpenseCategoriesService } from "./expense-categories.service";
import { parseNoReceiptReason } from "./no-receipt-reason";

@Injectable()
export class ExpensesService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly accountingService: AccountingService,
    private readonly expenseCategoriesService: ExpenseCategoriesService,
    private readonly uploadsService: UploadsService,
  ) {}

  async list(organizationId: string) {
    await this.expenseCategoriesService.seedDefaults(organizationId);
    await this.syncReimbursementLedgerEntries(organizationId);

    const now = new Date();
    const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;

    const rows = await this.db
      .select({
        expense: expenses,
        categoryName: expenseCategories.name,
        bankAccountName: bankAccounts.name,
        expenseClaimId: expenseClaims.id,
      })
      .from(expenses)
      .leftJoin(
        expenseCategories,
        eq(expenseCategories.id, expenses.categoryId),
      )
      .leftJoin(bankAccounts, eq(bankAccounts.id, expenses.bankAccountId))
      .leftJoin(
        expenseClaims,
        and(
          eq(expenseClaims.accountMoveId, expenses.accountMoveId),
          eq(expenseClaims.organizationId, organizationId),
          eq(expenseClaims.status, "reimbursed"),
          isNull(expenseClaims.deletedAt),
        ),
      )
      .where(
        and(
          eq(expenses.organizationId, organizationId),
          isNull(expenses.deletedAt),
        ),
      )
      .orderBy(desc(expenses.expenseDate), desc(expenses.createdAt))
      .limit(2000);

    let monthTotal = 0;
    let monthCount = 0;
    let cashTotal = 0;
    let bankTotal = 0;

    const expenseRows = rows.map((row) => {
      const amount = roundMoney(Number(row.expense.amount));
      const paymentSource =
        row.expense.paymentMethod === "cash"
          ? ("cash" as const)
          : ("bank" as const);
      const inMonth = row.expense.expenseDate >= monthStart;

      if (inMonth) {
        monthTotal += amount;
        monthCount += 1;
        if (paymentSource === "cash") cashTotal += amount;
        else bankTotal += amount;
      }

      return {
        id: row.expense.id,
        number: row.expense.number,
        expenseDate: row.expense.expenseDate,
        description: row.expense.description,
        reference: row.expense.reference,
        amount,
        paymentMethod: row.expense.paymentMethod,
        paymentSourceId: row.expense.paymentSourceId,
        paymentSource,
        bankAccountId: row.expense.bankAccountId,
        bankAccountName: row.bankAccountName,
        categoryId: row.expense.categoryId,
        categoryName: row.categoryName,
        receiptPath: row.expense.receiptPath,
        hasReceipt: Boolean(row.expense.receiptPath),
        noReceiptReason: row.expense.noReceiptReason,
        expenseClaimId: row.expenseClaimId,
        source: row.expenseClaimId ? ("reimbursement" as const) : ("manual" as const),
      };
    });

    return {
      summary: {
        monthTotal: roundMoney(monthTotal),
        monthCount,
        cashTotal: roundMoney(cashTotal),
        bankTotal: roundMoney(bankTotal),
      },
      expenses: expenseRows,
    };
  }

  async getById(organizationId: string, id: string) {
    const creatorUser = alias(users, "expense_creator");
    const claimSubmitter = alias(users, "claim_submitter");
    const claimReimburser = alias(users, "claim_reimburser");

    const [row] = await this.db
      .select({
        expense: expenses,
        categoryName: expenseCategories.name,
        bankAccountName: bankAccounts.name,
        paymentSourceName: expensePaymentSources.name,
        paymentSourceLastFour: expensePaymentSources.lastFour,
        creatorName: creatorUser.name,
        creatorEmail: creatorUser.email,
        expenseClaimId: expenseClaims.id,
        claimNumber: expenseClaims.number,
        claimSubmittedAt: expenseClaims.submittedAt,
        claimReimbursedAt: expenseClaims.reimbursedAt,
        claimSubmitterName: claimSubmitter.name,
        claimSubmitterEmail: claimSubmitter.email,
        claimReimburserName: claimReimburser.name,
        claimReimburserEmail: claimReimburser.email,
      })
      .from(expenses)
      .leftJoin(
        expenseCategories,
        eq(expenseCategories.id, expenses.categoryId),
      )
      .leftJoin(bankAccounts, eq(bankAccounts.id, expenses.bankAccountId))
      .leftJoin(
        expensePaymentSources,
        eq(expensePaymentSources.id, expenses.paymentSourceId),
      )
      .leftJoin(creatorUser, eq(creatorUser.id, expenses.createdBy))
      .leftJoin(
        expenseClaims,
        and(
          eq(expenseClaims.accountMoveId, expenses.accountMoveId),
          eq(expenseClaims.organizationId, organizationId),
          eq(expenseClaims.status, "reimbursed"),
          isNull(expenseClaims.deletedAt),
        ),
      )
      .leftJoin(
        claimSubmitter,
        eq(claimSubmitter.id, expenseClaims.submittedByUserId),
      )
      .leftJoin(
        claimReimburser,
        eq(claimReimburser.id, expenseClaims.reimbursedByUserId),
      )
      .where(
        and(
          eq(expenses.id, id),
          eq(expenses.organizationId, organizationId),
          isNull(expenses.deletedAt),
        ),
      )
      .limit(1);

    if (!row) {
      throw new NotFoundException("Expense not found");
    }

    const paymentSource =
      row.expense.paymentMethod === "cash"
        ? ("cash" as const)
        : ("bank" as const);

    const [moveHeader] = await this.db
      .select({
        moveDate: accountMoves.moveDate,
        name: accountMoves.name,
        reference: accountMoves.reference,
        state: accountMoves.state,
        postedAt: accountMoves.postedAt,
        journalCode: journals.code,
        journalName: journals.name,
      })
      .from(accountMoves)
      .innerJoin(journals, eq(journals.id, accountMoves.journalId))
      .where(
        and(
          eq(accountMoves.id, row.expense.accountMoveId),
          eq(accountMoves.organizationId, organizationId),
        ),
      )
      .limit(1);

    const journalLines = await this.db
      .select({
        accountId: glAccounts.id,
        accountCode: glAccounts.code,
        accountName: glAccounts.name,
        label: accountMoveLines.label,
        debit: accountMoveLines.debit,
        credit: accountMoveLines.credit,
        lineNumber: accountMoveLines.lineNumber,
      })
      .from(accountMoveLines)
      .innerJoin(glAccounts, eq(glAccounts.id, accountMoveLines.accountId))
      .where(eq(accountMoveLines.moveId, row.expense.accountMoveId))
      .orderBy(asc(accountMoveLines.lineNumber));

    const source = row.expenseClaimId
      ? ("reimbursement" as const)
      : ("manual" as const);

    return {
      id: row.expense.id,
      number: row.expense.number,
      expenseDate: row.expense.expenseDate,
      description: row.expense.description,
      reference: row.expense.reference,
      amount: roundMoney(Number(row.expense.amount)),
      paymentMethod: row.expense.paymentMethod,
      paymentSourceId: row.expense.paymentSourceId,
      paymentSource,
      paymentSourceLabel: row.paymentSourceName
        ? row.paymentSourceLastFour
          ? `${row.paymentSourceName} ····${row.paymentSourceLastFour}`
          : row.paymentSourceName
        : null,
      bankAccountId: row.expense.bankAccountId,
      bankAccountName: row.bankAccountName,
      categoryId: row.expense.categoryId,
      categoryName: row.categoryName,
      receiptPath: row.expense.receiptPath,
      hasReceipt: Boolean(row.expense.receiptPath),
      noReceiptReason: row.expense.noReceiptReason,
      accountMoveId: row.expense.accountMoveId,
      source,
      expenseClaimId: row.expenseClaimId,
      createdAt: row.expense.createdAt.toISOString(),
      updatedAt: row.expense.updatedAt.toISOString(),
      recordedBy:
        row.creatorName || row.creatorEmail
          ? {
              name: row.creatorName,
              email: row.creatorEmail,
            }
          : null,
      reimbursement:
        row.expenseClaimId && source === "reimbursement"
          ? {
              claimId: row.expenseClaimId,
              claimNumber: row.claimNumber,
              submitterName: row.claimSubmitterName,
              submitterEmail: row.claimSubmitterEmail,
              reimbursedByName: row.claimReimburserName,
              reimbursedByEmail: row.claimReimburserEmail,
              submittedAt: row.claimSubmittedAt?.toISOString() ?? null,
              reimbursedAt: row.claimReimbursedAt?.toISOString() ?? null,
            }
          : null,
      journal: moveHeader
        ? {
            moveDate: moveHeader.moveDate,
            name: moveHeader.name,
            reference: moveHeader.reference,
            state: moveHeader.state,
            postedAt: moveHeader.postedAt?.toISOString() ?? null,
            journalCode: moveHeader.journalCode,
            journalName: moveHeader.journalName,
            lines: journalLines.map((line) => ({
              accountId: line.accountId,
              accountCode: line.accountCode,
              accountName: line.accountName,
              label: line.label,
              debit: roundMoney(Number(line.debit)),
              credit: roundMoney(Number(line.credit)),
            })),
          }
        : null,
    };
  }

  async createLedgerEntryFromReimbursedClaim(
    organizationId: string,
    userId: string | undefined,
    claim: {
      number: string;
      accountMoveId: string;
      categoryId: string | null;
      description: string;
      reference: string | null;
      amount: string;
      expenseDate: string;
      paymentMethod: string;
      bankAccountId: string | null;
      receiptPath: string | null;
      noReceiptReason: string | null;
    },
  ) {
    const [existing] = await this.db
      .select({ id: expenses.id })
      .from(expenses)
      .where(
        and(
          eq(expenses.organizationId, organizationId),
          eq(expenses.accountMoveId, claim.accountMoveId),
          isNull(expenses.deletedAt),
        ),
      )
      .limit(1);

    if (existing) {
      return existing;
    }

    const description = claim.description.startsWith("Reimbursement:")
      ? claim.description
      : `Reimbursement: ${claim.description}`;

    const [created] = await this.db
      .insert(expenses)
      .values({
        organizationId,
        accountMoveId: claim.accountMoveId,
        number: claim.number,
        categoryId: claim.categoryId,
        description,
        reference: claim.reference,
        amount: claim.amount,
        expenseDate: claim.expenseDate,
        paymentMethod: claim.paymentMethod,
        bankAccountId: claim.bankAccountId,
        receiptPath: claim.receiptPath,
        noReceiptReason: claim.noReceiptReason,
        createdBy: userId ?? null,
      })
      .returning();

    return created;
  }

  private async syncReimbursementLedgerEntries(organizationId: string) {
    // Expenses created from claims by older code lost the claim category and receipt — fill them in.
    await this.db.execute(sql`
      update expenses e
      set category_id = coalesce(e.category_id, c.category_id),
          receipt_path = coalesce(e.receipt_path, c.receipt_path),
          updated_at = now()
      from expense_claims c
      where e.organization_id = ${organizationId}
        and c.organization_id = e.organization_id
        and c.account_move_id = e.account_move_id
        and c.status = 'reimbursed'
        and e.deleted_at is null
        and (
          (e.category_id is null and c.category_id is not null)
          or (e.receipt_path is null and c.receipt_path is not null)
        )
    `);

    const linkedExpenseMoves = await this.db
      .select({ accountMoveId: expenses.accountMoveId })
      .from(expenses)
      .where(
        and(
          eq(expenses.organizationId, organizationId),
          isNull(expenses.deletedAt),
        ),
      );

    const linkedMoveIds = linkedExpenseMoves
      .map((row) => row.accountMoveId)
      .filter(Boolean);

    const missingClaims = await this.db
      .select()
      .from(expenseClaims)
      .where(
        and(
          eq(expenseClaims.organizationId, organizationId),
          eq(expenseClaims.status, "reimbursed"),
          isNull(expenseClaims.deletedAt),
          isNotNull(expenseClaims.accountMoveId),
          isNotNull(expenseClaims.paymentMethod),
          linkedMoveIds.length
            ? notInArray(expenseClaims.accountMoveId, linkedMoveIds)
            : undefined,
        ),
      )
      .limit(100);

    for (const claim of missingClaims) {
      if (!claim.accountMoveId || !claim.paymentMethod) continue;

      await this.createLedgerEntryFromReimbursedClaim(
        organizationId,
        claim.reimbursedByUserId ?? undefined,
        {
        number: claim.number,
        accountMoveId: claim.accountMoveId,
        categoryId: claim.categoryId,
        description: claim.description,
        reference: claim.reference,
        amount: claim.amount,
        expenseDate: claim.expenseDate,
        paymentMethod: claim.paymentMethod,
        bankAccountId: claim.bankAccountId,
        receiptPath: claim.receiptPath,
        noReceiptReason: claim.noReceiptReason,
      });
    }
  }

  async create(
    organizationId: string,
    userId: string | undefined,
    input: {
      amount: number;
      expenseDate: string;
      description: string;
      paymentMethod: string;
      reference?: string;
      bankAccountId?: string;
      paymentSourceId?: string;
      categoryId?: string;
      noReceiptReason?: string;
    },
  ) {
    const noReceiptReason = parseNoReceiptReason(input.noReceiptReason);
    const description = input.description.trim();
    if (!description) {
      throw new BadRequestException("Description is required");
    }

    const amount = roundMoney(input.amount);
    if (!amount || amount <= 0) {
      throw new BadRequestException("Amount must be greater than zero");
    }

    if (input.categoryId) {
      const [category] = await this.db
        .select({ id: expenseCategories.id })
        .from(expenseCategories)
        .where(
          and(
            eq(expenseCategories.id, input.categoryId),
            eq(expenseCategories.organizationId, organizationId),
            isNull(expenseCategories.deletedAt),
          ),
        )
        .limit(1);
      if (!category) {
        throw new BadRequestException("Expense category not found");
      }
    }

    const number = await nextDocumentNumber(
      this.db,
      organizationId,
      "expense",
      "EXP-",
    );

    const moveId = await this.accountingService.postExpenseJournal(
      organizationId,
      {
        amount,
        expenseDate: input.expenseDate,
        description,
        paymentMethod: input.paymentMethod,
        reference: number,
        bankAccountId: input.bankAccountId,
      },
    );

    const [created] = await this.db
      .insert(expenses)
      .values({
        organizationId,
        accountMoveId: moveId,
        number,
        categoryId: input.categoryId ?? null,
        description,
        reference: input.reference?.trim() || null,
        noReceiptReason,
        amount: String(amount),
        expenseDate: input.expenseDate,
        paymentMethod: input.paymentMethod,
        paymentSourceId: input.paymentSourceId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        createdBy: userId ?? null,
      })
      .returning();

    return {
      id: created.id,
      number: created.number,
      reference: created.reference,
    };
  }

  private async assertManualExpense(organizationId: string, accountMoveId: string) {
    const [claim] = await this.db
      .select({ id: expenseClaims.id })
      .from(expenseClaims)
      .where(
        and(
          eq(expenseClaims.organizationId, organizationId),
          eq(expenseClaims.accountMoveId, accountMoveId),
          eq(expenseClaims.status, "reimbursed"),
          isNull(expenseClaims.deletedAt),
        ),
      )
      .limit(1);

    if (claim) {
      throw new BadRequestException(
        "Staff reimbursement entries are managed from Expense reimbursements",
      );
    }
  }

  async update(
    organizationId: string,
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
    const existing = await this.getById(organizationId, id);
    await this.assertManualExpense(organizationId, existing.accountMoveId);

    const amount =
      input.amount !== undefined ? roundMoney(input.amount) : existing.amount;
    const expenseDate = input.expenseDate ?? existing.expenseDate;
    const description = (input.description ?? existing.description).trim();
    const paymentMethod = input.paymentMethod ?? existing.paymentMethod;
    const bankAccountId =
      input.bankAccountId !== undefined
        ? input.bankAccountId
        : existing.bankAccountId;
    const paymentSourceId = input.paymentSourceId !== undefined
      ? input.paymentSourceId
      : existing.paymentSourceId;
    const categoryId =
      input.categoryId !== undefined ? input.categoryId : existing.categoryId;
    const reference =
      input.reference !== undefined ? input.reference : existing.reference;

    // Validated before any journal is touched; a receipt on file needs no reason.
    const noReceiptReason = existing.receiptPath
      ? null
      : input.noReceiptReason !== undefined
        ? parseNoReceiptReason(input.noReceiptReason)
        : existing.noReceiptReason;

    if (!description) {
      throw new BadRequestException("Description is required");
    }
    if (!amount || amount <= 0) {
      throw new BadRequestException("Amount must be greater than zero");
    }

    const financialChanged =
      amount !== existing.amount ||
      expenseDate !== existing.expenseDate ||
      paymentMethod !== existing.paymentMethod ||
      bankAccountId !== existing.bankAccountId;

    let accountMoveId = existing.accountMoveId;

    if (financialChanged) {
      await this.accountingService.reverseJournalMove(
        organizationId,
        existing.accountMoveId,
        `Reversal ${existing.number}`,
      );

      accountMoveId = await this.accountingService.postExpenseJournal(
        organizationId,
        {
          amount,
          expenseDate,
          description,
          paymentMethod,
          reference: existing.number,
          bankAccountId: bankAccountId ?? undefined,
        },
      );
    } else {
      await this.accountingService.updateJournalMoveMetadata(
        organizationId,
        existing.accountMoveId,
        { name: description },
      );
    }

    const [updated] = await this.db
      .update(expenses)
      .set({
        accountMoveId,
        categoryId: categoryId ?? null,
        description,
        reference: reference?.trim() || null,
        noReceiptReason,
        amount: String(amount),
        expenseDate,
        paymentMethod,
        paymentSourceId: paymentSourceId ?? null,
        bankAccountId: bankAccountId ?? null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(expenses.id, id),
          eq(expenses.organizationId, organizationId),
          isNull(expenses.deletedAt),
        ),
      )
      .returning();

    return this.getById(organizationId, updated.id);
  }

  async remove(organizationId: string, id: string) {
    const existing = await this.getById(organizationId, id);
    await this.assertManualExpense(organizationId, existing.accountMoveId);

    await this.accountingService.reverseJournalMove(
      organizationId,
      existing.accountMoveId,
      `Void ${existing.number}`,
    );

    const [deleted] = await this.db
      .update(expenses)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(expenses.id, id),
          eq(expenses.organizationId, organizationId),
          isNull(expenses.deletedAt),
        ),
      )
      .returning();

    if (existing.receiptPath) {
      await this.uploadsService.deleteStoredFile(existing.receiptPath);
    }

    return deleted;
  }

  async uploadReceipt(
    organizationId: string,
    id: string,
    file: Express.Multer.File,
  ) {
    const existing = await this.getById(organizationId, id);

    if (existing.receiptPath) {
      await this.uploadsService.deleteStoredFile(existing.receiptPath);
    }

    const receiptPath = await this.uploadsService.saveExpenseReceipt(
      organizationId,
      id,
      file,
    );

    await this.db
      .update(expenses)
      .set({ receiptPath, noReceiptReason: null, updatedAt: new Date() })
      .where(eq(expenses.id, id));

    return { receiptPath };
  }

  getReceiptPath(organizationId: string, id: string) {
    return this.getById(organizationId, id).then((expense) => {
      if (!expense.receiptPath) {
        throw new NotFoundException("Receipt not found");
      }
      return expense.receiptPath;
    });
  }

  private classifyReceiptPath(receiptPath: string | null | undefined): {
    fileName: string | null;
    kind: "image" | "pdf" | "other" | null;
  } {
    if (!receiptPath) {
      return { fileName: null, kind: null };
    }
    const parts = receiptPath.split("/");
    const fileName = parts[parts.length - 1] || "receipt";
    const ext = extname(fileName).toLowerCase();
    if ([".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"].includes(ext)) {
      return { fileName, kind: "image" };
    }
    if (ext === ".pdf") {
      return { fileName, kind: "pdf" };
    }
    return { fileName, kind: "other" };
  }

  private buildDownloadFileName(
    expenseDate: string,
    number: string,
    description: string,
    receiptPath: string,
  ) {
    const ext = extname(receiptPath).toLowerCase() || ".bin";
    const slug = description
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40);
    const safeNumber = number.replace(/[^a-zA-Z0-9_-]+/g, "-");
    const safeDate = expenseDate.slice(0, 10);
    return `${safeDate}_${safeNumber}${slug ? `_${slug}` : ""}${ext}`;
  }

  async listReceipts(organizationId: string) {
    await this.expenseCategoriesService.seedDefaults(organizationId);
    await this.syncReimbursementLedgerEntries(organizationId);

    const creatorUser = alias(users, "receipt_expense_creator");
    const linkedClaimSubmitter = alias(users, "receipt_linked_claim_submitter");
    const claimSubmitter = alias(users, "receipt_claim_submitter");

    const expenseRows = await this.db
      .select({
        expense: expenses,
        categoryName: expenseCategories.name,
        bankAccountName: bankAccounts.name,
        paymentSourceName: expensePaymentSources.name,
        paymentSourceLastFour: expensePaymentSources.lastFour,
        creatorName: creatorUser.name,
        creatorEmail: creatorUser.email,
        claimId: expenseClaims.id,
        claimNumber: expenseClaims.number,
        claimReceiptPath: expenseClaims.receiptPath,
        claimNoReceiptReason: expenseClaims.noReceiptReason,
        claimSubmitterName: linkedClaimSubmitter.name,
        claimSubmitterEmail: linkedClaimSubmitter.email,
      })
      .from(expenses)
      .leftJoin(
        expenseCategories,
        eq(expenseCategories.id, expenses.categoryId),
      )
      .leftJoin(bankAccounts, eq(bankAccounts.id, expenses.bankAccountId))
      .leftJoin(
        expensePaymentSources,
        eq(expensePaymentSources.id, expenses.paymentSourceId),
      )
      .leftJoin(creatorUser, eq(creatorUser.id, expenses.createdBy))
      .leftJoin(
        expenseClaims,
        and(
          eq(expenseClaims.accountMoveId, expenses.accountMoveId),
          eq(expenseClaims.organizationId, organizationId),
          eq(expenseClaims.status, "reimbursed"),
          isNull(expenseClaims.deletedAt),
        ),
      )
      .leftJoin(
        linkedClaimSubmitter,
        eq(linkedClaimSubmitter.id, expenseClaims.submittedByUserId),
      )
      .where(
        and(
          eq(expenses.organizationId, organizationId),
          isNull(expenses.deletedAt),
        ),
      )
      .orderBy(desc(expenses.expenseDate), desc(expenses.createdAt))
      .limit(2000);

    const linkedClaimIds = new Set<string>();
    const items: Array<{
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
      status: "posted" | "submitted" | "approved" | "rejected" | "reimbursed";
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
    }> = [];

    for (const row of expenseRows) {
      if (row.claimId) {
        linkedClaimIds.add(row.claimId);
      }
      const receiptPath = row.expense.receiptPath ?? row.claimReceiptPath ?? null;
      const noReceiptReason =
        row.expense.noReceiptReason ?? row.claimNoReceiptReason ?? null;
      const { fileName, kind } = this.classifyReceiptPath(receiptPath);
      const isReimbursement = Boolean(row.claimId);
      const paymentSourceLabel = row.paymentSourceName
        ? row.paymentSourceLastFour
          ? `${row.paymentSourceName} •••• ${row.paymentSourceLastFour}`
          : row.paymentSourceName
        : null;

      items.push({
        id: `exp:${row.expense.id}`,
        recordType: "expense",
        source: isReimbursement ? "staff_reimbursement" : "company_expense",
        expenseId: row.expense.id,
        expenseClaimId: row.claimId ?? null,
        number: row.expense.number,
        claimNumber: row.claimNumber ?? null,
        expenseDate: row.expense.expenseDate,
        description: row.expense.description,
        reference: row.expense.reference,
        amount: roundMoney(Number(row.expense.amount)),
        categoryId: row.expense.categoryId,
        categoryName: row.categoryName,
        paymentMethod: row.expense.paymentMethod,
        paymentSourceLabel,
        bankAccountName: row.bankAccountName,
        status: isReimbursement ? "reimbursed" : "posted",
        personName: isReimbursement
          ? row.claimSubmitterName ?? row.creatorName ?? null
          : row.creatorName ?? null,
        personEmail: isReimbursement
          ? row.claimSubmitterEmail ?? row.creatorEmail ?? null
          : row.creatorEmail ?? null,
        hasReceipt: Boolean(receiptPath),
        receiptPath,
        receiptFileName: fileName,
        receiptKind: kind,
        receiptUrl: receiptPath
          ? `/api/v1/expenses/receipts/file/expense/${row.expense.id}`
          : null,
        downloadUrl: receiptPath
          ? `/api/v1/expenses/receipts/file/expense/${row.expense.id}?download=1`
          : null,
        noReceiptReason,
        createdAt: row.expense.createdAt.toISOString(),
      });
    }

    const claimRows = await this.db
      .select({
        claim: expenseClaims,
        categoryName: expenseCategories.name,
        bankAccountName: bankAccounts.name,
        submitterName: claimSubmitter.name,
        submitterEmail: claimSubmitter.email,
      })
      .from(expenseClaims)
      .leftJoin(
        expenseCategories,
        eq(expenseCategories.id, expenseClaims.categoryId),
      )
      .leftJoin(bankAccounts, eq(bankAccounts.id, expenseClaims.bankAccountId))
      .leftJoin(
        claimSubmitter,
        eq(claimSubmitter.id, expenseClaims.submittedByUserId),
      )
      .where(
        and(
          eq(expenseClaims.organizationId, organizationId),
          isNull(expenseClaims.deletedAt),
          ne(expenseClaims.status, "draft"),
        ),
      )
      .orderBy(desc(expenseClaims.expenseDate), desc(expenseClaims.createdAt))
      .limit(2000);

    for (const row of claimRows) {
      if (linkedClaimIds.has(row.claim.id)) {
        continue;
      }
      const receiptPath = row.claim.receiptPath ?? null;
      const { fileName, kind } = this.classifyReceiptPath(receiptPath);
      const status = (
        ["submitted", "approved", "rejected", "reimbursed"].includes(
          row.claim.status,
        )
          ? row.claim.status
          : "submitted"
      ) as "submitted" | "approved" | "rejected" | "reimbursed";

      items.push({
        id: `claim:${row.claim.id}`,
        recordType: "expense_claim",
        source: "staff_reimbursement",
        expenseId: null,
        expenseClaimId: row.claim.id,
        number: row.claim.number,
        claimNumber: row.claim.number,
        expenseDate: row.claim.expenseDate,
        description: row.claim.description,
        reference: row.claim.reference,
        amount: roundMoney(Number(row.claim.amount)),
        categoryId: row.claim.categoryId,
        categoryName: row.categoryName,
        paymentMethod: row.claim.paymentMethod,
        paymentSourceLabel: null,
        bankAccountName: row.bankAccountName,
        status,
        personName: row.submitterName ?? null,
        personEmail: row.submitterEmail ?? null,
        hasReceipt: Boolean(receiptPath),
        receiptPath,
        receiptFileName: fileName,
        receiptKind: kind,
        receiptUrl: receiptPath
          ? `/api/v1/expenses/receipts/file/expense_claim/${row.claim.id}`
          : null,
        downloadUrl: receiptPath
          ? `/api/v1/expenses/receipts/file/expense_claim/${row.claim.id}?download=1`
          : null,
        noReceiptReason: row.claim.noReceiptReason,
        createdAt: row.claim.createdAt.toISOString(),
      });
    }

    items.sort((a, b) => {
      if (a.expenseDate !== b.expenseDate) {
        return b.expenseDate.localeCompare(a.expenseDate);
      }
      return b.createdAt.localeCompare(a.createdAt);
    });

    let withReceiptCount = 0;
    let missingReceiptCount = 0;
    let withReceiptAmount = 0;
    let missingReceiptAmount = 0;
    let companyExpenseReceiptsCount = 0;
    let staffClaimReceiptsCount = 0;

    for (const item of items) {
      if (item.hasReceipt) {
        withReceiptCount += 1;
        withReceiptAmount += item.amount;
        if (item.source === "company_expense") {
          companyExpenseReceiptsCount += 1;
        } else {
          staffClaimReceiptsCount += 1;
        }
      } else {
        missingReceiptCount += 1;
        missingReceiptAmount += item.amount;
      }
    }

    return {
      summary: {
        totalRecords: items.length,
        withReceiptCount,
        missingReceiptCount,
        withReceiptAmount: roundMoney(withReceiptAmount),
        missingReceiptAmount: roundMoney(missingReceiptAmount),
        companyExpenseReceiptsCount,
        staffClaimReceiptsCount,
      },
      receipts: items,
    };
  }

  async getCentralReceiptFile(
    organizationId: string,
    recordType: string,
    id: string,
  ) {
    if (recordType === "expense") {
      const [row] = await this.db
        .select({
          expense: expenses,
          claimReceiptPath: expenseClaims.receiptPath,
        })
        .from(expenses)
        .leftJoin(
          expenseClaims,
          and(
            eq(expenseClaims.accountMoveId, expenses.accountMoveId),
            eq(expenseClaims.organizationId, organizationId),
            isNull(expenseClaims.deletedAt),
          ),
        )
        .where(
          and(
            eq(expenses.id, id),
            eq(expenses.organizationId, organizationId),
            isNull(expenses.deletedAt),
          ),
        )
        .limit(1);

      const receiptPath = row?.expense.receiptPath ?? row?.claimReceiptPath ?? null;
      if (!row || !receiptPath) {
        throw new NotFoundException("Receipt not found");
      }

      const file = await this.uploadsService.getExpenseReceiptStream(
        organizationId,
        receiptPath,
      );
      return {
        ...file,
        downloadName: this.buildDownloadFileName(
          row.expense.expenseDate,
          row.expense.number,
          row.expense.description,
          receiptPath,
        ),
      };
    }

    if (recordType === "expense_claim") {
      const [claim] = await this.db
        .select()
        .from(expenseClaims)
        .where(
          and(
            eq(expenseClaims.id, id),
            eq(expenseClaims.organizationId, organizationId),
            isNull(expenseClaims.deletedAt),
          ),
        )
        .limit(1);

      if (!claim || !claim.receiptPath) {
        throw new NotFoundException("Receipt not found");
      }

      const file = await this.uploadsService.getExpenseReceiptStream(
        organizationId,
        claim.receiptPath,
      );
      return {
        ...file,
        downloadName: this.buildDownloadFileName(
          claim.expenseDate,
          claim.number,
          claim.description,
          claim.receiptPath,
        ),
      };
    }

    throw new BadRequestException("Invalid receipt record type");
  }

  async exportReceiptsZip(organizationId: string, ids: string[]) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new BadRequestException("Select at least one receipt to export");
    }
    if (ids.length > 200) {
      throw new BadRequestException("You can export up to 200 receipts at once");
    }

    const idSet = new Set(ids);
    const { receipts } = await this.listReceipts(organizationId);
    const targets = receipts.filter(
      (item) => idSet.has(item.id) && item.hasReceipt && item.receiptPath,
    );

    if (targets.length === 0) {
      throw new NotFoundException("No uploaded receipts found for selection");
    }

    const zip = new AdmZip();
    const usedNames = new Map<string, number>();

    for (const item of targets) {
      if (!item.receiptPath) continue;
      try {
        const { buffer } = await this.uploadsService.getExpenseReceiptStream(
          organizationId,
          item.receiptPath,
        );
        const baseName = this.buildDownloadFileName(
          item.expenseDate,
          item.number,
          item.description,
          item.receiptPath,
        );
        const seen = usedNames.get(baseName) ?? 0;
        usedNames.set(baseName, seen + 1);
        const entryName =
          seen === 0
            ? baseName
            : baseName.replace(/(\.[^.]+)$/, `_${seen + 1}$1`);
        zip.addFile(entryName, buffer);
      } catch {
        // Skip files missing from storage without failing the entire export.
      }
    }

    if (zip.getEntries().length === 0) {
      throw new NotFoundException("No readable receipt files found in storage");
    }

    return zip.toBuffer();
  }
}

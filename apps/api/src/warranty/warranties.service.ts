import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  and,
  count,
  desc,
  eq,
  asc,
  ilike,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import {
  customers,
  deliveryNotes,
  invoiceLines,
  invoices,
  productUnits,
  products,
  salesOrderLines,
  salesOrders,
  warrantyPolicies,
  warrantyRegistrations,
  type Database,
} from "@frog1/db";
import type {
  ConfirmWarrantyDeliveryDto,
  CreateWarrantyDto,
  ListWarrantiesQuery,
  SearchSalesQuery,
  SetSalesLinesWarrantyDto,
  UpdateWarrantyDto,
  VoidWarrantyDto,
} from "./dto/warranty.dto";
import { WarrantyPoliciesService } from "./warranty-policies.service";
import {
  addMonthsToDate,
  computeDaysLeft,
  formatDateOnly,
  resolveWarrantyStatus,
} from "./warranty.utils";
import { DATABASE } from "../database/database.constants";

@Injectable()
export class WarrantiesService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly warrantyPoliciesService: WarrantyPoliciesService,
  ) {}

  private enrichRegistration(
    row: typeof warrantyRegistrations.$inferSelect & {
      policyName?: string | null;
      policyDurationMonths?: number | null;
      customerDisplayName?: string | null;
      productDisplayName?: string | null;
      invoiceNumber?: string | null;
      deliveryNoteNumber?: string | null;
    },
  ) {
    const status = resolveWarrantyStatus(row.endsAt, row.status);
    const daysLeft = computeDaysLeft(row.endsAt);

    return {
      ...row,
      status,
      daysLeft,
      displayProductName:
        row.productDisplayName ?? row.productName ?? "Unknown product",
      displayCustomerName:
        row.customerDisplayName ?? row.customerName ?? "Unknown customer",
      policy: row.policyName
        ? {
            id: row.policyId,
            name: row.policyName,
            durationMonths: row.policyDurationMonths ?? 0,
          }
        : undefined,
      invoiceNumber: row.invoiceNumber ?? null,
      deliveryNoteNumber: row.deliveryNoteNumber ?? null,
    };
  }

  async list(organizationId: string, query: ListWarrantiesQuery) {
    const page = Math.max(query.page ?? 1, 1);
    const perPage = Math.min(Math.max(query.perPage ?? 50, 1), 200);
    const offset = (page - 1) * perPage;

    const filters: SQL[] = [
      eq(warrantyRegistrations.organizationId, organizationId),
    ];

    if (query.productId) {
      filters.push(eq(warrantyRegistrations.productId, query.productId));
    }

    if (query.productUnitId) {
      filters.push(eq(warrantyRegistrations.productUnitId, query.productUnitId));
    }

    if (query.invoiceId) {
      filters.push(eq(warrantyRegistrations.invoiceId, query.invoiceId));
    }

    // Status is derived from the stored status plus the end date (see
    // resolveWarrantyStatus), so filter in SQL to keep totals and paging right.
    const today = sql`(now() at time zone 'utc')::date`;
    const reg = warrantyRegistrations;
    const statusSql = {
      voided: sql`${reg.status} = 'voided'`,
      pending_delivery: sql`${reg.status} <> 'voided' and (${reg.status} = 'pending_delivery' or ${reg.endsAt} is null)`,
      expired: sql`${reg.status} not in ('voided', 'pending_delivery') and ${reg.endsAt} < ${today}`,
      active: sql`${reg.status} not in ('voided', 'pending_delivery') and ${reg.endsAt} >= ${today}`,
      expiring: sql`${reg.status} not in ('voided', 'pending_delivery') and ${reg.endsAt} >= ${today} and ${reg.endsAt} <= ${today} + 30`,
    };

    if (query.search?.trim()) {
      const term = `%${query.search.trim()}%`;
      filters.push(
        or(
          ilike(warrantyRegistrations.productName, term),
          ilike(warrantyRegistrations.serialNumber, term),
          ilike(warrantyRegistrations.customerName, term),
          ilike(products.name, term),
          ilike(customers.name, term),
          ilike(warrantyPolicies.name, term),
        )!,
      );
    }

    // Counts per status ignore the status filter so the tabs stay stable.
    const baseWhere = and(...filters);
    if (query.status) {
      filters.push(statusSql[query.status]);
    }
    if (query.expiringSoon) {
      filters.push(statusSql.expiring);
    }
    const whereClause = and(...filters);

    const orderBy =
      query.sort === "ending_soon"
        ? [sql`${reg.endsAt} asc nulls last`, desc(reg.createdAt)]
        : query.sort === "ending_late"
          ? [sql`${reg.endsAt} desc nulls last`, desc(reg.createdAt)]
          : [desc(reg.soldAt), desc(reg.createdAt)];

    const rows = await this.db
      .select({
        registration: warrantyRegistrations,
        policyName: warrantyPolicies.name,
        policyDurationMonths: warrantyPolicies.durationMonths,
        customerDisplayName: customers.name,
        productDisplayName: products.name,
        invoiceNumber: invoices.number,
        deliveryNoteNumber: deliveryNotes.number,
      })
      .from(warrantyRegistrations)
      .leftJoin(
        warrantyPolicies,
        eq(warrantyRegistrations.policyId, warrantyPolicies.id),
      )
      .leftJoin(customers, eq(warrantyRegistrations.customerId, customers.id))
      .leftJoin(products, eq(warrantyRegistrations.productId, products.id))
      .leftJoin(invoices, eq(warrantyRegistrations.invoiceId, invoices.id))
      .leftJoin(
        deliveryNotes,
        eq(warrantyRegistrations.deliveryNoteId, deliveryNotes.id),
      )
      .where(whereClause)
      .orderBy(...orderBy)
      .limit(perPage)
      .offset(offset);

    const data = rows.map((row) =>
      this.enrichRegistration({
        ...row.registration,
        policyName: row.policyName,
        policyDurationMonths: row.policyDurationMonths,
        customerDisplayName: row.customerDisplayName,
        productDisplayName: row.productDisplayName,
        invoiceNumber: row.invoiceNumber,
        deliveryNoteNumber: row.deliveryNoteNumber,
      }),
    );

    const [totalResult] = await this.db
      .select({ total: count() })
      .from(warrantyRegistrations)
      .leftJoin(warrantyPolicies, eq(reg.policyId, warrantyPolicies.id))
      .leftJoin(customers, eq(reg.customerId, customers.id))
      .leftJoin(products, eq(reg.productId, products.id))
      .where(whereClause);

    const [summaryRow] = await this.db
      .select({
        all: count(),
        active: sql<number>`count(*) filter (where ${statusSql.active})`,
        expiring: sql<number>`count(*) filter (where ${statusSql.expiring})`,
        pendingDelivery: sql<number>`count(*) filter (where ${statusSql.pending_delivery})`,
        expired: sql<number>`count(*) filter (where ${statusSql.expired})`,
        voided: sql<number>`count(*) filter (where ${statusSql.voided})`,
      })
      .from(warrantyRegistrations)
      .leftJoin(warrantyPolicies, eq(reg.policyId, warrantyPolicies.id))
      .leftJoin(customers, eq(reg.customerId, customers.id))
      .leftJoin(products, eq(reg.productId, products.id))
      .where(baseWhere);

    const summary = {
      all: Number(summaryRow?.all ?? 0),
      active: Number(summaryRow?.active ?? 0),
      expiringSoon: Number(summaryRow?.expiring ?? 0),
      pendingDelivery: Number(summaryRow?.pendingDelivery ?? 0),
      expired: Number(summaryRow?.expired ?? 0),
      voided: Number(summaryRow?.voided ?? 0),
    };

    return {
      data,
      meta: {
        page,
        perPage,
        total: Number(totalResult?.total ?? 0),
        totalPages: Math.ceil(Number(totalResult?.total ?? 0) / perPage) || 1,
      },
      summary,
    };
  }

  async getById(organizationId: string, id: string) {
    const [row] = await this.db
      .select({
        registration: warrantyRegistrations,
        policyName: warrantyPolicies.name,
        policyDurationMonths: warrantyPolicies.durationMonths,
        policyDescription: warrantyPolicies.description,
        customerDisplayName: customers.name,
        productDisplayName: products.name,
        productSku: products.sku,
        invoiceNumber: invoices.number,
        unitSerial: productUnits.serialNumber,
        deliveryNoteNumber: deliveryNotes.number,
      })
      .from(warrantyRegistrations)
      .leftJoin(
        warrantyPolicies,
        eq(warrantyRegistrations.policyId, warrantyPolicies.id),
      )
      .leftJoin(customers, eq(warrantyRegistrations.customerId, customers.id))
      .leftJoin(products, eq(warrantyRegistrations.productId, products.id))
      .leftJoin(invoices, eq(warrantyRegistrations.invoiceId, invoices.id))
      .leftJoin(
        productUnits,
        eq(warrantyRegistrations.productUnitId, productUnits.id),
      )
      .leftJoin(
        deliveryNotes,
        eq(warrantyRegistrations.deliveryNoteId, deliveryNotes.id),
      )
      .where(
        and(
          eq(warrantyRegistrations.id, id),
          eq(warrantyRegistrations.organizationId, organizationId),
        ),
      )
      .limit(1);

    if (!row) {
      throw new NotFoundException("Warranty registration not found");
    }

    const enriched = this.enrichRegistration({
      ...row.registration,
      policyName: row.policyName,
      policyDurationMonths: row.policyDurationMonths,
      customerDisplayName: row.customerDisplayName,
      productDisplayName: row.productDisplayName,
      invoiceNumber: row.invoiceNumber,
      deliveryNoteNumber: row.deliveryNoteNumber,
    });

    return {
      ...enriched,
      serialNumber: enriched.serialNumber ?? row.unitSerial ?? null,
      policyDescription: row.policyDescription,
      productSku: row.productSku,
    };
  }

  async createManual(organizationId: string, dto: CreateWarrantyDto) {
    const policy = await this.warrantyPoliciesService.getById(
      organizationId,
      dto.policyId,
    );

    if (!dto.soldAt?.trim()) {
      throw new BadRequestException("Sold date is required");
    }

    const soldAt = dto.soldAt.slice(0, 10);
    const startsAt = soldAt;
    const endsAt =
      dto.endsAt?.slice(0, 10) ??
      addMonthsToDate(soldAt, policy.durationMonths);

    const isoDate = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
    if (!isoDate.test(soldAt) || Number.isNaN(Date.parse(soldAt))) {
      throw new BadRequestException("Sold date must be a valid date (YYYY-MM-DD)");
    }
    if (soldAt > new Date().toISOString().slice(0, 10)) {
      throw new BadRequestException("Sold date can't be in the future");
    }
    if (!isoDate.test(endsAt) || Number.isNaN(Date.parse(endsAt))) {
      throw new BadRequestException("End date must be a valid date (YYYY-MM-DD)");
    }
    if (endsAt < soldAt) {
      throw new BadRequestException("End date can't be before the sold date");
    }

    if (dto.invoiceLineId) {
      return this.createFromInvoiceLine(
        organizationId,
        dto.invoiceLineId,
        dto.policyId,
        { soldAt, endsAt, notes: dto.notes },
      );
    }

    const hasProduct = Boolean(dto.productId || dto.productName?.trim());
    if (!hasProduct) {
      throw new BadRequestException("Product name or catalog product is required");
    }

    const hasCustomer = Boolean(dto.customerId || dto.customerName?.trim());
    if (!hasCustomer) {
      throw new BadRequestException("Customer or sold-to name is required");
    }

    if (dto.customerId) {
      const [customer] = await this.db
        .select({ id: customers.id })
        .from(customers)
        .where(
          and(
            eq(customers.id, dto.customerId),
            eq(customers.organizationId, organizationId),
          ),
        )
        .limit(1);

      if (!customer) {
        throw new NotFoundException("Customer not found");
      }
    }

    let productName = dto.productName?.trim() || null;
    let productId = dto.productId ?? null;
    let serialNumber = dto.serialNumber?.trim() || null;
    let productUnitId = dto.productUnitId ?? null;

    if (dto.productId) {
      const [product] = await this.db
        .select()
        .from(products)
        .where(
          and(
            eq(products.id, dto.productId),
            eq(products.organizationId, organizationId),
          ),
        )
        .limit(1);

      if (!product) {
        throw new NotFoundException("Product not found");
      }

      productName = product.name;

      if (dto.productUnitId) {
        const [unit] = await this.db
          .select()
          .from(productUnits)
          .where(
            and(
              eq(productUnits.id, dto.productUnitId),
              eq(productUnits.organizationId, organizationId),
              eq(productUnits.productId, dto.productId),
            ),
          )
          .limit(1);

        if (!unit) {
          throw new NotFoundException("Serial unit not found");
        }

        serialNumber = unit.serialNumber;
        productUnitId = unit.id;
      }
    }

    if (productUnitId) {
      await this.assertSerialNotAlreadyRegistered(organizationId, productUnitId);
    }

    const [created] = await this.db
      .insert(warrantyRegistrations)
      .values({
        organizationId,
        policyId: dto.policyId,
        source: "manual",
        status: resolveWarrantyStatus(endsAt, "active"),
        startsAt,
        endsAt,
        soldAt,
        productId,
        productUnitId,
        serialNumber,
        productName,
        customerId: dto.customerId ?? null,
        customerName: dto.customerName?.trim() || null,
        quantity: dto.quantity ?? 1,
        notes: dto.notes?.trim() || null,
      })
      .returning();

    return this.getById(organizationId, created.id);
  }

  private async createFromInvoiceLine(
    organizationId: string,
    invoiceLineId: string,
    policyId: string,
    options?: { soldAt?: string; endsAt?: string; notes?: string },
  ) {
    const [line] = await this.db
      .select({
        line: invoiceLines,
        invoice: invoices,
        product: products,
        unit: productUnits,
        salesLine: salesOrderLines,
        customer: customers,
      })
      .from(invoiceLines)
      .innerJoin(invoices, eq(invoiceLines.invoiceId, invoices.id))
      .leftJoin(products, eq(invoiceLines.productId, products.id))
      .leftJoin(productUnits, eq(invoiceLines.productUnitId, productUnits.id))
      .leftJoin(
        salesOrderLines,
        eq(invoiceLines.salesOrderLineId, salesOrderLines.id),
      )
      .leftJoin(customers, eq(invoices.customerId, customers.id))
      .where(
        and(
          eq(invoiceLines.id, invoiceLineId),
          eq(invoices.organizationId, organizationId),
          eq(invoices.state, "posted"),
        ),
      )
      .limit(1);

    if (!line) {
      throw new NotFoundException("Posted invoice line not found");
    }

    const [existingOnLine] = await this.db
      .select({ id: warrantyRegistrations.id })
      .from(warrantyRegistrations)
      .where(
        and(
          eq(warrantyRegistrations.organizationId, organizationId),
          eq(warrantyRegistrations.invoiceLineId, invoiceLineId),
        ),
      )
      .limit(1);

    if (existingOnLine) {
      return this.getById(organizationId, existingOnLine.id);
    }

    if (line.line.productUnitId) {
      await this.assertSerialNotAlreadyRegistered(
        organizationId,
        line.line.productUnitId,
      );
    }

    const policy = await this.warrantyPoliciesService.getById(
      organizationId,
      policyId,
    );

    const soldAt =
      options?.soldAt ??
      formatDateOnly(line.invoice.postedAt ?? line.invoice.invoiceDate);
    const startsAt = soldAt;
    const endsAt =
      options?.endsAt ?? addMonthsToDate(soldAt, policy.durationMonths);

    const [created] = await this.db
      .insert(warrantyRegistrations)
      .values({
        organizationId,
        policyId,
        source: "manual",
        status: resolveWarrantyStatus(endsAt, "active"),
        startsAt,
        endsAt,
        soldAt,
        productId: line.line.productId,
        productUnitId: line.line.productUnitId,
        serialNumber:
          line.unit?.serialNumber ?? joinLineSerials(line.line.serialNumbers),
        productName: line.product?.name ?? line.line.description,
        customerId: line.invoice.customerId,
        customerName: line.customer?.name ?? null,
        quantity: Number(line.line.quantity) || 1,
        invoiceId: line.invoice.id,
        invoiceLineId: line.line.id,
        salesOrderLineId: line.line.salesOrderLineId,
        notes: options?.notes?.trim() || null,
      })
      .returning();

    return this.getById(organizationId, created.id);
  }

  async searchSales(organizationId: string, query: SearchSalesQuery) {
    const page = Math.max(query.page ?? 1, 1);
    const perPage = Math.min(Math.max(query.perPage ?? 25, 1), 100);
    const offset = (page - 1) * perPage;

    const lineAlreadyRegistered = notExists(
      this.db
        .select({ id: warrantyRegistrations.id })
        .from(warrantyRegistrations)
        .where(
          and(
            eq(warrantyRegistrations.organizationId, organizationId),
            eq(warrantyRegistrations.invoiceLineId, invoiceLines.id),
          ),
        ),
    );

    const serialAlreadyRegistered = or(
      isNull(invoiceLines.productUnitId),
      notExists(
        this.db
          .select({ id: warrantyRegistrations.id })
          .from(warrantyRegistrations)
          .where(
            and(
              eq(warrantyRegistrations.organizationId, organizationId),
              eq(
                warrantyRegistrations.productUnitId,
                invoiceLines.productUnitId,
              ),
              ne(warrantyRegistrations.status, "voided"),
            ),
          ),
      ),
    );

    const filters: SQL[] = [
      eq(invoices.organizationId, organizationId),
      eq(invoices.state, "posted"),
      isNotNull(invoiceLines.productId),
      lineAlreadyRegistered,
      serialAlreadyRegistered!,
    ];

    if (query.search?.trim()) {
      const term = `%${query.search.trim()}%`;
      filters.push(
        or(
          ilike(invoices.number, term),
          ilike(customers.name, term),
          ilike(products.name, term),
          ilike(productUnits.serialNumber, term),
          ilike(invoiceLines.serialNumbers, term),
          ilike(invoiceLines.description, term),
        )!,
      );
    }

    const whereClause = and(...filters);

    const rows = await this.db
      .select({
        invoiceLineId: invoiceLines.id,
        invoiceId: invoices.id,
        invoiceNumber: invoices.number,
        invoiceDate: invoices.invoiceDate,
        postedAt: invoices.postedAt,
        customerId: customers.id,
        customerName: customers.name,
        productId: products.id,
        productName: products.name,
        productUnitId: productUnits.id,
        unitSerialNumber: productUnits.serialNumber,
        lineSerialNumbers: invoiceLines.serialNumbers,
        quantity: invoiceLines.quantity,
        defaultWarrantyPolicyId: products.defaultWarrantyPolicyId,
        lineWarrantyPolicyId: salesOrderLines.warrantyPolicyId,
        lineWarrantyOptOut: salesOrderLines.warrantyOptOut,
      })
      .from(invoiceLines)
      .innerJoin(invoices, eq(invoiceLines.invoiceId, invoices.id))
      .innerJoin(customers, eq(invoices.customerId, customers.id))
      .leftJoin(products, eq(invoiceLines.productId, products.id))
      .leftJoin(productUnits, eq(invoiceLines.productUnitId, productUnits.id))
      .leftJoin(
        salesOrderLines,
        eq(invoiceLines.salesOrderLineId, salesOrderLines.id),
      )
      .where(whereClause)
      .orderBy(desc(invoices.postedAt), desc(invoiceLines.lineNumber))
      .limit(perPage * 3)
      .offset(offset);

    const seenUnitIds = new Set<string>();
    const dedupedRows = rows.filter((row) => {
      if (!row.productUnitId) {
        return true;
      }

      if (seenUnitIds.has(row.productUnitId)) {
        return false;
      }

      seenUnitIds.add(row.productUnitId);
      return true;
    });

    const data = dedupedRows
      .slice(0, perPage)
      .map(({ unitSerialNumber, lineSerialNumbers, lineWarrantyOptOut, ...row }) => ({
        ...row,
        serialNumber: unitSerialNumber ?? joinLineSerials(lineSerialNumbers),
        soldAt: formatDateOnly(row.postedAt ?? row.invoiceDate),
        resolvedPolicyId: lineWarrantyOptOut
          ? null
          : (row.lineWarrantyPolicyId ?? row.defaultWarrantyPolicyId ?? null),
      }));

    return {
      data,
      meta: {
        page,
        perPage,
        total: data.length,
        totalPages: 1,
      },
    };
  }

  async registerFromInvoicePost(
    organizationId: string,
    invoiceId: string,
    /** Only these invoice lines (used when a line's warranty is set after posting). */
    onlyInvoiceLineIds?: ReadonlySet<string>,
  ) {
    const [invoice] = await this.db
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.id, invoiceId),
          eq(invoices.organizationId, organizationId),
        ),
      )
      .limit(1);

    if (!invoice) {
      return;
    }

    const soldAt = formatDateOnly(invoice.postedAt ?? invoice.invoiceDate);

    // Check if an approved delivery note already exists for this invoice
    const [existingDeliveryNote] = await this.db
      .select({ id: deliveryNotes.id, deliveryDate: deliveryNotes.deliveryDate })
      .from(deliveryNotes)
      .where(
        and(
          eq(deliveryNotes.organizationId, organizationId),
          eq(deliveryNotes.invoiceId, invoiceId),
          eq(deliveryNotes.state, "approved"),
          isNull(deliveryNotes.deletedAt),
        ),
      )
      .limit(1);

    const isDelivered = Boolean(existingDeliveryNote);
    const deliveryDate = existingDeliveryNote?.deliveryDate ?? null;

    const lines = await this.db
      .select({
        line: invoiceLines,
        product: products,
        unit: productUnits,
        salesLine: salesOrderLines,
        customer: customers,
      })
      .from(invoiceLines)
      .innerJoin(invoices, eq(invoiceLines.invoiceId, invoices.id))
      .leftJoin(products, eq(invoiceLines.productId, products.id))
      .leftJoin(productUnits, eq(invoiceLines.productUnitId, productUnits.id))
      .leftJoin(
        salesOrderLines,
        eq(invoiceLines.salesOrderLineId, salesOrderLines.id),
      )
      .leftJoin(customers, eq(invoices.customerId, customers.id))
      .where(eq(invoiceLines.invoiceId, invoiceId));

    for (const row of lines) {
      if (!row.line.productId || !row.product) {
        continue;
      }

      if (onlyInvoiceLineIds && !onlyInvoiceLineIds.has(row.line.id)) {
        continue;
      }

      if (row.product.type === "service" && !row.salesLine?.warrantyPolicyId) {
        continue;
      }

      const policyId = resolveLinePolicyId(row.salesLine, row.product);

      if (!policyId) {
        continue;
      }

      // Voided ones don't count, so a warranty that was removed can be given again.
      const [existing] = await this.db
        .select({ id: warrantyRegistrations.id })
        .from(warrantyRegistrations)
        .where(
          and(
            eq(warrantyRegistrations.organizationId, organizationId),
            eq(warrantyRegistrations.invoiceLineId, row.line.id),
            ne(warrantyRegistrations.status, "voided"),
            row.line.productUnitId
              ? eq(warrantyRegistrations.productUnitId, row.line.productUnitId)
              : sql`true`,
          ),
        )
        .limit(1);

      if (existing) {
        continue;
      }

      const policy = await this.warrantyPoliciesService.getById(
        organizationId,
        policyId,
      );

      const startsAt = isDelivered && deliveryDate ? deliveryDate : null;
      const endsAt =
        isDelivered && deliveryDate
          ? addMonthsToDate(deliveryDate, policy.durationMonths)
          : null;
      const status = isDelivered ? "active" : "pending_delivery";

      await this.db.insert(warrantyRegistrations).values({
        organizationId,
        policyId,
        source: "sale",
        status,
        startsAt,
        endsAt,
        soldAt,
        deliveredAt: startsAt,
        deliveryNoteId: existingDeliveryNote?.id ?? null,
        productId: row.line.productId,
        productUnitId: row.line.productUnitId,
        serialNumber:
          row.unit?.serialNumber ??
          joinLineSerials(row.line.serialNumbers) ??
          row.salesLine?.supplyReference ??
          null,
        productName: row.product.name,
        customerId: invoice.customerId,
        customerName: row.customer?.name ?? null,
        quantity: Number(row.line.quantity) || 1,
        invoiceId: invoice.id,
        invoiceLineId: row.line.id,
        salesOrderLineId: row.line.salesOrderLineId,
      });
    }
  }

  async activateFromDeliveryNote(
    organizationId: string,
    deliveryNoteId: string,
    invoiceId: string,
    deliveryDate: string,
  ) {
    const registrations = await this.db
      .select({
        id: warrantyRegistrations.id,
        policyId: warrantyRegistrations.policyId,
        durationMonths: warrantyPolicies.durationMonths,
      })
      .from(warrantyRegistrations)
      .innerJoin(
        warrantyPolicies,
        eq(warrantyRegistrations.policyId, warrantyPolicies.id),
      )
      .where(
        and(
          eq(warrantyRegistrations.organizationId, organizationId),
          eq(warrantyRegistrations.invoiceId, invoiceId),
          eq(warrantyRegistrations.status, "pending_delivery"),
        ),
      );

    for (const reg of registrations) {
      const endsAt = addMonthsToDate(deliveryDate, reg.durationMonths);
      await this.db
        .update(warrantyRegistrations)
        .set({
          status: "active",
          startsAt: deliveryDate,
          endsAt,
          deliveredAt: deliveryDate,
          deliveryNoteId,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(warrantyRegistrations.id, reg.id),
            eq(warrantyRegistrations.organizationId, organizationId),
          ),
        );
    }
  }

  async confirmDelivery(
    organizationId: string,
    warrantyId: string,
    input: ConfirmWarrantyDeliveryDto,
  ) {
    const [row] = await this.db
      .select({
        reg: warrantyRegistrations,
        durationMonths: warrantyPolicies.durationMonths,
      })
      .from(warrantyRegistrations)
      .innerJoin(
        warrantyPolicies,
        eq(warrantyRegistrations.policyId, warrantyPolicies.id),
      )
      .where(
        and(
          eq(warrantyRegistrations.id, warrantyId),
          eq(warrantyRegistrations.organizationId, organizationId),
        ),
      )
      .limit(1);

    if (!row) {
      throw new NotFoundException("Warranty registration not found");
    }

    if (row.reg.status === "voided") {
      throw new BadRequestException("This warranty has been voided and can't be started");
    }

    const deliveryDate =
      input.deliveryDate?.trim() || new Date().toISOString().slice(0, 10);

    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(deliveryDate) || Number.isNaN(Date.parse(deliveryDate))) {
      throw new BadRequestException("Delivery date must be a valid date (YYYY-MM-DD)");
    }

    if (deliveryDate < formatDateOnly(row.reg.soldAt)) {
      throw new BadRequestException("Delivery date can't be before the sale date");
    }

    const endsAt = addMonthsToDate(deliveryDate, row.durationMonths);
    const updatedNotes = input.notes?.trim()
      ? row.reg.notes
        ? `${row.reg.notes}\nDelivery: ${input.notes.trim()}`
        : input.notes.trim()
      : row.reg.notes;

    const [updated] = await this.db
      .update(warrantyRegistrations)
      .set({
        status: "active",
        startsAt: deliveryDate,
        endsAt,
        deliveredAt: deliveryDate,
        notes: updatedNotes,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(warrantyRegistrations.id, warrantyId),
          eq(warrantyRegistrations.organizationId, organizationId),
        ),
      )
      .returning();

    return this.getById(organizationId, updated.id);
  }

  private async getRegistration(organizationId: string, id: string) {
    const [reg] = await this.db
      .select()
      .from(warrantyRegistrations)
      .where(
        and(
          eq(warrantyRegistrations.id, id),
          eq(warrantyRegistrations.organizationId, organizationId),
        ),
      )
      .limit(1);

    if (!reg) {
      throw new NotFoundException("Warranty registration not found");
    }

    return reg;
  }

  /** Change a warranty's policy (end date follows the new length) and notes. */
  async update(organizationId: string, id: string, input: UpdateWarrantyDto) {
    const reg = await this.getRegistration(organizationId, id);

    if (reg.status === "voided") {
      throw new BadRequestException("Restore this warranty before changing it");
    }

    const patch: Partial<typeof warrantyRegistrations.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (input.policyId && input.policyId !== reg.policyId) {
      const policy = await this.warrantyPoliciesService.getById(
        organizationId,
        input.policyId,
      );
      patch.policyId = policy.id;
      if (reg.startsAt) {
        patch.endsAt = addMonthsToDate(
          formatDateOnly(reg.startsAt),
          policy.durationMonths,
        );
      }
    }

    if (input.notes !== undefined) {
      patch.notes = input.notes?.trim() || null;
    }

    await this.db
      .update(warrantyRegistrations)
      .set(patch)
      .where(eq(warrantyRegistrations.id, reg.id));

    return this.getById(organizationId, id);
  }

  /** Void (remove) a warranty. The record is kept so it can be restored and audited. */
  async voidRegistration(
    organizationId: string,
    id: string,
    input: VoidWarrantyDto = {},
  ) {
    const reg = await this.getRegistration(organizationId, id);

    if (reg.status !== "voided") {
      const reason = input.reason?.trim();
      await this.db
        .update(warrantyRegistrations)
        .set({
          status: "voided",
          notes: appendNote(reg.notes, reason ? `Voided: ${reason}` : "Voided"),
          updatedAt: new Date(),
        })
        .where(eq(warrantyRegistrations.id, reg.id));
    }

    return this.getById(organizationId, id);
  }

  async restore(organizationId: string, id: string) {
    const reg = await this.getRegistration(organizationId, id);

    if (reg.status !== "voided") {
      throw new BadRequestException("This warranty isn't voided");
    }

    if (reg.invoiceId) {
      const [invoice] = await this.db
        .select({ state: invoices.state })
        .from(invoices)
        .where(eq(invoices.id, reg.invoiceId))
        .limit(1);
      if (invoice?.state === "cancelled") {
        throw new BadRequestException(
          "The invoice for this warranty was cancelled, so it can't be restored",
        );
      }
    }

    if (reg.productUnitId) {
      await this.assertSerialNotAlreadyRegistered(organizationId, reg.productUnitId);
    }

    await this.db
      .update(warrantyRegistrations)
      .set({
        status: reg.startsAt ? "active" : "pending_delivery",
        notes: appendNote(reg.notes, "Restored"),
        updatedAt: new Date(),
      })
      .where(eq(warrantyRegistrations.id, reg.id));

    return this.getById(organizationId, id);
  }

  /**
   * Set the warranty on confirmed order lines (also used from an invoice). Warranties already
   * issued for those lines follow: they switch policy, are voided for "No warranty", or are
   * created when the invoice is already posted.
   */
  async setSalesLinesWarranty(
    organizationId: string,
    input: SetSalesLinesWarrantyDto,
  ) {
    const ids = [...new Set(input.salesOrderLineIds ?? [])].filter(Boolean);
    if (ids.length === 0) {
      throw new BadRequestException("Choose at least one line");
    }

    const policyId = input.warrantyPolicyId || null;
    const optOut = policyId === null && (input.warrantyOptOut ?? true);
    if (policyId) {
      await this.warrantyPoliciesService.getById(organizationId, policyId);
    }

    const rows = await this.db
      .select({
        lineId: salesOrderLines.id,
        orderState: salesOrders.state,
        defaultPolicyId: products.defaultWarrantyPolicyId,
      })
      .from(salesOrderLines)
      .innerJoin(salesOrders, eq(salesOrders.id, salesOrderLines.salesOrderId))
      .leftJoin(products, eq(products.id, salesOrderLines.productId))
      .where(
        and(
          inArray(salesOrderLines.id, ids),
          eq(salesOrders.organizationId, organizationId),
          isNull(salesOrders.deletedAt),
        ),
      );

    if (rows.length !== ids.length) {
      throw new NotFoundException("Order line not found");
    }
    if (rows.some((row) => row.orderState === "cancelled")) {
      throw new BadRequestException("This order was cancelled");
    }

    await this.db
      .update(salesOrderLines)
      .set({ warrantyPolicyId: policyId, warrantyOptOut: optOut, updatedAt: new Date() })
      .where(inArray(salesOrderLines.id, ids));

    const toRegister = new Map<string, Set<string>>();

    for (const row of rows) {
      const effectiveId = optOut ? null : (policyId ?? row.defaultPolicyId);
      const live = await this.db
        .select()
        .from(warrantyRegistrations)
        .where(
          and(
            eq(warrantyRegistrations.organizationId, organizationId),
            eq(warrantyRegistrations.salesOrderLineId, row.lineId),
            ne(warrantyRegistrations.status, "voided"),
          ),
        );

      if (!effectiveId) {
        for (const reg of live) {
          await this.db
            .update(warrantyRegistrations)
            .set({
              status: "voided",
              notes: appendNote(reg.notes, "Voided: warranty removed from the order line"),
              updatedAt: new Date(),
            })
            .where(eq(warrantyRegistrations.id, reg.id));
        }
        continue;
      }

      const policy = await this.warrantyPoliciesService.getById(
        organizationId,
        effectiveId,
      );
      for (const reg of live) {
        if (reg.policyId === policy.id) continue;
        await this.db
          .update(warrantyRegistrations)
          .set({
            policyId: policy.id,
            endsAt: reg.startsAt
              ? addMonthsToDate(formatDateOnly(reg.startsAt), policy.durationMonths)
              : reg.endsAt,
            updatedAt: new Date(),
          })
          .where(eq(warrantyRegistrations.id, reg.id));
      }

      // Posted invoice lines with no live warranty yet get one now.
      const postedLines = await this.db
        .select({ invoiceId: invoices.id, invoiceLineId: invoiceLines.id })
        .from(invoiceLines)
        .innerJoin(invoices, eq(invoices.id, invoiceLines.invoiceId))
        .where(
          and(
            eq(invoiceLines.salesOrderLineId, row.lineId),
            eq(invoices.organizationId, organizationId),
            eq(invoices.state, "posted"),
            isNull(invoices.deletedAt),
          ),
        );
      for (const posted of postedLines) {
        if (live.some((reg) => reg.invoiceLineId === posted.invoiceLineId)) continue;
        const set = toRegister.get(posted.invoiceId) ?? new Set<string>();
        set.add(posted.invoiceLineId);
        toRegister.set(posted.invoiceId, set);
      }
    }

    for (const [invoiceId, lineIds] of toRegister) {
      await this.registerFromInvoicePost(organizationId, invoiceId, lineIds);
    }

    return { updated: ids.length };
  }

  private async assertSerialNotAlreadyRegistered(
    organizationId: string,
    productUnitId: string,
  ) {
    const [existing] = await this.db
      .select({ id: warrantyRegistrations.id })
      .from(warrantyRegistrations)
      .where(
        and(
          eq(warrantyRegistrations.organizationId, organizationId),
          eq(warrantyRegistrations.productUnitId, productUnitId),
          ne(warrantyRegistrations.status, "voided"),
        ),
      )
      .limit(1);

    if (existing) {
      throw new BadRequestException(
        "Warranty is already registered for this serial number",
      );
    }
  }
}

function appendNote(existing: string | null, note: string): string {
  const stamped = `${note} (${new Date().toISOString().slice(0, 10)})`;
  return existing?.trim() ? `${existing.trim()}\n${stamped}` : stamped;
}

/** The policy a sold line gets: its own, none when opted out, else the product default. */
function resolveLinePolicyId(
  salesLine: { warrantyPolicyId: string | null; warrantyOptOut: boolean } | null | undefined,
  product: { defaultWarrantyPolicyId: string | null } | null | undefined,
): string | null {
  if (salesLine?.warrantyOptOut) return null;
  return salesLine?.warrantyPolicyId ?? product?.defaultWarrantyPolicyId ?? null;
}

/** Invoice-line serials (recorded after dropship arrival) as one warranty serial value. */
function joinLineSerials(value: string | null | undefined): string | null {
  const serials = (value ?? "")
    .split("\n")
    .map((entry) => {
      // "Component · Serial" → keep just the serial (main unit is listed first).
      const splitIndex = entry.indexOf(" · ");
      return (splitIndex === -1 ? entry : entry.slice(splitIndex + 3)).trim();
    })
    .filter(Boolean);
  return serials.length > 0 ? serials.join(", ").slice(0, 150) : null;
}

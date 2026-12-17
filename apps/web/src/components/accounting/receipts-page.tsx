"use client";

import {
  Badge,
  Banner,
  BlockStack,
  Box,
  Button,
  Card,
  Divider,
  EmptyState,
  Icon,
  IndexFilters,
  IndexTable,
  InlineGrid,
  InlineStack,
  Modal,
  Select,
  SkeletonBodyText,
  Text,
  TextField,
  Thumbnail,
  useIndexResourceState,
  useSetIndexFiltersMode,
  type TabProps,
} from "@shopify/polaris";
import {
  ExportIcon,
  FileIcon,
  ImageIcon,
  NoteIcon,
  ReceiptIcon,
  ViewIcon,
} from "@shopify/polaris-icons";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ExpenseDetailModal } from "@/components/accounting/expense-detail-modal";
import { AppPage } from "@/components/layout/page";
import { IndexTablePaginationBar } from "@/components/ui/index-table-pagination-bar";
import { useOrgCurrency } from "@/hooks/use-org-currency";
import { downloadCsv } from "@/lib/export-csv";
import {
  exportReceiptsZip,
  listCentralReceipts,
  type CentralReceiptRecord,
  type CentralReceiptStatus,
  type CentralReceiptsResponse,
} from "@/lib/expenses-api";
import { formatAppDate } from "@/lib/format-date";

type ReceiptTab = "uploaded" | "all" | "missing";

const PAGE_SIZES = [15, 30, 50, 100];

function statusBadge(status: CentralReceiptStatus) {
  switch (status) {
    case "posted":
      return <Badge tone="success">Posted</Badge>;
    case "reimbursed":
      return <Badge tone="success">Reimbursed</Badge>;
    case "approved":
      return <Badge tone="info">Approved</Badge>;
    case "submitted":
      return <Badge tone="attention">Submitted</Badge>;
    case "rejected":
      return <Badge tone="critical">Rejected</Badge>;
  }
}

function sourceLabel(source: CentralReceiptRecord["source"]) {
  return source === "company_expense" ? "Company expense" : "Staff claim";
}

function paymentMethodLabel(record: CentralReceiptRecord) {
  if (!record.paymentMethod) return "—";
  switch (record.paymentMethod) {
    case "cash":
      return "Cash";
    case "cheque":
      return "Cheque";
    case "bank_transfer":
      return "Bank transfer";
    case "wire_transfer":
      return "Wire transfer";
    case "custom":
      return record.paymentSourceLabel ?? "Company card / other";
    default:
      return record.paymentMethod.replaceAll("_", " ");
  }
}

function paidFromLabel(record: CentralReceiptRecord) {
  if (!record.paymentMethod) return "—";
  if (record.paymentMethod === "cash") return "Petty cash";
  return record.bankAccountName ?? record.paymentSourceLabel ?? "Bank account";
}

export function ReceiptsPage() {
  const { formatBaseMoney } = useOrgCurrency();
  const [data, setData] = useState<CentralReceiptsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportingZip, setExportingZip] = useState(false);

  const [selectedTab, setSelectedTab] = useState(0);
  const [queryValue, setQueryValue] = useState("");
  const [sourceFilter, setSourceFilter] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [kindFilter, setKindFilter] = useState<string>("");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(30);

  const [previewRecord, setPreviewRecord] =
    useState<CentralReceiptRecord | null>(null);
  const [expenseDetailId, setExpenseDetailId] = useState<string | null>(null);

  const { mode, setMode } = useSetIndexFiltersMode();

  const loadReceipts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await listCentralReceipts();
      setData(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load receipts");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReceipts();
  }, [loadReceipts]);

  const activeTab: ReceiptTab =
    selectedTab === 0 ? "uploaded" : selectedTab === 1 ? "all" : "missing";

  const categoryOptions = useMemo(() => {
    const names = new Set<string>();
    for (const item of data?.receipts ?? []) {
      if (item.categoryName) names.add(item.categoryName);
    }
    return [
      { label: "All categories", value: "" },
      ...Array.from(names)
        .sort((a, b) => a.localeCompare(b))
        .map((name) => ({ label: name, value: name })),
    ];
  }, [data]);

  const filtered = useMemo(() => {
    const q = queryValue.trim().toLowerCase();
    return (data?.receipts ?? []).filter((item) => {
      if (activeTab === "uploaded" && !item.hasReceipt) return false;
      if (activeTab === "missing" && item.hasReceipt) return false;
      if (sourceFilter && item.source !== sourceFilter) return false;
      if (categoryFilter && item.categoryName !== categoryFilter) return false;
      if (kindFilter && item.receiptKind !== kindFilter) return false;
      if (fromDate && item.expenseDate < fromDate) return false;
      if (toDate && item.expenseDate > toDate) return false;
      if (q) {
        const haystack = [
          item.number,
          item.claimNumber,
          item.description,
          item.reference,
          item.categoryName,
          item.personName,
          item.personEmail,
          item.bankAccountName,
          item.paymentSourceLabel,
          item.receiptFileName,
          item.noReceiptReason,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [
    data,
    activeTab,
    sourceFilter,
    categoryFilter,
    kindFilter,
    fromDate,
    toDate,
    queryValue,
  ]);

  useEffect(() => {
    setPage(1);
  }, [
    activeTab,
    sourceFilter,
    categoryFilter,
    kindFilter,
    fromDate,
    toDate,
    queryValue,
    perPage,
  ]);

  const paginated = useMemo(() => {
    const start = (page - 1) * perPage;
    return filtered.slice(start, start + perPage);
  }, [filtered, page, perPage]);

  const indexResourceItems = useMemo(
    () => paginated.map((item) => ({ id: item.id })),
    [paginated],
  );

  const {
    selectedResources,
    allResourcesSelected,
    handleSelectionChange,
    clearSelection,
  } = useIndexResourceState(indexResourceItems);

  const selectedDownloadableIds = useMemo(() => {
    const selectedSet = new Set(selectedResources);
    return paginated
      .filter((item) => selectedSet.has(item.id) && item.hasReceipt)
      .map((item) => item.id);
  }, [paginated, selectedResources]);

  const filteredDownloadableIds = useMemo(
    () => filtered.filter((item) => item.hasReceipt).map((item) => item.id),
    [filtered],
  );

  const handleClearAllFilters = useCallback(() => {
    setQueryValue("");
    setSourceFilter("");
    setCategoryFilter("");
    setKindFilter("");
    setFromDate("");
    setToDate("");
  }, []);

  const handleExportZip = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return;
      setExportingZip(true);
      setExportError(null);
      try {
        await exportReceiptsZip(ids.slice(0, 200));
        clearSelection();
      } catch (err) {
        setExportError(
          err instanceof Error ? err.message : "Failed to download ZIP",
        );
      } finally {
        setExportingZip(false);
      }
    },
    [clearSelection],
  );

  const handleExportCsv = useCallback(() => {
    const headers = [
      "Number",
      "Claim Number",
      "Date",
      "Source",
      "Status",
      "Category",
      "Description",
      "Reference",
      "Person",
      "Payment Method",
      "Paid From",
      "Amount",
      "Has Receipt",
      "File Name",
      "No Receipt Reason",
    ];
    const rows = filtered.map((item) => [
      item.number,
      item.claimNumber ?? "",
      item.expenseDate,
      sourceLabel(item.source),
      item.status,
      item.categoryName ?? "",
      item.description,
      item.reference ?? "",
      item.personName ?? item.personEmail ?? "",
      paymentMethodLabel(item),
      paidFromLabel(item),
      item.amount.toFixed(2),
      item.hasReceipt ? "Yes" : "No",
      item.receiptFileName ?? "",
      item.noReceiptReason ?? "",
    ]);
    const today = new Date().toISOString().slice(0, 10);
    downloadCsv(`receipts-${today}.csv`, [headers, ...rows]);
  }, [filtered]);

  const summary = data?.summary;

  const tabs: TabProps[] = [
    {
      id: "uploaded",
      content: `Uploaded${summary ? ` (${summary.withReceiptCount})` : ""}`,
      onAction: () => {
        setSelectedTab(0);
        clearSelection();
      },
    },
    {
      id: "all",
      content: `All records${summary ? ` (${summary.totalRecords})` : ""}`,
      onAction: () => {
        setSelectedTab(1);
        clearSelection();
      },
    },
    {
      id: "missing",
      content: `Missing receipt${summary ? ` (${summary.missingReceiptCount})` : ""}`,
      onAction: () => {
        setSelectedTab(2);
        clearSelection();
      },
    },
  ];

  const filters = [
    {
      key: "source",
      label: "Source",
      shortcut: true,
      filter: (
        <Select
          label="Source"
          labelHidden
          options={[
            { label: "All sources", value: "" },
            { label: "Company expense", value: "company_expense" },
            { label: "Staff claim", value: "staff_reimbursement" },
          ]}
          value={sourceFilter}
          onChange={setSourceFilter}
        />
      ),
    },
    {
      key: "category",
      label: "Category",
      shortcut: true,
      filter: (
        <Select
          label="Category"
          labelHidden
          options={categoryOptions}
          value={categoryFilter}
          onChange={setCategoryFilter}
        />
      ),
    },
    {
      key: "kind",
      label: "File type",
      filter: (
        <Select
          label="File type"
          labelHidden
          options={[
            { label: "All file types", value: "" },
            { label: "Image", value: "image" },
            { label: "PDF", value: "pdf" },
            { label: "Other", value: "other" },
          ]}
          value={kindFilter}
          onChange={setKindFilter}
        />
      ),
    },
    {
      key: "dateRange",
      label: "Date range",
      filter: (
        <BlockStack gap="200">
          <TextField
            autoComplete="off"
            label="From date"
            type="date"
            value={fromDate}
            onChange={setFromDate}
          />
          <TextField
            autoComplete="off"
            label="To date"
            type="date"
            value={toDate}
            onChange={setToDate}
          />
        </BlockStack>
      ),
    },
  ];

  const appliedFilters = [
    ...(sourceFilter
      ? [
          {
            key: "source",
            label: `Source: ${sourceFilter === "company_expense" ? "Company expense" : "Staff claim"}`,
            onRemove: () => setSourceFilter(""),
          },
        ]
      : []),
    ...(categoryFilter
      ? [
          {
            key: "category",
            label: `Category: ${categoryFilter}`,
            onRemove: () => setCategoryFilter(""),
          },
        ]
      : []),
    ...(kindFilter
      ? [
          {
            key: "kind",
            label: `Type: ${kindFilter.toUpperCase()}`,
            onRemove: () => setKindFilter(""),
          },
        ]
      : []),
    ...(fromDate || toDate
      ? [
          {
            key: "dateRange",
            label: `Date: ${fromDate || "…"} → ${toDate || "…"}`,
            onRemove: () => {
              setFromDate("");
              setToDate("");
            },
          },
        ]
      : []),
  ];

  const promotedBulkActions = selectedDownloadableIds.length
    ? [
        {
          content: exportingZip
            ? "Preparing ZIP…"
            : `Download ${selectedDownloadableIds.length} receipt${selectedDownloadableIds.length === 1 ? "" : "s"} (ZIP)`,
          onAction: () => void handleExportZip(selectedDownloadableIds),
        },
      ]
    : [];

  return (
    <AppPage
      title="Receipts"
      subtitle="Central archive of uploaded receipts across company expenses and staff reimbursements"
      backAction={{ content: "Accounting", url: "/dashboard/accounting" }}
      primaryAction={
        filteredDownloadableIds.length > 0
          ? {
              content: exportingZip ? "Preparing ZIP…" : "Download filtered ZIP",
              icon: ExportIcon,
              loading: exportingZip,
              onAction: () => void handleExportZip(filteredDownloadableIds),
            }
          : undefined
      }
      secondaryActions={[
        {
          content: "Export CSV",
          disabled: filtered.length === 0,
          onAction: handleExportCsv,
        },
        {
          content: "Expenses",
          url: "/dashboard/accounting/expenses",
        },
        {
          content: "Reimbursements",
          url: "/dashboard/accounting/expense-reimbursements",
        },
      ]}
    >
      <BlockStack gap="400">
        {error ? (
          <Banner tone="critical" onDismiss={() => setError(null)}>
            {error}
          </Banner>
        ) : null}
        {exportError ? (
          <Banner tone="critical" onDismiss={() => setExportError(null)}>
            {exportError}
          </Banner>
        ) : null}

        {/* Summary KPI strip */}
        <InlineGrid columns={{ xs: 1, sm: 2, md: 4 }} gap="400">
          <Card>
            <BlockStack gap="100">
              <Text as="p" variant="bodySm" tone="subdued">
                Uploaded receipts
              </Text>
              <Text as="p" variant="headingLg">
                {loading && !summary ? "—" : (summary?.withReceiptCount ?? 0)}
              </Text>
              <Text as="p" variant="bodySm" tone="subdued">
                {loading && !summary
                  ? "Loading…"
                  : formatBaseMoney(summary?.withReceiptAmount ?? 0)}
              </Text>
            </BlockStack>
          </Card>

          <Card>
            <BlockStack gap="100">
              <Text as="p" variant="bodySm" tone="subdued">
                Company expenses
              </Text>
              <Text as="p" variant="headingLg">
                {loading && !summary
                  ? "—"
                  : (summary?.companyExpenseReceiptsCount ?? 0)}
              </Text>
              <Text as="p" variant="bodySm" tone="subdued">
                Receipts attached to direct expenses
              </Text>
            </BlockStack>
          </Card>

          <Card>
            <BlockStack gap="100">
              <Text as="p" variant="bodySm" tone="subdued">
                Staff claims
              </Text>
              <Text as="p" variant="headingLg">
                {loading && !summary
                  ? "—"
                  : (summary?.staffClaimReceiptsCount ?? 0)}
              </Text>
              <Text as="p" variant="bodySm" tone="subdued">
                Submitted, approved &amp; reimbursed
              </Text>
            </BlockStack>
          </Card>

          <Card>
            <BlockStack gap="100">
              <Text as="p" variant="bodySm" tone="subdued">
                Missing receipts
              </Text>
              <Text as="p" variant="headingLg">
                {loading && !summary
                  ? "—"
                  : (summary?.missingReceiptCount ?? 0)}
              </Text>
              <Text as="p" variant="bodySm" tone="subdued">
                {loading && !summary
                  ? "Loading…"
                  : formatBaseMoney(summary?.missingReceiptAmount ?? 0)}
              </Text>
            </BlockStack>
          </Card>
        </InlineGrid>

        {/* Main table */}
        <Card padding="0">
          <IndexFilters
            queryValue={queryValue}
            queryPlaceholder="Search by number, description, reference, person, or category"
            onQueryChange={setQueryValue}
            onQueryClear={() => setQueryValue("")}
            cancelAction={{
              onAction: () => {},
              disabled: false,
              loading: false,
            }}
            tabs={tabs}
            selected={selectedTab}
            onSelect={(idx) => {
              setSelectedTab(idx);
              clearSelection();
            }}
            filters={filters}
            appliedFilters={appliedFilters}
            onClearAll={handleClearAllFilters}
            mode={mode}
            setMode={setMode}
            canCreateNewView={false}
          />

          <IndexTablePaginationBar
            page={page}
            perPage={perPage}
            total={filtered.length}
            resourceName={{ singular: "receipt", plural: "receipts" }}
            loading={loading}
            onPageChange={setPage}
            perPageOptions={PAGE_SIZES}
            onPerPageChange={setPerPage}
            placement="header"
          />

          {loading && !data ? (
            <Box padding="400">
              <SkeletonBodyText lines={8} />
            </Box>
          ) : paginated.length === 0 ? (
            <Box padding="600">
              <EmptyState
                heading={
                  activeTab === "missing"
                    ? "No missing receipts"
                    : "No receipts match your filters"
                }
                image=""
                action={
                  queryValue ||
                  sourceFilter ||
                  categoryFilter ||
                  kindFilter ||
                  fromDate ||
                  toDate
                    ? {
                        content: "Clear filters",
                        onAction: handleClearAllFilters,
                      }
                    : {
                        content: "Go to expenses",
                        url: "/dashboard/accounting/expenses",
                      }
                }
              >
                <p>
                  {activeTab === "missing"
                    ? "Every expense and staff claim in this view has a receipt uploaded."
                    : "Receipts uploaded on company expenses and staff expense claims will appear here automatically."}
                </p>
              </EmptyState>
            </Box>
          ) : (
            <IndexTable
              resourceName={{ singular: "receipt", plural: "receipts" }}
              itemCount={paginated.length}
              selectedItemsCount={
                allResourcesSelected ? "All" : selectedResources.length
              }
              onSelectionChange={handleSelectionChange}
              promotedBulkActions={promotedBulkActions}
              headings={[
                { title: "Receipt" },
                { title: "Number & Date" },
                { title: "Description" },
                { title: "Source & Category" },
                { title: "Person" },
                { title: "Status" },
                { title: "Amount", alignment: "end" },
                { title: "Actions", alignment: "end" },
              ]}
            >
              {paginated.map((item, index) => (
                <IndexTable.Row
                  id={item.id}
                  key={item.id}
                  selected={selectedResources.includes(item.id)}
                  position={index}
                  onClick={() => setPreviewRecord(item)}
                >
                  <IndexTable.Cell>
                    {item.hasReceipt && item.receiptUrl ? (
                      item.receiptKind === "image" ? (
                        <Thumbnail
                          source={item.receiptUrl}
                          alt={`Receipt for ${item.number}`}
                          size="small"
                        />
                      ) : (
                        <InlineStack gap="150" blockAlign="center" wrap={false}>
                          <Icon
                            source={
                              item.receiptKind === "pdf"
                                ? FileIcon
                                : ReceiptIcon
                            }
                            tone="subdued"
                          />
                          <Badge tone="info">
                            {item.receiptKind === "pdf" ? "PDF" : "File"}
                          </Badge>
                        </InlineStack>
                      )
                    ) : (
                      <Badge tone="warning">Missing</Badge>
                    )}
                  </IndexTable.Cell>

                  <IndexTable.Cell>
                    <BlockStack gap="050">
                      <Text as="span" variant="bodyMd" fontWeight="semibold">
                        {item.number}
                      </Text>
                      <Text as="span" variant="bodySm" tone="subdued">
                        {formatAppDate(item.expenseDate)}
                        {item.claimNumber && item.claimNumber !== item.number
                          ? ` · ${item.claimNumber}`
                          : ""}
                      </Text>
                    </BlockStack>
                  </IndexTable.Cell>

                  <IndexTable.Cell>
                    <BlockStack gap="050">
                      <Text as="span" variant="bodyMd" truncate>
                        {item.description}
                      </Text>
                      {item.reference ? (
                        <Text as="span" variant="bodySm" tone="subdued">
                          Ref: {item.reference}
                        </Text>
                      ) : !item.hasReceipt && item.noReceiptReason ? (
                        <Text as="span" variant="bodySm" tone="subdued">
                          Reason: {item.noReceiptReason}
                        </Text>
                      ) : null}
                    </BlockStack>
                  </IndexTable.Cell>

                  <IndexTable.Cell>
                    <BlockStack gap="100">
                      <div>
                        <Badge
                          tone={
                            item.source === "company_expense"
                              ? "info"
                              : "attention"
                          }
                        >
                          {sourceLabel(item.source)}
                        </Badge>
                      </div>
                      <Text as="span" variant="bodySm" tone="subdued">
                        {item.categoryName ?? "Uncategorised"}
                      </Text>
                    </BlockStack>
                  </IndexTable.Cell>

                  <IndexTable.Cell>
                    <BlockStack gap="050">
                      <Text as="span" variant="bodyMd">
                        {item.personName ?? item.personEmail ?? "—"}
                      </Text>
                      <Text as="span" variant="bodySm" tone="subdued">
                        {paymentMethodLabel(item)}
                      </Text>
                    </BlockStack>
                  </IndexTable.Cell>

                  <IndexTable.Cell>{statusBadge(item.status)}</IndexTable.Cell>

                  <IndexTable.Cell>
                    <Text
                      as="span"
                      variant="bodyMd"
                      fontWeight="semibold"
                      alignment="end"
                      numeric
                    >
                      {formatBaseMoney(item.amount)}
                    </Text>
                  </IndexTable.Cell>

                  <IndexTable.Cell>
                    <div onClick={(event) => event.stopPropagation()}>
                      <InlineStack gap="150" align="end" wrap={false}>
                        <Button
                          size="slim"
                          icon={ViewIcon}
                          onClick={() => setPreviewRecord(item)}
                        >
                          Details
                        </Button>
                        {item.hasReceipt && item.downloadUrl ? (
                          <Button
                            size="slim"
                            url={item.downloadUrl}
                            external
                          >
                            Download
                          </Button>
                        ) : null}
                      </InlineStack>
                    </div>
                  </IndexTable.Cell>
                </IndexTable.Row>
              ))}
            </IndexTable>
          )}

          <IndexTablePaginationBar
            page={page}
            perPage={perPage}
            total={filtered.length}
            resourceName={{ singular: "receipt", plural: "receipts" }}
            loading={loading}
            onPageChange={setPage}
            perPageOptions={PAGE_SIZES}
            onPerPageChange={setPerPage}
            placement="footer"
          />
        </Card>
      </BlockStack>

      {/* Receipt preview & full details modal */}
      <Modal
        open={Boolean(previewRecord)}
        size="large"
        title={
          previewRecord
            ? `${previewRecord.number} — ${previewRecord.description}`
            : "Receipt details"
        }
        onClose={() => setPreviewRecord(null)}
        primaryAction={
          previewRecord?.hasReceipt && previewRecord.downloadUrl
            ? {
                content: "Download receipt",
                url: previewRecord.downloadUrl,
                external: true,
              }
            : previewRecord?.expenseId
              ? {
                  content: "Open expense details",
                  onAction: () => {
                    const id = previewRecord.expenseId;
                    setPreviewRecord(null);
                    if (id) setExpenseDetailId(id);
                  },
                }
              : undefined
        }
        secondaryActions={[
          ...(previewRecord?.hasReceipt && previewRecord.receiptUrl
            ? [
                {
                  content: "Open in new tab",
                  url: previewRecord.receiptUrl,
                  external: true,
                },
              ]
            : []),
          ...(previewRecord?.expenseId
            ? [
                {
                  content: "View expense & journal",
                  onAction: () => {
                    const id = previewRecord.expenseId;
                    setPreviewRecord(null);
                    if (id) setExpenseDetailId(id);
                  },
                },
              ]
            : [
                {
                  content: "Open staff claims",
                  url: "/dashboard/accounting/expense-reimbursements",
                },
              ]),
          {
            content: "Close",
            onAction: () => setPreviewRecord(null),
          },
        ]}
      >
        {previewRecord ? (
          <Modal.Section>
            <BlockStack gap="400">
              {/* Receipt file preview */}
              {previewRecord.hasReceipt && previewRecord.receiptUrl ? (
                <Box
                  background="bg-surface-secondary"
                  borderRadius="200"
                  borderWidth="025"
                  borderColor="border"
                  padding="300"
                >
                  {previewRecord.receiptKind === "image" ? (
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "center",
                        maxHeight: "420px",
                        overflow: "auto",
                      }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={previewRecord.receiptUrl}
                        alt={`Receipt for ${previewRecord.number}`}
                        style={{
                          maxWidth: "100%",
                          maxHeight: "400px",
                          objectFit: "contain",
                          borderRadius: "6px",
                        }}
                      />
                    </div>
                  ) : previewRecord.receiptKind === "pdf" ? (
                    <iframe
                      title={`Receipt PDF for ${previewRecord.number}`}
                      src={previewRecord.receiptUrl}
                      style={{
                        width: "100%",
                        height: "440px",
                        border: "none",
                        borderRadius: "6px",
                        background: "#ffffff",
                      }}
                    />
                  ) : (
                    <InlineStack align="space-between" blockAlign="center">
                      <InlineStack gap="200" blockAlign="center">
                        <Icon source={FileIcon} />
                        <Text as="p" variant="bodyMd">
                          {previewRecord.receiptFileName ?? "Uploaded receipt"}
                        </Text>
                      </InlineStack>
                      <Button
                        size="slim"
                        url={previewRecord.receiptUrl}
                        external
                      >
                        Open file
                      </Button>
                    </InlineStack>
                  )}
                </Box>
              ) : (
                <Banner tone="warning" title="No receipt uploaded">
                  <p>
                    {previewRecord.noReceiptReason
                      ? `Reason provided: ${previewRecord.noReceiptReason}`
                      : "No receipt file is attached to this record."}
                  </p>
                </Banner>
              )}

              <Divider />

              {/* Full record details */}
              <InlineGrid columns={{ xs: 1, sm: 2, md: 3 }} gap="300">
                <BlockStack gap="050">
                  <Text as="p" variant="bodySm" tone="subdued">
                    Amount
                  </Text>
                  <Text as="p" variant="headingMd">
                    {formatBaseMoney(previewRecord.amount)}
                  </Text>
                </BlockStack>

                <BlockStack gap="050">
                  <Text as="p" variant="bodySm" tone="subdued">
                    Expense date
                  </Text>
                  <Text as="p" variant="bodyMd" fontWeight="semibold">
                    {formatAppDate(previewRecord.expenseDate)}
                  </Text>
                </BlockStack>

                <BlockStack gap="050">
                  <Text as="p" variant="bodySm" tone="subdued">
                    Status
                  </Text>
                  <div>{statusBadge(previewRecord.status)}</div>
                </BlockStack>

                <BlockStack gap="050">
                  <Text as="p" variant="bodySm" tone="subdued">
                    Source
                  </Text>
                  <Text as="p" variant="bodyMd">
                    {sourceLabel(previewRecord.source)}
                    {previewRecord.claimNumber &&
                    previewRecord.claimNumber !== previewRecord.number
                      ? ` (${previewRecord.claimNumber})`
                      : ""}
                  </Text>
                </BlockStack>

                <BlockStack gap="050">
                  <Text as="p" variant="bodySm" tone="subdued">
                    Category
                  </Text>
                  <Text as="p" variant="bodyMd">
                    {previewRecord.categoryName ?? "Uncategorised"}
                  </Text>
                </BlockStack>

                <BlockStack gap="050">
                  <Text as="p" variant="bodySm" tone="subdued">
                    Reference
                  </Text>
                  <Text as="p" variant="bodyMd">
                    {previewRecord.reference ?? "—"}
                  </Text>
                </BlockStack>

                <BlockStack gap="050">
                  <Text as="p" variant="bodySm" tone="subdued">
                    {previewRecord.source === "staff_reimbursement"
                      ? "Submitted by"
                      : "Recorded by"}
                  </Text>
                  <Text as="p" variant="bodyMd">
                    {previewRecord.personName ?? previewRecord.personEmail ?? "—"}
                  </Text>
                  {previewRecord.personName && previewRecord.personEmail ? (
                    <Text as="p" variant="bodySm" tone="subdued">
                      {previewRecord.personEmail}
                    </Text>
                  ) : null}
                </BlockStack>

                <BlockStack gap="050">
                  <Text as="p" variant="bodySm" tone="subdued">
                    Payment method
                  </Text>
                  <Text as="p" variant="bodyMd">
                    {paymentMethodLabel(previewRecord)}
                  </Text>
                  <Text as="p" variant="bodySm" tone="subdued">
                    {paidFromLabel(previewRecord)}
                  </Text>
                </BlockStack>

                <BlockStack gap="050">
                  <Text as="p" variant="bodySm" tone="subdued">
                    Receipt file
                  </Text>
                  <InlineStack gap="150" blockAlign="center">
                    <Icon
                      source={
                        !previewRecord.hasReceipt
                          ? NoteIcon
                          : previewRecord.receiptKind === "image"
                            ? ImageIcon
                            : FileIcon
                      }
                      tone="subdued"
                    />
                    <Text as="p" variant="bodyMd">
                      {previewRecord.receiptFileName ?? "None"}
                    </Text>
                  </InlineStack>
                </BlockStack>
              </InlineGrid>
            </BlockStack>
          </Modal.Section>
        ) : null}
      </Modal>

      <ExpenseDetailModal
        expenseId={expenseDetailId}
        onClose={() => setExpenseDetailId(null)}
      />
    </AppPage>
  );
}

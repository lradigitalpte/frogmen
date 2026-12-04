"use client";

import { Badge, BlockStack, Card, InlineStack, Link, Text } from "@shopify/polaris";
import { useEffect, useState } from "react";
import { listWarranties, type WarrantyRegistration } from "@/lib/warranty-api";

interface InvoiceWarrantiesCardProps {
  invoiceId: string;
  salesOrderId?: string | null;
  isPosted: boolean;
}

function statusBadge(w: WarrantyRegistration) {
  if (w.status === "voided") return <Badge>Voided</Badge>;
  if (w.status === "expired") return <Badge tone="critical">Expired</Badge>;
  if (w.status === "pending_delivery") return <Badge tone="attention">Pending delivery</Badge>;
  return <Badge tone="success">Active</Badge>;
}

/** Warranties issued by an invoice, each linking to its page where it can be changed or voided. */
export function InvoiceWarrantiesCard({ invoiceId, salesOrderId, isPosted }: InvoiceWarrantiesCardProps) {
  const [warranties, setWarranties] = useState<WarrantyRegistration[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    listWarranties({ invoiceId, perPage: 100 })
      .then((result) => {
        if (!cancelled) setWarranties(result.data);
      })
      .catch(() => {
        if (!cancelled) setWarranties([]);
      });
    return () => {
      cancelled = true;
    };
  }, [invoiceId]);

  const orderUrl = salesOrderId ? `/dashboard/sales/quotations/${salesOrderId}` : null;

  return (
    <Card>
      <BlockStack gap="300">
        <Text as="h2" variant="headingMd">
          Warranties
        </Text>
        {warranties === null ? (
          <Text as="p" tone="subdued" variant="bodySm">
            Loading…
          </Text>
        ) : warranties.length === 0 ? (
          <Text as="p" tone="subdued" variant="bodySm">
            {isPosted
              ? "No warranties were issued for this invoice."
              : "Warranties are issued when the invoice is posted."}
          </Text>
        ) : (
          <BlockStack gap="200">
            {warranties.map((w) => (
              <InlineStack key={w.id} align="space-between" blockAlign="start" gap="200" wrap={false}>
                <BlockStack gap="050">
                  <Link url={`/dashboard/warranty/${w.id}`}>{w.displayProductName}</Link>
                  <Text as="span" tone="subdued" variant="bodySm">
                    {w.policy?.name ?? "Warranty"}
                    {w.serialNumber ? ` · SN ${w.serialNumber}` : ""}
                  </Text>
                </BlockStack>
                {statusBadge(w)}
              </InlineStack>
            ))}
          </BlockStack>
        )}
        <Text as="p" tone="subdued" variant="bodySm">
          Open a warranty to change its policy or void it.
          {orderUrl ? (
            <>
              {" "}
              Or <Link url={orderUrl}>change it on the sales order</Link> for a whole line.
            </>
          ) : null}
        </Text>
      </BlockStack>
    </Card>
  );
}

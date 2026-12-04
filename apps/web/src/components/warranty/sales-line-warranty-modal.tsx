"use client";

import { Banner, BlockStack, Modal, Text } from "@shopify/polaris";
import { useEffect, useState } from "react";
import { setSalesLinesWarranty, type WarrantyPolicy } from "@/lib/warranty-api";
import {
  WarrantyPolicyPicker,
  salesLineWarrantyInput,
} from "./warranty-policy-picker";

interface SalesLineWarrantyModalProps {
  open: boolean;
  /** Order lines to change (a grouped product row can hold several serial units). */
  salesOrderLineIds: string[];
  productName: string;
  /** Current picker choice (see salesLineWarrantyChoice). */
  initialChoice: string;
  policies?: WarrantyPolicy[];
  onClose: () => void;
  onSaved: () => void;
}

/** Change or remove the warranty on confirmed order lines, including warranties already issued. */
export function SalesLineWarrantyModal({
  open,
  salesOrderLineIds,
  productName,
  initialChoice,
  policies,
  onClose,
  onSaved,
}: SalesLineWarrantyModalProps) {
  const [choice, setChoice] = useState(initialChoice);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setChoice(initialChoice);
      setError(null);
    }
  }, [open, initialChoice]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await setSalesLinesWarranty({
        salesOrderLineIds,
        ...salesLineWarrantyInput(choice),
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to change the warranty");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      title="Change warranty"
      onClose={onClose}
      primaryAction={{
        content: "Save warranty",
        loading: saving,
        disabled: choice === initialChoice,
        onAction: () => void save(),
      }}
      secondaryActions={[{ content: "Cancel", onAction: onClose }]}
    >
      <Modal.Section>
        <BlockStack gap="300">
          {error ? <Banner tone="critical">{error}</Banner> : null}
          <Text as="p" fontWeight="semibold">
            {productName}
            {salesOrderLineIds.length > 1 ? ` · ${salesOrderLineIds.length} units` : ""}
          </Text>
          <WarrantyPolicyPicker
            allowProductDefault
            label="Warranty"
            policies={policies}
            value={choice}
            onChange={setChoice}
          />
          <Text as="p" tone="subdued" variant="bodySm">
            If the invoice is already posted, the issued warranty changes too: a new policy
            recalculates its end date, and “No warranty” voids it. Voided warranties can be restored
            from the Warranty section.
          </Text>
        </BlockStack>
      </Modal.Section>
    </Modal>
  );
}

"use client";

import { useCallback, useEffect, useState } from "react";
import { AppSelect } from "@/components/ui/app-select";
import {
  listWarrantyPolicies,
  type WarrantyPolicy,
} from "@/lib/warranty-api";

interface WarrantyPolicyPickerProps {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  allowNone?: boolean;
  activeOnly?: boolean;
  helpText?: string;
  labelHidden?: boolean;
  disabled?: boolean;
  /** Pre-loaded policies (e.g. shared by a table) — skips this picker's own fetch. */
  policies?: WarrantyPolicy[];
}

export function WarrantyPolicyPicker({
  label = "Warranty policy",
  value,
  onChange,
  allowNone = true,
  activeOnly = true,
  helpText,
  labelHidden,
  disabled,
  policies: providedPolicies,
}: WarrantyPolicyPickerProps) {
  const [loadedPolicies, setPolicies] = useState<WarrantyPolicy[]>([]);
  const [loading, setLoading] = useState(!providedPolicies);
  const policies = providedPolicies ?? loadedPolicies;

  const loadPolicies = useCallback(async () => {
    if (providedPolicies) return;
    setLoading(true);
    try {
      const result = await listWarrantyPolicies({
        activeOnly,
        perPage: 200,
      });
      setPolicies(result.data);
    } catch {
      setPolicies([]);
    } finally {
      setLoading(false);
    }
  }, [activeOnly, providedPolicies]);

  useEffect(() => {
    void loadPolicies();
  }, [loadPolicies]);

  const options = [
    ...(allowNone
      ? [{ label: "No warranty", value: "" }]
      : []),
    ...policies.map((policy) => ({
      label: `${policy.name} (${policy.durationMonths} mo)`,
      value: policy.id,
    })),
  ];

  return (
    <AppSelect
      disabled={disabled || loading}
      helpText={helpText}
      label={label}
      labelHidden={labelHidden}
      onChange={onChange}
      options={options}
      value={value}
    />
  );
}

export interface ListWarrantiesQuery {
  search?: string;
  status?: "pending_delivery" | "active" | "expired" | "voided";
  productId?: string;
  productUnitId?: string;
  invoiceId?: string;
  expiringSoon?: boolean | string;
  sort?: "recent" | "ending_soon" | "ending_late";
  page?: number;
  perPage?: number;
}

export interface ConfirmWarrantyDeliveryDto {
  deliveryDate: string;
  notes?: string;
}

export interface CreateWarrantyDto {
  policyId: string;
  soldAt: string;
  endsAt?: string;
  notes?: string;
  invoiceLineId?: string;
  productId?: string;
  productUnitId?: string;
  productName?: string;
  serialNumber?: string;
  customerId?: string;
  customerName?: string;
  quantity?: number;
}

export interface UpdateWarrantyDto {
  policyId?: string;
  notes?: string | null;
}

export interface VoidWarrantyDto {
  reason?: string;
}

export interface SetSalesLinesWarrantyDto {
  salesOrderLineIds: string[];
  /** A policy id, or null for "No warranty" (or the product default with warrantyOptOut false). */
  warrantyPolicyId: string | null;
  warrantyOptOut?: boolean;
}

export interface SearchSalesQuery {
  search?: string;
  page?: number;
  perPage?: number;
}

ALTER TABLE "sales_order_lines" ADD COLUMN IF NOT EXISTS "warranty_opt_out" boolean DEFAULT false NOT NULL;

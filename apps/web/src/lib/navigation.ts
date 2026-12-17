export type NavIcon =
  | "HomeIcon"
  | "PersonIcon"
  | "OrderIcon"
  | "InventoryIcon"
  | "CartIcon"
  | "CalculatorIcon"
  | "ShieldCheckMarkIcon"
  | "PackageIcon"
  | "SettingsIcon"
  | "SearchIcon";

export interface NavChildLink {
  label: string;
  url: string;
  disabled?: boolean;
  badge?: string;
}

export interface NavItem {
  label: string;
  url: string;
  icon: NavIcon;
  disabled?: boolean;
  badge?: string;
  children?: NavChildLink[];
}

export const mainNavItems: NavItem[] = [
  {
    label: "Home",
    url: "/dashboard",
    icon: "HomeIcon",
  },
  {
    label: "Analytics",
    url: "/dashboard/analytics",
    icon: "OrderIcon",
    children: [
      {
        label: "Quotations pipeline",
        url: "/dashboard/analytics/quotations",
      },
      {
        label: "Sales & revenue",
        url: "/dashboard/analytics/sales",
      },
      {
        label: "Invoices & cash",
        url: "/dashboard/analytics/invoices",
      },
      {
        label: "Purchasing & cost",
        url: "/dashboard/analytics/purchasing",
      },
      {
        label: "Expenses",
        url: "/dashboard/analytics/expenses",
      },
    ],
  },
  {
    label: "Contacts",
    url: "/dashboard/customers",
    icon: "PersonIcon",
    children: [
      {
        label: "All Contacts",
        url: "/dashboard/customers",
      },
      {
        label: "Leads Management",
        url: "/dashboard/leads",
      },
      {
        label: "Calendar",
        url: "/dashboard/calendar",
      },
      {
        label: "Email Campaigns",
        url: "/dashboard/marketing/campaigns",
      },
      {
        label: "Email Templates",
        url: "/dashboard/marketing/templates",
      },
    ],
  },
  {
    label: "Sales & Finance",
    url: "/dashboard/alerts",
    icon: "CartIcon",
    children: [
      {
        label: "Alerts",
        url: "/dashboard/alerts",
      },
      {
        label: "Quotations",
        url: "/dashboard/sales/quotations",
      },
      {
        label: "Quotation Follow-ups",
        url: "/dashboard/sales/quotation-followups",
      },
      {
        label: "Sales Orders",
        url: "/dashboard/sales/orders",
      },
      {
        label: "Invoices",
        url: "/dashboard/invoices",
      },
    ],
  },
  {
    label: "Accounting",
    url: "/dashboard/accounting",
    icon: "CalculatorIcon",
    children: [
      {
        label: "Profit & Loss",
        url: "/dashboard/accounting/profit-loss",
      },
      {
        label: "Balance Sheet",
        url: "/dashboard/accounting/balance-sheet",
      },
      {
        label: "Expenses",
        url: "/dashboard/accounting/expenses",
      },
      {
        label: "Receipts",
        url: "/dashboard/accounting/receipts",
      },
      {
        label: "Expense reimbursements",
        url: "/dashboard/accounting/expense-reimbursements",
      },
      {
        label: "Chart of Accounts",
        url: "/dashboard/accounting/chart-of-accounts",
      },
    ],
  },
  {
    label: "Inventory",
    url: "/dashboard/inventory",
    icon: "InventoryIcon",
    children: [
      {
        label: "Stock overview",
        url: "/dashboard/inventory",
      },
      {
        label: "Update stock",
        url: "/dashboard/inventory/update-stock",
      },
      {
        label: "Products for sale",
        url: "/dashboard/inventory/products",
      },
      {
        label: "Operational products",
        url: "/dashboard/inventory/operations",
      },
      {
        label: "Warehouses",
        url: "/dashboard/inventory/warehouses",
      },
      {
        label: "Categories",
        url: "/dashboard/inventory/product-categories",
      },
      {
        label: "Tags",
        url: "/dashboard/inventory/product-tags",
      },
    ],
  },
  {
    label: "Warranty",
    url: "/dashboard/warranty",
    icon: "ShieldCheckMarkIcon",
    children: [
      {
        label: "Active warranties",
        url: "/dashboard/warranty",
      },
      {
        label: "Policies",
        url: "/dashboard/warranty/policies",
      },
      {
        label: "Register warranty",
        url: "/dashboard/warranty/new",
      },
    ],
  },
  {
    label: "Purchasing",
    url: "/dashboard/purchasing/orders",
    icon: "PackageIcon",
    children: [
      {
        label: "Purchase Orders",
        url: "/dashboard/purchasing/orders",
      },
      {
        label: "Vendors",
        url: "/dashboard/purchasing/vendors",
      },
      {
        label: "Receipts",
        url: "/dashboard/purchasing/receipts",
      },
    ],
  },
];

export const settingsNavLink = {
  label: "Settings",
  url: "/dashboard/settings",
  icon: "SettingsIcon" as const,
};

export const rovNavLink = {
  label: "ROV Inspection",
  url: "/dashboard/rov",
  icon: "SearchIcon" as const,
};

export const profileNavLink = {
  label: "Profile",
  url: "/dashboard/profile",
  icon: "PersonIcon" as const,
};

export type NavLink = NavChildLink & { icon: NavIcon };
export type NavSection = { title?: string; items: NavLink[] };

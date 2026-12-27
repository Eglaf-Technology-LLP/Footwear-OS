import type { ComponentType } from 'react';
import {
  ArrowLeftRight, BadgePercent, BookOpen, Boxes, CalendarHeart, ChartColumn, ClipboardCheck, DatabaseBackup, FileUp, IndianRupee, Globe, Hammer, HandCoins, Heart, Landmark,
  LayoutGrid, PackagePlus, ReceiptText, Settings, ShoppingCart, Smartphone, Tags, Truck, Undo2, Users, Wallet, type LucideIcon,
} from 'lucide-react';
import type { ModuleProps } from './components/kit';
import { LIVE } from './data/mode';
import type { StaffRole } from './domain/pricing';
import { AccountsPage } from './features/accounts/AccountsPage';
import { BackupPage } from './features/backup/BackupPage';
import { CustomersPage } from './features/customers/CustomersPage';
import { GstPage } from './features/gst/GstPage';
import { KarigarPage } from './features/karigar/KarigarPage';
import { OffersPage } from './features/offers/OffersPage';
import { OnlineOrdersPage } from './features/online/OnlineOrdersPage';
import { OrdersPage } from './features/orders/OrdersPage';
import { PartiesPage } from './features/parties/PartiesPage';
import { PayablesPage } from './features/payables/PayablesPage';
import { PriceChangePage } from './features/stock/PriceChangePage';
import { StockImportPage } from './features/stock/StockImportPage';
import { ReorderPage } from './features/reorder/ReorderPage';
import { ReportsPage } from './features/reports/ReportsPage';
import { ReturnsPage } from './features/returns/ReturnsPage';
import { SettingsPage } from './features/settings/SettingsPage';
import { TeamPage } from './features/team/TeamPage';
import { TransfersPage } from './features/transfers/TransfersPage';
import { WholesalePage } from './features/wholesale/WholesalePage';

export interface AppModule {
  route: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  group: 'Selling' | 'Stock' | 'Orders and wholesale' | 'People' | 'Money' | 'Business';
  /** Who may open it. */
  roles: readonly StaffRole[];
  /** Missing for the screens App.tsx renders itself. */
  Component?: ComponentType<ModuleProps>;
}

const ALL: readonly StaffRole[] = ['owner', 'manager', 'cashier', 'salesperson'];
const SENIOR: readonly StaffRole[] = ['owner', 'manager'];
const OWNER: readonly StaffRole[] = ['owner'];

export const MODULES: readonly AppModule[] = [
  { route: 'counter', label: 'Counter', hint: 'Make a bill', icon: LayoutGrid, group: 'Selling', roles: ALL },
  { route: 'bills', label: 'Bills', hint: 'Old bills, print again, cancel', icon: ReceiptText, group: 'Selling', roles: ALL },
  { route: 'returns', label: 'Exchange and return', hint: 'Take pairs back, credit notes', icon: Undo2, group: 'Selling', roles: ALL, Component: ReturnsPage },
  { route: 'offers', label: 'Offers', hint: 'Festival and buy-one offers', icon: BadgePercent, group: 'Selling', roles: OWNER, Component: OffersPage },
  { route: 'shift', label: 'Shift & cash', hint: 'Open, close, cash in and out', icon: Wallet, group: 'Selling', roles: ALL },
  { route: 'stock-in', label: 'Stock in', hint: 'New delivery or old stock', icon: PackagePlus, group: 'Stock', roles: SENIOR },
  { route: 'tags', label: 'Tags', hint: 'Print barcode tags', icon: Tags, group: 'Stock', roles: ALL },
  { route: 'stock', label: 'Stock', hint: 'Pairs by size', icon: Boxes, group: 'Stock', roles: ALL },
  { route: 'count', label: 'Count stock', hint: 'Match the shelf to the system', icon: ClipboardCheck, group: 'Stock', roles: ALL },
  { route: 'transfers', label: 'Transfers', hint: 'Between stores and godown', icon: ArrowLeftRight, group: 'Stock', roles: ALL, Component: TransfersPage },
  { route: 'reorder', label: 'Reorder', hint: 'What to buy, what is not selling', icon: ShoppingCart, group: 'Stock', roles: SENIOR, Component: ReorderPage },
  { route: 'price-change', label: 'Change prices', hint: 'Many items at once', icon: IndianRupee, group: 'Stock', roles: OWNER, Component: PriceChangePage },
  { route: 'stock-import', label: 'Bring in from Excel', hint: 'Stock, vendors and customers', icon: FileUp, group: 'Stock', roles: SENIOR, Component: StockImportPage },
  { route: 'wholesale', label: 'Wholesale', hint: 'Orders, dispatch, invoice', icon: Truck, group: 'Orders and wholesale', roles: SENIOR, Component: WholesalePage },
  { route: 'orders', label: 'Wedding orders', hint: 'Custom pairs, advance, delivery', icon: CalendarHeart, group: 'Orders and wholesale', roles: ALL, Component: OrdersPage },
  { route: 'karigar', label: 'Karigar', hint: 'Material, job work, wages', icon: Hammer, group: 'Orders and wholesale', roles: SENIOR, Component: KarigarPage },
  { route: 'online', label: 'Online orders', hint: 'Catalog link and its orders', icon: Globe, group: 'Orders and wholesale', roles: ALL, Component: OnlineOrdersPage },
  { route: 'parties', label: 'Parties and udhaar', hint: 'Who owes what, receipts', icon: HandCoins, group: 'People', roles: ALL, Component: PartiesPage },
  { route: 'customers', label: 'Customers', hint: 'Loyalty, sizes, WhatsApp offers', icon: Heart, group: 'People', roles: ALL, Component: CustomersPage },
  { route: 'team', label: 'Staff', hint: 'Attendance, salary, incentive', icon: Users, group: 'People', roles: ALL, Component: TeamPage },
  { route: 'payables', label: 'Vendor payments', hint: 'What we owe, purchase returns', icon: Landmark, group: 'Money', roles: SENIOR, Component: PayablesPage },
  { route: 'accounts', label: 'Accounts', hint: 'Expenses, profit, balance sheet', icon: BookOpen, group: 'Money', roles: OWNER, Component: AccountsPage },
  { route: 'gst', label: 'GST', hint: 'GSTR-1, HSN, e-invoice file', icon: ReceiptText, group: 'Money', roles: OWNER, Component: GstPage },
  { route: 'reports', label: 'Reports', hint: 'Sales, profit, staff, alerts', icon: ChartColumn, group: 'Business', roles: SENIOR, Component: ReportsPage },
  { route: 'owner', label: "Owner's phone", hint: 'Approvals and today', icon: Smartphone, group: 'Business', roles: ALL },
  { route: 'settings', label: 'Settings', hint: 'Shop, staff, PINs, stores', icon: Settings, group: 'Business', roles: OWNER, Component: SettingsPage },
  { route: 'backup', label: 'Backup', hint: LIVE ? 'Download all data' : 'Save or restore all data', icon: DatabaseBackup, group: 'Business', roles: OWNER, Component: BackupPage },
];

/** Shown in the top bar; everything else is one tap away under All. */
export const PINNED = ['counter', 'owner', 'shift', 'stock-in', 'tags', 'stock', 'bills'];

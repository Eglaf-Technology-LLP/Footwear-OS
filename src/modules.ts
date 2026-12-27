import type { ComponentType } from 'react';
import {
  ArrowLeftRight, BadgePercent, BookOpen, Boxes, CalendarHeart, ChartColumn, ClipboardCheck, DatabaseBackup, FileText, FileUp, Gauge, Gift, Globe, Hammer, HandCoins, Heart, IndianRupee, Landmark,
  LayoutGrid, MoonStar, PackagePlus, PhoneCall, ReceiptText, SearchX, Settings, ShieldAlert, ShoppingCart, Smartphone, Tags, TrendingDown, Truck, Undo2, Users, Wallet, Wrench, type LucideIcon,
} from 'lucide-react';
import type { ModuleProps } from './components/kit';
import { LIVE } from './data/mode';
import type { StaffRole } from './domain/pricing';
import { AccountsPage } from './features/accounts/AccountsPage';
import { BackupPage } from './features/backup/BackupPage';
import { ClearancePage } from './features/clearance/ClearancePage';
import { CollectionsPage } from './features/collections/CollectionsPage';
import { CustomersPage } from './features/customers/CustomersPage';
import { DayEndPage } from './features/dayend/DayEndPage';
import { DeliveriesPage } from './features/deliveries/DeliveriesPage';
import { GstPage } from './features/gst/GstPage';
import { KarigarPage } from './features/karigar/KarigarPage';
import { MissedPage } from './features/missed/MissedPage';
import { OffersPage } from './features/offers/OffersPage';
import { OnlineOrdersPage } from './features/online/OnlineOrdersPage';
import { OrdersPage } from './features/orders/OrdersPage';
import { PartiesPage } from './features/parties/PartiesPage';
import { PayablesPage } from './features/payables/PayablesPage';
import { QuotesPage } from './features/quotes/QuotesPage';
import { PriceChangePage } from './features/stock/PriceChangePage';
import { StockImportPage } from './features/stock/StockImportPage';
import { RepairsPage } from './features/repairs/RepairsPage';
import { ReorderPage } from './features/reorder/ReorderPage';
import { ReportsPage } from './features/reports/ReportsPage';
import { ReturnsPage } from './features/returns/ReturnsPage';
import { SettingsPage } from './features/settings/SettingsPage';
import { TeamPage } from './features/team/TeamPage';
import { TransfersPage } from './features/transfers/TransfersPage';
import { VouchersPage } from './features/vouchers/VouchersPage';
import { WatchPage } from './features/watch/WatchPage';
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

/** Each kind of work has its own colour, on the menu and on the owner's first screen. */
export const GROUP_LOOK: Record<AppModule['group'], string> = {
  Selling: 'bg-brand-100 text-brand-700',
  Stock: 'bg-orange-100 text-orange-800',
  'Orders and wholesale': 'bg-violet-100 text-violet-700',
  People: 'bg-pink-100 text-pink-700',
  Money: 'bg-emerald-100 text-emerald-800',
  Business: 'bg-sky-100 text-sky-800',
};

export const MODULES: readonly AppModule[] = [
  { route: 'counter', label: 'Counter', hint: 'Make a bill', icon: LayoutGrid, group: 'Selling', roles: ALL },
  { route: 'bills', label: 'Bills', hint: 'Old bills, print again, cancel', icon: ReceiptText, group: 'Selling', roles: ALL },
  { route: 'returns', label: 'Exchange and return', hint: 'Take pairs back, credit notes', icon: Undo2, group: 'Selling', roles: ALL, Component: ReturnsPage },
  { route: 'quotes', label: 'Quotations', hint: 'Offer a price, bill it later', icon: FileText, group: 'Selling', roles: ALL, Component: QuotesPage },
  { route: 'missed', label: 'Missed sizes', hint: 'Asked for and not here, whom to tell', icon: SearchX, group: 'Selling', roles: ALL, Component: MissedPage },
  { route: 'repairs', label: 'Repairs and complaints', hint: 'Slip, photo, promised day', icon: Wrench, group: 'Selling', roles: ALL, Component: RepairsPage },
  { route: 'deliveries', label: 'Home deliveries', hint: 'Address, who takes it, delivered', icon: Truck, group: 'Selling', roles: ALL, Component: DeliveriesPage },
  { route: 'vouchers', label: 'Gift vouchers', hint: 'Sell, print, see what is left', icon: Gift, group: 'Selling', roles: ALL, Component: VouchersPage },
  { route: 'offers', label: 'Offers', hint: 'Festival, combo and coupon offers', icon: BadgePercent, group: 'Selling', roles: OWNER, Component: OffersPage },
  { route: 'shift', label: 'Shift & cash', hint: 'Open, close, cash in and out', icon: Wallet, group: 'Selling', roles: ALL },
  { route: 'day-end', label: 'Day end', hint: 'One page for one day', icon: MoonStar, group: 'Selling', roles: SENIOR, Component: DayEndPage },
  { route: 'stock-in', label: 'Stock in', hint: 'New delivery or old stock', icon: PackagePlus, group: 'Stock', roles: SENIOR },
  { route: 'tags', label: 'Tags', hint: 'Print barcode tags', icon: Tags, group: 'Stock', roles: ALL },
  { route: 'stock', label: 'Stock', hint: 'Pairs by size', icon: Boxes, group: 'Stock', roles: ALL },
  { route: 'count', label: 'Count stock', hint: 'Match the shelf to the system', icon: ClipboardCheck, group: 'Stock', roles: ALL },
  { route: 'transfers', label: 'Transfers', hint: 'Between stores and godown', icon: ArrowLeftRight, group: 'Stock', roles: ALL, Component: TransfersPage },
  { route: 'reorder', label: 'Reorder', hint: 'What to buy, what is not selling', icon: ShoppingCart, group: 'Stock', roles: SENIOR, Component: ReorderPage },
  { route: 'clearance', label: 'Clear old stock', hint: 'Lower prices by age', icon: TrendingDown, group: 'Stock', roles: OWNER, Component: ClearancePage },
  { route: 'price-change', label: 'Change prices', hint: 'Many items at once', icon: IndianRupee, group: 'Stock', roles: OWNER, Component: PriceChangePage },
  { route: 'stock-import', label: 'Bring in from Excel', hint: 'Stock, vendors and customers', icon: FileUp, group: 'Stock', roles: SENIOR, Component: StockImportPage },
  { route: 'wholesale', label: 'Wholesale', hint: 'Orders, dispatch, invoice', icon: Truck, group: 'Orders and wholesale', roles: SENIOR, Component: WholesalePage },
  { route: 'orders', label: 'Wedding orders', hint: 'Custom pairs, advance, delivery', icon: CalendarHeart, group: 'Orders and wholesale', roles: ALL, Component: OrdersPage },
  { route: 'karigar', label: 'Karigar', hint: 'Material, job work, wages', icon: Hammer, group: 'Orders and wholesale', roles: SENIOR, Component: KarigarPage },
  { route: 'online', label: 'Online orders', hint: 'Catalog link and its orders', icon: Globe, group: 'Orders and wholesale', roles: ALL, Component: OnlineOrdersPage },
  { route: 'parties', label: 'Parties and udhaar', hint: 'Who owes what, receipts', icon: HandCoins, group: 'People', roles: ALL, Component: PartiesPage },
  { route: 'customers', label: 'Customers', hint: 'Loyalty, sizes, WhatsApp offers', icon: Heart, group: 'People', roles: ALL, Component: CustomersPage },
  { route: 'team', label: 'Staff', hint: 'Attendance, salary, incentive', icon: Users, group: 'People', roles: ALL, Component: TeamPage },
  { route: 'collections', label: 'Collections', hint: 'Call and remind for udhaar', icon: PhoneCall, group: 'Money', roles: SENIOR, Component: CollectionsPage },
  { route: 'payables', label: 'Vendor payments', hint: 'What we owe, purchase returns', icon: Landmark, group: 'Money', roles: SENIOR, Component: PayablesPage },
  { route: 'accounts', label: 'Accounts', hint: 'Expenses, profit, balance sheet', icon: BookOpen, group: 'Money', roles: OWNER, Component: AccountsPage },
  { route: 'gst', label: 'GST', hint: 'GSTR-1, HSN, e-invoice file', icon: ReceiptText, group: 'Money', roles: OWNER, Component: GstPage },
  { route: 'home', label: 'Overview', hint: 'The shop today, what waits', icon: Gauge, group: 'Business', roles: SENIOR },
  { route: 'reports', label: 'Reports', hint: 'Sales, profit, staff, alerts', icon: ChartColumn, group: 'Business', roles: SENIOR, Component: ReportsPage },
  { route: 'watch', label: 'Unusual activity', hint: 'Taken off bills, cancelled, discounts', icon: ShieldAlert, group: 'Business', roles: SENIOR, Component: WatchPage },
  { route: 'owner', label: "Owner's phone", hint: 'Approvals and today', icon: Smartphone, group: 'Business', roles: ALL },
  { route: 'settings', label: 'Settings', hint: 'Shop, staff, PINs, stores', icon: Settings, group: 'Business', roles: OWNER, Component: SettingsPage },
  { route: 'backup', label: 'Backup', hint: LIVE ? 'Download all data' : 'Save or restore all data', icon: DatabaseBackup, group: 'Business', roles: OWNER, Component: BackupPage },
];

/** Shown in the top bar; everything else is one tap away under All. */
export const PINNED = ['home', 'counter', 'owner', 'shift', 'stock-in', 'tags', 'stock', 'bills'];

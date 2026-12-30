import type { Permission } from '@reberon/contracts';
import {
  PartyPopper,
  ScanLine,
  MonitorCog,
  ScanSearch,
  Truck,
  Armchair,
  BedDouble,
  BookOpenText,
  Boxes,
  Building2,
  CalendarDays,
  CalendarRange,
  ChartColumnBig,
  CircleHelp,
  ClipboardCheck,
  Clock,
  ConciergeBell,
  Contact,
  DollarSign,
  Dumbbell,
  FileSpreadsheet,
  FileText,
  Gift,
  Globe,
  Hammer,
  HandCoins,
  Home,
  TrendingUp,
  Image,
  Images,
  Inbox,
  LayoutGrid,
  ListChecks,
  Map,
  MoonStar,
  MessageCircleHeart,
  MessagesSquare,
  Navigation,
  PlugZap,
  Radio,
  ReceiptText,
  MapPin,
  Rocket,
  Ruler,
  Rotate3d,
  ScrollText,
  Send,
  Settings,
  ShieldCheck,
  Shuffle,
  SprayCan,
  Sunset,
  Tags,
  Users,
  UtensilsCrossed,
  BookOpenCheck,
  Wallet,
  type LucideIcon,
  PackageSearch,
  Wrench,
  BriefcaseBusiness,
  CalendarHeart,
  QrCode,
} from 'lucide-react';

export type NavBadgeKey =
  | 'events'
  | 'careers'
  | 'maintenance'
  | 'lostfound'
  | 'today'
  | 'inbox'
  | 'waitlist'
  | 'messages'
  | 'desk'
  | 'reservations'
  | 'rack'
  | 'housekeeping'
  | 'feedback'
  | 'brief'
  | 'receipts'
  | 'quotations'
  | 'pos'
  | 'healthclub'
  | 'inventory'
  | 'requisitions'
  | 'staff'
  | 'departments'
  | 'shifts'
  | 'leave'
  | 'payroll'
  | 'publishing'
  | 'dayclose';

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  perm?: Permission;
  badge?: NavBadgeKey;
  later?: string;
}

export interface NavGroup {
  id: string;
  label: string;
  icon: LucideIcon;
  defaultOpen?: boolean;
  items: NavItem[];
}

export const NAV: NavGroup[] = [
  {
    id: 'command',
    label: 'Command & Comms',
    icon: Radio,
    defaultOpen: true,
    items: [
      { label: 'Home', href: '/', icon: Home },
      { label: 'Today Board', href: '/today', icon: Radio, badge: 'today' },
      { label: 'My Performance', href: '/account/performance', icon: TrendingUp },
      { label: 'Inbox & Enquiries', href: '/inbox', icon: Inbox, perm: 'inbox:read', badge: 'inbox' },
      { label: 'First-Stay Waitlist', href: '/waitlist', icon: ListChecks, perm: 'waitlist:read', badge: 'waitlist' },
      { label: 'Sent Messages', href: '/messages', icon: Send, perm: 'messages:read', badge: 'messages' },
    ],
  },
  {
    id: 'stays',
    label: 'Front Desk & Stays',
    icon: ConciergeBell,
    defaultOpen: true,
    items: [
      { label: 'Front Desk', href: '/desk', icon: ConciergeBell, perm: 'desk:operate', badge: 'desk' },
      { label: 'Reservations', href: '/reservations', icon: BookOpenText, perm: 'bookings:read', badge: 'reservations' },
      { label: 'Room Rack', href: '/rack', icon: LayoutGrid, perm: 'rooms:status', badge: 'rack' },
      { label: 'Housekeeping', href: '/housekeeping', icon: SprayCan, perm: 'rooms:status', badge: 'housekeeping' },
      { label: 'Guests & Profiles', href: '/guests', icon: Contact, perm: 'guests:read' },
      { label: 'Ratings & Reviews', href: '/feedback', icon: MessageCircleHeart, perm: 'guests:read', badge: 'feedback' },
      { label: 'Lost & Found', href: '/lost-found', icon: PackageSearch, perm: 'lostfound:manage', badge: 'lostfound' },
    ],
  },
  {
    id: 'finance',
    label: 'Revenue & Billing',
    icon: Wallet,
    defaultOpen: true,
    items: [
      { label: 'Owner Brief', href: '/brief', icon: Sunset, perm: 'bookings:read', badge: 'brief' },
      { label: 'Receipts & Folios', href: '/receipts', icon: ReceiptText, perm: 'receipts:read', badge: 'receipts' },
      { label: 'Quotations & Events', href: '/quotations', icon: FileSpreadsheet, perm: 'quotations:manage', badge: 'quotations' },
      { label: 'Calendar & Rates', href: '/calendar', icon: CalendarRange, perm: 'rates:read' },
      { label: 'Extras & Packages', href: '/sellables', icon: Gift, perm: 'rates:read' },
      { label: 'Sales Ledger', href: '/sales-ledger', icon: BookOpenCheck, perm: 'reports:read' },
      { label: 'Financial Reports', href: '/reports', icon: ChartColumnBig, perm: 'reports:read' },
      { label: 'Expenses', href: '/expenses', icon: HandCoins, perm: 'expenses:manage' },
      { label: 'Suppliers', href: '/expenses/suppliers', icon: Truck, perm: 'expenses:manage' },
      { label: 'Expense Categories', href: '/expenses/categories', icon: Tags, perm: 'expenses:manage' },
      { label: 'Close the Day', href: '/day-close', icon: MoonStar, perm: 'day:close', badge: 'dayclose' },
    ],
  },
  {
    id: 'operations',
    label: 'Operations & POS',
    icon: UtensilsCrossed,
    defaultOpen: true,
    items: [
      { label: 'POS: Kitchen & Bar', href: '/pos', icon: UtensilsCrossed, perm: 'pos:operate', badge: 'pos' },
      { label: 'Tables & Floor', href: '/pos/tables', icon: Armchair, perm: 'pos:operate' },
      { label: 'New Year & Special Days', href: '/special-days', icon: PartyPopper, perm: 'occasions:operate' },
      { label: 'Guest Menu & QR', href: '/guest-menu', icon: QrCode, perm: 'menu:manage' },
      { label: 'Health Club & Spa', href: '/health-club', icon: Dumbbell, perm: 'healthclub:operate', badge: 'healthclub' },
      { label: 'Inventory & Linen', href: '/inventory', icon: Boxes, perm: 'inventory:manage', badge: 'inventory' },
      { label: 'Item Categories', href: '/inventory/categories', icon: Tags, perm: 'inventory:manage' },
      { label: 'Units', href: '/inventory/units', icon: Ruler, perm: 'inventory:manage' },
      { label: 'Store Locations', href: '/inventory/locations', icon: MapPin, perm: 'inventory:manage' },
      { label: 'Requisitions & Comms', href: '/requisitions', icon: ClipboardCheck, perm: 'requisitions:request', badge: 'requisitions' },
      { label: 'Stock Intelligence', href: '/stock-intelligence', icon: ScanSearch, perm: 'reports:read' },
      { label: 'Maintenance', href: '/maintenance', icon: Wrench, perm: 'maintenance:report', badge: 'maintenance' },
      { label: 'Duty Rounds', href: '/rounds', icon: ScanLine, perm: 'rounds:scan' },
    ],
  },
  {
    id: 'hr',
    label: 'Human Resources',
    icon: Users,
    defaultOpen: true,
    items: [
      { label: 'Staff Directory', href: '/hr', icon: Users, perm: 'hr:manage', badge: 'staff' },
      { label: 'Departments', href: '/departments', icon: Building2, perm: 'hr:manage', badge: 'departments' },
      { label: 'Shift Rosters', href: '/hr?tab=ROSTER', icon: Clock, perm: 'hr:manage', badge: 'shifts' },
      { label: 'Leave Requests', href: '/hr?tab=LEAVE', icon: CalendarDays, perm: 'hr:manage', badge: 'leave' },
      { label: 'Payroll & Taxes', href: '/hr?tab=PAYROLL', icon: DollarSign, perm: 'hr:manage', badge: 'payroll' },
      { label: 'Careers & Hiring', href: '/careers', icon: BriefcaseBusiness, perm: 'careers:manage', badge: 'careers' },
    ],
  },
  {
    id: 'cms',
    label: 'Website & Concierge',
    icon: Globe,
    defaultOpen: false,
    items: [
      { label: 'Publishing', href: '/website/publishing', icon: Rocket, perm: 'content:read', badge: 'publishing' },
      { label: 'Pages', href: '/website/pages', icon: FileText, perm: 'content:read' },
      { label: 'Accommodation', href: '/website/rooms', icon: BedDouble, perm: 'content:read' },
      { label: 'Facilities', href: '/website/facilities', icon: Building2, perm: 'content:read' },
      { label: 'Gallery', href: '/website/gallery', icon: Images, perm: 'content:read' },
      { label: 'Virtual Tours', href: '/website/tours', icon: Rotate3d, perm: 'content:read' },
      { label: 'Kapchorwa Guide', href: '/website/destinations', icon: Map, perm: 'content:read' },
      { label: 'Events', href: '/website/events', icon: CalendarHeart, perm: 'content:read', badge: 'events' },
      { label: 'Hotel Rising', href: '/website/rising', icon: Hammer, perm: 'content:read' },
      { label: 'Questions & FAQ', href: '/website/faqs', icon: CircleHelp, perm: 'content:read' },
      { label: 'Navigation', href: '/website/navigation', icon: Navigation, perm: 'content:read' },
      { label: 'Redirects', href: '/website/redirects', icon: Shuffle, perm: 'content:read' },
      { label: 'Media Library', href: '/media', icon: Image, perm: 'media:read' },
    ],
  },
  {
    id: 'system',
    label: 'System & Security',
    icon: ShieldCheck,
    defaultOpen: false,
    items: [
      { label: 'Hotel Settings', href: '/settings', icon: Settings, perm: 'settings:read' },
      { label: 'Notifications & Alerts', href: '/settings/notifications', icon: ConciergeBell, perm: 'settings:read' },
      { label: 'Message Templates', href: '/settings/messages', icon: MessagesSquare, perm: 'settings:read' },
      { label: 'Integrations & Vault', href: '/settings/integrations', icon: PlugZap, perm: 'vault:manage' },
      { label: 'Computers & Printers', href: '/settings/devices', icon: MonitorCog, perm: 'devices:manage' },
      { label: 'People & Access', href: '/settings/users', icon: Users, perm: 'users:manage' },
      { label: 'Roles & Permissions', href: '/settings/users?view=roles', icon: ShieldCheck, perm: 'users:manage' },
      { label: 'Audit Log', href: '/settings/audit', icon: ScrollText, perm: 'audit:read' },
      { label: 'Launch · Start Fresh', href: '/settings/launch', icon: Rocket, perm: 'launch:reset' },
    ],
  },
];

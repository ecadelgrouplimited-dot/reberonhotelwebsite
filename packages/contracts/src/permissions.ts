import type { Role } from './enums.js';

export const PERMISSIONS = [
  'dashboard:view',
  'content:read',
  'content:write',
  'content:publish',
  'media:read',
  'media:upload',
  'media:manage',
  'inbox:read',
  'inbox:write',
  'waitlist:read',
  'waitlist:write',
  'waitlist:export',
  'settings:read',
  'settings:write',
  'devices:manage',
  'settings:features',
  'launch:reset',
  'users:manage',
  'audit:read',
  'vault:manage',
  'rooms:status',
  'bookings:read',
  'bookings:write',
  'rates:read',
  'rates:write',
  'payments:record',
  'payments:refund',
  'desk:operate',
  'rooms:inspect',
  'rooms:manage',
  'guests:read',
  'guests:write',
  'guests:merge',
  'feedback:manage',
  'reports:read',
  'messages:read',
  'receipts:read',
  'receipts:issue',
  'receipts:void',
  'pos:operate',
  'healthclub:operate',
  'quotations:manage',
  'inventory:manage',
  'requisitions:request',
  'requisitions:approve',
  'expenses:manage',
  'hr:manage',
  'pos:manage',
  'day:close',
  'maintenance:report',
  'maintenance:manage',
  'lostfound:manage',
  'events:manage',
  'careers:manage',
  'records:delete',
  'rounds:scan',
  'rounds:confirm',
  'rounds:manage',
  /** The guest menu at menu.reberonhotel.com: its content, QR codes and look (ADR-106) */
  'menu:manage',
  /** Special-day reservations (ADR-113): work the list; set the day up */
  'occasions:operate',
  'occasions:manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL = [...PERMISSIONS];

/** "Who may touch what" from the spec, made enforceable. The API is the wall. */
export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  OWNER: ALL,
  MANAGER: ALL.filter((p) => !['settings:features', 'users:manage', 'vault:manage', 'audit:read', 'launch:reset'].includes(p)),
  HR: [
    'dashboard:view', 'rounds:scan', 'hr:manage', 'requisitions:request', 'requisitions:approve',
    'expenses:manage', 'inbox:read', 'messages:read', 'reports:read', 'careers:manage',
  ],
  ACCOUNTANT: [
    'dashboard:view', 'rounds:scan', 'reports:read', 'payments:record', 'payments:refund',
    'receipts:read', 'receipts:issue', 'receipts:void', 'quotations:manage',
    'expenses:manage', 'requisitions:request', 'requisitions:approve',
    'inventory:manage', 'rates:read', 'bookings:read', 'hr:manage', 'day:close', 'occasions:operate',
  ],
  DESK: [
    'dashboard:view', 'rounds:scan', 'media:read', 'media:upload', 'inbox:read', 'inbox:write',
    'waitlist:read', 'waitlist:write', 'rooms:status', 'bookings:read', 'bookings:write',
    'rates:read', 'payments:record', 'desk:operate', 'rooms:inspect', 'guests:read',
    'guests:write', 'messages:read', 'receipts:read', 'receipts:issue',
    'pos:operate', 'healthclub:operate', 'quotations:manage', 'requisitions:request',
    'day:close', 'maintenance:report', 'lostfound:manage', 'events:manage', 'occasions:operate',
  ],
  KITCHEN: [
    'dashboard:view', 'rounds:scan', 'pos:operate', 'inventory:manage', 'requisitions:request', 'maintenance:report', 'menu:manage', 'occasions:operate',
  ],
  BAR: [
    'dashboard:view', 'rounds:scan', 'pos:operate', 'inventory:manage', 'requisitions:request', 'maintenance:report', 'menu:manage', 'occasions:operate',
  ],
  GYM: [
    'dashboard:view', 'rounds:scan', 'healthclub:operate', 'pos:operate', 'inventory:manage', 'requisitions:request', 'maintenance:report',
  ],
  HOUSEKEEPING: ['dashboard:view', 'rounds:scan', 'rooms:status', 'requisitions:request', 'maintenance:report', 'lostfound:manage'],
};

export const ROLE_LABELS: Record<Role, string> = {
  OWNER: 'Owner & Proprietor',
  MANAGER: 'General Manager',
  HR: 'Human Resources',
  ACCOUNTANT: 'Finance & Accounts',
  DESK: 'Front Desk & Reception',
  KITCHEN: 'Kitchen & Culinary',
  BAR: 'Bar & Beverage',
  GYM: 'Health Club & Spa',
  HOUSEKEEPING: 'Housekeeping & Rooms',
};

export function can(role: Role | undefined | null, permission: Permission): boolean {
  return !!role && ROLE_PERMISSIONS[role].includes(permission);
}

/** Powers that stay with owners, whatever is granted: people, keys, feature switches, audit trail. */
export const OWNER_ONLY: Permission[] = ['users:manage', 'vault:manage', 'settings:features', 'audit:read', 'launch:reset'];

/**
 * What one person may do: their role's preset, plus what the owner added,
 * minus what the owner took away. Owners always have everything.
 */
export function effectivePermissions(role: Role, grants: readonly string[] = [], revokes: readonly string[] = []): Permission[] {
  if (role === 'OWNER') return [...PERMISSIONS];
  const set = new Set<Permission>(ROLE_PERMISSIONS[role]);
  for (const g of grants) if ((PERMISSIONS as readonly string[]).includes(g) && !OWNER_ONLY.includes(g as Permission)) set.add(g as Permission);
  for (const r of revokes) set.delete(r as Permission);
  return PERMISSIONS.filter((p) => set.has(p));
}

export interface PermissionInfo {
  key: Permission;
  label: string;
  description: string;
  group: string;
  /** Touches money: shown with a marker so it is never granted by accident. */
  money?: boolean;
}

/** Plain words for the access screen. Every permission appears exactly once. */
export const PERMISSION_INFO: PermissionInfo[] = [
  { key: 'dashboard:view', group: 'Everyday', label: 'Today screen', description: 'The day at a glance: arrivals, messages, website health.' },
  { key: 'inbox:read', group: 'Everyday', label: 'Read the inbox', description: 'Website enquiries and WhatsApp conversations.' },
  { key: 'inbox:write', group: 'Everyday', label: 'Answer the inbox', description: 'Reply, assign and close conversations.' },
  { key: 'waitlist:read', group: 'Everyday', label: 'See the first-stay list', description: 'Who asked for a first stay.' },
  { key: 'waitlist:write', group: 'Everyday', label: 'Work the first-stay list', description: 'Contact, convert or decline names.' },
  { key: 'waitlist:export', group: 'Everyday', label: 'Export the first-stay list', description: 'Download names and phone numbers as a file.' },
  { key: 'messages:read', group: 'Everyday', label: 'See sent messages', description: 'Emails, SMS and WhatsApp sent to guests.' },

  { key: 'desk:operate', group: 'Front desk and rooms', label: 'Front desk', description: 'Check guests in and out, give rooms, move guests, no-shows.' },
  { key: 'rooms:status', group: 'Front desk and rooms', label: 'Room status and cleaning', description: 'The room rack and the housekeeping list (no money, no guest details).' },
  { key: 'rooms:inspect', group: 'Front desk and rooms', label: 'Inspect rooms', description: 'Sign off a cleaned room as ready to sell; give rooms to cleaners.' },
  { key: 'rooms:manage', group: 'Front desk and rooms', label: 'Take rooms off sale', description: 'Block rooms for maintenance, the owner or staff.' },

  { key: 'bookings:read', group: 'Bookings', label: 'See reservations', description: 'The reservation list and each booking.' },
  { key: 'bookings:write', group: 'Bookings', label: 'Make and change reservations', description: 'New bookings, notes, cancellations, messages to guests.' },
  { key: 'rates:read', group: 'Bookings', label: 'See rates', description: 'The rates calendar, extras and packages.' },
  { key: 'rates:write', group: 'Bookings', label: 'Change rates', description: 'Prices, availability, rate plans, extras and packages.', money: true },

  { key: 'payments:record', group: 'Money', label: 'Take payments', description: 'Record cash, mobile money and card payments; see amounts.', money: true },
  { key: 'payments:refund', group: 'Money', label: 'Refunds and credits', description: 'Refund guests, take money off a bill, close a bill with money owed.', money: true },
  { key: 'receipts:read', group: 'Money', label: 'See receipts', description: 'Receipts, refund notes and invoices, and the register.', money: true },
  { key: 'receipts:issue', group: 'Money', label: 'Print and send receipts', description: 'Print, reprint and send documents to guests.', money: true },
  { key: 'receipts:void', group: 'Money', label: 'Void receipts', description: 'Cancel a wrong document and issue a corrected one.', money: true },
  { key: 'day:close', group: 'Money', label: 'Close the day', description: 'Run the end-of-day check (night audit), settle loose ends and sign off the day’s figures.', money: true },
  { key: 'reports:read', group: 'Money', label: 'Reports', description: 'Occupancy, rates, revenue and where bookings come from.', money: true },

  { key: 'pos:operate', group: 'Operations & POS', label: 'Kitchen & Bar POS', description: 'Take dining and beverage orders, charge to room folios or settle bills.', money: true },
  { key: 'healthclub:operate', group: 'Operations & POS', label: 'Health Club & Spa', description: 'Manage gym, steam and sauna passes, memberships and gym towel logs.', money: true },
  { key: 'quotations:manage', group: 'Operations & POS', label: 'Quotations & Events', description: 'Issue pro-forma quotations for conferences, weddings and group stays, and convert to invoices.', money: true },
  { key: 'inventory:manage', group: 'Operations & POS', label: 'Inventory, Linen & Assets', description: 'Track stock in/out, gym vs bathroom towels, consumables and fixed assets.' },
  { key: 'maintenance:report', group: 'Operations & POS', label: 'Report faults', description: 'Report a broken shower, a dead socket or a leaking roof, and follow it until fixed.' },
  { key: 'maintenance:manage', group: 'Operations & POS', label: 'Run maintenance', description: 'Assign and close work orders, record costs, and take rooms out of service while they are repaired.' },
  { key: 'lostfound:manage', group: 'Front desk and rooms', label: 'Lost and found', description: 'Log items found in the hotel, match them to guests, return or dispose of them.' },
  { key: 'events:manage', group: 'Website', label: 'Event guest lists', description: 'See who is coming to events, check guests in at the door, add or cancel places.' },
  { key: 'occasions:operate', group: 'Operations & POS', label: 'Special-day reservations', description: 'See who is coming on New Year and other special days, add and change reservations, mark arrivals. Taking payments also needs “Take payments”.' },
  { key: 'occasions:manage', group: 'Operations & POS', label: 'Set up special days', description: 'Days, packages, theme, deposit and the mobile money numbers guests pay to; open and close reservations.', money: true },
  { key: 'careers:manage', group: 'Operations & POS', label: 'Careers & applications', description: 'Post jobs, read applications and CVs, move applicants through interviews and hire them.' },
  { key: 'requisitions:request', group: 'Operations & POS', label: 'Submit requisitions', description: 'Request departmental stock replenishment, supplies or maintenance.' },
  { key: 'requisitions:approve', group: 'Operations & POS', label: 'Approve & disburse requisitions', description: 'Manager/Director approval and store disbursement for requisitions.', money: true },
  { key: 'expenses:manage', group: 'Operations & POS', label: 'Expense Management & Cost Drivers', description: 'Record, edit, and categorize hotel operational expenses, utility bills, and supplier payments.', money: true },
  { key: 'hr:manage', group: 'Operations & POS', label: 'Human Resource Management', description: 'Manage employee profiles, shift rosters, leave requests, and payroll records.', money: true },
  { key: 'pos:manage', group: 'Operations & POS', label: 'Set up the POS', description: 'Add, rename, reorder and remove tables; edit the menu and its categories.' },
  { key: 'rounds:scan', group: 'Operations & POS', label: 'Duty rounds: scan', description: 'Scan checkpoint stickers, answer their checklists and see your own rounds.' },
  { key: 'rounds:confirm', group: 'Operations & POS', label: 'Duty rounds: confirm', description: 'Go to a checkpoint and confirm or reject what staff did there; see today’s rounds, missed ones and photos.' },
  { key: 'rounds:manage', group: 'Operations & POS', label: 'Duty rounds: set up', description: 'Add checkpoints and checklists, set schedules, print and re-issue stickers.' },
  { key: 'records:delete', group: 'Settings', label: 'Delete records', description: 'Permanently remove bookings, extras, packages, menu and stock items, requisitions, departments and staff records. Every deletion is audited.' },

  { key: 'guests:read', group: 'Guests', label: 'Guest profiles', description: 'Guest history, notes and feedback.' },
  { key: 'guests:write', group: 'Guests', label: 'Edit guest profiles', description: 'Contact details, notes, tags, VIP.' },
  { key: 'guests:merge', group: 'Guests', label: 'Merge duplicate guests', description: 'Join two records of the same person.' },
  { key: 'feedback:manage', group: 'Guests', label: 'Handle feedback', description: 'Mark feedback dealt with; put guest words on the website.' },

  { key: 'content:read', group: 'Website', label: 'See the website editor', description: 'Pages, rooms, facilities, tours and more.' },
  { key: 'content:write', group: 'Website', label: 'Edit the website', description: 'Change drafts of pages and content.' },
  { key: 'content:publish', group: 'Website', label: 'Publish to the website', description: 'Make changes live for guests.' },
  { key: 'media:read', group: 'Website', label: 'See the media library', description: 'Photos, drawings and documents.' },
  { key: 'media:upload', group: 'Website', label: 'Upload media', description: 'Add photos and documents.' },
  { key: 'media:manage', group: 'Website', label: 'Manage media', description: 'Replace and delete files.' },

  { key: 'settings:read', group: 'Settings', label: 'See settings', description: 'Hotel details, message wording.' },
  { key: 'settings:write', group: 'Settings', label: 'Change settings', description: 'Hotel details, contact numbers, message wording.' },
  { key: 'devices:manage', group: 'Settings', label: 'Manage the hotel’s computers', description: 'Set up printers, displays, kiosk and till mode on any computer, find printers on the network, and act on a computer remotely.' },
  { key: 'audit:read', group: 'Settings', label: 'Audit log', description: 'Who changed what, and when.' },
  { key: 'settings:features', group: 'Owner only', label: 'Switch features on and off', description: 'Online booking, tours, the first-stay list.' },
  { key: 'users:manage', group: 'Owner only', label: 'People and access', description: 'Add staff and decide what they can do.' },
  { key: 'launch:reset', group: 'Owner only', label: 'Launch: clear test transactions', description: 'Delete test receipts, invoices, payments, expenses and day closings to start the money side fresh.' },
  { key: 'vault:manage', group: 'Owner only', label: 'Integrations and keys', description: 'Payment and messaging keys.' },
];


export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  OWNER: 'Executive proprietor access: brief, finance, rates, HR, integrations, audit trail, and full user/role administration.',
  MANAGER: 'General Manager command: bookings, rates, HR & payroll, operations, inventory, requisitions, and website.',
  HR: 'Human Resource Management: employee directory, departments, shift rosters, attendance, leave approvals, and Uganda PAYE/NSSF payroll.',
  ACCOUNTANT: 'Finance & Accounting: financial reports, folios, receipts, quotations, expenses, payroll oversight, and requisition disbursement.',
  DESK: 'Front Desk & Guest Services: check-in/out, reservations, room rack, guest folios, receipts, inbox, and waitlist.',
  KITCHEN: 'Culinary & Kitchen Operations: kitchen POS orders, pantry & ingredient inventory, and store requisitions.',
  BAR: 'Bar & Lounge Operations: beverage & bar POS tabs, cellar/bar stock levels, and store requisitions.',
  GYM: 'Health Club, Gym & Spa: member check-ins, day passes, spa/gym POS charges, towel logs, and facility requisitions.',
  HOUSEKEEPING: 'Housekeeping & Room Readiness: live cleaning queue, room status updates, linen checks, and supply requisitions.',
};

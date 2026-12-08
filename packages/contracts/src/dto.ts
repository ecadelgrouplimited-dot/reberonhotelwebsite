import type { HousePrefs } from './prefs.js';
import type { Typography } from './typography.js';
import type { TourDTO } from './tours.js';
import type { LText, LRich } from './localized.js';
import type { Block } from './blocks.js';
import type {
  PageKind, PageStatus, ContentStatus, FacilityStatus, Milestone, DestinationKind, AmenityCategory,
  NavMenuKey, NavTarget, Role, UserStatus, Channel, ConversationStatus, Intent, MessageDirection,
  WaitlistStatus, ContactSource, MediaKind, MediaStatus,
} from './enums.js';

/** A converted video's files (ADR-092). The poster is the MediaRef's own image (url, lqip, sizes). */
export interface MediaVideo {
  durationMs: number;
  /** Largest first; every source is H.264/AAC MP4 that starts playing before it has fully loaded. */
  sources: { src: string; width: number; height: number; bytes: number }[];
  /** A few silent seconds at low size, for hover previews and backgrounds */
  preview: string | null;
  hasAudio: boolean;
}

export interface MediaRef {
  id: string;
  kind: MediaKind;
  /** Videos only, once converted */
  video?: MediaVideo | null;
  url: string; // largest webp variant (pattern: …/{width}.webp) or file url for documents
  width: number | null;
  height: number | null;
  alt: LText;
  caption: LText | null;
  credit: string | null;
  isRendering: boolean;
  lqip: string | null; // tiny base64 webp placeholder
  dominantColor: string | null;
  focalX: number;
  focalY: number;
}

export interface NavItemDTO {
  id: string;
  label: LText;
  href: string;
  children: NavItemDTO[];
}

export interface SiteDTO {
  name: string;
  tagline: LText;
  logo: MediaRef | null;
  contact: {
    phones: string[];
    whatsapp: string | null;
    email: string | null;
    address: LText;
    geo: { lat: number; lng: number } | null;
    hours: LText;
    responsePromise: LText;
  };
  social: Record<string, string>;
  currencies: string[];
  defaultCurrency: string;
  checkInTime: string;
  checkOutTime: string;
  /** Places guests often travel from (Settings → Travel routes), for the booking form's suggestions */
  travelFrom?: string[];
  openingLabel: LText;
  features: { bookingEnabled: boolean; waitlistEnabled: boolean; progressEnabled: boolean; toursEnabled: boolean; maintenanceMode?: boolean };
  seo: { titleTemplate: string; defaultTitle: string; defaultDescription: LText; shareImage: MediaRef | null };
  /** Fonts and text size chosen in the House (Settings → Typography). */
  typography: Typography;
  footerNote: LText;
  nav: Record<NavMenuKey, NavItemDTO[]>;
}

export interface SeoDTO {
  title?: LText;
  description?: LText;
  shareImageId?: string | null;
  noindex?: boolean;
}

export type ResolvedBlock = Block & { resolved?: Record<string, unknown> };

export interface PageDTO {
  id: string;
  slug: string;
  kind: PageKind;
  title: LText;
  seo: SeoDTO;
  blocks: ResolvedBlock[];
  media: Record<string, MediaRef>;
  publishedAt: string | null;
  isPreview?: boolean;
}

export interface PriceDTO {
  ugx: string | null; // minor units as string
  usd: string | null;
}

export interface AmenityDTO {
  id: string;
  key: string;
  name: LText;
  icon: string;
  category: AmenityCategory;
}

export interface RoomTypeCardDTO {
  id: string;
  slug: string;
  name: LText;
  tagline: LText;
  sleepsAdults: number;
  sleepsChildren: number;
  bedConfig: LText;
  sizeSqm: number | null;
  view: LText | null;
  roomCount: number;
  fromPrice: PriceDTO;
  hero: MediaRef | null;
}

export interface RoomTypeDetailDTO extends RoomTypeCardDTO {
  description: LRich | null;
  gallery: MediaRef[];
  floorPlan: MediaRef | null;
  amenities: AmenityDTO[];
  seo: SeoDTO;
  related: RoomTypeCardDTO[];
  /** Movement III: the walk for this room type, when tours are switched on and one is published. */
  tour: TourDTO | null;
}

/** What the facility page shows beyond the summary — all edited in the House. */
export interface FacilityDetails {
  /** Short chips on the card and page header. */
  tags?: { text: LText }[];
  /** Fact rows: icon, label, value. */
  specs?: { icon?: string; label: LText; value: LText }[];
  /** Bulleted highlights. */
  highlights?: { text: LText }[];
  /** Small badge, e.g. “Open daily”. */
  badge?: LText;
  /** A note beside the enquiry buttons. */
  note?: LText;
  enquireLabel?: LText;
  enquireIntent?: 'STAY' | 'EVENT' | 'GROUP' | 'GENERAL';
  /** Pre-filled WhatsApp message. */
  whatsappText?: string;
}

export interface FacilityDTO {
  id: string;
  slug: string;
  name: LText;
  summary: LText;
  body: LRich | null;
  icon: string;
  status: FacilityStatus;
  media: MediaRef[];
  details: FacilityDetails | null;
}

export interface FacilityDetailDTO extends FacilityDTO {
  related: FacilityDTO[];
}

export interface RouteStopDTO {
  id: string;
  name: LText;
  note: LText | null;
  minutesFromPrev: number | null;
  altitude: number | null;
  lat: number | null;
  lng: number | null;
}

export interface DestinationCardDTO {
  id: string;
  slug: string;
  kind: DestinationKind;
  name: LText;
  tagline: LText;
  distanceKm: number | null;
  driveMinutes: number | null;
  hero: MediaRef | null;
}

export interface DestinationDetailDTO extends DestinationCardDTO {
  body: LRich | null;
  blocks: ResolvedBlock[];
  media: Record<string, MediaRef>;
  gallery: MediaRef[];
  lat: number | null;
  lng: number | null;
  stops: RouteStopDTO[];
  seo: SeoDTO;
  others: DestinationCardDTO[];
}

export interface ProgressDTO {
  id: string;
  slug: string;
  title: LText;
  body: LRich | null;
  happenedOn: string;
  milestone: Milestone | null;
  percentComplete: number | null;
  media: MediaRef[];
}

export interface FaqGroupDTO {
  id: string;
  key: string;
  title: LText;
  items: { id: string; question: LText; answer: LRich }[];
}

export interface Paginated<T> {
  data: T[];
  nextCursor: string | null;
  total?: number;
}

/* ---------- Admin DTOs ---------- */

export interface MeDTO {
  id: string;
  email: string;
  name: string;
  role: Role;
  avatarUrl: string | null;
  jobTitle?: string | null;
  customRoleKey?: string | null;
  customRoleName?: string | null;
  permissions: string[];
  /** Personal House layout (pins, hidden apps, dock). */
  preferences?: HousePrefs;
  /** Has a quick-switch PIN for shared terminals. */
  hasPin?: boolean;
  pinSetAt?: string | null;
}

/** Live check of a PIN being chosen. */
export interface PinCheckDTO {
  /** Exactly 4 digits. */
  digits: boolean;
  /** Why it is easy to guess, or null. */
  weak: string | null;
  /**
   * Can be used (null when not checked: wrong length or too easy). Deliberately does not
   * say why not: a colleague's PIN and a PIN the hotel holds back look the same.
   */
  available: boolean | null;
  /** It is already your PIN. */
  same: boolean;
  ok: boolean;
}

/** Someone who has signed in with their password on this device, shown on the lock screen. */
export interface TerminalPersonDTO {
  id: string;
  name: string;
  jobTitle: string | null;
  avatarUrl: string | null;
  /** Can unlock with a PIN; otherwise they use their password. */
  hasPin: boolean;
  /** Too many wrong PINs: password only until they sign in with it. */
  pinBlocked: boolean;
}

export interface RoleDefinitionDTO {
  key: string;
  name: string;
  description: string;
  color: string;
  baseRole: Role;
  permissions: string[];
  isSystem: boolean;
  usersCount: number;
  updatedAt?: string;
}

export interface HrEmployeeForAccessDTO {
  staffProfileId: string;
  employeeNumber: string;
  fullName: string;
  firstName: string;
  lastName: string;
  jobTitle: string;
  departmentCode: string;
  departmentName: string;
  phone: string;
  email: string | null;
  employmentStatus: string;
  existingUser: {
    id: string;
    email: string | null;
    role: Role;
    customRoleKey: string | null;
    customRoleName: string | null;
    roleDisplayName: string;
    canSignIn: boolean;
    hasPassword: boolean;
    status: UserStatus;
  } | null;
}

export interface UserDTO {
  id: string;
  email: string | null;
  name: string;
  phone: string | null;
  jobTitle: string | null;
  role: Role;
  customRoleKey?: string | null;
  customRoleName?: string | null;
  status: UserStatus;
  /** Off: a staff record only, no House login. */
  canSignIn: boolean;
  signInFrom: string | null;
  signInUntil: string | null;
  accessExpiresAt: string | null;
  grants: string[];
  revokes: string[];
  /** Effective: role preset + grants − revokes. */
  permissions: string[];
  hasPassword: boolean;
  activeSessions: number;
  /** Has a quick-switch PIN for shared terminals. */
  hasPin?: boolean;
  pinSetAt?: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface SessionDTO {
  id: string;
  device: string;
  ip: string | null;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
}

export interface AdminMediaDTO extends MediaRef {
  originalName: string;
  mimeType: string;
  bytes: number;
  status: MediaStatus;
  tags: string[];
  folder: string | null;
  createdAt: string;
  usageCount?: number;
  /** Videos: length, how far conversion has got (0–100) while converting, and why it failed */
  durationMs?: number | null;
  progress?: number | null;
  error?: string | null;
}

/** A resumable video upload (ADR-092): send pieces of `chunkBytes`, in any order, again if one fails. */
export interface MediaUploadSessionDTO {
  uploadId: string;
  chunkBytes: number;
  chunks: number;
  received: number[];
}

export interface MediaVideoSupportDTO {
  available: boolean;
  maxBytes: number;
  maxSeconds: number;
  chunkBytes: number;
  types: string[];
}

export interface AdminPageSummaryDTO {
  id: string;
  slug: string;
  kind: PageKind;
  title: LText;
  status: PageStatus;
  hasUnpublishedChanges: boolean;
  publishedAt: string | null;
  publishAt: string | null;
  updatedAt: string;
  updatedBy: string | null;
}

export interface AdminPageDTO extends AdminPageSummaryDTO {
  draftBlocks: Block[];
  draftSeo: SeoDTO;
  version: number;
  media: Record<string, MediaRef>;
}

export interface ContactDTO {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  country: string | null;
  source: ContactSource;
  whatsappOptIn: boolean;
}

export interface ConversationSummaryDTO {
  id: string;
  reference: string;
  channel: Channel;
  intent: Intent;
  status: ConversationStatus;
  subject: string | null;
  preview: string;
  contact: ContactDTO;
  assignee: { id: string; name: string } | null;
  lastMessageAt: string;
  createdAt: string;
  messageCount: number;
  unread: boolean;
}

export interface MessageDTO {
  id: string;
  direction: MessageDirection;
  body: string;
  author: { id: string; name: string } | null;
  createdAt: string;
}

export interface ConversationDetailDTO extends ConversationSummaryDTO {
  context: Record<string, unknown>;
  messages: MessageDTO[];
}

export interface WaitlistEntryDTO {
  id: string;
  reference: string;
  contact: ContactDTO;
  roomType: { id: string; name: LText } | null;
  preferredFrom: string | null;
  preferredTo: string | null;
  flexibleDates: boolean;
  adults: number;
  children: number;
  note: string | null;
  staffNotes: string | null;
  status: WaitlistStatus;
  priority: number;
  createdAt: string;
}

export interface AuditLogDTO {
  id: string;
  actor: { id: string; name: string } | null;
  actorType: string;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string | null;
  before: unknown;
  after: unknown;
  ip: string | null;
  createdAt: string;
}

export interface DashboardDTO {
  counts: {
    newEnquiries24h: number;
    openConversations: number;
    waitlistTotal: number;
    waitlistNew: number;
    draftPages: number;
    mediaCount: number;
  };
  waitlistByRoomType: { name: LText; count: number }[];
  enquiriesByDay: { date: string; count: number }[];
  latestConversations: ConversationSummaryDTO[];
  latestWaitlist: WaitlistEntryDTO[];
  recentActivity: AuditLogDTO[];
  progress: { percent: number | null; milestone: string | null; lastUpdate: string | null };
}

export interface AdminPulseDTO {
  generatedAt: string;
  hotelDate: string;
  /** Close the day: earlier days never closed (since the first close), and whether today is closed. Only for people who may close. */
  dayClose?: { unclosed: string[]; todayClosed: boolean; lastClosed: string | null };
  /** Open work orders (for people who report faults). */
  maintenance?: { open: number; urgent: number; overdue: number; mine: number; outOfService: number };
  /** Lost and found: items stored, and those past their hold. */
  lostFound?: { stored: number; due: number };
  /** Applications nobody has opened yet (careers:manage). */
  careers?: { newApplications: number };
  /** Events happening today and how many people are booked (content:read). */
  eventsToday?: { title: string; slug: string; startsAt: string; booked: number }[];
  inbox: {
    newCount: number;
    openCount: number;
    enquiries24h: number;
  };
  waitlist: {
    newCount: number;
    contactedCount: number;
    totalActive: number;
  };
  desk: {
    arrivalsToday: number;
    arrivedToday: number;
    inHouse: number;
    guestsInHouse: number;
    departuresToday: number;
    departedToday: number;
    lateArrivals: number;
    pendingGuestRequests: number;
  };
  reservations: {
    heldCount: number;
    confirmedCount: number;
    inHouseCount: number;
    upcoming7d: number;
  };
  rooms: {
    totalActive: number;
    vacantClean: number;
    occupied: number;
    vacantDirty: number;
    blocked: number;
    hkTodoCount: number;
    hkDoneToInspect: number;
    hkInspectedToday: number;
  };
  feedback: {
    openIssues: number;
    goodCount: number;
    totalCount: number;
  };
  finance: {
    clearedTodayCount: number;
    clearedTodayUgxMinor: string;
    clearedTodayUsdMinor: string;
    receiptsIssuedToday: number;
    pendingQuotations: number;
    acceptedQuotations: number;
  };
  operations: {
    posOpenOrders: number;
    posCompletedToday: number;
    posRevenueTodayUgxMinor: string;
    healthClubInsideNow: number;
    healthClubActiveMembers: number;
    lowStockCount: number;
    totalInventoryItems: number;
    pendingRequisitions: number;
    urgentRequisitions: number;
    pinnedAnnouncements: number;
  };
  hr: {
    activeStaff: number;
    departmentsCount: number;
    shiftsToday: number;
    checkedInShiftsToday: number;
    pendingLeaves: number;
    onLeaveToday: number;
    draftPayrolls: number;
  };
  cms: {
    unpublishedPages: number;
    publishedPages: number;
    failedOutboundMessages24h: number;
  };
}


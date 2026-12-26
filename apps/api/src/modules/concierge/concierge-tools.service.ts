import { Injectable, Logger } from '@nestjs/common';
import type { GuestRequestKind } from '@reberon/db';
import { matchRoute, t, zTravelRoutes } from '@reberon/contracts';
import type {
  ConciergeActivityItemDTO,
  ConciergeCardDTO,
  ConciergeDocumentItemDTO,
  ConciergeGuestDossierDTO,
  ConciergeGuestIdentityDTO,
  CurrencyCode,
  LText,
  OfferDTO,
  OfferPlanDTO,
} from '@reberon/contracts';
import { hotelToday, nightsBetween, referenceCode } from '@reberon/utils';
import { PrismaService } from '../../common/prisma.service.js';
import { PricingService } from '../booking/pricing.service.js';
import { BookingService } from '../booking/booking.service.js';
import { DocumentsService } from '../documents/documents.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { env } from '../../config.js';
import { DeepSeekToolDefinition } from './deepseek.client.js';

const toLText = (v: unknown): LText => (v && typeof v === 'object' ? (v as LText) : {});
const tr = (v: unknown, fallback = ''): string => t(toLText(v)) || fallback;
const getMediaUrl = (id?: string | null) =>
  id ? `${env.MEDIA_PUBLIC_URL}/i/${id}/1280.webp` : undefined;

/** The words of a rich-text field, without its formatting. */
function richTextPlain(v: unknown): string {
  const walk = (n: unknown): string => {
    if (!n || typeof n !== 'object') return '';
    const node = n as { type?: string; text?: string; content?: unknown[] };
    const inner = (node.content ?? []).map(walk).join('');
    return (node.text ?? '') + inner + (['paragraph', 'heading', 'listItem'].includes(node.type ?? '') ? ' ' : '');
  };
  const doc = (v as { en?: unknown } | null)?.en;
  return (typeof doc === 'string' ? doc : walk(doc)).replace(/\s+/g, ' ').trim();
}

/** Booking codes this concierge session has proven (code + the phone or email on the booking). */
export interface ConciergeAccess {
  codes: string[];
}

const HOTEL = 'Reberon Hotel';

/** A number the concierge used to put on bookings made without a phone: never proof. */
const OLD_STAND_IN_PHONE = '760512691';
const lastDigits = (v: string | null | undefined) => (v || '').replace(/\D/g, '').slice(-9);

/** True when the visitor's phone or email is the one held on the booking's contact. */
export function contactMatches(
  contact: { phone: string | null; email: string | null },
  phone?: string,
  email?: string,
  /** The business's own numbers: public, so never proof. */
  hotelLines: string[] = [],
): boolean {
  const claimed = lastDigits(phone);
  const held = lastDigits(contact.phone);
  if (claimed.length === 9 && held.length === 9 && claimed === held && held !== OLD_STAND_IN_PHONE && !hotelLines.some((l) => lastDigits(l) === held)) return true;
  const e = (email || '').trim().toLowerCase();
  const heldEmail = (contact.email || '').trim().toLowerCase();
  // Placeholder addresses (guest@…, …@guest.reberonhotel.com) are made up from the name, so they prove nothing.
  const placeholder = (s: string) => s.startsWith('guest@') || s.endsWith('@guest.reberonhotel.com');
  return !!e && e.includes('@') && e === heldEmail && !placeholder(heldEmail);
}

export interface ToolExecutionResult {
  toolCallId: string;
  name: string;
  output: string;
  card?: ConciergeCardDTO;
}

@Injectable()
export class ConciergeToolsService {
  private readonly log = new Logger('ConciergeTools');

  constructor(
    private readonly prisma: PrismaService,
    private readonly pricing: PricingService,
    private readonly booking: BookingService,
    private readonly documents: DocumentsService,
    private readonly notifications: NotificationsService,
  ) {}

  /* ── Guest verification ──
   * The concierge is public, so nothing a visitor merely states (a name, a phone, an email)
   * opens any record. A booking is opened only by its code together with the phone or email
   * held on that booking; the proven codes live on the server-side session (ADR-108). */
  async verifyReservationAccess(rawCode: string, phone?: string, email?: string): Promise<string | null> {
    const code = (rawCode || '').trim().toUpperCase();
    if (!/^RB-[A-Z0-9]{4,8}$/.test(code)) return null;
    const r = await this.prisma.reservation.findUnique({
      where: { code },
      select: { code: true, contact: { select: { phone: true, email: true } } },
    });
    if (!r) return null;
    return contactMatches(r.contact, phone, email, (await this.hotelLines()).all) ? r.code : null;
  }

  /** The WhatsApp line and every number the business publishes, from Settings. */
  private async hotelLines(): Promise<{ whatsapp: string | null; all: string[] }> {
    const rows = await this.prisma.setting.findMany({ where: { key: { in: ['contact.whatsapp', 'contact.phones'] } } });
    const phones = rows.find((x) => x.key === 'contact.phones')?.value;
    const wa = rows.find((x) => x.key === 'contact.whatsapp')?.value;
    const list = Array.isArray(phones) ? phones.filter((p): p is string => typeof p === 'string' && !!p) : [];
    const whatsapp = typeof wa === 'string' && wa ? wa : (list[0] ?? null);
    return { whatsapp, all: whatsapp ? [whatsapp, ...list] : list };
  }

  /** Opens WhatsApp to the business, or its contact page when it has no number yet. */
  private async whatsappUrl(message: string): Promise<{ url: string; phone: string }> {
    const { whatsapp } = await this.hotelLines();
    return whatsapp ? { url: `https://wa.me/${whatsapp.replace(/\D/g, '')}?text=${encodeURIComponent(message)}`, phone: whatsapp } : { url: `${env.WEB_URL}/contact`, phone: '' };
  }

  /** Records the codes this session has proven, in place. */
  grant(access: ConciergeAccess, code: string) {
    if (!access.codes.includes(code)) access.codes.push(code);
  }

  /* ── Dossier: only bookings this session has proven ── */
  async buildGuestDossier(identity: ConciergeGuestIdentityDTO, access?: ConciergeAccess): Promise<ConciergeGuestDossierDTO> {
    const codes = access?.codes ?? [];
    const webBase = env.WEB_URL;

    const dbReservations = codes.length
      ? await this.prisma.reservation.findMany({
          where: { code: { in: codes } },
          include: { contact: true, rooms: true, requests: true },
          orderBy: { createdAt: 'desc' },
        })
      : [];

    const roomTypeIds = Array.from(new Set(dbReservations.flatMap((r) => r.rooms.map((rm) => rm.roomTypeId))));
    const roomTypesMap = new Map(
      roomTypeIds.length
        ? (
            await this.prisma.roomType.findMany({ where: { id: { in: roomTypeIds } }, select: { id: true, name: true } })
          ).map((rt) => [rt.id, tr(rt.name)])
        : [],
    );

    const reservations = dbReservations.map((r) => {
      const token = this.booking.accessToken(r.code);
      const stayUrl = `${webBase}/stay?code=${r.code}&t=${encodeURIComponent(token)}`;
      const balanceMinor = r.totalMinor - r.paidMinor;
      const paymentUrl =
        balanceMinor > 0n ? `${webBase}/book/return?code=${r.code}&t=${encodeURIComponent(token)}` : undefined;
      const roomName = r.rooms[0] ? roomTypesMap.get(r.rooms[0].roomTypeId) || 'Room' : 'Room';
      const nights = Math.max(1, Math.round((r.departure.getTime() - r.arrival.getTime()) / 86_400_000));
      return {
        id: r.id,
        code: r.code,
        status: r.status,
        roomName,
        arrival: r.arrival.toISOString().slice(0, 10),
        departure: r.departure.toISOString().slice(0, 10),
        nights,
        total: this.money(r.totalMinor, r.currency),
        paid: this.money(r.paidMinor, r.currency),
        balance: this.money(balanceMinor, r.currency),
        currency: r.currency,
        stayUrl,
        paymentUrl,
        createdAt: r.createdAt,
        requests: r.requests,
      };
    });

    const reservationIds = dbReservations.map((r) => r.id);
    const resCodeById = new Map(dbReservations.map((r) => [r.id, r.code]));

    const dbDocs = reservationIds.length
      ? await this.prisma.issuedDocument.findMany({
          where: { reservationId: { in: reservationIds } },
          orderBy: { issuedAt: 'desc' },
          take: 25,
        })
      : [];

    const documents: ConciergeDocumentItemDTO[] = dbDocs.map((d) => {
      const check = this.documents.checkCode(d.number);
      const resCode = resCodeById.get(d.reservationId!)!;
      return {
        id: d.id,
        kind: d.kind as 'RECEIPT' | 'INVOICE' | 'REFUND',
        number: d.number,
        amount: this.money(d.amountMinor, d.currency),
        currency: d.currency,
        issuedAt: d.issuedAt.toISOString(),
        checkCode: check,
        reservationCode: resCode,
        status: d.voidedAt ? 'VOIDED' : 'VALID',
        printUrl: this.documents.publicUrl(d, resCode),
        verifyUrl: `${webBase}/verify?number=${encodeURIComponent(d.number)}&check=${encodeURIComponent(check)}`,
      };
    });

    const activities: ConciergeActivityItemDTO[] = [];
    for (const r of reservations) {
      activities.push({
        id: `res-${r.code}`,
        kind: 'RESERVATION',
        title: `Booking · ${r.roomName}`,
        subtitle: `${r.arrival} → ${r.departure} (${r.nights} night${r.nights > 1 ? 's' : ''})`,
        reference: r.code,
        status: r.status,
        amount: r.total,
        timestamp: r.createdAt.toISOString(),
        actionUrl: r.stayUrl,
        actionLabel: 'Open Stay Voucher',
      });
      for (const req of r.requests || []) {
        activities.push({
          id: `req-${req.id}`,
          kind: 'GUEST_REQUEST',
          title: `Guest Request · ${req.kind.replace(/_/g, ' ')}`,
          subtitle: req.note || `Request for booking ${r.code}`,
          reference: r.code,
          status: req.status,
          timestamp: req.createdAt.toISOString(),
          actionUrl: r.stayUrl,
          actionLabel: 'View Stay',
        });
      }
    }
    for (const doc of documents) {
      activities.push({
        id: `doc-${doc.id}`,
        kind: 'DOCUMENT',
        title: doc.kind === 'RECEIPT' ? 'Official Receipt' : doc.kind === 'INVOICE' ? 'Tax Invoice' : 'Refund Note',
        subtitle: `Check Code: ${doc.checkCode} · Stay ${doc.reservationCode}`,
        reference: doc.number,
        status: doc.status,
        amount: doc.amount,
        timestamp: doc.issuedAt,
        actionUrl: doc.printUrl,
        actionLabel: 'View & Print',
      });
    }
    if (reservationIds.length) {
      const posOrders = await this.prisma.posOrder.findMany({
        where: { reservationId: { in: reservationIds } },
        include: { outlet: true, items: true },
        orderBy: { createdAt: 'desc' },
        take: 10,
      });
      for (const po of posOrders) {
        const itemsSummary = po.items.map((i) => `${i.quantity}× ${i.itemName}`).join(', ');
        activities.push({
          id: `pos-${po.id}`,
          kind: 'POS_ORDER',
          title: `${po.outlet.name} Order`,
          subtitle: itemsSummary || po.tableOrRoom || 'Restaurant and bar',
          reference: po.orderNumber,
          status: po.status,
          amount: this.money(po.totalMinor, po.currency),
          timestamp: po.createdAt.toISOString(),
        });
      }
    }
    activities.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    // The identity echoes only what the visitor told us; nothing is read back from the CRM.
    const verified = reservations.length > 0;
    const enrichedIdentity: ConciergeGuestIdentityDTO = {
      name: (identity.name || '').trim() || 'Guest',
      phone: identity.phone?.trim() || undefined,
      email: identity.email?.trim() || undefined,
      bookingCode: identity.bookingCode?.trim().toUpperCase() || undefined,
      isVerified: verified,
      identifiedAt: identity.identifiedAt || new Date().toISOString(),
    };

    return {
      identity: enrichedIdentity,
      summary: {
        reservationsCount: reservations.length,
        documentsCount: documents.length,
        activitiesCount: activities.length,
        activeStayCode: reservations.find((r) => ['CONFIRMED', 'IN_HOUSE', 'HELD'].includes(r.status))?.code,
      },
      reservations: reservations.map(({ id: _id, createdAt: _c, requests: _req, ...rest }) => rest),
      documents,
      recentActivities: activities.slice(0, 20),
    };
  }

  async getToolDefinitions(): Promise<DeepSeekToolDefinition[]> {
    const { rooms, facilities } = await this.knowledge();
    const slugs = rooms.map((r) => r.slug);
    const str = (description: string, extra: Record<string, unknown> = {}) => ({ type: 'string', description, ...extra });
    const num = (description: string) => ({ type: 'number', description });
    const roomArg = str('The room.', slugs.length ? { enum: slugs } : {});
    const currency = str(`Default UGX. Prices are set per currency; never convert between them.`, { enum: ['UGX', 'USD'] });
    const stay = { arrival: str('Check-in date, YYYY-MM-DD.'), departure: str('Check-out date, YYYY-MM-DD.'), adults: num('Adults (default 2).'), children: num('Children (default 0).'), currency };
    const proof = { phone: str('The phone number on the booking, as the guest gave it (proof of ownership).'), email: str('The email on the booking, as the guest gave it (proof of ownership).') };
    const tool = (name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []): DeepSeekToolDefinition => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, ...(required.length ? { required } : {}) } } });
    return [
      tool('check_room_availability', 'Which rooms are free for the dates, how many are left, and the real total for the stay.', stay, ['arrival', 'departure']),
      tool('get_room_details', 'Beds, size, view, amenities and starting price of one room.', { slug: roomArg }, ['slug']),
      tool('calculate_quote', 'The exact total, deposit and cancellation terms for one room and dates.', { roomSlug: roomArg, ...stay }, ['roomSlug', 'arrival', 'departure']),
      tool('create_booking', 'Book a room now; the guest pays on arrival. This makes a CONFIRMED booking, not a temporary hold: call it only after the guest has agreed to the room, dates and price.', { roomSlug: roomArg, ...stay, guestName: str('Full name for the booking.'), phone: str('Contact phone number, WhatsApp preferred.'), email: str('Contact email.'), specialRequests: str('Requests or arrival notes.'), comingFrom: str('Where the guest is travelling from, if they said.') }, ['roomSlug', 'arrival', 'departure']),
      tool('lookup_reservation', "Open the guest's own booking: status, dates, balance and receipts. It opens only with the booking code (RB-XXXXX) AND the phone number or email on that booking. A name alone never opens anything.", { code: str('Booking code, e.g. "RB-JKHD5".'), ...proof }),
      tool('get_my_receipts_and_invoices', "Receipts, invoices and refund notes of the guest's verified booking(s), with links to print.", { code: str('Booking code (RB-...), if the guest has given it.'), ...proof }),
      tool('get_my_recent_activity', "Recent activity on the guest's verified booking(s): the stay, requests, documents and orders charged to it.", { bookingCode: str('Booking code (RB-...), if the guest has given it.'), ...proof }),
      tool('verify_hotel_document', `Check that a receipt (RCT-...), invoice (INV-...), refund note (RFD-...) or quotation (QUO-...) from ${HOTEL} is genuine, by its number and the check code printed on it.`, { number: str('Document number, e.g. "RCT-2026-00001".'), checkCode: str('The 8-character check code printed on the document. Ask the guest for it.') }, ['number', 'checkCode']),
      tool('submit_guest_request', 'Send a request to the front desk for a verified booking.', { reservationCode: str('Booking code, verified in this chat.'), kind: str('Kind of request.', { enum: ['LATE_CHECKOUT', 'GUIDE', 'TRANSFER', 'EXTRA', 'ADD_NIGHT', 'OTHER'] }), note: str('What the guest is asking for, e.g. "Late check-out at 14:00".') }, ['kind', 'note']),
      tool('claim_priority_waitlist', 'Put a guest on the waitlist when the dates are full or booking is not open yet.', { guestName: str('Full name.'), phone: str('Phone or WhatsApp.'), email: str('Email (optional).'), preferredDates: str('Dates or month they want.'), roomTypePreference: str('Preferred room.'), notes: str('Party size or notes.') }),
      tool('get_facilities', 'The facilities, with details of one if named.', { facility: str('Which one the guest asked about.', facilities.length ? { enum: facilities.map((f) => f.slug) } : {}) }),
      tool('get_local_activities', 'Things to do nearby, and experiences the business sells with their prices.', { interest: str('What the guest is interested in, in a word or two.') }),
      tool('get_directions', 'How to get here from where the guest is, with a map link.', { from: str('Where the guest is coming from.') }),
      tool('get_weather', 'The forecast here for the next days, and what to pack.'),
      tool('request_transfer', 'Transfer prices, and a pick-up request sent to the desk to confirm.', { pickupLocation: str('Where to pick the guest up.'), date: str('Date, YYYY-MM-DD.'), passengers: num('Number of passengers.'), guestName: str('Guest name.'), phone: str('Guest phone or WhatsApp.'), flightNumber: str('Flight number, if they are flying in.') }),
      tool('get_menu', 'Food and drinks on the menu today, with prices.', { interest: str('A dish, drink or diet to look for, e.g. "vegetarian".') }),
      tool('human_handover', 'Connect the guest with the front desk on WhatsApp.', { guestName: str('Guest name.'), phone: str('Guest phone.'), summary: str('What the guest needs, briefly.') }, ['summary']),
    ];
  }

  async executeTool(
    toolCall: { id: string; name: string; args: Record<string, unknown> },
    identity?: ConciergeGuestIdentityDTO,
    access: ConciergeAccess = { codes: [] },
  ): Promise<ToolExecutionResult> {
    const mergedArgs: Record<string, unknown> = {
      ...toolCall.args,
      guestName: toolCall.args.guestName || identity?.name,
      phone: toolCall.args.phone || identity?.phone,
      email: toolCall.args.email || identity?.email,
      bookingCode: toolCall.args.bookingCode || toolCall.args.code || identity?.bookingCode,
    };

    try {
      switch (toolCall.name) {
        case 'check_room_availability':
          return await this.handleCheckAvailability(toolCall.id, mergedArgs);
        case 'get_room_details':
          return await this.handleGetRoomDetails(toolCall.id, mergedArgs);
        case 'calculate_quote':
          return await this.handleCalculateQuote(toolCall.id, mergedArgs);
        case 'create_booking':
          return await this.handleCreateBooking(toolCall.id, mergedArgs, access);
        case 'lookup_reservation':
          return await this.handleLookupReservation(toolCall.id, mergedArgs, access);
        case 'get_my_receipts_and_invoices':
          return await this.handleGetReceiptsAndInvoices(toolCall.id, mergedArgs, access);
        case 'get_my_recent_activity':
          return await this.handleGetRecentActivity(toolCall.id, mergedArgs, access);
        case 'verify_hotel_document':
          return await this.handleVerifyDocument(toolCall.id, mergedArgs);
        case 'submit_guest_request':
          return await this.handleSubmitGuestRequest(toolCall.id, mergedArgs, access);
        case 'claim_priority_waitlist':
          return await this.handleClaimWaitlist(toolCall.id, mergedArgs);
        case 'get_facilities':
          return await this.handleGetFacilities(toolCall.id, mergedArgs);
        case 'get_local_activities':
          return await this.handleGetActivities(toolCall.id, mergedArgs);
        case 'get_directions':
          return await this.handleGetDirections(toolCall.id, mergedArgs);
        case 'request_transfer':
          return await this.handleRequestTransfer(toolCall.id, mergedArgs);
        case 'get_menu':
          return await this.handleGetDining(toolCall.id, mergedArgs);
        case 'human_handover':
          return await this.handleHumanHandover(toolCall.id, mergedArgs);
        case 'get_weather':
          return await this.handleGetWeather(toolCall.id);
        default:
          return {
            toolCallId: toolCall.id,
            name: toolCall.name,
            output: JSON.stringify({ error: `Tool ${toolCall.name} not recognised` }),
          };
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.log.error(`Error executing tool ${toolCall.name}: ${msg}`);
      return {
        toolCallId: toolCall.id,
        name: toolCall.name,
        output: JSON.stringify({ error: msg }),
      };
    }
  }

  /* ── What the business has published: the only source for what the concierge says ── */

  private async setting<T>(key: string, fallback: T): Promise<T> {
    const v = (await this.prisma.setting.findUnique({ where: { key } }))?.value;
    return v === null || v === undefined || v === '' ? fallback : (v as T);
  }

  async profile() {
    const [address, geo, hours, checkIn, checkOut, bookingOpen, routes] = await Promise.all([
      this.setting<unknown>('contact.address', {}),
      this.setting<{ lat: number; lng: number } | null>('contact.geo', null),
      this.setting<unknown>('contact.hours', {}),
      this.setting('hotel.checkInTime', '14:00'),
      this.setting('hotel.checkOutTime', '10:30'),
      this.setting('features.bookingEnabled', false),
      this.setting<unknown>('travel.routes', []),
    ]);
    const parsed = zTravelRoutes.safeParse(routes);
    return { address: tr(address), geo, hours: tr(hours), checkIn, checkOut, bookingOpen, routes: parsed.success ? parsed.data : [] };
  }

  /** Rooms, facilities, area pages and FAQs as short lines for the system prompt. */
  async knowledge() {
    const [rooms, facilities, places, faqs] = await Promise.all([
      this.prisma.roomType.findMany({ where: { status: 'PUBLISHED', deletedAt: null }, orderBy: { order: 'asc' }, select: { slug: true, name: true } }),
      this.prisma.facility.findMany({ where: { status: { not: 'HIDDEN' }, deletedAt: null }, orderBy: { order: 'asc' }, select: { slug: true, name: true, status: true } }),
      this.prisma.destination.findMany({ where: { status: 'PUBLISHED', deletedAt: null }, orderBy: { order: 'asc' }, select: { slug: true, name: true } }),
      this.prisma.faqItem.findMany({ orderBy: { order: 'asc' }, take: 30, select: { question: true, answer: true } }),
    ]);
    return {
      rooms: rooms.map((r) => ({ name: tr(r.name), slug: r.slug })),
      facilities: facilities.map((f) => ({ name: tr(f.name), slug: f.slug, open: f.status === 'AVAILABLE' })),
      places: places.map((d) => ({ name: tr(d.name), slug: d.slug })),
      faqs: faqs.map((f) => ({ q: tr(f.question), a: richTextPlain(f.answer).slice(0, 300) })),
    };
  }

  /** The published room a guest means: its address, its id, or part of its name. */
  private async findRoom(raw: unknown) {
    const q = String(raw || '').trim().toLowerCase();
    if (!q) return null;
    const rooms = await this.prisma.roomType.findMany({ where: { status: 'PUBLISHED', deletedAt: null }, include: { hero: true, amenities: { include: { amenity: true }, orderBy: { order: 'asc' } } }, orderBy: { order: 'asc' } });
    const slug = q.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return rooms.find((r) => r.id === q || r.slug === slug) ?? rooms.find((r) => tr(r.name).toLowerCase() === q) ?? (slug.length >= 3 ? rooms.find((r) => r.slug.includes(slug) || tr(r.name).toLowerCase().includes(q)) : undefined) ?? null;
  }

  private money(amount: bigint | string, currency: string) {
    return this.booking.money(BigInt(amount), currency);
  }

  private fromPrice(r: { fromPriceUgx: bigint | null; fromPriceUsd: bigint | null }, currency: string = 'UGX') {
    const v = currency === 'USD' ? r.fromPriceUsd : r.fromPriceUgx;
    return v === null ? null : `from ${this.money(v, currency)}`;
  }

  private fail(id: string, name: string, error: string): ToolExecutionResult {
    return { toolCallId: id, name, output: JSON.stringify({ error }) };
  }

  /** Valid stay dates, or what to ask the guest for. */
  private stay(args: Record<string, unknown>): { arrival: string; departure: string } | { error: string } {
    const arrival = String(args.arrival || '').trim();
    const departure = String(args.departure || '').trim();
    const ok = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
    if (!ok(arrival) || !ok(departure)) return { error: 'Ask the guest for arrival and departure dates (YYYY-MM-DD).' };
    if (arrival < hotelToday()) return { error: 'The arrival date is in the past. Ask for a new date.' };
    if (departure <= arrival) return { error: 'The departure date must be after the arrival date.' };
    if (nightsBetween(arrival, departure) > 60) return { error: 'For stays over 60 nights, hand the guest to the front desk.' };
    return { arrival, departure };
  }

  private async offers(args: Record<string, unknown>, dates: { arrival: string; departure: string }) {
    const currency = (args.currency === 'USD' ? 'USD' : 'UGX') as CurrencyCode;
    const adults = Math.min(30, Math.max(1, Math.trunc(Number(args.adults)) || 2));
    const children = Math.min(20, Math.max(0, Math.trunc(Number(args.children)) || 0));
    return { currency, adults, children, result: await this.pricing.availability({ ...dates, adults, children, currency }) };
  }

  /**
   * The rate the concierge quotes AND books, so the two can never differ: the first public rate that
   * can be paid on arrival, else the first one.
   */
  private bookable(offer: OfferDTO): OfferPlanDTO | undefined {
    return offer.plans.find((p) => p.depositPercent < 100) ?? offer.plans[0];
  }

  /* ── 1. Rooms free for the dates, with their real prices ── */
  private async handleCheckAvailability(id: string, args: Record<string, unknown>): Promise<ToolExecutionResult> {
    const name = 'check_room_availability';
    const dates = this.stay(args);
    if ('error' in dates) return this.fail(id, name, dates.error);
    const { currency, adults, children, result } = await this.offers(args, dates);
    const { bookingOpen } = await this.profile();

    const rooms = result.offers.map((o) => {
      const plan = this.bookable(o);
      return {
        name: t(o.roomType.name),
        slug: o.roomType.slug,
        available: o.plans.length > 0,
        roomsLeft: o.available,
        roomsNeeded: o.roomsNeeded,
        reason: o.unavailableReason ?? undefined,
        total: plan ? this.money(plan.totalMinor, currency) : undefined,
        rate: plan ? t(plan.name) : undefined,
        rates: o.plans.map((p) => ({ rate: t(p.name), total: this.money(p.totalMinor, currency), deposit: this.money(p.depositMinor, currency) })),
      };
    });
    const free = result.offers.find((o) => o.plans.length);
    const room = free ? await this.findRoom(free.roomType.slug) : null;
    const query = `arrival=${dates.arrival}&departure=${dates.departure}`;
    const card: ConciergeCardDTO | undefined = free && room
      ? {
          type: 'room',
          slug: room.slug,
          name: tr(room.name),
          price: `${rooms.find((r) => r.slug === room.slug)!.total} · ${result.nights} night${result.nights > 1 ? 's' : ''}`,
          currency,
          imageUrl: getMediaUrl(room.hero?.id),
          galleryUrls: room.galleryIds.slice(0, 3).map((g) => getMediaUrl(g)!).filter(Boolean),
          viewAspect: tr(room.view) || undefined,
          bedSetup: tr(room.bedConfig) || undefined,
          actionUrl: `/accommodation/${room.slug}`,
          actionLabel: `See ${tr(room.name)}`,
          ...(bookingOpen ? { secondaryActionUrl: `/book?room=${room.slug}&${query}`, secondaryActionLabel: 'Book these dates' } : {}),
        }
      : undefined;
    return { toolCallId: id, name, output: JSON.stringify({ ...dates, nights: result.nights, adults, children, currency, onlineBookingOpen: bookingOpen, rooms, priceNote: t(result.taxNote) }), card };
  }

  /* ── 2. One room ── */
  private async handleGetRoomDetails(id: string, args: Record<string, unknown>): Promise<ToolExecutionResult> {
    const name = 'get_room_details';
    const rt = await this.findRoom(args.slug);
    if (!rt) return this.fail(id, name, `There is no room called "${String(args.slug || '')}".`);
    const { bookingOpen } = await this.profile();
    const sleeps = `${rt.sleepsAdults} adult${rt.sleepsAdults === 1 ? '' : 's'}${rt.sleepsChildren ? `, ${rt.sleepsChildren} child${rt.sleepsChildren === 1 ? '' : 'ren'}` : ''}`;
    const card: ConciergeCardDTO = {
      type: 'room',
      slug: rt.slug,
      name: tr(rt.name),
      price: this.fromPrice(rt) ?? 'Ask the desk',
      currency: 'UGX',
      imageUrl: getMediaUrl(rt.hero?.id),
      galleryUrls: rt.galleryIds.slice(0, 3).map((g) => getMediaUrl(g)!).filter(Boolean),
      viewAspect: tr(rt.view) || undefined,
      bedSetup: tr(rt.bedConfig) || sleeps,
      actionUrl: `/accommodation/${rt.slug}`,
      actionLabel: `See ${tr(rt.name)}`,
      ...(bookingOpen ? { secondaryActionUrl: `/book?room=${rt.slug}`, secondaryActionLabel: 'Choose dates' } : {}),
    };
    return {
      toolCallId: id,
      name,
      output: JSON.stringify({
        name: tr(rt.name), slug: rt.slug, tagline: tr(rt.tagline), description: richTextPlain(rt.description).slice(0, 1200), sleeps, beds: tr(rt.bedConfig), sizeSqm: rt.sizeSqm, view: tr(rt.view),
        amenities: rt.amenities.map((a) => tr(a.amenity.name)),
        fromPrice: { base: this.fromPrice(rt), usd: this.fromPrice(rt, 'USD') },
      }),
      card,
    };
  }

  /* ── 3. The price of a stay ── */
  private async handleCalculateQuote(id: string, args: Record<string, unknown>): Promise<ToolExecutionResult> {
    const name = 'calculate_quote';
    const dates = this.stay(args);
    if ('error' in dates) return this.fail(id, name, dates.error);
    const room = await this.findRoom(args.roomSlug);
    if (!room) return this.fail(id, name, 'Ask which room the guest wants a price for.');
    const { currency, result } = await this.offers(args, dates);
    const offer = result.offers.find((o) => o.roomType.id === room.id);
    const plan = offer && this.bookable(offer);
    if (!offer || !plan) return this.fail(id, name, `${tr(room.name)} cannot be sold for these dates: ${offer?.unavailableReason ?? 'not available'}. Check the other rooms.`);
    const { bookingOpen } = await this.profile();
    const card: ConciergeCardDTO = {
      type: 'quote',
      roomName: tr(room.name) + (offer.roomsNeeded > 1 ? ` × ${offer.roomsNeeded}` : ''),
      ...dates,
      nights: result.nights,
      total: this.money(plan.totalMinor, currency),
      deposit: this.money(plan.depositMinor, currency),
      currency,
      inclusions: [t(plan.name), t(plan.description), t(result.taxNote)].filter(Boolean),
      ...(bookingOpen ? { actionUrl: `/book?room=${room.slug}&arrival=${dates.arrival}&departure=${dates.departure}`, actionLabel: 'Book at this price' } : {}),
    };
    return {
      toolCallId: id,
      name,
      output: JSON.stringify({ room: card.roomName, ...dates, nights: result.nights, rates: offer.plans.map((p) => ({ rate: t(p.name), total: this.money(p.totalMinor, currency), deposit: this.money(p.depositMinor, currency), depositPercent: p.depositPercent, cancellation: t(p.cancellation) })) }),
      card,
    };
  }

  /* ── 4. Book a room, paid on arrival ── */
  private async handleCreateBooking(id: string, args: Record<string, unknown>, access: ConciergeAccess): Promise<ToolExecutionResult> {
    const name = 'create_booking';
    if (!(await this.profile()).bookingOpen) return this.fail(id, name, 'Online booking is not open yet. Offer the front desk (human_handover) or the waitlist.');
    const dates = this.stay(args);
    if ('error' in dates) return this.fail(id, name, dates.error);
    const rt = await this.findRoom(args.roomSlug);
    if (!rt) return this.fail(id, name, 'Ask which room the guest wants.');
    const guestName = String(args.guestName || '').trim();
    const phone = String(args.phone || '').trim();
    const email = String(args.email || '').trim().toLowerCase();
    if (!guestName || guestName === 'Guest') return this.fail(id, name, 'Ask for the name the booking is for.');
    if (!phone) return this.fail(id, name, 'A phone number is needed to book a room. Ask the guest for it.');
    const { currency, adults, children, result } = await this.offers(args, dates);
    const offer = result.offers.find((o) => o.roomType.id === rt.id);
    const plan = offer && this.bookable(offer);
    if (!offer || !plan || plan.depositPercent >= 100) return this.fail(id, name, `${tr(rt.name)} cannot be booked for these dates: ${offer?.unavailableReason ?? 'not available'}.`);
    const notes = String(args.specialRequests || '').trim().slice(0, 800);

    try {
      const booked = await this.booking.start({
        ...dates,
        adults,
        children,
        currency,
        roomTypeId: rt.id,
        ratePlanId: plan.ratePlanId,
        rooms: offer.roomsNeeded,
        extras: [],
        payInFull: false,
        payAtPremises: true,
        guest: { name: guestName, phone, email: email.includes('@') ? email : `${guestName.toLowerCase().replace(/[^a-z0-9]/g, '') || 'guest'}@guest.reberonhotel.com` },
        notes: notes ? `Booked in the concierge chat. ${notes}` : 'Booked in the concierge chat, to pay on arrival',
        comingFrom: String(args.comingFrom || '').trim().slice(0, 80) || undefined,
        requests: [],
        consent: true,
      });

      // The visitor who made this booking may see it in this chat.
      this.grant(access, booked.code);
      const token = booked.accessToken || this.booking.accessToken(booked.code);
      const stayUrl = `${env.WEB_URL}/stay?code=${booked.code}&t=${encodeURIComponent(token)}`;
      const total = this.money(plan.totalMinor, currency);

      try {
        const staff = await this.setting<string[]>('notifications.staffEmails', []);
        for (const to of staff) {
          await this.notifications.email({
            to,
            subject: `Concierge booking ${booked.code} (${guestName})`,
            heading: `New booking from the concierge: ${guestName}`,
            paragraphs: [`${tr(rt.name)}, ${dates.arrival} to ${dates.departure}. The guest pays on arrival.`, `Contact: ${phone}${email ? `, ${email}` : ''}`, notes ? `Requests: ${notes}` : 'No special requests.'],
            facts: [['Booking code', booked.code], ['Room', tr(rt.name)], ['Total', total]],
            action: { label: 'Open the booking', url: `${env.ADMIN_URL}/reservations/${booked.code}` },
          });
        }
      } catch (err) {
        this.log.warn(`Could not email staff about a concierge booking: ${err}`);
      }

      const card: ConciergeCardDTO = {
        type: 'reservation',
        code: booked.code,
        status: 'CONFIRMED · PAY ON ARRIVAL',
        roomName: tr(rt.name),
        ...dates,
        total,
        currency,
        stayUrl,
        receiptUrl: stayUrl,
        actionUrl: stayUrl,
        actionLabel: 'Open my stay',
      };
      return { toolCallId: id, name, output: JSON.stringify({ success: true, code: booked.code, guestName, room: tr(rt.name), ...dates, total, payment: 'Paid on arrival', stayUrl }), card };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.log.error(`Concierge booking failed: ${msg}`);
      return this.fail(id, name, msg);
    }
  }

  /** If the tool call carries a booking code plus a phone or email, try to prove it for this session. */
  private async proveFromArgs(args: Record<string, unknown>, access: ConciergeAccess): Promise<string | undefined> {
    const code = String(args.code || args.bookingCode || args.reservationCode || '').trim().toUpperCase();
    if (!code.startsWith('RB-')) return undefined;
    if (access.codes.includes(code)) return code;
    const ok = await this.verifyReservationAccess(code, String(args.phone || ''), String(args.email || ''));
    if (ok) this.grant(access, ok);
    return code;
  }

  /** The same answer whether or not the code exists, so codes cannot be probed. */
  private needsProof(id: string, name: string): ToolExecutionResult {
    return {
      toolCallId: id,
      name,
      output: JSON.stringify({
        verified: false,
        message:
          "For the guest's privacy, booking details are shared only after verification. Ask the guest for their booking code (RB-XXXXX) and the phone number or email used when booking. Do not reveal or guess anything about any booking.",
      }),
    };
  }

  /* ── 5. Lookup Reservation (verified bookings only) ── */
  private async handleLookupReservation(
    id: string,
    args: Record<string, unknown>,
    access: ConciergeAccess,
  ): Promise<ToolExecutionResult> {
    const asked = await this.proveFromArgs(args, access);
    const target = asked ? (access.codes.includes(asked) ? asked : undefined) : access.codes[0];
    if (!target) return this.needsProof(id, 'lookup_reservation');

    const reservation = await this.prisma.reservation.findUnique({
      where: { code: target },
      include: { contact: true, rooms: true, ratePlan: true },
    });
    if (!reservation) return this.needsProof(id, 'lookup_reservation');

    const r = reservation;
    const token = this.booking.accessToken(r.code);
    const webBase = env.WEB_URL;
    const stayUrl = `${webBase}/stay?code=${r.code}&t=${encodeURIComponent(token)}`;
    const balanceMinor = r.totalMinor - r.paidMinor;
    const paymentUrl =
      balanceMinor > 0n ? `${webBase}/book/return?code=${r.code}&t=${encodeURIComponent(token)}` : undefined;

    const firstRoom = r.rooms[0];
    let roomName = 'Room';
    if (firstRoom) {
      const rt = await this.prisma.roomType.findUnique({ where: { id: firstRoom.roomTypeId } });
      if (rt) roomName = tr(rt.name);
    }

    const nights = Math.max(1, Math.round((r.departure.getTime() - r.arrival.getTime()) / 86_400_000));
    const arrivalStr = r.arrival.toISOString().slice(0, 10);
    const departureStr = r.departure.toISOString().slice(0, 10);

    // Also fetch any official IssuedDocuments for this reservation
    const dbDocs = await this.prisma.issuedDocument.findMany({
      where: { reservationId: r.id, voidedAt: null },
      orderBy: { issuedAt: 'desc' },
    });

    const attachedDocs: ConciergeDocumentItemDTO[] = dbDocs.map((d) => {
      const check = this.documents.checkCode(d.number);
      return {
        id: d.id,
        kind: d.kind as 'RECEIPT' | 'INVOICE' | 'REFUND',
        number: d.number,
        amount: this.money(d.amountMinor, d.currency),
        currency: d.currency,
        issuedAt: d.issuedAt.toISOString(),
        checkCode: check,
        reservationCode: r.code,
        status: 'VALID',
        printUrl: this.documents.publicUrl(d, r.code),
        verifyUrl: `${webBase}/verify?number=${encodeURIComponent(d.number)}&check=${encodeURIComponent(check)}`,
      };
    });

    const resolvedGuestName = r.contact.name || 'Guest';

    const card: ConciergeCardDTO = {
      type: 'lookup',
      code: r.code,
      status: r.status,
      guestName: resolvedGuestName,
      roomName,
      arrival: arrivalStr,
      departure: departureStr,
      nights,
      total: this.money(r.totalMinor, r.currency),
      paid: this.money(r.paidMinor, r.currency),
      balance: this.money(balanceMinor, r.currency),
      currency: r.currency,
      stayUrl,
      receiptUrl: attachedDocs[0]?.printUrl || stayUrl,
      paymentUrl,
      documents: attachedDocs,
      actionUrl: stayUrl,
      actionLabel: 'Open Stay Voucher & Receipts',
      secondaryActionUrl: paymentUrl,
      secondaryActionLabel: balanceMinor > 0n ? 'Pay Balance Online' : undefined,
    };

    return {
      toolCallId: id,
      name: 'lookup_reservation',
      output: JSON.stringify({
        found: true,
        code: r.code,
        status: r.status,
        guestName: resolvedGuestName,
        room: roomName,
        dates: `${arrivalStr} to ${departureStr} (${nights} nights)`,
        total: card.total,
        paid: card.paid,
        balanceDue: card.balance,
        documentsIssued: attachedDocs.map((d) => ({ number: d.number, kind: d.kind, amount: d.amount, checkCode: d.checkCode })),
        stayUrl,
      }),
      card,
    };
  }

  /* ── 6. Fetch All Guest Receipts, Invoices, Refund Notes & Quotations ── */
  private async handleGetReceiptsAndInvoices(
    id: string,
    args: Record<string, unknown>,
    access: ConciergeAccess,
  ): Promise<ToolExecutionResult> {
    await this.proveFromArgs(args, access);
    if (!access.codes.length) return this.needsProof(id, 'get_my_receipts_and_invoices');
    const dossier = await this.buildGuestDossier({ name: String(args.guestName || 'Guest') }, access);

    const card: ConciergeCardDTO = {
      type: 'documents',
      guestName: dossier.identity.name,
      documents: dossier.documents,
      actionUrl: dossier.reservations[0]?.stayUrl || '/verify',
      actionLabel: dossier.reservations[0] ? 'Open Full Stay Portal' : 'Verify a Document',
    };

    return {
      toolCallId: id,
      name: 'get_my_receipts_and_invoices',
      output: JSON.stringify({
        guestName: dossier.identity.name,
        documentsFound: dossier.documents.length,
        documents: dossier.documents.map((d) => ({
          kind: d.kind,
          number: d.number,
          amount: d.amount,
          issuedAt: d.issuedAt.slice(0, 10),
          checkCode: d.checkCode,
          reservationCode: d.reservationCode,
          status: d.status,
        })),
        reservationsFound: dossier.reservations.map((r) => ({
          code: r.code,
          status: r.status,
          roomName: r.roomName,
          total: r.total,
          paid: r.paid,
          balance: r.balance,
        })),
      }),
      card,
    };
  }

  /* ── 7. Fetch Guest's Recent Actions & Activities Across the Hotel ── */
  private async handleGetRecentActivity(
    id: string,
    args: Record<string, unknown>,
    access: ConciergeAccess,
  ): Promise<ToolExecutionResult> {
    await this.proveFromArgs(args, access);
    if (!access.codes.length) return this.needsProof(id, 'get_my_recent_activity');
    const dossier = await this.buildGuestDossier({ name: String(args.guestName || 'Guest') }, access);

    const card: ConciergeCardDTO = {
      type: 'activity_log',
      guestName: dossier.identity.name,
      summary: {
        reservationsCount: dossier.summary.reservationsCount,
        documentsCount: dossier.summary.documentsCount,
        activitiesCount: dossier.summary.activitiesCount,
      },
      activities: dossier.recentActivities.slice(0, 8),
      documents: dossier.documents.slice(0, 5),
    };

    return {
      toolCallId: id,
      name: 'get_my_recent_activity',
      output: JSON.stringify({
        guestName: dossier.identity.name,
        isVerifiedGuest: dossier.identity.isVerified,
        summary: dossier.summary,
        recentActivities: dossier.recentActivities.slice(0, 10),
        documents: dossier.documents.slice(0, 5),
      }),
      card,
    };
  }

  /* ── 8. Verify Any Official Hotel Document (Receipt, Invoice, Quotation) ── */
  private async handleVerifyDocument(id: string, args: Record<string, unknown>): Promise<ToolExecutionResult> {
    const number = String(args.number || '').trim().toUpperCase();
    const checkCode = String(args.checkCode || '').trim().toUpperCase();
    const webBase = env.WEB_URL;

    if (!number) {
      return {
        toolCallId: id,
        name: 'verify_hotel_document',
        output: JSON.stringify({ error: 'Please provide a document number (e.g. RCT-2026-00001 or QUO-2026-00001).' }),
      };
    }

    // The check code printed on the document is the proof; it is never looked up for the visitor.
    if (!checkCode) {
      return {
        toolCallId: id,
        name: 'verify_hotel_document',
        output: JSON.stringify({
          error: 'Ask the guest for the 8-character check code printed on the document (e.g. AB12-CD34).',
        }),
      };
    }

    const res = checkCode ? await this.documents.verify(number, checkCode) : { valid: false as const };

    const card: ConciergeCardDTO = res.valid
      ? {
          type: 'document_verify',
          valid: true,
          kind: res.kind,
          number: res.number,
          checkCode,
          amount: this.money(res.amountMinor, res.currency),
          issuedAt: res.issuedAt.slice(0, 10),
          voided: res.voided,
          verifyUrl: `${webBase}/verify?number=${encodeURIComponent(res.number)}&check=${encodeURIComponent(checkCode)}`,
        }
      : {
          type: 'document_verify',
          valid: false,
          number,
          checkCode: checkCode || undefined,
          verifyUrl: `${webBase}/verify`,
        };

    return {
      toolCallId: id,
      name: 'verify_hotel_document',
      output: JSON.stringify(card),
      card,
    };
  }

  /* ── 9. Submit Live In-Stay / Pre-Arrival Guest Request ── */
  private async handleSubmitGuestRequest(
    id: string,
    args: Record<string, unknown>,
    access: ConciergeAccess,
  ): Promise<ToolExecutionResult> {
    const asked = await this.proveFromArgs(
      { ...args, code: args.reservationCode || args.bookingCode || args.code },
      access,
    );
    const rawCode = asked ? (access.codes.includes(asked) ? asked : '') : access.codes[0] || '';
    if (!rawCode) return this.needsProof(id, 'submit_guest_request');
    const kindRaw = String(args.kind || 'OTHER').toUpperCase();
    const validKinds: GuestRequestKind[] = ['EXTRA', 'LATE_CHECKOUT', 'GUIDE', 'TRANSFER', 'ADD_NIGHT', 'OTHER'];
    const kind: GuestRequestKind = validKinds.includes(kindRaw as GuestRequestKind)
      ? (kindRaw as GuestRequestKind)
      : 'OTHER';
    const note = String(args.note || 'Request from the concierge chat').trim();

    const reservation = await this.prisma.reservation.findUnique({
      where: { code: rawCode },
      include: { contact: true },
    });

    if (!reservation) {
      return {
        toolCallId: id,
        name: 'submit_guest_request',
        output: JSON.stringify({
          success: false,
          message: 'Could not find an active reservation to attach this request to. Please provide your booking code (RB-XXXXX) or make a booking first.',
        }),
      };
    }

    const created = await this.prisma.guestRequest.create({
      data: {
        reservationId: reservation.id,
        kind,
        note: `[Concierge] ${note}`,
        status: 'NEW',
      },
    });

    const token = this.booking.accessToken(reservation.code);
    const webBase = env.WEB_URL;
    const stayUrl = `${webBase}/stay?code=${reservation.code}&t=${encodeURIComponent(token)}`;

    const card: ConciergeCardDTO = {
      type: 'guest_request',
      requestId: created.id,
      reservationCode: reservation.code,
      guestName: reservation.contact.name,
      kind: kind.replace(/_/g, ' '),
      status: 'NEW · SENT TO FRONT DESK',
      note,
      createdAt: created.createdAt.toISOString(),
      stayUrl,
    };

    return {
      toolCallId: id,
      name: 'submit_guest_request',
      output: JSON.stringify({
        success: true,
        reservationCode: reservation.code,
        requestKind: kind,
        status: `Sent to ${HOTEL} for the front desk`,
        note,
      }),
      card,
    };
  }

  /* ── 10. Claim Priority Waitlist ── */
  private async handleClaimWaitlist(id: string, args: Record<string, unknown>): Promise<ToolExecutionResult> {
    const guestName = String(args.guestName || 'Valued Guest').trim();
    const phone = String(args.phone || '').trim();
    if (!phone) {
      return { toolCallId: id, name: 'claim_priority_waitlist', output: JSON.stringify({ error: 'A phone number is needed to join the waitlist. Ask the guest for it.' }) };
    }
    const email = String(args.email || '').trim().toLowerCase();
    const preferredDates = String(args.preferredDates || 'Not said');
    const roomTypePreference = String(args.roomTypePreference || 'Any room');
    const notes = String(args.notes || '');

    let contact = await this.prisma.contact.findFirst({
      where: { OR: [{ phone }, ...(email ? [{ email }] : [])] },
    });
    if (!contact) {
      contact = await this.prisma.contact.create({
        data: { name: guestName, phone, email: email || null },
      });
    }

    const ref = referenceCode('WL');
    await this.prisma.waitlistEntry.create({
      data: {
        reference: ref,
        contactId: contact.id,
        note: `From the concierge: ${preferredDates}. Room preference: ${roomTypePreference}. Notes: ${notes}`,
        status: 'NEW',
        flexibleDates: true,
      },
    });

    const card: ConciergeCardDTO = {
      type: 'waitlist',
      reference: ref,
      guestName,
      preferredDates,
      roomType: roomTypePreference,
      actionUrl: '/accommodation',
      actionLabel: 'See the rooms',
    };

    return {
      toolCallId: id,
      name: 'claim_priority_waitlist',
      output: JSON.stringify({
        success: true,
        waitlistReference: ref,
        guestName,
        preferredDates,
      }),
      card,
    };
  }

  /* ── 11. Facilities ── */
  private async handleGetFacilities(id: string, args: Record<string, unknown>): Promise<ToolExecutionResult> {
    const wanted = String(args.facility || '').trim().toLowerCase();
    const all = await this.prisma.facility.findMany({ where: { status: { not: 'HIDDEN' }, deletedAt: null }, orderBy: { order: 'asc' } });
    const f = wanted ? all.find((x) => x.slug === wanted || `${x.slug} ${tr(x.name)} ${tr(x.summary)}`.toLowerCase().includes(wanted)) : undefined;
    const card: ConciergeCardDTO | undefined = f
      ? {
          type: 'facility',
          slug: f.slug,
          name: tr(f.name),
          imageUrl: getMediaUrl(f.mediaIds[0]),
          galleryUrls: f.mediaIds.slice(0, 3).map((m) => getMediaUrl(m)!).filter(Boolean),
          features: [tr(f.summary)].filter(Boolean),
          actionUrl: `/facilities/${f.slug}`,
          actionLabel: `More about ${tr(f.name)}`,
        }
      : undefined;
    return {
      toolCallId: id,
      name: 'get_facilities',
      output: JSON.stringify({ facilities: all.map((x) => ({ name: tr(x.name), summary: tr(x.summary), status: x.status, url: `/facilities/${x.slug}`, ...(x === f ? { details: richTextPlain(x.body).slice(0, 1200), facts: x.details ?? undefined } : {}) })) }),
      card,
    };
  }

  /* ── 12. Things to do: the area guide, and experiences with a price ── */
  private async handleGetActivities(id: string, args: Record<string, unknown>): Promise<ToolExecutionResult> {
    const wanted = String(args.interest || '').trim().toLowerCase();
    const [places, experiences] = await Promise.all([
      this.prisma.destination.findMany({ where: { status: 'PUBLISHED', deletedAt: null, kind: { in: ['PLACE', 'THEME'] } }, orderBy: { order: 'asc' } }),
      this.prisma.extra.findMany({ where: { status: 'PUBLISHED', deletedAt: null, isExperience: true }, orderBy: { order: 'asc' } }),
    ]);
    const words = wanted.split(/[^a-z0-9]+/).filter((w) => w.length > 3);
    const d = places.find((p) => words.some((w) => `${p.slug} ${tr(p.name)} ${tr(p.tagline)}`.toLowerCase().includes(w))) ?? places[0];
    const card: ConciergeCardDTO | undefined = d
      ? {
          type: 'activity',
          slug: d.slug,
          title: tr(d.name),
          duration: d.driveMinutes ? `${d.driveMinutes} minutes away` : undefined,
          notes: tr(d.tagline),
          imageUrl: getMediaUrl(d.heroMediaId),
          galleryUrls: d.galleryIds.slice(0, 3).map((g) => getMediaUrl(g)!).filter(Boolean),
          actionUrl: `/kapchorwa/${d.slug}`,
          actionLabel: `Read about ${tr(d.name)}`,
        }
      : undefined;
    return {
      toolCallId: id,
      name: 'get_local_activities',
      output: JSON.stringify({
        places: places.map((p) => ({ name: tr(p.name), tagline: tr(p.tagline), distanceKm: p.distanceKm, driveMinutes: p.driveMinutes, url: `/kapchorwa/${p.slug}`, ...(p === d ? { details: richTextPlain(p.body).slice(0, 1000) } : {}) })),
        experiences: experiences.map((e) => this.extraLine(e)),
      }),
      card,
    };
  }

  private extraLine(e: { name: unknown; summary: unknown; unit: string; priceUgx: bigint; priceUsd: bigint | null }) {
    return { name: tr(e.name), summary: tr(e.summary), price: this.money(e.priceUgx, 'UGX'), priceUsd: e.priceUsd === null ? undefined : this.money(e.priceUsd, 'USD'), unit: e.unit.toLowerCase().replace(/_/g, ' ') };
  }

  /* ── 13. Getting here ── */
  private async handleGetDirections(id: string, args: Record<string, unknown>): Promise<ToolExecutionResult> {
    const p = await this.profile();
    const route = matchRoute(p.routes, String(args.from || ''));
    const mapUrl = p.geo ? `https://www.google.com/maps/dir/?api=1&destination=${p.geo.lat},${p.geo.lng}` : p.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${HOTEL}, ${p.address}`)}` : `${env.WEB_URL}/contact`;
    const card: ConciergeCardDTO = {
      type: 'activity',
      title: route ? `From ${route.name} to ${HOTEL}` : `Getting to ${HOTEL}`,
      duration: route?.driveTime ?? undefined,
      notes: route ? [route.driveTime && `Allow ${route.driveTime}.`, route.advice, route.roadNotes].filter(Boolean).join(' ') : p.address || 'Open the map for directions.',
      actionUrl: mapUrl,
      actionLabel: 'Open the map',
    };
    return { toolCallId: id, name: 'get_directions', output: JSON.stringify({ address: p.address, mapUrl, route: route ?? undefined, knownRoutes: route ? undefined : p.routes.map((r) => ({ from: r.name, driveTime: r.driveTime, distanceKm: r.distanceKm })) }), card };
  }

  /* ── 14. Human Handover ── */
  private async handleHumanHandover(id: string, args: Record<string, unknown>): Promise<ToolExecutionResult> {
    const guestName = String(args.guestName || 'Guest');
    const phone = String(args.phone || '').trim();
    const summary = String(args.summary || 'I have a question.').slice(0, 600);
    const { url, phone: line } = await this.whatsappUrl(`Hello ${HOTEL}, I am ${guestName}. ${summary}`);
    const logged = !!phone && await this.deskTicket(phone, guestName, `Concierge handover: ${guestName}`, { summary, handoverAt: new Date().toISOString() });
    const card: ConciergeCardDTO = { type: 'handover', phone: line, whatsappUrl: url, message: `Talk to the front desk at ${HOTEL}.`, actionUrl: url, actionLabel: 'Talk to the front desk' };
    return { toolCallId: id, name: 'human_handover', output: JSON.stringify({ whatsappUrl: url, deskNumber: line, messageLoggedForDesk: logged, next: logged ? 'The desk has the message.' : 'Nothing has been sent yet: the guest must press the WhatsApp button, or give a phone number.' }), card };
  }

  /** Puts a request in the desk's inbox. Contacts are found by phone only: a name can belong to somebody else. */
  private async deskTicket(phone: string, guestName: string, subject: string, context: Record<string, unknown>): Promise<boolean> {
    try {
      const contact = (await this.prisma.contact.findFirst({ where: { phone, mergedIntoId: null } })) ?? (await this.prisma.contact.create({ data: { name: guestName, phone } }));
      await this.prisma.conversation.create({ data: { reference: referenceCode('CN'), contactId: contact.id, channel: 'WEB_FORM', intent: 'GENERAL', status: 'NEW', subject, context: { source: 'Concierge', statedName: guestName, ...context } } });
      return true;
    } catch (err) {
      this.log.warn(`Could not log a desk ticket: ${err}`);
      return false;
    }
  }

  /* ── 15. Transfers: the business's own price list ── */
  private async handleRequestTransfer(id: string, args: Record<string, unknown>): Promise<ToolExecutionResult> {
    const name = 'request_transfer';
    const pickup = String(args.pickupLocation || '').trim();
    const extras = await this.prisma.extra.findMany({ where: { kind: 'TRANSFER', status: 'PUBLISHED', deletedAt: null }, orderBy: { order: 'asc' } });
    const prices = extras.map((e) => this.extraLine(e));
    if (!pickup) return { toolCallId: id, name, output: JSON.stringify({ transfers: prices, next: 'Ask where and when the guest wants to be picked up.' }) };
    const { routes } = await this.profile();
    const route = matchRoute(routes, pickup);
    const words = [...pickup.toLowerCase().split(/[^a-z]+/), ...(route ? route.name.toLowerCase().split(/[^a-z]+/) : [])].filter((w) => w.length > 3);
    const i = extras.findIndex((e) => words.some((w) => `${e.slug} ${tr(e.name)}`.toLowerCase().includes(w)));
    const priced = i >= 0 ? prices[i] : undefined;
    const guestName = String(args.guestName || 'Guest').trim();
    const phone = String(args.phone || '').trim();
    const date = String(args.date || '').trim();
    const passengers = Math.min(30, Math.max(1, Math.trunc(Number(args.passengers)) || 1));
    const flight = String(args.flightNumber || '').trim();
    const cost = priced ? `${priced.price} ${priced.unit}` : 'The desk will confirm the price';
    const logged = phone ? await this.deskTicket(phone, guestName, `Transfer request: ${guestName} (${pickup})`, { pickup, date: date || null, passengers, flightNumber: flight || null, listedPrice: priced?.price ?? null }) : false;
    const { url } = await this.whatsappUrl(`Hello ${HOTEL}, I would like a transfer from ${pickup}${date ? ` on ${date}` : ''} for ${passengers} passenger(s).${flight ? ` Flight ${flight}.` : ''} My name is ${guestName}.`);
    const card: ConciergeCardDTO = {
      type: 'transfer',
      pickupLocation: pickup,
      destination: HOTEL,
      travelTime: route?.driveTime ?? undefined,
      estimatedCost: cost,
      currency: 'UGX',
      notes: [date || 'Date to be agreed', `${passengers} passenger${passengers > 1 ? 's' : ''}`, flight && `flight ${flight}`].filter(Boolean).join(' · '),
      actionUrl: url,
      actionLabel: 'Confirm with the front desk',
    };
    return { toolCallId: id, name, output: JSON.stringify({ pickup, travelTime: route?.driveTime ?? null, price: cost, sentToDesk: logged, confirmed: false, next: logged ? 'The desk will confirm.' : 'Not sent yet: ask for a phone number, or let the guest confirm on WhatsApp.' }), card };
  }

  /* ── 16. The menu: what guests see behind the QR codes, else the POS menu ── */
  private async handleGetDining(id: string, args: Record<string, unknown>): Promise<ToolExecutionResult> {
    const wanted = String(args.interest || '').trim().toLowerCase();
    const [guest, facility] = await Promise.all([
      this.prisma.guestMenuItem.findMany({ where: { isHidden: false, isAvailable: true, section: { isActive: true, menu: { isActive: true } } }, include: { section: { include: { menu: true } } }, orderBy: [{ section: { menu: { sortOrder: 'asc' } } }, { section: { sortOrder: 'asc' } }, { sortOrder: 'asc' }], take: 250 }),
      this.prisma.facility.findFirst({ where: { status: { not: 'HIDDEN' }, deletedAt: null, OR: [{ slug: { contains: 'restaurant' } }, { slug: { contains: 'dining' } }] } }),
    ]);
    type Dish = { name: string; category: string; price: string; tags: string[] };
    let dishes: Dish[] = guest.map((g) => {
      const prices = (Array.isArray(g.prices) ? g.prices : []).filter((p): p is string => typeof p === 'string' && /^\d+$/.test(p));
      return { name: g.name, category: g.section.title, price: prices.length ? prices.map((p) => this.money(p, g.currency)).join(' / ') : 'Ask', tags: g.tags };
    });
    if (!dishes.length) {
      const pos = await this.prisma.posItem.findMany({ where: { isAvailable: true, archivedAt: null }, include: { category: true }, orderBy: { name: 'asc' }, take: 120 });
      dishes = pos.map((x) => ({ name: x.name, category: x.category.name, price: this.money(x.priceMinorUGX, 'UGX'), tags: [] }));
    }
    const matching = wanted ? dishes.filter((x) => `${x.name} ${x.category} ${x.tags.join(' ')}`.toLowerCase().includes(wanted)) : [];
    const shown = matching.length ? matching : dishes;
    const card: ConciergeCardDTO = {
      type: 'dining',
      venue: facility ? tr(facility.name) : HOTEL,
      menuItems: shown.slice(0, 8).map(({ name, category, price }) => ({ name, category, price })),
      actionUrl: env.MENU_URL,
      actionLabel: 'Open the full menu',
    };
    return { toolCallId: id, name: 'get_menu', output: JSON.stringify({ venue: card.venue, about: facility ? tr(facility.summary) : undefined, menuUrl: env.MENU_URL, items: shown.slice(0, 60) }), card: shown.length ? card : undefined };
  }

  /* ── 17. The forecast at the business's own position ── */
  private async handleGetWeather(id: string): Promise<ToolExecutionResult> {
    const name = 'get_weather';
    const { geo } = await this.profile();
    if (!geo) return this.fail(id, name, 'The business has not set its map position, so there is no forecast.');
    try {
      const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${geo.lat}&longitude=${geo.lng}&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=${encodeURIComponent('Africa/Kampala')}&forecast_days=4`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(String(res.status));
      const { daily } = (await res.json()) as { daily: { time: string[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_probability_max: (number | null)[] } };
      const max = Math.round(Math.max(...daily.temperature_2m_max));
      const min = Math.round(Math.min(...daily.temperature_2m_min));
      const rain = Math.max(...daily.precipitation_probability_max.map((x) => x ?? 0));
      const card: ConciergeCardDTO = {
        type: 'weather',
        place: HOTEL,
        temperatureRange: `${min}°C to ${max}°C`,
        summary: `Next four days, with up to ${rain}% chance of rain`,
        packingChecklist: [min < 16 ? 'A warm layer for the evening' : 'Light clothes', ...(rain >= 40 ? ['A rain jacket or umbrella'] : []), ...(max >= 27 ? ['A hat and sunscreen'] : [])],
      };
      return { toolCallId: id, name, output: JSON.stringify({ days: daily.time.map((d, i) => ({ date: d, max: daily.temperature_2m_max[i], min: daily.temperature_2m_min[i], rainChance: daily.precipitation_probability_max[i] })), pack: card.packingChecklist }), card };
    } catch {
      return this.fail(id, name, 'The forecast is not reachable right now. Say so; do not guess the weather.');
    }
  }
}

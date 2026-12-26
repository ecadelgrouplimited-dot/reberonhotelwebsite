import { Injectable, Logger } from '@nestjs/common';
import type {
  ConciergeCardDTO,
  ConciergeChatInput,
  ConciergeChatResponseDTO,
  ConciergeGuestDossierDTO,
  ConciergeGuestIdentityDTO,
  ConciergeIdentifyInput,
  ConciergeMessageDTO,
} from '@reberon/contracts';
import { DeepSeekChatMessage, DeepSeekClient } from './deepseek.client.js';
import { ConciergeToolsService, type ConciergeAccess } from './concierge-tools.service.js';
import { addDays, hotelToday } from '@reberon/utils';

/** Wrong code/contact pairs a session may try before it stops checking (the IP throttle still applies). */
const MAX_FAILED_PROOFS = 6;
const PHONE_IN_TEXT = /(?:\+|\b)\d[\d\s-]{7,16}\d\b/;
const EMAIL_IN_TEXT = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;

interface SessionState {
  id: string;
  identity?: ConciergeGuestIdentityDTO;
  dossier?: ConciergeGuestDossierDTO;
  /** Bookings proven in this session; held only on the server (ADR-108). */
  access: ConciergeAccess;
  failedProofs: number;
  messages: DeepSeekChatMessage[];
  dtoMessages: ConciergeMessageDTO[];
  lastActive: number;
}

@Injectable()
export class ConciergeService {
  private readonly log = new Logger('ConciergeService');
  private readonly sessions = new Map<string, SessionState>();

  constructor(
    private readonly deepseek: DeepSeekClient,
    private readonly tools: ConciergeToolsService,
  ) {
    setInterval(() => {
      const now = Date.now();
      for (const [key, session] of this.sessions.entries()) {
        if (now - session.lastActive > 6 * 60 * 60 * 1000) {
          this.sessions.delete(key);
        }
      }
    }, 15 * 60 * 1000).unref();
  }

  private getOrCreateSession(sessionId: string): SessionState {
    let session = this.sessions.get(sessionId);
    if (!session) {
      session = {
        id: sessionId,
        access: { codes: [] },
        failedProofs: 0,
        messages: [],
        dtoMessages: [],
        lastActive: Date.now(),
      };
      this.sessions.set(sessionId, session);
    }
    session.lastActive = Date.now();
    return session;
  }

  /** Try to prove a booking for this session: its code plus the phone or email on it. */
  private async prove(session: SessionState, code?: string, phone?: string, email?: string) {
    const c = (code || '').trim().toUpperCase();
    if (!c.startsWith('RB-') || session.access.codes.includes(c)) return;
    if (!phone?.trim() && !email?.trim()) return;
    if (session.failedProofs >= MAX_FAILED_PROOFS) return;
    const ok = await this.tools.verifyReservationAccess(c, phone, email);
    if (ok) this.tools.grant(session.access, ok);
    else session.failedProofs++;
  }

  async identifyGuest(input: ConciergeIdentifyInput): Promise<ConciergeGuestDossierDTO> {
    const session = this.getOrCreateSession(input.sessionId);
    const identity: ConciergeGuestIdentityDTO = {
      name: input.guestName.trim(),
      phone: input.phone !== undefined ? input.phone.trim() || undefined : session.identity?.phone,
      email: input.email !== undefined ? input.email.trim() || undefined : session.identity?.email,
      bookingCode:
        input.bookingCode !== undefined
          ? input.bookingCode.trim().toUpperCase() || undefined
          : session.identity?.bookingCode,
      identifiedAt: new Date().toISOString(),
    };
    await this.prove(session, identity.bookingCode, identity.phone, identity.email);

    const dossier = await this.tools.buildGuestDossier(identity, session.access);
    session.identity = dossier.identity;
    session.dossier = dossier;
    return dossier;
  }

  private buildSystemPrompt(
    identity: ConciergeGuestIdentityDTO | undefined,
    dossier: ConciergeGuestDossierDTO | undefined,
    extraNotes: string,
    about: { profile: Awaited<ReturnType<ConciergeToolsService['profile']>>; knowledge: Awaited<ReturnType<ConciergeToolsService['knowledge']>> },
  ): string {
    const guestName = identity?.name || 'Guest';

    let dossierContext = [
      `### Guest privacy (absolute rule):`,
      `- This chat is public. Nothing about any booking, receipt, balance, room or stay link may be shared until the guest is verified.`,
      `- Verification = the booking code (RB-XXXXX) AND the phone number or email used when booking. A name is never enough, and neither is a code alone.`,
      `- Never confirm or deny that a person, booking or document exists, and never guess codes, phones or emails.`,
      `- The guest is ${identity?.isVerified ? 'VERIFIED for the bookings listed below only' : 'NOT verified'}.`,
    ].join('\n');
    if (dossier && dossier.reservations.length) {
      const resLines = dossier.reservations
        .slice(0, 4)
        .map((r) => `${r.code} (${r.status}: ${r.roomName}, ${r.arrival}→${r.departure}, Total ${r.total}, Balance ${r.balance})`)
        .join(' | ');
      const docLines = dossier.documents
        .slice(0, 5)
        .map((d) => `${d.kind} ${d.number} (${d.amount}, Check: ${d.checkCode})`)
        .join(' | ');
      dossierContext += '\n' + [
        `### Verified bookings in this chat:`,
        `- Speaking with: **${guestName}**`,
        `- Active Reservations (${dossier.summary.reservationsCount}): ${resLines || 'None yet'}`,
        `- Official Documents (${dossier.summary.documentsCount}): ${docLines || 'None yet'}`,
        `- Recent System Activities Count: ${dossier.summary.activitiesCount}`,
      ].join('\n');
    }

    const { profile: p, knowledge: k } = about;
    const link = (base: string) => (x: { name: string; slug: string }) => `[${x.name}](${base}/${x.slug})`;
    return [
      `You are Sipi Concierge, the concierge of Reberon Hotel${p.address ? ` (${p.address})` : ''}, answering guests on its website. Today is ${hotelToday()}.`,
      ``,
      dossierContext,
      ``,
      `### Say only what is true here`,
      `- Everything you say about Reberon Hotel comes from this message or from a tool. If neither has it, say you do not know and offer the front desk (human_handover). Never invent a price, an opening hour, a distance, a facility or a policy.`,
      `- Availability and prices always come from the tools, for the guest's own dates. Never convert between currencies.`,
      `- A transfer, a request or a waitlist place is sent to the desk, not confirmed. Say so.`,
      `- Say something was sent or passed to the desk only when a tool result says so (messageLoggedForDesk, sentToDesk or success is true). Otherwise tell the guest to press the WhatsApp button, or ask for their phone number so you can send it.`,
      `- There are no holds. Never offer to hold or reserve a room for later: offer to book it.`,
      `- Book a room only after the guest has agreed to the room, the dates and the total. A booking is confirmed at once and paid on arrival.`,
      ``,
      `### Style`,
      `- One to three short sentences, or a short list or table. Tools show a card with photos, prices and buttons: do not repeat what is on it.`,
      `- Address the guest as ${guestName === 'Guest' ? 'a guest; their name is not known yet' : guestName}. Reply in the language they write in.`,
      `- Never name the AI vendor or model behind you: you are Sipi Concierge, built for Reberon Hotel.`,
      ``,
      `### About Reberon Hotel`,
      `- Check-in from ${p.checkIn}, check-out by ${p.checkOut}. ${p.bookingOpen ? 'Online booking is open.' : 'Online booking is NOT open yet: offer the waitlist or the front desk.'}`,
      ...(p.hours ? [`- Enquiries: ${p.hours}`] : []),
      ...(k.rooms.length ? [`- Rooms: ${k.rooms.map(link('/accommodation')).join(', ')}`] : []),
      ...(k.facilities.length ? [`- Facilities: ${k.facilities.map((f) => `${link('/facilities')(f)}${f.open ? '' : ' (not open yet)'}`).join(', ')}`] : []),
      ...(k.places.length ? [`- Around us: ${k.places.map(link('/kapchorwa')).join(', ')}`] : []),
      ...(k.faqs.length ? [``, `### Questions guests ask`, ...k.faqs.map((f) => `- ${f.q} ${f.a}`)] : []),
      ``,
      `### Follow-up chips (on every reply)`,
      `- End with 3 or 4 short next steps (under 28 characters each) in exactly this form:`,
      `  <!--FOLLOW_UPS: ["My receipts", "Rooms this weekend", "Getting here"]-->`,
      extraNotes ? `\n### Notes from the management\n${extraNotes}` : '',
    ].join('\n');
  }

  async chat(input: ConciergeChatInput): Promise<ConciergeChatResponseDTO> {
    const session = this.getOrCreateSession(input.sessionId);
    const config = await this.deepseek.getConfig();

    // Update or enrich session identity if passed in request or detected in message
    const codeMatch = input.message.match(/\b(RB-[A-Z0-9]{4,8}|(?:RCT|INV|RFD|QUO)-\d{4}-\d{4,6})\b/i);
    const detectedCode = codeMatch ? codeMatch[1]!.toUpperCase() : undefined;

    const typedPhone = input.message.match(PHONE_IN_TEXT)?.[0];
    const typedEmail = input.message.match(EMAIL_IN_TEXT)?.[0];
    const rbCode = detectedCode?.startsWith('RB-') ? detectedCode : undefined;

    if (input.guestName || input.phone || input.email || input.bookingCode || rbCode || typedPhone || typedEmail) {
      session.identity = {
        name: input.guestName || session.identity?.name || 'Guest',
        phone: typedPhone || input.phone || session.identity?.phone,
        email: typedEmail || input.email || session.identity?.email,
        bookingCode: (rbCode || input.bookingCode || session.identity?.bookingCode)?.toUpperCase(),
        identifiedAt: session.identity?.identifiedAt || new Date().toISOString(),
      };
      await this.prove(session, session.identity.bookingCode, session.identity.phone, session.identity.email);
      session.dossier = await this.tools.buildGuestDossier(session.identity, session.access);
      session.identity = session.dossier.identity;
    }

    const userMsg: DeepSeekChatMessage = { role: 'user', content: input.message };
    session.messages.push(userMsg);

    const userDtoMsg: ConciergeMessageDTO = {
      id: `usr-${Date.now()}`,
      role: 'user',
      content: input.message,
      createdAt: new Date().toISOString(),
    };
    session.dtoMessages.push(userDtoMsg);

    const isConfigured = await this.deepseek.isConfigured();
    const systemPrompt = isConfigured
      ? this.buildSystemPrompt(session.identity, session.dossier, config.systemPromptExtra, { profile: await this.tools.profile(), knowledge: await this.tools.knowledge() })
      : '';
    const toolDefinitions = isConfigured ? await this.tools.getToolDefinitions() : [];
    const activeMessages: DeepSeekChatMessage[] = [{ role: 'system', content: systemPrompt }, ...session.messages];

    const cards: ConciergeCardDTO[] = [];
    let iterations = 0;
    const maxIterations = 4;
    let finalAssistantReply = '';

    if (!isConfigured) {
      // Smart deterministic tool execution when LLM key is not configured
      const auto = await this.executeDeterministicIntent(input.message, session.identity, session.access);
      if (auto.card) cards.push(auto.card);
      finalAssistantReply = auto.reply;
    } else {
      while (iterations < maxIterations) {
        iterations++;
        const response = await this.deepseek.completeChat({
          messages: activeMessages,
          tools: toolDefinitions,
          tool_choice: 'auto',
        });

        if (response.tool_calls && response.tool_calls.length > 0) {
          const assistantMsg: DeepSeekChatMessage = {
            role: 'assistant',
            content: response.content,
            tool_calls: response.tool_calls,
          };
          activeMessages.push(assistantMsg);
          session.messages.push(assistantMsg);

          for (const tc of response.tool_calls) {
            let args: Record<string, unknown> = {};
            try {
              args = JSON.parse(tc.function.arguments);
            } catch {
              args = {};
            }

            const result = await this.tools.executeTool(
              {
                id: tc.id,
                name: tc.function.name,
                args,
              },
              session.identity,
              session.access,
            );

            if (result.card) {
              cards.push(result.card);
            }

            const toolMsg: DeepSeekChatMessage = {
              role: 'tool',
              tool_call_id: tc.id,
              name: tc.function.name,
              content: result.output,
            };
            activeMessages.push(toolMsg);
            session.messages.push(toolMsg);
          }
        } else {
          finalAssistantReply =
            response.content ||
            (cards.length ? 'Here is what I found.' : 'Could you tell me a little more?');
          break;
        }
      }
    }

    if (!finalAssistantReply) {
      finalAssistantReply = cards.length ? 'Here is what I found.' : 'I could not finish that. Please try again, or ask for the front desk.';
    }

    // Refresh dossier if a booking hold or guest request was created
    if (
      session.identity &&
      cards.some((c) => c.type === 'reservation' || c.type === 'guest_request' || c.type === 'waitlist')
    ) {
      session.dossier = await this.tools.buildGuestDossier(session.identity, session.access);
      session.identity = session.dossier.identity;
    }

    // Extract dynamic follow-up choices if provided in HTML comment tag
    let followUpQuestions: string[] = [];
    const followUpMatch = finalAssistantReply.match(/<!--FOLLOW_UPS:\s*(\[.*?\])\s*-->/s);
    if (followUpMatch) {
      try {
        followUpQuestions = JSON.parse(followUpMatch[1] || '[]');
        finalAssistantReply = finalAssistantReply.replace(followUpMatch[0], '').trim();
      } catch {}
    }

    if (!followUpQuestions.length) {
      followUpQuestions = this.deriveFollowUpQuestions(cards);
    }

    const assistantDtoMsg: ConciergeMessageDTO = {
      id: `ast-${Date.now()}`,
      role: 'assistant',
      content: finalAssistantReply,
      cards: cards.length > 0 ? cards : undefined,
      followUpQuestions: followUpQuestions.length > 0 ? followUpQuestions : undefined,
      createdAt: new Date().toISOString(),
    };
    session.dtoMessages.push(assistantDtoMsg);

    const suggestedActions = this.deriveSuggestedActions(cards);

    return {
      sessionId: input.sessionId,
      reply: finalAssistantReply,
      messages: session.dtoMessages,
      cards: cards.length > 0 ? cards : undefined,
      suggestedActions,
      followUpQuestions: followUpQuestions.length > 0 ? followUpQuestions : undefined,
      identity: session.identity,
      dossier: session.dossier,
    };
  }

  /** Fast deterministic tool router when LLM key is absent or for direct commands */
  private async executeDeterministicIntent(
    msg: string,
    identity: ConciergeGuestIdentityDTO | undefined,
    access: ConciergeAccess,
  ): Promise<{ reply: string; card?: ConciergeCardDTO }> {
    const lower = msg.toLowerCase();
    const name = identity?.name || 'Guest';

    if (lower.includes('receipt') || lower.includes('invoice') || lower.includes('document') || /\bbill\b/.test(lower)) {
      const res = await this.tools.executeTool({ id: 'det-doc', name: 'get_my_receipts_and_invoices', args: {} }, identity, access);
      const count = res.card && res.card.type === 'documents' ? res.card.documents.length : 0;
      return {
        reply: count
          ? `${name}, I found **${count} official document(s)** (receipts, invoices, or quotations) linked to your profile. Click any document below to view or print in A4 or 80mm thermal format.`
          : access.codes.length
            ? `${name}, no receipts or invoices have been issued on your booking yet.`
            : `${name}, to keep guest details private I can open a booking only with its code (\`RB-XXXXX\`) **and** the phone number or email used when booking. Please share both.`,
        card: res.card,
      };
    }

    if (lower.includes('recent') || lower.includes('activity') || lower.includes('history') || lower.includes('dossier')) {
      const res = await this.tools.executeTool({ id: 'det-act', name: 'get_my_recent_activity', args: {} }, identity, access);
      return {
        reply: res.card
          ? `Here is the activity on your booking, **${name}**: your stay, documents, orders and requests.`
          : `${name}, to keep guest details private I can open a booking only with its code (\`RB-XXXXX\`) **and** the phone number or email used when booking. Please share both.`,
        card: res.card,
      };
    }

    if (lower.includes('verify') || /(?:rct|inv|rfd|quo)-\d{4}-\d+/i.test(msg)) {
      const numMatch = msg.match(/((?:RCT|INV|RFD|QUO)-\d{4}-\d+)/i);
      const res = await this.tools.executeTool(
        {
          id: 'det-ver',
          name: 'verify_hotel_document',
          args: { number: numMatch?.[1] || '', checkCode: msg.match(/\b([A-Z0-9]{4}-?[A-Z0-9]{4})\b/i)?.[1] || '' },
        },
        identity,
        access,
      );
      return {
        reply: res.card
          ? `Document verification result for **${numMatch?.[1]?.toUpperCase() || 'requested document'}**:`
          : `To verify a document I need its number and the 8-character check code printed on it (e.g. \`AB12-CD34\`).`,
        card: res.card,
      };
    }

    if (lower.includes('lookup') || lower.includes('check booking') || lower.includes('my booking') || lower.includes('my stay') || /rb-[a-z0-9]{4,8}/i.test(msg)) {
      const codeMatch = msg.match(/(RB-[A-Z0-9]{4,8})/i);
      const res = await this.tools.executeTool(
        { id: 'det-lkp', name: 'lookup_reservation', args: { code: codeMatch?.[1] || identity?.bookingCode } },
        identity,
        access,
      );
      return {
        reply: res.card
          ? `${name}, here are your booking and balance.`
          : `${name}, to keep guest details private I can open a booking only with its code (\`RB-XXXXX\`) **and** the phone number or email used when booking. Please share both.`,
        card: res.card,
      };
    }

    const has = (...words: string[]) => words.some((w) => new RegExp(`\\b${w}`).test(lower));
    const run = (tool: string, args: Record<string, unknown> = {}) => this.tools.executeTool({ id: `det-${tool}`, name: tool, args }, identity, access);

    if (has('menu', 'food', 'dining', 'dinner', 'lunch', 'breakfast', 'restaurant', 'drink', 'coffee')) {
      const res = await run('get_menu');
      return { reply: res.card ? 'Here is some of the menu. The full one is behind the button.' : 'The menu is not online yet. The front desk can tell you what is on today.', card: res.card };
    }

    if (has('transfer', 'pick-?up', 'airport', 'taxi')) {
      const res = await run('request_transfer');
      const { transfers } = JSON.parse(res.output) as { transfers?: { name: string; price: string; unit: string }[] };
      return {
        reply: transfers?.length
          ? `We can arrange a transfer:\n\n${transfers.map((x) => `- **${x.name}**: ${x.price} ${x.unit}`).join('\n')}\n\nAdd it when you book, or ask the front desk.`
          : 'Ask the front desk about a transfer; they will confirm the price.',
        card: transfers?.length ? undefined : (await run('human_handover', { summary: 'I would like a transfer.' })).card,
      };
    }

    if (has('weather', 'pack\\b', 'packing', 'rain', 'forecast')) {
      const res = await run('get_weather');
      return { reply: res.card ? 'Here is the forecast for the next few days.' : 'I cannot reach the forecast right now.', card: res.card };
    }

    if (has('direction', 'drive', 'getting here', 'get here', 'get there', 'map', 'where are you', 'route')) {
      const res = await run('get_directions', { from: msg });
      return { reply: 'Here is how to find us.', card: res.card };
    }

    if (has('request', 'late check', 'early check', 'extra bed', 'cot\\b', 'extend', 'another night')) {
      const res = await run('human_handover', { summary: msg });
      return { reply: 'The front desk arranges that. Send them your request here.', card: res.card };
    }

    if (has('things to do', 'activit', 'hike', 'tour', 'guide', 'nearby', 'around', 'visit', 'see\\b')) {
      const res = await run('get_local_activities', { interest: msg });
      return { reply: res.card ? 'Here is something worth your time nearby.' : 'Ask the front desk what is on nearby.', card: res.card };
    }

    if (has('gym', 'pool', 'spa', 'sauna', 'hall', 'wedding', 'conference', 'facilit', 'parking', 'wi-?fi')) {
      const { facilities } = (await this.tools.knowledge());
      const hit = facilities.find((f) => lower.includes(f.slug) || lower.includes(f.name.toLowerCase()));
      const res = await run('get_facilities', { facility: hit?.slug });
      return { reply: facilities.length ? `We have ${facilities.filter((f) => f.open).map((f) => `[${f.name}](/facilities/${f.slug})`).join(', ')}.` : 'Ask the front desk about facilities.', card: res.card };
    }

    if (has('human', 'person', 'front desk', 'whatsapp', 'call', 'help')) {
      const res = await run('human_handover', { summary: msg });
      return { reply: 'The front desk will help you.', card: res.card };
    }

    // Otherwise: what is free on the next weekend (Friday to Sunday)
    const today = hotelToday();
    const friday = addDays(today, (5 - new Date(`${today}T00:00:00Z`).getUTCDay() + 7) % 7 || 7);
    const sunday = addDays(friday, 2);
    const res = await run('check_room_availability', { arrival: friday, departure: sunday });
    const { rooms = [] } = JSON.parse(res.output) as { rooms?: { name: string; available: boolean; total?: string }[] };
    const free = rooms.filter((r) => r.available);
    return {
      reply: free.length
        ? `Free for ${friday} to ${sunday}, total for two nights:\n\n${free.map((r) => `- **${r.name}**: ${r.total}`).join('\n')}`
        : `Nothing is free online for ${friday} to ${sunday}. Try other dates, or ask the front desk.`,
      card: res.card,
    };
  }

  private deriveFollowUpQuestions(cards: ConciergeCardDTO[]): string[] {
    const shown = (...types: ConciergeCardDTO['type'][]) => cards.some((c) => types.includes(c.type));
    if (shown('documents', 'activity_log')) return ['Look up my booking', 'Request a late check-out', 'Verify a document'];
    if (shown('lookup', 'reservation')) return ['My receipts and invoices', 'Request a late check-out', 'Arrange a transfer', 'Getting here'];
    if (shown('room', 'quote')) return ['See the menu', 'Things to do nearby', 'Getting here', 'Talk to the front desk'];
    return ['Rooms this weekend', 'See the menu', 'Things to do nearby', 'My booking'];
  }

  private deriveSuggestedActions(cards: ConciergeCardDTO[]): string[] {
    const actions = new Set<string>();
    if (cards.some((c) => c.type === 'reservation' || c.type === 'lookup')) actions.add('My receipts and invoices').add('Request a late check-out');
    actions.add('Rooms this weekend').add('My recent activity').add('Talk to the front desk');
    return Array.from(actions).slice(0, 4);
  }

  clearSession(sessionId: string): boolean {
    return this.sessions.delete(sessionId);
  }
}

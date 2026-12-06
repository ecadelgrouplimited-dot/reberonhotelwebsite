import type { MessageChannel } from '@reberon/contracts';

/** The words the house starts with. The owner can change every one in Settings → Messages. */
export interface DefaultTemplate {
  key: string;
  channel: MessageChannel;
  subject?: string;
  heading?: string;
  body: string;
  actionLabel?: string;
}

/** Which variable an email's button points at. */
export const ACTION_VAR: Record<string, string> = {
  'booking.confirmed': 'stayLink',
  'booking.payment_failed': 'stayLink',
  'booking.hold_expired': 'bookAgainLink',
  'stay.pre_arrival': 'stayLink',
  'stay.thank_you': 'reviewLink',
  'stay.review_reminder': 'reviewLink',
  'document.issued': 'documentLink',
};

export const DEFAULT_TEMPLATES: DefaultTemplate[] = [
  {
    key: 'booking.confirmed',
    channel: 'EMAIL',
    subject: 'Confirmed: {{arrival}} at {{hotelName}} ({{code}})',
    heading: 'You’re booked, {{guestFirstName}}.',
    body: 'Your stay is confirmed and we are getting your room ready. Everything you need is in this email — your booking, the map to find us from wherever you are, and how to reach us in one tap.\n\nCheck-in is from {{checkInTime}} on {{arrival}}; check-out by {{checkOutTime}} on {{departure}}. {{cancellationPolicy}}',
    actionLabel: 'Manage your stay',
  },
  { key: 'booking.confirmed', channel: 'SMS', body: '{{hotelName}}: booking {{code}} confirmed. {{arrival}} to {{departure}}, {{room}}. Balance {{balance}}. Directions: {{mapLink}} Your stay: {{stayLink}}' },
  { key: 'booking.confirmed', channel: 'WHATSAPP', body: 'Hello {{guestFirstName}}, you’re booked at {{hotelName}}!\n\n*Booking:* {{code}}\n*Arrive:* {{arrival}} from {{checkInTime}}\n*Leave:* {{departure}} by {{checkOutTime}}\n*Room:* {{room}} · {{guests}}\n*Balance:* {{balance}}\n*Your requests:* {{specialRequests}}\n\nDirections: {{mapLink}}\nYour stay: {{stayLink}}\n\nReply here any time — a person reads every message.' },

  {
    key: 'booking.payment_failed',
    channel: 'EMAIL',
    subject: 'Your payment did not go through ({{code}})',
    heading: 'The payment did not go through.',
    body: 'Nothing was taken. Your rooms are still held until {{holdUntil}} — you can try again, or pay another way.\n\nIf it keeps failing, message us on WhatsApp ({{whatsapp}}) and we will help.',
    actionLabel: 'Try again',
  },
  { key: 'booking.payment_failed', channel: 'SMS', body: '{{code}}: your payment did not go through and nothing was taken. Rooms held until {{holdUntil}}. Try again: {{stayLink}}' },

  {
    key: 'booking.hold_expired',
    channel: 'EMAIL',
    subject: 'Your hold has ended ({{code}})',
    heading: 'We let the rooms go.',
    body: 'We held your rooms for a while but no payment arrived, so they are free for others again. Nothing was charged.\n\nIf you still want to come, start again — or message us on WhatsApp ({{whatsapp}}) and we will sort it out with you.',
    actionLabel: 'Start again',
  },
  { key: 'booking.hold_expired', channel: 'SMS', body: '{{code}}: no payment arrived, so we released the rooms. Nothing was charged. Book again: {{bookAgainLink}}' },

  {
    key: 'booking.cancelled',
    channel: 'EMAIL',
    subject: 'Your booking is cancelled ({{code}})',
    heading: 'Your booking is cancelled.',
    body: 'Your stay from {{arrival}} to {{departure}} is cancelled.\n\n{{refund}}\n\nWe hope to host you another time.',
  },
  { key: 'booking.cancelled', channel: 'SMS', body: '{{code}} ({{arrival}}) is cancelled. {{refund}}' },

  {
    key: 'stay.pre_arrival',
    channel: 'EMAIL',
    subject: 'See you tomorrow — {{code}}',
    heading: 'See you tomorrow, {{guestFirstName}}.',
    body: 'Your room at {{hotelName}} is ready for you from {{checkInTime}} on {{arrival}}.\n\nBalance to pay at the house: {{balance}} — mobile money, card or cash.\n\nRunning late or need a pick-up? Reply or WhatsApp {{whatsapp}} — the gate is staffed all night.',
    actionLabel: 'Your stay',
  },
  { key: 'stay.pre_arrival', channel: 'SMS', body: 'See you tomorrow, {{guestFirstName}}! Check-in from {{checkInTime}}. Balance {{balance}}. Directions: {{mapLink}} Late? Call {{phone}}' },
  { key: 'stay.pre_arrival', channel: 'WHATSAPP', body: 'Hello {{guestFirstName}}, see you tomorrow at {{hotelName}}!\n\nCheck-in from {{checkInTime}}.\nBalance at the house: {{balance}}.\nDirections: {{mapLink}}\n\nRunning late or need a pick-up? Just reply here.' },

  { key: 'stay.running_late', channel: 'SMS', body: 'Hello {{guestFirstName}}, this is {{hotelName}}. Your room ({{code}}) is ready — are you still on the way tonight? Call or WhatsApp {{whatsapp}}. The gate is open all night.' },
  { key: 'stay.running_late', channel: 'WHATSAPP', body: 'Hello {{guestFirstName}}, this is {{hotelName}}. Your room ({{code}}) is ready and waiting — are you still on the way tonight? The gate is open all night. Reply here if you need anything.' },

  {
    key: 'stay.thank_you',
    channel: 'EMAIL',
    subject: 'Thank you, {{guestFirstName}} — how was your stay?',
    heading: 'Safe travels, {{guestFirstName}}.',
    body: 'Thank you for staying at {{hotelName}}. We hope the mountain treated you well.\n\nWould you give us a rating? It takes under a minute: tap the stars, add a line if you like, and tell us whether we may share it. The owner reads every one, the good and the less good.',
    actionLabel: 'Rate your stay',
  },
  { key: 'stay.thank_you', channel: 'SMS', body: 'Thank you for staying at {{hotelName}}, {{guestFirstName}}. How many stars would you give us? Under a minute: {{reviewLink}}' },
  { key: 'stay.thank_you', channel: 'WHATSAPP', body: 'Thank you for staying at {{hotelName}}, {{guestFirstName}} — safe travels!\n\nHow many stars would you give your stay? It takes under a minute and the owner reads every one:\n{{reviewLink}}' },
  {
    key: 'stay.review_reminder',
    channel: 'EMAIL',
    subject: 'One minute for {{hotelName}}?',
    heading: 'How was it, {{guestFirstName}}?',
    body: 'A couple of days ago you left {{hotelName}}. If you have a minute, a rating helps us more than anything — it tells us what to keep and what to fix, and it helps the next traveller decide.\n\nThis is the only reminder we send.',
    actionLabel: 'Rate your stay',
  },
  { key: 'stay.review_reminder', channel: 'SMS', body: '{{hotelName}}: how was your stay, {{guestFirstName}}? A rating takes under a minute: {{reviewLink}} (only reminder)' },
  { key: 'stay.review_reminder', channel: 'WHATSAPP', body: 'Hello {{guestFirstName}}, a quick one from {{hotelName}}: how was your stay? A rating takes under a minute and helps us a lot:\n{{reviewLink}}\n\n(This is the only reminder we send.)' },

  {
    key: 'document.issued',
    channel: 'EMAIL',
    subject: 'Your {{documentName}}',
    heading: 'Your {{documentName}}',
    body: 'Hello {{guestFirstName}}, here is your {{documentName}} for {{amount}} (booking {{code}}). Open it to view, print or save it as a PDF.\n\nThank you — {{hotelName}}.',
    actionLabel: 'Open the document',
  },
  { key: 'document.issued', channel: 'SMS', body: '{{hotelName}}: your {{documentName}} for {{amount}} ({{code}}): {{documentLink}}' },
  { key: 'document.issued', channel: 'WHATSAPP', body: 'Hello {{guestFirstName}}, here is your {{documentName}} for {{amount}} (booking {{code}}):\n{{documentLink}}\n\nThank you — {{hotelName}}.' },

  { key: 'stay.otp', channel: 'SMS', body: '{{otp}} is your {{hotelName}} code to see your booking. It expires in 10 minutes. Never share it.' },
];

/**
 * Earlier default words. A template still holding one of these exactly (never edited by the owner)
 * is moved to the current default on start-up; edited templates are never touched.
 */
export const LEGACY_DEFAULTS: { key: string; channel: MessageChannel; body: string }[] = [
  { key: 'booking.confirmed', channel: 'EMAIL', body: 'Your stay is confirmed and we are getting your room ready. Everything you need is in this email — your booking, your requests, the road from where you are and how to reach us in one tap.\n\nCheck-in is from {{checkInTime}} on {{arrival}}; check-out by {{checkOutTime}} on {{departure}}. {{cancellationPolicy}}' },
  { key: 'stay.thank_you', channel: 'EMAIL', body: 'Thank you for staying at {{hotelName}}. If you have a minute, tell us how it was — one tap is enough, and the owner reads every answer.' },
  { key: 'stay.thank_you', channel: 'SMS', body: 'Thank you for staying at {{hotelName}}, {{guestFirstName}}. How was it? One tap: {{feedbackLink}}' },
  { key: 'stay.thank_you', channel: 'WHATSAPP', body: 'Thank you for staying at {{hotelName}}, {{guestFirstName}}. Safe travels! If you have a minute, how was it? {{feedbackLink}}' },
  { key: 'booking.confirmed', channel: 'EMAIL', body: 'Your booking is confirmed. Everything you need is below; keep this email.\n\nLeave Kampala by 6:30 to miss the Jinja traffic — about six to seven hours with a lunch stop in Mbale. The last kilometre is murram; take it slowly after rain. The gate is staffed all night; call from Mbale if you will be late.\n\nQuestions? WhatsApp {{whatsapp}}.' },
  { key: 'booking.confirmed', channel: 'SMS', body: '{{hotelName}}: booking {{code}} confirmed. {{arrival}} to {{departure}}, {{room}}. Balance {{balance}}. Your stay: {{stayLink}}' },
  { key: 'booking.confirmed', channel: 'WHATSAPP', body: 'Hello {{guestFirstName}}, your stay at {{hotelName}} is confirmed.\n\nBooking: {{code}}\nArrive: {{arrival}} from {{checkInTime}}\nLeave: {{departure}}\nRoom: {{room}}\nBalance at arrival: {{balance}}\n\nEverything about your stay: {{stayLink}}' },
  { key: 'stay.pre_arrival', channel: 'EMAIL', body: 'Check-in is from {{checkInTime}} on {{arrival}}.\n\nLeave Kampala by 6:30 to miss the Jinja traffic. The last kilometre is murram; take it slowly after rain. The road, stop by stop: {{directionsLink}}\n\nBalance to pay at the house: {{balance}} — mobile money, card or cash.\n\nRunning late, or want a pick-up from Mbale? WhatsApp {{whatsapp}}.' },
  { key: 'stay.pre_arrival', channel: 'SMS', body: 'See you tomorrow, {{guestFirstName}}! Check-in from {{checkInTime}}. Balance {{balance}}. Directions: {{directionsLink}} Late? Call {{whatsapp}}' },
  { key: 'stay.pre_arrival', channel: 'WHATSAPP', body: 'Hello {{guestFirstName}}, see you tomorrow at Reberon!\n\nCheck-in from {{checkInTime}}.\nBalance at the house: {{balance}}.\nThe road, stop by stop: {{directionsLink}}\n\nRunning late or need a pick-up from Mbale? Just reply here.' },
];

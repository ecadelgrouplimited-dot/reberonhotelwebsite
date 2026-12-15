import type { CheckItem, CheckpointOptions, RoundSchedule } from '@reberon/contracts';

/** Ready-made checklists from the client's own lists (voice note, 14 December 2026; docs/planning/16-duty-rounds.md §0). */

const yn = (id: string, label: string, required = true): CheckItem => ({ id, label, type: 'YES_NO', required, alertOn: ['NO'], options: [] });

export interface Preset {
  key: string;
  name: string;
  kind: 'CHECKLIST' | 'DUTY' | 'CLOCK' | 'SCAN';
  zone?: string;
  items: CheckItem[];
  schedule: RoundSchedule;
  /** Ticked from the House's records (stage 2) */
  autoSource?: 'STOCK_COUNT' | 'REQUISITION';
  autoDepartment?: string;
  needsConfirm?: boolean;
  options?: Partial<CheckpointOptions>;
}

const DAILY = [0, 1, 2, 3, 4, 5, 6];
const num = (id: string, label: string, min: number | undefined, max: number | undefined, unit: string, hint?: string): CheckItem => ({ id, label, type: 'NUMBER', required: true, alertOn: [], options: [], min, max, unit, hint });
const rate = (id: string, label: string, hint?: string): CheckItem => ({ id, label, type: 'RATING', required: true, alertOn: ['1', '2'], options: [], hint });

export const PRESETS: Preset[] = [
  {
    key: 'public-toilet',
    name: 'Public toilet',
    kind: 'CHECKLIST',
    items: [yn('clean', 'Toilet clean'), yn('paper', 'Toilet paper refilled'), yn('soap', 'Hand-wash soap refilled'), yn('sink', 'Sink area clean'), yn('dry', 'Floor dry')],
    schedule: { mode: 'EVERY', everyMin: 30, from: '07:00', to: '22:00', days: DAILY, onTimeMin: 5, lateMin: 10 },
  },
  {
    key: 'guest-room',
    name: 'Guest room',
    kind: 'CHECKLIST',
    items: [
      yn('floor', 'Floors clean'),
      yn('toilet', 'Toilet and bathroom clean'),
      yn('glass', 'Glass clean'),
      yn('door', 'Door clean, lock working'),
      yn('balcony', 'Balcony clean'),
      yn('sheets', 'Sheets changed'),
      yn('towels', 'Towels changed'),
      yn('paper', 'Toilet paper refilled'),
      yn('gel', 'Shower gel refilled'),
      yn('lights', 'All lights working'),
    ],
    schedule: { mode: 'ANY' },
  },
  {
    key: 'health-club',
    name: 'Health club (gym, spa, sauna)',
    kind: 'CHECKLIST',
    items: [yn('towels', 'Enough towels'), yn('water', 'Enough drinking water'), yn('floors', 'Floors clean'), yn('toilets', 'Toilets clean'), yn('gel', 'Shower gel available'), yn('slippers', 'Slippers available'), yn('keys', 'Locker keys all present')],
    schedule: { mode: 'EVERY', everyMin: 60, from: '06:00', to: '21:00', days: DAILY, onTimeMin: 10, lateMin: 20 },
  },
  {
    key: 'kitchen',
    name: 'Kitchen',
    kind: 'CHECKLIST',
    items: [yn('surfaces', 'Surfaces and floor clean'), yn('dishes', 'Dish area clear'), { id: 'cold', label: 'Cold room temperature', type: 'NUMBER', required: true, alertOn: [], options: [], min: 0, max: 5, unit: '°C' }, yn('orders', 'Orders going out on time')],
    schedule: { mode: 'AT', times: ['07:00', '12:00', '17:00', '21:00'], days: DAILY, onTimeMin: 15, lateMin: 30 },
  },
  {
    key: 'laundry',
    name: 'Laundry',
    kind: 'DUTY',
    items: [yn('done', 'Today’s laundry done'), yn('returned', 'Linen returned to the store')],
    schedule: { mode: 'AT', times: ['17:00'], days: DAILY, onTimeMin: 30, lateMin: 60 },
  },
  {
    key: 'bar-stock',
    name: 'Bar stock taken',
    kind: 'DUTY',
    autoSource: 'STOCK_COUNT',
    autoDepartment: 'BAR',
    items: [yn('count', 'Stock counted'), yn('recorded', 'Count recorded in the House')],
    schedule: { mode: 'AT', times: ['22:00'], days: DAILY, onTimeMin: 30, lateMin: 60 },
  },
  {
    key: 'requisitions',
    name: 'Requisitions done on time',
    kind: 'DUTY',
    autoSource: 'REQUISITION',
    items: [yn('raised', 'Requisitions for tomorrow raised')],
    schedule: { mode: 'AT', times: ['16:00'], days: DAILY, onTimeMin: 30, lateMin: 60 },
  },
  {
    key: 'fire-safety',
    name: 'Fire exits and extinguishers',
    kind: 'CHECKLIST',
    items: [
      yn('exit', 'Fire exit clear and unlocked'),
      yn('sign', 'Exit sign lit'),
      { ...yn('ext', 'Extinguisher in place, pin and seal intact'), hint: 'The gauge needle must be in the green' },
      yn('alarm', 'Alarm point not damaged'),
    ],
    schedule: { mode: 'AT', times: ['08:00', '20:00'], days: DAILY, onTimeMin: 15, lateMin: 30, skipDates: [] },
    options: { priority: 'CRITICAL', photo: 'REQUIRED', autoWorkOrder: true, instructions: 'Walk the whole corridor to the exit door. Push the bar to check it opens, then close it.' },
  },
  {
    key: 'generator',
    name: 'Generator and fuel',
    kind: 'CHECKLIST',
    zone: 'Plant room',
    items: [
      num('fuel', 'Fuel level', 30, 100, '%', 'Read the tank gauge'),
      num('hours', 'Running hours', undefined, undefined, 'h'),
      yn('leak', 'No oil or fuel leak'),
      yn('battery', 'Battery charger light green'),
    ],
    schedule: { mode: 'AT', times: ['07:00', '19:00'], days: DAILY, onTimeMin: 15, lateMin: 30, skipDates: [] },
    options: { priority: 'CRITICAL', autoWorkOrder: true },
  },
  {
    key: 'cold-room',
    name: 'Cold room and fridges',
    kind: 'CHECKLIST',
    zone: 'Kitchen',
    items: [
      num('cold', 'Cold room temperature', 0, 5, '°C', 'Read the display by the door'),
      num('freezer', 'Freezer temperature', -25, -18, '°C'),
      yn('dated', 'Food covered, labelled and dated'),
      yn('door', 'Doors close and seal'),
    ],
    schedule: { mode: 'AT', times: ['06:00', '12:00', '18:00', '23:00'], days: DAILY, onTimeMin: 15, lateMin: 30, skipDates: [] },
    options: { autoWorkOrder: true },
  },
  {
    key: 'night-patrol',
    name: 'Security night patrol',
    kind: 'SCAN',
    zone: 'Grounds',
    items: [],
    schedule: { mode: 'EVERY', everyMin: 60, from: '19:00', to: '06:00', days: DAILY, onTimeMin: 10, lateMin: 20, skipDates: [] },
    options: { photo: 'REQUIRED', minGapMin: 30, instructions: 'Scan, look around the area with your torch, then go on to the next point.' },
  },
  {
    key: 'lobby',
    name: 'Lobby and reception',
    kind: 'CHECKLIST',
    zone: 'Ground floor',
    items: [rate('tidy', 'How tidy is it?', '5 = ready for a VIP guest'), yn('flowers', 'Flowers fresh'), yn('lights', 'All lights working'), yn('music', 'Music at the right level')],
    schedule: { mode: 'AT', times: ['07:00', '11:00', '15:00', '19:00'], days: DAILY, onTimeMin: 10, lateMin: 20, skipDates: [] },
  },
  {
    key: 'clock',
    name: 'Staff entrance · clock in and out',
    kind: 'CLOCK',
    items: [],
    schedule: { mode: 'ANY' },
    needsConfirm: false,
  },
];

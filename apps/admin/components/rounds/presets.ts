import type { CheckItem, RoundSchedule } from '@reberon/contracts';

/** Ready-made checklists from the client's own lists (voice note, 14 December 2026; docs/planning/16-duty-rounds.md §0). */

const yn = (id: string, label: string, required = true): CheckItem => ({ id, label, type: 'YES_NO', required, alertOn: ['NO'], options: [] });

export interface Preset {
  key: string;
  name: string;
  kind: 'CHECKLIST' | 'DUTY' | 'CLOCK';
  zone?: string;
  items: CheckItem[];
  schedule: RoundSchedule;
  /** Ticked from the House's records (stage 2) */
  autoSource?: 'STOCK_COUNT' | 'REQUISITION';
  autoDepartment?: string;
  needsConfirm?: boolean;
}

const DAILY = [0, 1, 2, 3, 4, 5, 6];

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
    key: 'clock',
    name: 'Staff entrance · clock in and out',
    kind: 'CLOCK',
    items: [],
    schedule: { mode: 'ANY' },
    needsConfirm: false,
  },
];

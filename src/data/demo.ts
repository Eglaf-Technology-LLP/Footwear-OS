import { FOOTWEAR_SLAB_2025 } from '../domain/gst';
import { rupees } from '../domain/money';
import { MAIN_LOCATION } from './selectors';
import { purchasesFromBatches } from './purchase';
import type { Batch, Design, Purchase, Settings, Staff, StockMovement, Variant, Location, Party } from './types';

/**
 * Demo data so the prototype runs with no server. Names are fictional.
 * Batches deliberately have different costs (lot 1 vs lot 4) to show batch-wise profit.
 */

export const DEMO_LOCATIONS: Location[] = [
  { id: MAIN_LOCATION, name: 'Main Bazaar Store', kind: 'store' },
  { id: 'loc-station', name: 'Station Road Store', kind: 'store' },
  { id: 'loc-godown', name: 'Godown', kind: 'godown' },
];

/** Fictional people, so every module has someone to work with on the first day. */
export const DEMO_PARTIES: Party[] = [
  { id: 'c-sunita', kind: 'customer', name: 'Sunita Verma', mobile: '9811100001', creditLimit: 500_000, creditDays: 30, sizes: { Sunita: '5', Riya: '4' }, marketingConsent: true, consentAt: '2026-11-01T10:00:00.000Z' },
  { id: 'c-amit', kind: 'customer', name: 'Amit Joshi', mobile: '9811100002', sizes: { Amit: '9' } },
  { id: 'r-royal', kind: 'retailer', name: 'Royal Shoe House', mobile: '9811100003', gstin: '27AAACR1234A1Z5', stateCode: '27', creditLimit: 20_000_000, creditDays: 45, priceList: 'A', brokerId: 'b-dalal' },
  { id: 'r-surat', kind: 'retailer', name: 'Surat Footwear Mart', mobile: '9811100004', gstin: '24AAACS1234B1Z3', stateCode: '24', creditLimit: 10_000_000, creditDays: 30, priceList: 'B' },
  { id: 'b-dalal', kind: 'broker', name: 'Mahesh Dalal', mobile: '9811100005' },
  { id: 't-city', kind: 'transporter', name: 'City Roadways', mobile: '9811100006' },
];

export const DEMO_SETTINGS: Settings = {
  businessName: 'Demo Footwear',
  storeName: 'Main Bazaar Store',
  address: 'Shop 12, Main Bazaar',
  phone: '9800000000',
  gstin: '27ABCDE1234F1Z5',
  seriesPrefix: 'S1C1',
  codeWord: 'BLACKHORSE',
  priceMode: 'inclusive',
  composition: false,
  upiVpa: 'demofootwear@upi',
  locationId: MAIN_LOCATION,
  stateCode: '27',
  taxClasses: {
    footwear: FOOTWEAR_SLAB_2025,
    accessory_18: { kind: 'fixed', rate: 18 },
  },
};

export const DEMO_STAFF: Staff[] = [
  { id: 'st-owner', name: 'Rakesh', role: 'owner', pin: '1111', maxDiscountPercent: 15, color: '#4f46e5' },
  { id: 'st-manager', name: 'Imran', role: 'manager', pin: '2222', maxDiscountPercent: 15, color: '#0891b2' },
  { id: 'st-priya', name: 'Priya', role: 'salesperson', pin: '3333', maxDiscountPercent: 10, color: '#db2777' },
  { id: 'st-arjun', name: 'Arjun', role: 'salesperson', pin: '4444', maxDiscountPercent: 8, color: '#ea580c' },
];

interface DesignSeed {
  design: Omit<Design, 'id'>;
  sizes: string[];
  colour: string;
  list: number;
  mrp: number;
  lots: { lotNo: number; receivedAt: string; cost: number; floor: number; qty: number; vendor: string }[];
}

const SEEDS: DesignSeed[] = [
  {
    design: {
      designNo: 'WM-101',
      name: 'Velvet wedding mojdi',
      category: 'mojdi',
      occasion: 'wedding',
      style: 'mojdi',
      colourHex: '#7f1d1d',
      accentHex: '#f59e0b',
      taxClass: 'footwear',
      hsn: '6405',
      searchTerms: 'mojari mojri jutti shaadi dulha groom maroon mehroon velvet',
    },
    sizes: ['6', '7', '8', '9', '10'],
    colour: 'Maroon',
    list: 3200,
    mrp: 3200,
    lots: [
      { lotNo: 1, receivedAt: '2026-10-05T11:00:00+05:30', cost: 1800, floor: 2600, qty: 2, vendor: 'Karigar Salim (Jaipur)' },
      { lotNo: 4, receivedAt: '2026-12-10T12:30:00+05:30', cost: 1950, floor: 2750, qty: 2, vendor: 'Karigar Salim (Jaipur)' },
    ],
  },
  {
    design: {
      designNo: 'WM-102',
      name: 'Zari groom mojdi',
      category: 'mojdi',
      occasion: 'wedding',
      style: 'mojdi',
      colourHex: '#b45309',
      accentHex: '#fde68a',
      taxClass: 'footwear',
      hsn: '6405',
      searchTerms: 'mojari jutti sherwani dulha golden sunehri zari',
    },
    sizes: ['7', '8', '9', '10'],
    colour: 'Golden',
    list: 4500,
    mrp: 4500,
    lots: [{ lotNo: 2, receivedAt: '2026-11-02T10:00:00+05:30', cost: 2600, floor: 3600, qty: 2, vendor: 'Rajasthan Crafts' }],
  },
  {
    design: {
      designNo: 'RM-201',
      name: 'Regular leather mojdi',
      category: 'mojdi',
      occasion: 'daily',
      style: 'mojdi',
      colourHex: '#92400e',
      accentHex: '#d6d3d1',
      taxClass: 'footwear',
      hsn: '6403',
      searchTerms: 'mojari jutti daily leather tan bhura',
    },
    sizes: ['6', '7', '8', '9', '10', '11'],
    colour: 'Tan',
    list: 899,
    mrp: 999,
    lots: [
      { lotNo: 3, receivedAt: '2026-09-20T10:00:00+05:30', cost: 420, floor: 650, qty: 3, vendor: 'Karigar Mohan (Agra)' },
      { lotNo: 5, receivedAt: '2026-12-15T16:00:00+05:30', cost: 460, floor: 690, qty: 3, vendor: 'Karigar Mohan (Agra)' },
    ],
  },
  {
    design: {
      designNo: 'JT-301',
      name: 'Punjabi juti, mirror work',
      category: 'juti',
      occasion: 'festive',
      style: 'juti',
      colourHex: '#be185d',
      accentHex: '#e0f2fe',
      taxClass: 'footwear',
      hsn: '6405',
      searchTerms: 'jutti jooti punjabi ladies women pink gulabi mirror',
    },
    sizes: ['4', '5', '6', '7', '8'],
    colour: 'Pink',
    list: 1299,
    mrp: 1299,
    lots: [{ lotNo: 2, receivedAt: '2026-11-02T10:00:00+05:30', cost: 600, floor: 950, qty: 3, vendor: 'Rajasthan Crafts' }],
  },
  {
    design: {
      designNo: 'KP-401',
      name: 'Kolhapuri chappal',
      category: 'kolhapuri',
      occasion: 'daily',
      style: 'kolhapuri',
      colourHex: '#78350f',
      accentHex: '#fbbf24',
      taxClass: 'footwear',
      hsn: '6403',
      searchTerms: 'kolapuri chappal leather brown bhura',
    },
    sizes: ['6', '7', '8', '9', '10'],
    colour: 'Brown',
    list: 1099,
    mrp: 1199,
    lots: [{ lotNo: 6, receivedAt: '2026-09-20T10:00:00+05:30', cost: 520, floor: 800, qty: 3, vendor: 'Kolhapur Leather Co-op' }],
  },
  {
    design: {
      designNo: 'SD-501',
      name: 'Daily wear sandal',
      category: 'sandal',
      occasion: 'daily',
      style: 'sandal',
      colourHex: '#1f2937',
      accentHex: '#9ca3af',
      taxClass: 'footwear',
      hsn: '6402',
      searchTerms: 'sandle black kaala kala office',
    },
    sizes: ['6', '7', '8', '9', '10'],
    colour: 'Black',
    list: 649,
    mrp: 699,
    lots: [{ lotNo: 7, receivedAt: '2026-12-15T16:00:00+05:30', cost: 300, floor: 480, qty: 4, vendor: 'City Distributors' }],
  },
  {
    design: {
      designNo: 'KD-601',
      name: 'Kids embroidered juti',
      category: 'kids',
      occasion: 'festive',
      style: 'kids',
      colourHex: '#dc2626',
      accentHex: '#fde047',
      taxClass: 'footwear',
      hsn: '6405',
      searchTerms: 'bacche bachon children jutti red laal',
    },
    sizes: ['10C', '11C', '12C', '13C', '1'],
    colour: 'Red',
    list: 599,
    mrp: 599,
    lots: [{ lotNo: 8, receivedAt: '2026-12-10T12:30:00+05:30', cost: 250, floor: 420, qty: 3, vendor: 'Rajasthan Crafts' }],
  },
  {
    design: {
      designNo: 'AC-901',
      name: 'Polish and brush kit',
      category: 'accessory',
      occasion: 'daily',
      style: 'accessory',
      colourHex: '#334155',
      accentHex: '#f8fafc',
      taxClass: 'accessory_18',
      hsn: '3405',
      searchTerms: 'polish brush care kit',
    },
    sizes: ['Free'],
    colour: '',
    list: 249,
    mrp: 249,
    lots: [{ lotNo: 9, receivedAt: '2026-10-05T11:00:00+05:30', cost: 110, floor: 180, qty: 10, vendor: 'City Distributors' }],
  },
];

export interface DemoData {
  designs: Design[];
  variants: Variant[];
  batches: Batch[];
  movements: StockMovement[];
  parties: Party[];
  purchases: Purchase[];
}

export function buildDemoData(): DemoData {
  const designs: Design[] = [];
  const variants: Variant[] = [];
  const batches: Batch[] = [];
  const movements: StockMovement[] = [];
  let variantNo = 1000;

  for (const seed of SEEDS) {
    const designId = `d-${seed.design.designNo}`;
    designs.push({ id: designId, ...seed.design });
    for (const size of seed.sizes) {
      variantNo += 1;
      const variantId = `v-${seed.design.designNo}-${size}`;
      variants.push({
        id: variantId,
        designId,
        variantNo,
        size,
        colour: seed.colour,
        listPrice: rupees(seed.list),
        mrp: rupees(seed.mrp),
      });
      for (const lot of seed.lots) {
        const batchId = `b-${seed.design.designNo}-${size}-L${lot.lotNo}`;
        batches.push({
          id: batchId,
          variantId,
          lotNo: lot.lotNo,
          receivedAt: lot.receivedAt,
          landedCost: rupees(lot.cost),
          mrp: rupees(seed.mrp),
          floorPrice: rupees(lot.floor),
          qtyReceived: lot.qty,
          vendor: lot.vendor,
        });
        movements.push({ id: `m-${batchId}`, batchId, qty: lot.qty, reason: 'purchase', at: lot.receivedAt });
      }
    }
  }
  const { parties, purchases } = purchasesFromBatches(batches);
  return { designs, variants, batches, movements, purchases, parties: [...parties, ...DEMO_PARTIES] };
}

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createClient } from '@supabase/supabase-js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const STORE_FILE = path.join(DATA_DIR, 'store.json');

const DEFAULT_SETTINGS = {
  isOpen: true,
  openTime: '09:00',
  closeTime: '23:30',
  customerNote: 'توصيل سريع لجميع الطلبات خلال 45 دقيقة داخل نطاق الخدمة',
  deliveryFee: 20,
  supportPhone: '0 12 74211223',
  transferNumber: '01274211223',
  heroImageUrl: 'https://res.cloudinary.com/h74mxqsb/image/upload/v1796492198/watermarked_img_6019300696367636017_ikwz1y.jpg',
  updatedAt: new Date().toISOString(),
};

let state = {
  settings: { ...DEFAULT_SETTINGS },
  orders: [],
  analyticsBaselineAt: null,
  chefPinHash: null,
  nextOrderSeq: 1001,
};

let supabase = null;
let supabaseActive = false;
let writeQueue = Promise.resolve();

function initSupabaseClient() {
  const url = process.env.SUPABASE_URL?.trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY)?.trim();
  if (!url || !key) {
    return null;
  }
  try {
    return createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  } catch (err) {
    console.warn('Supabase client init error:', err.message);
    return null;
  }
}

function ensureLocalDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadLocalStore() {
  ensureLocalDir();
  if (!fs.existsSync(STORE_FILE)) {
    saveLocalStoreSync();
    return;
  }
  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      state = {
        settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
        orders: Array.isArray(parsed.orders) ? parsed.orders : [],
        analyticsBaselineAt: parsed.analyticsBaselineAt || null,
        chefPinHash: parsed.chefPinHash || null,
        nextOrderSeq: Number.isFinite(parsed.nextOrderSeq) ? parsed.nextOrderSeq : computeNextOrderSeq(parsed.orders || []),
      };
    }
  } catch (err) {
    console.warn('Failed to parse local store.json, starting fresh:', err.message);
  }
}

function saveLocalStoreSync() {
  ensureLocalDir();
  const tmpFile = `${STORE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmpFile, STORE_FILE);
}

function computeNextOrderSeq(orders) {
  let maxNum = 1000;
  for (const o of orders) {
    const m = String(o.orderCode || '').match(/(\d+)$/);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return maxNum + 1;
}

async function syncFromSupabase() {
  if (!supabase) return;
  try {
    const [settingsRes, ordersRes] = await Promise.all([
      supabase.from('bebo_store_state').select('key, data').in('key', ['settings', 'meta']),
      supabase.from('bebo_orders').select('id, data'),
    ]);

    if (settingsRes.error || ordersRes.error) {
      const errMsg = settingsRes.error?.message || ordersRes.error?.message;
      console.warn('Supabase startup sync warning (falling back to local store):', errMsg);
      return;
    }

    supabaseActive = true;

    for (const row of settingsRes.data || []) {
      if (row.key === 'settings' && row.data) {
        state.settings = { ...DEFAULT_SETTINGS, ...row.data };
      }
      if (row.key === 'meta' && row.data) {
        state.analyticsBaselineAt = row.data.analyticsBaselineAt ?? state.analyticsBaselineAt;
        state.chefPinHash = row.data.chefPinHash ?? state.chefPinHash;
        if (Number.isFinite(row.data.nextOrderSeq)) {
          state.nextOrderSeq = Math.max(state.nextOrderSeq, row.data.nextOrderSeq);
        }
      }
    }

    if (Array.isArray(ordersRes.data) && ordersRes.data.length > 0) {
      const remoteOrders = ordersRes.data.map((r) => r.data).filter(Boolean);
      const mergedMap = new Map();
      for (const localOrder of state.orders) {
        mergedMap.set(localOrder.id, localOrder);
      }
      for (const remoteOrder of remoteOrders) {
        const existing = mergedMap.get(remoteOrder.id);
        if (!existing || new Date(remoteOrder.updatedAt || 0) >= new Date(existing.updatedAt || 0)) {
          mergedMap.set(remoteOrder.id, remoteOrder);
        }
      }
      state.orders = Array.from(mergedMap.values()).sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      state.nextOrderSeq = Math.max(state.nextOrderSeq, computeNextOrderSeq(state.orders));
    }

    saveLocalStoreSync();
  } catch (err) {
    console.warn('Supabase sync failed, using local persistence:', err.message);
  }
}

async function persistSettingsToSupabase() {
  if (!supabase || !supabaseActive) return;
  try {
    await supabase.from('bebo_store_state').upsert([
      { key: 'settings', data: state.settings, updated_at: new Date().toISOString() },
      {
        key: 'meta',
        data: {
          analyticsBaselineAt: state.analyticsBaselineAt,
          chefPinHash: state.chefPinHash,
          nextOrderSeq: state.nextOrderSeq,
        },
        updated_at: new Date().toISOString(),
      },
    ]);
  } catch (err) {
    console.warn('Supabase settings sync error:', err.message);
  }
}

async function persistOrderToSupabase(order) {
  if (!supabase || !supabaseActive) return;
  try {
    await Promise.all([
      supabase.from('bebo_orders').upsert({
        id: order.id,
        data: order,
        updated_at: order.updatedAt || new Date().toISOString(),
      }),
      supabase.from('bebo_store_state').upsert({
        key: 'meta',
        data: {
          analyticsBaselineAt: state.analyticsBaselineAt,
          chefPinHash: state.chefPinHash,
          nextOrderSeq: state.nextOrderSeq,
        },
        updated_at: new Date().toISOString(),
      }),
    ]);
  } catch (err) {
    console.warn('Supabase order sync error:', err.message);
  }
}

async function persistManyOrdersToSupabase(orders) {
  if (!supabase || !supabaseActive || orders.length === 0) return;
  try {
    const rows = orders.map((o) => ({
      id: o.id,
      data: o,
      updated_at: o.updatedAt || new Date().toISOString(),
    }));
    await supabase.from('bebo_orders').upsert(rows);
  } catch (err) {
    console.warn('Supabase bulk order sync error:', err.message);
  }
}

function enqueueMutation(fn) {
  const next = writeQueue.then(fn, fn);
  writeQueue = next.catch(() => {});
  return next;
}

export async function initStore() {
  loadLocalStore();
  supabase = initSupabaseClient();
  if (supabase) {
    await syncFromSupabase();
  }
}

export function isSupabaseConnected() {
  return Boolean(supabase && supabaseActive);
}

export function getSettings() {
  return { ...state.settings };
}

export function getChefPinHash() {
  return state.chefPinHash;
}

export function getAnalyticsBaseline() {
  return state.analyticsBaselineAt;
}

export function getOrders({ includeDeleted = false } = {}) {
  if (includeDeleted) return [...state.orders];
  return state.orders.filter((o) => !o.isDeletedFromArchive);
}

export function getOrderById(id) {
  return state.orders.find((o) => o.id === id) || null;
}

export function saveChefPinHash(pinHashObj) {
  return enqueueMutation(async () => {
    state.chefPinHash = pinHashObj;
    saveLocalStoreSync();
    await persistSettingsToSupabase();
    return state.chefPinHash;
  });
}

export function updateSettings(patch) {
  return enqueueMutation(async () => {
    state.settings = {
      ...state.settings,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    saveLocalStoreSync();
    await persistSettingsToSupabase();
    return { ...state.settings };
  });
}

export function resetAnalyticsBaseline() {
  return enqueueMutation(async () => {
    state.analyticsBaselineAt = new Date().toISOString();
    saveLocalStoreSync();
    await persistSettingsToSupabase();
    return state.analyticsBaselineAt;
  });
}

export function createOrder(orderInput) {
  return enqueueMutation(async () => {
    const seq = state.nextOrderSeq;
    state.nextOrderSeq += 1;
    const now = new Date().toISOString();
    const order = {
      id: `ord_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      orderCode: `ORD-${seq}`,
      ...orderInput,
      status: 'pending',
      rejectionReason: '',
      isPaid: false,
      isArchived: false,
      isDeletedFromArchive: false,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };
    state.orders.unshift(order);
    saveLocalStoreSync();
    await persistOrderToSupabase(order);
    return order;
  });
}

export function updateOrder(id, updater) {
  return enqueueMutation(async () => {
    const idx = state.orders.findIndex((o) => o.id === id);
    if (idx === -1) return null;
    const current = state.orders[idx];
    const updated = {
      ...current,
      ...(typeof updater === 'function' ? updater(current) : updater),
      updatedAt: new Date().toISOString(),
    };
    state.orders[idx] = updated;
    saveLocalStoreSync();
    await persistOrderToSupabase(updated);
    return updated;
  });
}

export function bulkMarkDeletedFromArchive(predicate) {
  return enqueueMutation(async () => {
    const now = new Date().toISOString();
    const changed = [];
    for (let i = 0; i < state.orders.length; i++) {
      const o = state.orders[i];
      if (!o.isDeletedFromArchive && predicate(o)) {
        const updated = {
          ...o,
          isDeletedFromArchive: true,
          updatedAt: now,
        };
        state.orders[i] = updated;
        changed.push(updated);
      }
    }
    if (changed.length > 0) {
      saveLocalStoreSync();
      await persistManyOrdersToSupabase(changed);
    }
    return changed.length;
  });
}

export function toPublicOrder(order) {
  return {
    id: order.id,
    orderCode: order.orderCode,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    deliveryAddress: order.deliveryAddress,
    deliveryNotes: order.deliveryNotes,
    paymentMethod: order.paymentMethod,
    senderWalletPhone: order.senderWalletPhone,
    hasReceipt: Boolean(order.receiptImage),
    items: (order.items || []).map((item) => ({
      productId: item.productId,
      slug: item.slug,
      name: item.name,
      category: item.category,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
      lineTotal: item.lineTotal,
      image: item.image,
    })),
    subtotal: order.subtotal,
    deliveryFee: order.deliveryFee,
    grandTotal: order.grandTotal,
    status: order.status,
    rejectionReason: order.rejectionReason,
    isPaid: order.isPaid,
    isArchived: order.isArchived,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    completedAt: order.completedAt,
  };
}

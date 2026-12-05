import 'dotenv/config';
import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getCatalog, toPublicProduct } from './lib/sheets.js';
import {
  initStore,
  isSupabaseConnected,
  getSettings,
  getChefPinHash,
  getAnalyticsBaseline,
  getOrders,
  getOrderById,
  saveChefPinHash,
  updateSettings,
  resetAnalyticsBaseline,
  createOrder,
  updateOrder,
  bulkMarkDeletedFromArchive,
  toPublicOrder,
} from './lib/store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_COOKIE_NAME = 'bebo_chef_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_RECEIPT_BYTES = 8 * 1024 * 1024;
const VALID_PAYMENT_METHODS = new Set([
  'vodafone_cash',
  'instapay',
  'orange_cash',
  'etisalat_cash',
  'cod',
]);

const STATIC_DIR = fs.existsSync(path.join(__dirname, 'dist', 'index.html')) && process.env.NODE_ENV === 'production'
  ? path.join(__dirname, 'dist')
  : path.join(__dirname, 'public');

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '15mb' }));

function parseCookies(req) {
  const header = req.headers.cookie;
  if (!header) return {};
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

function createSessionToken() {
  const payload = {
    role: 'chef',
    exp: Date.now() + SESSION_TTL_MS,
    nonce: crypto.randomBytes(12).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    return payload.role === 'chef' && typeof payload.exp === 'number' && payload.exp > Date.now();
  } catch {
    return false;
  }
}

function setSessionCookie(req, res, token) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  if (isHttps) {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
    );
  } else {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`
    );
  }
}

function clearSessionCookie(req, res) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  if (isHttps) {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`
    );
  } else {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
    );
  }
}

function hashPin(pin, saltHex = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(String(pin), saltHex, 64).toString('hex');
  return { salt: saltHex, hash: derived };
}

function verifyEnvPin(inputPin, envPin) {
  const digestA = crypto.createHash('sha256').update(String(inputPin)).digest();
  const digestB = crypto.createHash('sha256').update(String(envPin)).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function verifyStoredPin(inputPin, stored) {
  if (!stored || !stored.salt || !stored.hash) return false;
  const derived = crypto.scryptSync(String(inputPin), stored.salt, 64);
  const expected = Buffer.from(stored.hash, 'hex');
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

function isOriginSafeForMutation(req) {
  const customHeader = req.headers['x-requested-with'];
  if (customHeader === 'XMLHttpRequest') return true;
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function extractAuthToken(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (verifySessionToken(bearer)) {
      return { valid: true, viaCookie: false };
    }
  }
  const cookies = parseCookies(req);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken && verifySessionToken(cookieToken)) {
    return { valid: true, viaCookie: true };
  }
  return { valid: false, viaCookie: false };
}

function requireChefAuth(req, res, next) {
  const auth = extractAuthToken(req);
  if (!auth.valid) {
    return res.status(401).json({ error: 'غير مصرح. يرجى تسجيل الدخول أولاً.' });
  }
  if (auth.viaCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    if (!isOriginSafeForMutation(req)) {
      return res.status(403).json({ error: 'طلب غير مصرح به.' });
    }
  }
  next();
}

function sanitizeText(val, maxLen = 400) {
  return String(val ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, maxLen);
}

function validateReceiptDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') return false;
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return false;
  const estimatedBytes = Math.floor((match[2].length * 3) / 4);
  return estimatedBytes > 0 && estimatedBytes <= MAX_RECEIPT_BYTES;
}

// ==========================================
// PUBLIC API ROUTES
// ==========================================

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    supabase: isSupabaseConnected(),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/settings', (_req, res) => {
  res.json(getSettings());
});

app.get('/api/products', async (req, res) => {
  try {
    const fresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const catalog = await getCatalog({ fresh });
    res.json({
      categories: catalog.categories,
      products: catalog.products.map(toPublicProduct),
      fetchedAt: catalog.fetchedAt,
      empty: catalog.empty,
    });
  } catch (err) {
    console.error('Catalog error:', err);
    res.status(502).json({ error: 'تعذر تحديث قائمة المنتجات من Google Sheets حالياً.' });
  }
});

app.get('/api/orders', (_req, res) => {
  const orders = getOrders({ includeDeleted: false }).map(toPublicOrder);
  res.json({ orders });
});

app.post('/api/orders', async (req, res) => {
  try {
    const settings = getSettings();
    if (!settings.isOpen) {
      return res.status(403).json({
        error: `المتجر مغلق حالياً. مواعيد الفتح: ${settings.openTime}`,
      });
    }

    const body = req.body || {};
    const customerName = sanitizeText(body.customerName, 120);
    const customerPhone = sanitizeText(body.customerPhone, 30);
    const deliveryAddress = sanitizeText(body.deliveryAddress, 400);
    const deliveryNotes = sanitizeText(body.deliveryNotes, 400);
    const paymentMethod = String(body.paymentMethod || '').trim();
    const senderWalletPhone = sanitizeText(body.senderWalletPhone, 30);
    const receiptImage = body.receiptImage || '';

    if (!customerName || customerName.length < 2) {
      return res.status(400).json({ error: 'يرجى إدخال الاسم الكامل.' });
    }
    if (!customerPhone || customerPhone.replace(/\D/g, '').length < 8) {
      return res.status(400).json({ error: 'يرجى إدخال رقم هاتف صحيح.' });
    }
    if (!deliveryAddress || deliveryAddress.length < 5) {
      return res.status(400).json({ error: 'يرجى إدخال عنوان التوصيل بالتفصيل.' });
    }
    if (!VALID_PAYMENT_METHODS.has(paymentMethod)) {
      return res.status(400).json({ error: 'طريقة الدفع غير صالحة.' });
    }

    const isElectronic = paymentMethod !== 'cod';
    if (isElectronic) {
      if (!senderWalletPhone || senderWalletPhone.replace(/\D/g, '').length < 8) {
        return res.status(400).json({ error: 'يرجى إدخال رقم المحفظة أو الحساب المحول منه.' });
      }
      if (!validateReceiptDataUrl(receiptImage)) {
        return res.status(400).json({ error: 'يرجى إرفاق صورة إيصال التحويل (الحد الأقصى 8 ميجابايت).' });
      }
    }

    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0) {
      return res.status(400).json({ error: 'سلة المشتريات فارغة.' });
    }

    const catalog = await getCatalog({ fresh: false });
    const productMap = new Map(catalog.products.map((p) => [p.id, p]));
    const slugMap = new Map(catalog.products.map((p) => [p.slug, p]));

    const resolvedItems = [];
    let subtotal = 0;

    for (const rawItem of rawItems) {
      const qty = Math.floor(Number(rawItem?.quantity));
      if (!Number.isFinite(qty) || qty < 1 || qty > 999) {
        return res.status(400).json({ error: 'الكمية المطلوبة غير صالحة.' });
      }
      const product = productMap.get(String(rawItem?.productId || '')) || slugMap.get(String(rawItem?.slug || ''));
      if (!product) {
        return res.status(400).json({ error: 'أحد المنتجات في السلة لم يعد متاحاً. يرجى تحديث الكتالوج.' });
      }
      const lineTotal = Number((product.price * qty).toFixed(2));
      subtotal = Number((subtotal + lineTotal).toFixed(2));
      resolvedItems.push({
        productId: product.id,
        slug: product.slug,
        name: product.name,
        category: product.category,
        unitPrice: product.price,
        unitProfitSnapshot: product.profit,
        quantity: qty,
        lineTotal,
        image: product.primaryImage || product.categoryLogo || '',
      });
    }

    const deliveryFee = Number(settings.deliveryFee) >= 0 ? Number(settings.deliveryFee) : 0;
    const grandTotal = Number((subtotal + deliveryFee).toFixed(2));

    const order = await createOrder({
      customerName,
      customerPhone,
      deliveryAddress,
      deliveryNotes,
      paymentMethod,
      senderWalletPhone: isElectronic ? senderWalletPhone : '',
      receiptImage: isElectronic ? receiptImage : '',
      items: resolvedItems,
      subtotal,
      deliveryFee,
      grandTotal,
    });

    res.status(201).json({ order: toPublicOrder(order) });
  } catch (err) {
    console.error('Create order error:', err);
    res.status(500).json({ error: 'حدث خطأ أثناء إرسال الطلب. يرجى المحاولة مرة أخرى.' });
  }
});

// ==========================================
// CHEF / ADMIN AUTH & PROTECTED ROUTES
// ==========================================

app.get('/api/chef/status', (req, res) => {
  const envPin = process.env.CHEF_PIN?.trim();
  const storedHash = getChefPinHash();
  const auth = extractAuthToken(req);
  res.json({
    authenticated: auth.valid,
    usesEnvPin: Boolean(envPin),
    needsSetup: !envPin && !storedHash,
  });
});

app.post('/api/chef/setup', async (req, res) => {
  const envPin = process.env.CHEF_PIN?.trim();
  if (envPin || getChefPinHash()) {
    return res.status(403).json({ error: 'تم إعداد رمز الدخول مسبقاً.' });
  }
  const pin = String(req.body?.pin || '').trim();
  if (pin.length < 4 || pin.length > 64) {
    return res.status(400).json({ error: 'يجب أن يتكون رمز الدخول من 4 أحرف أو أرقام على الأقل.' });
  }
  const hashed = hashPin(pin);
  await saveChefPinHash(hashed);
  const token = createSessionToken();
  setSessionCookie(req, res, token);
  res.json({ ok: true, token });
});

app.post('/api/chef/auth', (req, res) => {
  const pin = String(req.body?.pin || '').trim();
  if (!pin) {
    return res.status(400).json({ error: 'يرجى إدخال رمز الدخول.' });
  }

  const envPin = process.env.CHEF_PIN?.trim();
  const storedHash = getChefPinHash();

  let valid = false;
  if (envPin) {
    valid = verifyEnvPin(pin, envPin);
  } else if (storedHash) {
    valid = verifyStoredPin(pin, storedHash);
  } else {
    return res.status(409).json({ error: 'لم يتم تعيين رمز دخول بعد. يرجى إعداده أولاً.', needsSetup: true });
  }

  if (!valid) {
    return res.status(401).json({ error: 'رمز الدخول غير صحيح.' });
  }

  const token = createSessionToken();
  setSessionCookie(req, res, token);
  res.json({ ok: true, token });
});

app.post('/api/chef/logout', (req, res) => {
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get('/api/chef/orders', requireChefAuth, (_req, res) => {
  const orders = getOrders({ includeDeleted: false });
  res.json({ orders });
});

app.patch('/api/chef/orders/:id', requireChefAuth, async (req, res) => {
  const { id } = req.params;
  const existing = getOrderById(id);
  if (!existing || existing.isDeletedFromArchive) {
    return res.status(404).json({ error: 'الطلب غير موجود.' });
  }

  const action = String(req.body?.action || '').trim();
  let patch = {};

  if (action === 'start_preparing') {
    patch = { status: 'in_progress', rejectionReason: '' };
  } else if (action === 'finish') {
    patch = {
      status: 'finished',
      isPaid: true,
      completedAt: existing.completedAt || new Date().toISOString(),
    };
  } else if (action === 'reject') {
    const reason = sanitizeText(req.body?.rejectionReason, 400);
    if (!reason) {
      return res.status(400).json({ error: 'يرجى كتابة سبب رفض الطلب.' });
    }
    patch = {
      status: 'rejected',
      rejectionReason: reason,
    };
  } else if (action === 'archive') {
    if (existing.status !== 'finished' && existing.status !== 'rejected') {
      return res.status(400).json({ error: 'يمكن أرشفة الطلبات المكتملة أو المرفوضة فقط.' });
    }
    patch = { isArchived: true };
  } else if (action === 'unarchive') {
    patch = { isArchived: false };
  } else {
    return res.status(400).json({ error: 'إجراء غير صالح.' });
  }

  const updated = await updateOrder(id, patch);
  res.json({ order: updated });
});

app.delete('/api/chef/orders/:id', requireChefAuth, async (req, res) => {
  const { id } = req.params;
  const existing = getOrderById(id);
  if (!existing || existing.isDeletedFromArchive) {
    return res.status(404).json({ error: 'الطلب غير موجود.' });
  }
  await updateOrder(id, { isDeletedFromArchive: true });
  res.json({ ok: true });
});

app.post('/api/chef/orders/bulk-delete', requireChefAuth, async (req, res) => {
  const clearAllArchive = Boolean(req.body?.clearAllArchive);
  const ids = Array.isArray(req.body?.ids) ? new Set(req.body.ids.map(String)) : new Set();

  if (!clearAllArchive && ids.size === 0) {
    return res.status(400).json({ error: 'يرجى تحديد طلب واحد على الأقل للحذف.' });
  }

  const deletedCount = await bulkMarkDeletedFromArchive((o) => {
    if (!o.isArchived) return false;
    return clearAllArchive ? true : ids.has(o.id);
  });

  res.json({ ok: true, deletedCount });
});

app.get('/api/chef/analytics', requireChefAuth, (req, res) => {
  const period = String(req.query.period || 'today');
  const now = new Date();
  let startMs = 0;

  if (period === 'today') {
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    startMs = startOfDay.getTime();
  } else if (period === '7d') {
    startMs = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  } else if (period === '30d') {
    startMs = now.getTime() - 30 * 24 * 60 * 60 * 1000;
  }

  const baselineIso = getAnalyticsBaseline();
  const baselineMs = baselineIso ? new Date(baselineIso).getTime() : 0;
  const effectiveStartMs = Math.max(startMs, baselineMs);

  const finishedOrders = getOrders({ includeDeleted: false }).filter((order) => {
    if (order.status !== 'finished') return false;
    const completedTime = new Date(order.completedAt || order.updatedAt || order.createdAt).getTime();
    return completedTime >= effectiveStartMs;
  });

  let totalRevenue = 0;
  let totalNetProfit = 0;
  let totalItemsSold = 0;
  const soldProductsLog = [];

  for (const order of finishedOrders) {
    totalRevenue = Number((totalRevenue + (Number(order.grandTotal) || 0)).toFixed(2));
    const saleTime = order.completedAt || order.updatedAt || order.createdAt;
    for (const item of order.items || []) {
      const qty = Number(item.quantity) || 0;
      const unitProfit = Number(item.unitProfitSnapshot) || 0;
      const lineProfit = Number((unitProfit * qty).toFixed(2));
      totalNetProfit = Number((totalNetProfit + lineProfit).toFixed(2));
      totalItemsSold += qty;
      soldProductsLog.push({
        orderId: order.id,
        orderCode: order.orderCode,
        productName: item.name,
        category: item.category,
        quantity: qty,
        unitPrice: Number(item.unitPrice) || 0,
        lineTotal: Number(item.lineTotal) || 0,
        unitProfit,
        totalProfit: lineProfit,
        saleTime,
      });
    }
  }

  const profitMarginPct = totalRevenue > 0 ? Number(((totalNetProfit / totalRevenue) * 100).toFixed(1)) : 0;

  res.json({
    period,
    baselineAt: baselineIso,
    kpis: {
      totalRevenue,
      totalNetProfit,
      profitMarginPct,
      completedOrdersCount: finishedOrders.length,
      totalItemsSold,
    },
    completedOrders: finishedOrders,
    soldProductsLog,
  });
});

app.post('/api/chef/sales-profits/reset', requireChefAuth, async (_req, res) => {
  const baselineAt = await resetAnalyticsBaseline();
  res.json({ ok: true, baselineAt });
});

app.put('/api/chef/settings', requireChefAuth, async (req, res) => {
  const body = req.body || {};
  const patch = {};

  if (typeof body.isOpen === 'boolean') patch.isOpen = body.isOpen;
  if (body.openTime !== undefined) patch.openTime = sanitizeText(body.openTime, 20) || '09:00';
  if (body.closeTime !== undefined) patch.closeTime = sanitizeText(body.closeTime, 20) || '23:30';
  if (body.customerNote !== undefined) patch.customerNote = sanitizeText(body.customerNote, 500);
  if (body.supportPhone !== undefined) patch.supportPhone = sanitizeText(body.supportPhone, 40) || '0 12 74211223';
  if (body.transferNumber !== undefined) patch.transferNumber = sanitizeText(body.transferNumber, 40) || '01274211223';

  if (body.heroImageUrl !== undefined) {
    const rawHero = String(body.heroImageUrl || '').trim();
    if (!rawHero) {
      patch.heroImageUrl = '';
    } else {
      try {
        const parsed = new URL(rawHero);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          patch.heroImageUrl = parsed.toString();
        }
      } catch {
        return res.status(400).json({ error: 'رابط صورة الغلاف غير صالح.' });
      }
    }
  }

  if (body.deliveryFee !== undefined) {
    const fee = Number(body.deliveryFee);
    if (!Number.isFinite(fee) || fee < 0 || fee > 100000) {
      return res.status(400).json({ error: 'رسوم التوصيل غير صالحة.' });
    }
    patch.deliveryFee = Number(fee.toFixed(2));
  }

  const updated = await updateSettings(patch);
  res.json({ settings: updated });
});

app.get('/api/chef/catalog', requireChefAuth, async (req, res) => {
  try {
    const fresh = req.query.fresh === '1' || req.query.fresh === 'true';
    const catalog = await getCatalog({ fresh });
    res.json({
      categories: catalog.categories,
      products: catalog.products.map(toPublicProduct),
      fetchedAt: catalog.fetchedAt,
      empty: catalog.empty,
    });
  } catch (err) {
    console.error('Chef catalog error:', err);
    res.status(502).json({ error: 'تعذر تحديث الكتالوج من Google Sheets.' });
  }
});

// ==========================================
// STATIC FILES & ROUTE HANDLERS
// ==========================================

app.use(express.static(STATIC_DIR, { extensions: ['html'] }));

app.get('/chef', (_req, res) => {
  res.sendFile(path.join(STATIC_DIR, 'chef.html'));
});

app.get('/', (_req, res) => {
  res.sendFile(path.join(STATIC_DIR, 'index.html'));
});

// Shareable product URL route (e.g. /Z-020 or /prod-1)
app.get('/:slug', (req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.includes('.')) {
    return next();
  }
  res.sendFile(path.join(STATIC_DIR, 'index.html'));
});

await initStore();

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Bebo Market server running at http://0.0.0.0:${PORT}`);
});

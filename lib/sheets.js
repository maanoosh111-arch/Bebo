const DEFAULT_SHEET_ID = '1ZV_IeckfdCU40fMGGOWRcualmEiuKerSotzbdqI2Pcs';
const CACHE_TTL_MS = 15 * 1000;

let catalogCache = {
  fetchedAt: 0,
  categories: [],
  products: [],
  empty: true,
};

/**
 * RFC-4180 compliant CSV parser supporting quoted fields, escaped quotes (""),
 * embedded newlines, and CRLF/LF line endings.
 */
export function parseRfc4180Csv(csvText) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let i = 0;

  while (i < csvText.length) {
    const ch = csvText[i];

    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }

    if (ch === ',') {
      row.push(field);
      field = '';
      i += 1;
      continue;
    }

    if (ch === '\r') {
      if (csvText[i + 1] === '\n') {
        i += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 1;
      continue;
    }

    if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 1;
      continue;
    }

    field += ch;
    i += 1;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

/**
 * Extracts valid http(s) URLs from a cell while strictly ignoring spreadsheet formulas
 * such as =IMAGE(...).
 */
export function extractImageUrls(rawValue) {
  if (!rawValue || typeof rawValue !== 'string') return [];
  const trimmed = rawValue.trim();
  if (!trimmed || trimmed.startsWith('=')) return [];
  if (/=image\s*\(/i.test(trimmed)) return [];

  const parts = trimmed
    .split(/[\s,;\n\r]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  const urls = [];
  for (const part of parts) {
    try {
      const parsed = new URL(part);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        urls.push(parsed.toString());
      }
    } catch {
      // Ignore non-URL tokens
    }
  }
  return urls;
}

function parseNumeric(val) {
  if (val === null || val === undefined) return null;
  const cleaned = String(val).replace(/[^\d.-]/g, '').trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function generateEnglishSlug(productName, fallbackId, usedSlugs) {
  const asciiOnly = String(productName || '')
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9\s_-]+/g, ' ')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '');

  const sanitizedFallback = String(fallbackId)
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'item';

  const base = asciiOnly.length > 0 ? asciiOnly : sanitizedFallback;
  let candidate = base;
  let counter = 2;
  while (usedSlugs.has(candidate.toLowerCase())) {
    candidate = `${base}-${counter}`;
    counter += 1;
  }
  usedSlugs.add(candidate.toLowerCase());
  return candidate;
}

async function discoverWorksheetTabs(sheetId) {
  const defaultTabs = [{ name: 'المنتجات', gid: '0' }];
  try {
    const res = await fetch(`https://docs.google.com/spreadsheets/d/${sheetId}/htmlview`, {
      headers: { 'User-Agent': 'BeboMarketCatalogSync/1.0' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return defaultTabs;
    const html = await res.text();
    const tabs = [];
    const seenGids = new Set();
    const regex = /items\.push\(\{name:\s*"([^"]+)",\s*pageUrl:[^,]+,\s*gid:\s*"([^"]+)"/g;
    let match;
    while ((match = regex.exec(html)) !== null) {
      const name = match[1]
        .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/\\"/g, '"')
        .trim();
      const gid = match[2].trim();
      if (name && gid && !seenGids.has(gid)) {
        seenGids.add(gid);
        tabs.push({ name, gid });
      }
    }
    return tabs.length > 0 ? tabs : defaultTabs;
  } catch (err) {
    console.warn('Worksheet tab discovery failed, using default tab:', err.message);
    return defaultTabs;
  }
}

async function fetchTabCsv(sheetId, gid) {
  const url = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&gid=${encodeURIComponent(gid)}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'BeboMarketCatalogSync/1.0' },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch worksheet gid=${gid} (HTTP ${res.status})`);
  }
  return await res.text();
}

function parseCategoryProductsFromRows(rows, categoryName, categoryGid, tabIndex, usedSlugs) {
  if (!rows || rows.length < 2) {
    return { categoryLogo: '', items: [] };
  }

  const headers = rows[0].map((h) => String(h || '').trim());
  const normalizedHeaders = headers.map((h) => h.toLowerCase());

  const nameIdx = normalizedHeaders.findIndex((h) => h === 'product name' || h === 'name' || h === 'المنتج');
  const priceIdx = normalizedHeaders.findIndex((h) => h === 'price' || h === 'السعر');
  const costIdx = normalizedHeaders.findIndex((h) => h === 'cost' || h === 'التكلفة');
  const profitIdx = normalizedHeaders.findIndex((h) => h === 'profit' || h === 'الربح');
  const descIdx = normalizedHeaders.findIndex((h) => h === 'description' || h === 'الوصف');
  const primaryImgIdx = normalizedHeaders.findIndex((h) => h === 'primary image' || h === 'image' || h === 'الصورة');
  const categoryLogoIdx = normalizedHeaders.findIndex((h) => h === 'category logo' || h === 'category image' || h === 'شعار القسم');
  const extraImagesIdx = normalizedHeaders.findIndex((h) => h === 'extra images' || h === 'images' || h === 'صور اضافية');

  // Identify trailing non-Prev columns after known core columns
  const knownSingleIndices = new Set(
    [nameIdx, priceIdx, costIdx, profitIdx, descIdx, primaryImgIdx, categoryLogoIdx, extraImagesIdx].filter((i) => i >= 0)
  );

  const trailingMediaIndices = [];
  for (let col = 0; col < normalizedHeaders.length; col++) {
    const h = normalizedHeaders[col];
    if (h === 'prev') continue; // Rule: Ignore the Prev column completely
    if (col === extraImagesIdx) {
      trailingMediaIndices.push(col);
      continue;
    }
    if (!knownSingleIndices.has(col) && col > 5 && h !== 'prev') {
      trailingMediaIndices.push(col);
    }
  }

  let categoryLogo = '';
  const items = [];

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every((cell) => !String(cell || '').trim())) continue;

    if (categoryLogoIdx >= 0 && !categoryLogo) {
      const logoUrls = extractImageUrls(row[categoryLogoIdx]);
      if (logoUrls.length > 0) {
        categoryLogo = logoUrls[0];
      }
    }

    const name = nameIdx >= 0 ? String(row[nameIdx] || '').trim() : '';
    if (!name) continue;

    const price = priceIdx >= 0 ? parseNumeric(row[priceIdx]) : null;
    if (price === null || price < 0) continue;

    const cost = costIdx >= 0 ? parseNumeric(row[costIdx]) : null;
    let profit = profitIdx >= 0 ? parseNumeric(row[profitIdx]) : null;
    if (profit === null && cost !== null) {
      profit = Math.max(0, Number((price - cost).toFixed(2)));
    }
    if (profit === null) {
      profit = 0;
    }

    const description = descIdx >= 0 ? String(row[descIdx] || '').trim() : '';
    const primaryImages = primaryImgIdx >= 0 ? extractImageUrls(row[primaryImgIdx]) : [];
    const extraImages = [];
    for (const colIdx of trailingMediaIndices) {
      extraImages.push(...extractImageUrls(row[colIdx]));
    }

    const allImages = Array.from(new Set([...primaryImages, ...extraImages]));
    const fallbackId = `p-${tabIndex + 1}-${r}`;
    const slug = generateEnglishSlug(name, fallbackId, usedSlugs);

    items.push({
      id: `${categoryGid}-${r}`,
      slug,
      name,
      category: categoryName,
      categoryGid,
      price: Number(price.toFixed(2)),
      cost: cost !== null ? Number(cost.toFixed(2)) : 0,
      profit: Number(profit.toFixed(2)),
      description,
      primaryImage: allImages[0] || '',
      images: allImages,
      categoryLogo: '',
    });
  }

  // Attach discovered categoryLogo to every item in this category
  if (categoryLogo) {
    for (const item of items) {
      item.categoryLogo = categoryLogo;
    }
  }

  return { categoryLogo, items };
}

export async function getCatalog({ fresh = false } = {}) {
  const now = Date.now();
  if (!fresh && catalogCache.fetchedAt > 0 && now - catalogCache.fetchedAt < CACHE_TTL_MS) {
    return catalogCache;
  }

  const sheetId = process.env.GOOGLE_SHEET_ID || DEFAULT_SHEET_ID;
  const tabs = await discoverWorksheetTabs(sheetId);
  const usedSlugs = new Set();
  const categories = [];
  const allProducts = [];

  const tabResults = await Promise.allSettled(
    tabs.map(async (tab, index) => {
      const csv = await fetchTabCsv(sheetId, tab.gid);
      const rows = parseRfc4180Csv(csv);
      return { tab, index, rows };
    })
  );

  for (const result of tabResults) {
    if (result.status !== 'fulfilled') {
      console.warn('Skipping tab sync error:', result.reason?.message || result.reason);
      continue;
    }
    const { tab, index, rows } = result.value;
    const { categoryLogo, items } = parseCategoryProductsFromRows(rows, tab.name, tab.gid, index, usedSlugs);
    if (items.length > 0 || categoryLogo) {
      categories.push({
        name: tab.name,
        gid: tab.gid,
        logo: categoryLogo,
        productCount: items.length,
      });
    }
    allProducts.push(...items);
  }

  // If fresh fetch failed completely on all tabs and we had a previous cache, keep previous cache only when not forced
  if (allProducts.length === 0 && categories.length === 0 && !fresh && catalogCache.products.length > 0) {
    return catalogCache;
  }

  catalogCache = {
    fetchedAt: Date.now(),
    categories,
    products: allProducts,
    empty: allProducts.length === 0,
  };

  return catalogCache;
}

export function toPublicProduct(product) {
  return {
    id: product.id,
    slug: product.slug,
    name: product.name,
    category: product.category,
    categoryGid: product.categoryGid,
    price: product.price,
    description: product.description,
    primaryImage: product.primaryImage,
    images: product.images,
    categoryLogo: product.categoryLogo,
  };
}

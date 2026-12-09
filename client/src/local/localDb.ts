import type {
  AppStats,
  ComparedProduct,
  MonthlyAnalyticsResponse,
  PriceChangeItem,
  Receipt,
  ReceiptItem,
  ReceiptSummary,
  Store,
} from '../types';
import {
  categorizeProduct,
  computeTokenSimilarity,
  normalizeProductName,
  standardizeProduct,
} from './productStandardizer';
import seedReceipts from './seedReceipts.json';

interface LocalState {
  nextStoreId: number;
  nextReceiptId: number;
  nextItemId: number;
  nextCanonicalId: number;
  stores: Store[];
  receipts: Array<{
    id: number;
    accessKey: string;
    uf: string;
    rawQrUrl: string;
    storeId: number;
    issuedAt: string;
    totalAmount: number;
    discountAmount: number;
    netAmount: number;
    itemsCount: number;
    paymentMethod: string;
    sourceType: 'sefaz' | 'demo';
    createdAt: string;
  }>;
  items: Array<ReceiptItem & { receiptId: number }>;
  canonicalProducts: Array<{
    id: number;
    canonicalKey: string;
    displayName: string;
    category: string;
    measure: string | null;
    tokens: string[];
  }>;
  aliases: Record<string, number>;
}

const DB_NAME = 'comparador_mercado_local';
const STORE_NAME = 'state_store';
const STATE_KEY = 'app_state_v1';
const SEED_FLAG_KEY = 'cm_seed_imported_v1';

const DEFAULT_STATE: LocalState = {
  nextStoreId: 1,
  nextReceiptId: 1,
  nextItemId: 1,
  nextCanonicalId: 1,
  stores: [],
  receipts: [],
  items: [],
  canonicalProducts: [],
  aliases: {},
};

let seedPromise: Promise<void> | null = null;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadRawState(): Promise<LocalState> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(STATE_KEY);
    req.onsuccess = () => resolve((req.result as LocalState) || structuredClone(DEFAULT_STATE));
    req.onerror = () => reject(req.error);
  });
}

async function saveState(state: LocalState): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(state, STATE_KEY);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function ensureSeeded(): Promise<void> {
  if (localStorage.getItem(SEED_FLAG_KEY)) return;
  if (!seedPromise) {
    seedPromise = (async () => {
      const state = await loadRawState();
      if (state.receipts.length === 0 && Array.isArray(seedReceipts) && seedReceipts.length > 0) {
        for (const r of seedReceipts as ParsedReceiptInput[]) {
          await saveParsedReceiptInternal(state, r);
        }
        await saveState(state);
      }
      localStorage.setItem(SEED_FLAG_KEY, '1');
    })();
  }
  await seedPromise;
}

async function loadState(): Promise<LocalState> {
  await ensureSeeded();
  return loadRawState();
}

function resolveCanonicalProductInState(state: LocalState, description: string): number {
  const std = standardizeProduct(description);

  const aliasTarget = state.aliases[std.canonicalKey];
  if (aliasTarget && state.canonicalProducts.some((c) => c.id === aliasTarget)) {
    return aliasTarget;
  }

  const exact = state.canonicalProducts.find((c) => c.canonicalKey === std.canonicalKey);
  if (exact) return exact.id;

  const targetMeasure = std.measure || '';
  let bestMatchId: number | null = null;
  let bestScore = 0;

  for (const cand of state.canonicalProducts) {
    if ((cand.measure || '') !== targetMeasure) continue;
    const score = computeTokenSimilarity(std.tokens, cand.tokens);
    if (score >= 0.8 && score > bestScore) {
      bestScore = score;
      bestMatchId = cand.id;
    }
  }

  if (bestMatchId !== null) return bestMatchId;

  const newId = state.nextCanonicalId++;
  state.canonicalProducts.push({
    id: newId,
    canonicalKey: std.canonicalKey,
    displayName: std.displayName,
    category: categorizeProduct(`${std.displayName} ${description}`),
    measure: std.measure,
    tokens: std.tokens,
  });
  return newId;
}

function buildFullReceipt(state: LocalState, receiptId: number): Receipt | null {
  const r = state.receipts.find((x) => x.id === receiptId);
  if (!r) return null;
  const store = state.stores.find((s) => s.id === r.storeId);
  if (!store) return null;

  const items = state.items
    .filter((it) => it.receiptId === receiptId)
    .sort((a, b) => a.itemIndex - b.itemIndex)
    .map((it) => {
      const cp = state.canonicalProducts.find((c) => c.id === it.canonicalProductId);

      // Previous purchase at same store
      let previousSameStore: ReceiptItem['previousSameStore'] = null;
      let cheapestOtherStore: ReceiptItem['cheapestOtherStore'] = null;

      if (it.canonicalProductId) {
        const sameStoreItems = state.items
          .filter((other) => {
            if (other.canonicalProductId !== it.canonicalProductId) return false;
            const otherReceipt = state.receipts.find((rx) => rx.id === other.receiptId);
            if (!otherReceipt || otherReceipt.storeId !== r.storeId || otherReceipt.id === r.id) return false;
            return (
              otherReceipt.issuedAt < r.issuedAt ||
              (otherReceipt.issuedAt === r.issuedAt && otherReceipt.id < r.id)
            );
          })
          .map((other) => ({
            item: other,
            receipt: state.receipts.find((rx) => rx.id === other.receiptId)!,
          }))
          .sort((a, b) => b.receipt.issuedAt.localeCompare(a.receipt.issuedAt) || b.receipt.id - a.receipt.id);

        if (sameStoreItems.length > 0 && sameStoreItems[0].item.unitPrice > 0) {
          const prevPrice = sameStoreItems[0].item.unitPrice;
          const diff = Number((it.unitPrice - prevPrice).toFixed(2));
          const diffPercent = Number(((diff / prevPrice) * 100).toFixed(1));
          previousSameStore = {
            unitPrice: prevPrice,
            issuedAt: sameStoreItems[0].receipt.issuedAt,
            diff,
            diffPercent,
          };
        }

        const otherStoreOffers = state.items
          .filter((other) => {
            if (other.canonicalProductId !== it.canonicalProductId) return false;
            const otherReceipt = state.receipts.find((rx) => rx.id === other.receiptId);
            return otherReceipt && otherReceipt.storeId !== r.storeId && other.unitPrice < it.unitPrice;
          })
          .map((other) => {
            const otherReceipt = state.receipts.find((rx) => rx.id === other.receiptId)!;
            const otherStore = state.stores.find((s) => s.id === otherReceipt.storeId)!;
            return {
              storeName: otherStore.tradeName || otherStore.name,
              unitPrice: other.unitPrice,
              issuedAt: otherReceipt.issuedAt,
              savings: Number((it.unitPrice - other.unitPrice).toFixed(2)),
            };
          })
          .sort((a, b) => a.unitPrice - b.unitPrice);

        if (otherStoreOffers.length > 0) {
          cheapestOtherStore = otherStoreOffers[0];
        }
      }

      return {
        ...it,
        canonicalName: cp?.displayName || it.description,
        previousSameStore,
        cheapestOtherStore,
      };
    });

  return {
    ...r,
    store,
    items,
  };
}

export interface ParsedReceiptInput {
  accessKey: string;
  uf: string;
  rawQrUrl: string;
  sourceType: 'sefaz' | 'demo';
  store: {
    cnpj: string;
    name: string;
    tradeName: string;
    address: string | null;
    city: string | null;
    state: string | null;
  };
  issuedAt: string;
  totalAmount: number;
  discountAmount: number;
  netAmount: number;
  itemsCount: number;
  paymentMethod: string;
  items: Array<{
    itemIndex: number;
    code: string | null;
    description: string;
    quantity: number;
    unit: string;
    unitPrice: number;
    totalPrice: number;
  }>;
}

export async function findReceiptByAccessKeyLocal(accessKey: string): Promise<Receipt | null> {
  const state = await loadState();
  const existing = state.receipts.find((r) => r.accessKey === accessKey);
  if (!existing) return null;
  return buildFullReceipt(state, existing.id);
}

async function saveParsedReceiptInternal(state: LocalState, parsed: ParsedReceiptInput): Promise<number> {
  const existing = state.receipts.find((r) => r.accessKey === parsed.accessKey);
  if (existing) return existing.id;

  let store = state.stores.find((s) => s.cnpj === parsed.store.cnpj);
  if (!store) {
    store = {
      id: state.nextStoreId++,
      cnpj: parsed.store.cnpj,
      name: parsed.store.name,
      tradeName: parsed.store.tradeName || parsed.store.name,
      address: parsed.store.address,
      city: parsed.store.city,
      state: parsed.store.state || parsed.uf,
    };
    state.stores.push(store);
  }

  const receiptId = state.nextReceiptId++;
  state.receipts.push({
    id: receiptId,
    accessKey: parsed.accessKey,
    uf: parsed.uf,
    rawQrUrl: parsed.rawQrUrl,
    storeId: store.id,
    issuedAt: parsed.issuedAt,
    totalAmount: parsed.totalAmount,
    discountAmount: parsed.discountAmount,
    netAmount: parsed.netAmount,
    itemsCount: parsed.itemsCount,
    paymentMethod: parsed.paymentMethod,
    sourceType: parsed.sourceType,
    createdAt: new Date().toISOString(),
  });

  for (const item of parsed.items) {
    const canonicalProductId = resolveCanonicalProductInState(state, item.description);
    state.items.push({
      id: state.nextItemId++,
      receiptId,
      itemIndex: item.itemIndex,
      code: item.code,
      description: item.description,
      normalizedName: normalizeProductName(item.description),
      canonicalProductId,
      quantity: item.quantity,
      unit: item.unit,
      unitPrice: item.unitPrice,
      totalPrice: item.totalPrice,
    });
  }

  return receiptId;
}

export async function saveParsedReceiptLocal(parsed: ParsedReceiptInput): Promise<Receipt> {
  const state = await loadState();
  const receiptId = await saveParsedReceiptInternal(state, parsed);
  await saveState(state);
  return buildFullReceipt(state, receiptId)!;
}

export async function listReceiptsLocal(): Promise<ReceiptSummary[]> {
  const state = await loadState();
  return [...state.receipts]
    .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt) || b.id - a.id)
    .map((r) => {
      const s = state.stores.find((st) => st.id === r.storeId)!;
      return {
        id: r.id,
        accessKey: r.accessKey,
        uf: r.uf,
        issuedAt: r.issuedAt,
        totalAmount: r.totalAmount,
        discountAmount: r.discountAmount,
        netAmount: r.netAmount,
        itemsCount: r.itemsCount,
        paymentMethod: r.paymentMethod,
        sourceType: r.sourceType,
        storeId: s.id,
        storeCnpj: s.cnpj,
        storeName: s.name,
        storeTradeName: s.tradeName,
        storeAddress: s.address,
      };
    });
}

export async function getReceiptByIdLocal(id: number): Promise<Receipt | null> {
  const state = await loadState();
  return buildFullReceipt(state, id);
}

export async function deleteReceiptLocal(id: number): Promise<void> {
  const state = await loadState();
  state.receipts = state.receipts.filter((r) => r.id !== id);
  state.items = state.items.filter((it) => it.receiptId !== id);

  const usedStoreIds = new Set(state.receipts.map((r) => r.storeId));
  state.stores = state.stores.filter((s) => usedStoreIds.has(s.id));

  const usedCanonicalIds = new Set(state.items.map((it) => it.canonicalProductId).filter(Boolean));
  state.canonicalProducts = state.canonicalProducts.filter((c) => usedCanonicalIds.has(c.id));

  for (const [aliasKey, targetId] of Object.entries(state.aliases)) {
    if (!usedCanonicalIds.has(targetId)) {
      delete state.aliases[aliasKey];
    }
  }

  await saveState(state);
}

export async function getStatsLocal(): Promise<AppStats> {
  const state = await loadState();
  return {
    totalReceipts: state.receipts.length,
    totalSpent: state.receipts.reduce((acc, r) => acc + r.netAmount, 0),
    totalItems: state.receipts.reduce((acc, r) => acc + r.itemsCount, 0),
    totalStores: state.stores.length,
  };
}

export async function comparePricesLocal(query: string): Promise<ComparedProduct[]> {
  const state = await loadState();
  const normalized = normalizeProductName(query);
  const stdQuery = query.trim() ? standardizeProduct(query).tokens.join(' ') : '';

  const matchingItems = state.items.filter((it) => {
    if (!normalized) return true;
    const cp = state.canonicalProducts.find((c) => c.id === it.canonicalProductId);
    const cpName = cp ? normalizeProductName(cp.displayName) : '';
    return (
      it.normalizedName.includes(normalized) ||
      cpName.includes(normalized) ||
      (stdQuery && cpName.includes(stdQuery))
    );
  });

  // Sort newest first so latest price per store wins
  const sortedItems = [...matchingItems].sort((a, b) => {
    const ra = state.receipts.find((r) => r.id === a.receiptId)!;
    const rb = state.receipts.find((r) => r.id === b.receiptId)!;
    return rb.issuedAt.localeCompare(ra.issuedAt) || rb.id - ra.id;
  });

  const groups = new Map<
    number | string,
    {
      canonicalProductId: number | null;
      displayName: string;
      category: string;
      measure: string | null;
      storesMap: Map<
        number,
        {
          storeId: number;
          storeName: string;
          storeAddress: string | null;
          originalDescription: string;
          unitPrice: number;
          unit: string;
          issuedAt: string;
        }
      >;
    }
  >();

  for (const it of sortedItems) {
    const r = state.receipts.find((rx) => rx.id === it.receiptId);
    const s = r ? state.stores.find((sx) => sx.id === r.storeId) : null;
    if (!r || !s) continue;

    const cp = state.canonicalProducts.find((c) => c.id === it.canonicalProductId);
    const key = it.canonicalProductId ?? it.normalizedName;

    if (!groups.has(key)) {
      groups.set(key, {
        canonicalProductId: it.canonicalProductId ?? null,
        displayName: cp?.displayName || it.description,
        category: cp?.category || categorizeProduct(it.description),
        measure: cp?.measure || null,
        storesMap: new Map(),
      });
    }

    const group = groups.get(key)!;
    if (!group.storesMap.has(s.id)) {
      group.storesMap.set(s.id, {
        storeId: s.id,
        storeName: s.tradeName || s.name,
        storeAddress: s.address,
        originalDescription: it.description,
        unitPrice: it.unitPrice,
        unit: it.unit,
        issuedAt: r.issuedAt,
      });
    }
  }

  return Array.from(groups.values())
    .map((g) => {
      const stores = Array.from(g.storesMap.values()).sort((a, b) => a.unitPrice - b.unitPrice);
      const cheapest = stores[0];
      const highest = stores[stores.length - 1];
      const savingsPercent =
        stores.length > 1 && highest.unitPrice > 0
          ? Number((((highest.unitPrice - cheapest.unitPrice) / highest.unitPrice) * 100).toFixed(1))
          : 0;

      return {
        canonicalProductId: g.canonicalProductId,
        displayName: g.displayName,
        category: g.category,
        measure: g.measure,
        cheapestStoreName: cheapest.storeName,
        cheapestPrice: cheapest.unitPrice,
        highestPrice: highest.unitPrice,
        savingsPercent,
        storesCount: stores.length,
        stores,
      };
    })
    .sort((a, b) => b.storesCount - a.storesCount || a.displayName.localeCompare(b.displayName, 'pt-BR'));
}

export async function getMonthlyAnalyticsLocal(storeIdFilter?: number | null): Promise<MonthlyAnalyticsResponse> {
  const state = await loadState();

  const monthMap = new Map<string, { month: string; receiptsCount: number; totalSpent: number; totalItems: number }>();
  for (const r of state.receipts) {
    const month = (r.issuedAt || '').slice(0, 7);
    if (!month) continue;
    if (!monthMap.has(month)) {
      monthMap.set(month, { month, receiptsCount: 0, totalSpent: 0, totalItems: 0 });
    }
    const entry = monthMap.get(month)!;
    entry.receiptsCount += 1;
    entry.totalSpent = Number((entry.totalSpent + r.netAmount).toFixed(2));
    entry.totalItems += r.itemsCount;
  }

  const monthlyTotals = Array.from(monthMap.values())
    .sort((a, b) => b.month.localeCompare(a.month))
    .slice(0, 6);

  const orderedItems = state.items
    .map((it) => {
      const r = state.receipts.find((rx) => rx.id === it.receiptId);
      const s = r ? state.stores.find((sx) => sx.id === r.storeId) : null;
      const cp = state.canonicalProducts.find((c) => c.id === it.canonicalProductId);
      return { it, r, s, cp };
    })
    .filter((x) => x.r && x.s && x.cp && (!storeIdFilter || x.s.id === storeIdFilter))
    .sort((a, b) => a.r!.issuedAt.localeCompare(b.r!.issuedAt) || a.r!.id - b.r!.id);

  const historyMap = new Map<string, typeof orderedItems>();
  for (const entry of orderedItems) {
    const key = `${entry.s!.id}:${entry.cp!.id}`;
    if (!historyMap.has(key)) historyMap.set(key, []);
    historyMap.get(key)!.push(entry);
  }

  const priceChanges: PriceChangeItem[] = [];
  for (const entries of historyMap.values()) {
    if (entries.length < 2) continue;
    const prev = entries[entries.length - 2];
    const curr = entries[entries.length - 1];
    if (prev.r!.id === curr.r!.id) continue;

    const diff = Number((curr.it.unitPrice - prev.it.unitPrice).toFixed(2));
    const diffPercent =
      prev.it.unitPrice > 0 ? Number(((diff / prev.it.unitPrice) * 100).toFixed(1)) : 0;
    const status = diff > 0 ? 'up' : diff < 0 ? 'down' : 'same';

    priceChanges.push({
      canonicalProductId: curr.cp!.id,
      productName: curr.cp!.displayName,
      storeId: curr.s!.id,
      storeName: curr.s!.tradeName || curr.s!.name,
      unit: curr.it.unit,
      previousPrice: prev.it.unitPrice,
      previousDate: prev.r!.issuedAt,
      currentPrice: curr.it.unitPrice,
      currentDate: curr.r!.issuedAt,
      diff,
      diffPercent,
      status,
    });
  }

  priceChanges.sort((a, b) => Math.abs(b.diffPercent) - Math.abs(a.diffPercent));

  const stores = [...state.stores]
    .map((s) => ({ id: s.id, tradeName: s.tradeName || s.name }))
    .sort((a, b) => a.tradeName.localeCompare(b.tradeName, 'pt-BR'));

  return { monthlyTotals, priceChanges, stores };
}

export async function mergeProductsLocal(
  sourceCanonicalId: number,
  targetCanonicalId: number,
  newDisplayName?: string
): Promise<void> {
  const state = await loadState();
  const source = state.canonicalProducts.find((c) => c.id === sourceCanonicalId);
  const target = state.canonicalProducts.find((c) => c.id === targetCanonicalId);
  if (!source || !target) {
    throw new Error('Produto não encontrado para mesclagem.');
  }

  for (const [k, v] of Object.entries(state.aliases)) {
    if (v === sourceCanonicalId) state.aliases[k] = targetCanonicalId;
  }
  state.aliases[source.canonicalKey] = targetCanonicalId;

  for (const it of state.items) {
    if (it.canonicalProductId === sourceCanonicalId) {
      it.canonicalProductId = targetCanonicalId;
    }
  }

  if (newDisplayName && newDisplayName.trim()) {
    target.displayName = newDisplayName.trim();
    target.category = categorizeProduct(target.displayName);
  }

  state.canonicalProducts = state.canonicalProducts.filter((c) => c.id !== sourceCanonicalId);
  await saveState(state);
}

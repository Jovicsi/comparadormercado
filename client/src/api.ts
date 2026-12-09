import type {
  AppStats,
  ComparedProduct,
  DemoQr,
  MonthlyAnalyticsResponse,
  Receipt,
  ReceiptSummary,
  ScanReceiptResponse,
} from './types';
import {
  comparePricesLocal,
  deleteReceiptLocal,
  findReceiptByAccessKeyLocal,
  getMonthlyAnalyticsLocal,
  getReceiptByIdLocal,
  getStatsLocal,
  listReceiptsLocal,
  mergeProductsLocal,
  saveParsedReceiptLocal,
} from './local/localDb';
import {
  enrichStoreByCnpjLocal,
  extractQrMetadataLocal,
  fetchReceiptStandalone,
  parseManualContentLocal,
} from './local/nfceClient';

const IS_STANDALONE = import.meta.env.VITE_STANDALONE_MODE === 'true';
const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const fullUrl = url.startsWith('http') ? url : `${API_BASE}${url}`;
  const res = await fetch(fullUrl, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `Erro na requisição (${res.status})`);
  }
  return data as T;
}

export async function scanReceiptQr(qrUrl: string): Promise<ScanReceiptResponse> {
  if (!IS_STANDALONE) {
    return requestJson<ScanReceiptResponse>('/api/receipts/scan', {
      method: 'POST',
      body: JSON.stringify({ qrUrl }),
    });
  }

  const meta = extractQrMetadataLocal(qrUrl);
  const existing = await findReceiptByAccessKeyLocal(meta.accessKey);
  if (existing) {
    return { alreadyExists: true, receipt: existing };
  }

  const fetched = await fetchReceiptStandalone(qrUrl);
  if (fetched.captchaRequired) {
    return {
      captchaRequired: true,
      message: fetched.message,
      qrMeta: {
        accessKey: fetched.qrMeta.accessKey,
        uf: fetched.qrMeta.uf,
        cnpj: fetched.qrMeta.cnpj,
        rawQrUrl: fetched.qrMeta.rawUrl,
        qrTotalValue: fetched.qrMeta.qrTotalValue,
      },
    };
  }

  const saved = await saveParsedReceiptLocal(fetched.parsed);
  return { alreadyExists: false, receipt: saved };
}

export async function importManualReceipt(qrUrl: string, content: string) {
  if (!IS_STANDALONE) {
    return requestJson<{ alreadyExists: boolean; receipt: Receipt }>('/api/receipts/import-manual', {
      method: 'POST',
      body: JSON.stringify({ qrUrl, content }),
    });
  }

  const meta = extractQrMetadataLocal(qrUrl);
  const existing = await findReceiptByAccessKeyLocal(meta.accessKey);
  if (existing) {
    return { alreadyExists: true, receipt: existing };
  }

  const parsed = parseManualContentLocal(content, meta);
  parsed.store = await enrichStoreByCnpjLocal(parsed.store);
  const saved = await saveParsedReceiptLocal(parsed);
  return { alreadyExists: false, receipt: saved };
}

export async function fetchReceipts() {
  if (IS_STANDALONE) {
    return { receipts: await listReceiptsLocal() };
  }
  return requestJson<{ receipts: ReceiptSummary[] }>('/api/receipts');
}

export async function fetchReceiptById(id: number) {
  if (IS_STANDALONE) {
    const receipt = await getReceiptByIdLocal(id);
    if (!receipt) throw new Error('Nota fiscal não encontrada.');
    return { receipt };
  }
  return requestJson<{ receipt: Receipt }>(`/api/receipts/${id}`);
}

export async function deleteReceipt(id: number) {
  if (IS_STANDALONE) {
    await deleteReceiptLocal(id);
    return { ok: true };
  }
  return requestJson<{ ok: boolean }>(`/api/receipts/${id}`, {
    method: 'DELETE',
  });
}

export async function fetchDemoQrs() {
  if (IS_STANDALONE) {
    return { demos: [] as DemoQr[] };
  }
  return requestJson<{ demos: DemoQr[] }>('/api/demo-qrs');
}

export async function comparePrices(query: string) {
  if (IS_STANDALONE) {
    return { products: await comparePricesLocal(query) };
  }
  const params = new URLSearchParams();
  if (query.trim()) params.set('q', query.trim());
  return requestJson<{ products: ComparedProduct[] }>(`/api/prices/compare?${params.toString()}`);
}

export async function mergeProducts(
  sourceCanonicalId: number,
  targetCanonicalId: number,
  newDisplayName?: string
) {
  if (IS_STANDALONE) {
    await mergeProductsLocal(sourceCanonicalId, targetCanonicalId, newDisplayName);
    return { ok: true, targetCanonicalId };
  }
  return requestJson<{ ok: boolean; targetCanonicalId: number }>('/api/products/merge', {
    method: 'POST',
    body: JSON.stringify({ sourceCanonicalId, targetCanonicalId, newDisplayName }),
  });
}

export async function fetchMonthlyAnalytics(storeId?: number | null) {
  if (IS_STANDALONE) {
    return getMonthlyAnalyticsLocal(storeId);
  }
  const params = new URLSearchParams();
  if (storeId) params.set('storeId', String(storeId));
  return requestJson<MonthlyAnalyticsResponse>(`/api/analytics/monthly?${params.toString()}`);
}

export async function fetchStats() {
  if (IS_STANDALONE) {
    return getStatsLocal();
  }
  return requestJson<AppStats>('/api/stats');
}

export function formatCurrency(value: number) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value);
}

export function formatDateTime(iso: string) {
  if (!iso) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
}

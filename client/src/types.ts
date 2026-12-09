export interface Store {
  id: number;
  cnpj: string;
  name: string;
  tradeName: string;
  address: string | null;
  city: string | null;
  state: string | null;
}

export interface ReceiptItem {
  id: number;
  itemIndex: number;
  code: string | null;
  description: string;
  normalizedName: string;
  canonicalProductId?: number | null;
  canonicalName?: string | null;
  quantity: number;
  unit: string;
  unitPrice: number;
  totalPrice: number;
  previousSameStore?: {
    unitPrice: number;
    issuedAt: string;
    diff: number;
    diffPercent: number;
  } | null;
  cheapestOtherStore?: {
    storeName: string;
    unitPrice: number;
    issuedAt: string;
    savings: number;
  } | null;
}

export interface Receipt {
  id: number;
  accessKey: string;
  uf: string;
  rawQrUrl: string;
  issuedAt: string;
  totalAmount: number;
  discountAmount: number;
  netAmount: number;
  itemsCount: number;
  paymentMethod: string;
  sourceType: 'sefaz' | 'demo';
  createdAt: string;
  store: Store;
  items: ReceiptItem[];
}

export interface ReceiptSummary {
  id: number;
  accessKey: string;
  uf: string;
  issuedAt: string;
  totalAmount: number;
  discountAmount: number;
  netAmount: number;
  itemsCount: number;
  paymentMethod: string;
  sourceType: 'sefaz' | 'demo';
  storeId: number;
  storeCnpj: string;
  storeName: string;
  storeTradeName: string;
  storeAddress: string | null;
}

export interface DemoQr {
  accessKey: string;
  storeName: string;
  totalAmount: number;
  itemsCount: number;
  qrUrl: string;
}

export interface ComparedStoreOffer {
  storeId: number;
  storeName: string;
  storeAddress: string | null;
  originalDescription: string;
  unitPrice: number;
  unit: string;
  issuedAt: string;
}

export interface ComparedProduct {
  canonicalProductId: number | null;
  displayName: string;
  category: string;
  measure: string | null;
  cheapestStoreName: string;
  cheapestPrice: number;
  highestPrice: number;
  savingsPercent: number;
  storesCount: number;
  stores: ComparedStoreOffer[];
}

export interface MonthlyTotal {
  month: string;
  receiptsCount: number;
  totalSpent: number;
  totalItems: number;
}

export interface PriceChangeItem {
  canonicalProductId: number;
  productName: string;
  storeId: number;
  storeName: string;
  unit: string;
  previousPrice: number;
  previousDate: string;
  currentPrice: number;
  currentDate: string;
  diff: number;
  diffPercent: number;
  status: 'up' | 'down' | 'same';
}

export interface MonthlyAnalyticsResponse {
  monthlyTotals: MonthlyTotal[];
  priceChanges: PriceChangeItem[];
  stores: Array<{ id: number; tradeName: string }>;
}

export interface AppStats {
  totalReceipts: number;
  totalSpent: number;
  totalItems: number;
  totalStores: number;
}

export interface CaptchaQrMeta {
  accessKey: string;
  uf: string;
  cnpj: string;
  rawQrUrl: string;
  qrTotalValue: number | null;
}

export type ScanReceiptResponse =
  | {
      captchaRequired?: false;
      alreadyExists: boolean;
      receipt: Receipt;
    }
  | {
      captchaRequired: true;
      message: string;
      qrMeta: CaptchaQrMeta;
    };

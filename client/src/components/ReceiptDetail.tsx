import { ArrowLeft, CheckCircle2, MapPin, Receipt as ReceiptIcon, ShoppingBag, Store, Trash2 } from 'lucide-react';
import type { Receipt } from '../types';
import { formatCurrency, formatDateTime } from '../api';

interface ReceiptDetailProps {
  receipt: Receipt;
  alreadyExists?: boolean;
  onBack?: () => void;
  onDelete?: () => void;
}

export function ReceiptDetail({ receipt, alreadyExists, onBack, onDelete }: ReceiptDetailProps) {
  const totalQuantity = receipt.items.reduce((acc, it) => acc + it.quantity, 0);

  return (
    <div className="space-y-4">
      {(onBack || onDelete) && (
        <div className="flex items-center justify-between">
          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
            >
              <ArrowLeft className="h-4 w-4" />
              Voltar
            </button>
          ) : (
            <span />
          )}

          {onDelete && (
            <button
              type="button"
              onClick={onDelete}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir nota
            </button>
          )}
        </div>
      )}

      {/* Status banner */}
      <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
        {alreadyExists
          ? 'Esta nota fiscal já estava salva na base de dados.'
          : 'Nota fiscal lida e salva na base de dados com sucesso!'}
      </div>

      {/* Store Header */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
              <Store className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">{receipt.store.tradeName || receipt.store.name}</h2>
              <p className="text-xs text-slate-500">CNPJ: {receipt.store.cnpj}</p>
              {receipt.store.address && (
                <p className="mt-1 flex items-center gap-1 text-xs text-slate-600">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  {receipt.store.address}
                </p>
              )}
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
              {receipt.uf}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                receipt.sourceType === 'sefaz'
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              {receipt.sourceType === 'sefaz' ? 'SEFAZ Online' : 'Demo'}
            </span>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2 border-t border-slate-100 pt-3">
          <div className="rounded-xl bg-slate-50 p-2.5">
            <p className="text-[11px] text-slate-500">Total Pago</p>
            <p className="text-base font-bold text-emerald-700">{formatCurrency(receipt.netAmount)}</p>
          </div>
          <div className="rounded-xl bg-slate-50 p-2.5">
            <p className="text-[11px] text-slate-500">Itens Distintos</p>
            <p className="text-base font-bold text-slate-900">{receipt.itemsCount}</p>
          </div>
          <div className="rounded-xl bg-slate-50 p-2.5">
            <p className="text-[11px] text-slate-500">Unidades / Kg</p>
            <p className="text-base font-bold text-slate-900">
              {Number.isInteger(totalQuantity) ? totalQuantity : totalQuantity.toFixed(2)}
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>Data: {formatDateTime(receipt.issuedAt)}</span>
          <span>Pagamento: {receipt.paymentMethod}</span>
        </div>
      </div>

      {/* Items List */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <div className="flex items-center gap-2">
            <ShoppingBag className="h-4 w-4 text-emerald-600" />
            <h3 className="text-sm font-semibold text-slate-900">Itens da Compra</h3>
          </div>
          <span className="text-xs text-slate-500">{receipt.items.length} produtos</span>
        </div>

        <ul className="divide-y divide-slate-100">
          {receipt.items.map((item) => (
            <li key={item.id} className="px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-900">
                    {item.canonicalName || item.description}
                  </p>
                  {item.canonicalName && item.canonicalName.toUpperCase() !== item.description.toUpperCase() && (
                    <p className="truncate text-[11px] text-slate-400">Na nota: {item.description}</p>
                  )}
                  <p className="mt-0.5 text-xs text-slate-500">
                    {item.quantity} {item.unit} × {formatCurrency(item.unitPrice)}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-sm font-semibold text-slate-900">{formatCurrency(item.totalPrice)}</p>
                </div>
              </div>

              {(item.previousSameStore || item.cheapestOtherStore) && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {item.previousSameStore && item.previousSameStore.diff !== 0 && (
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        item.previousSameStore.diff > 0
                          ? 'bg-rose-50 text-rose-700'
                          : 'bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      {item.previousSameStore.diff > 0 ? '↑ Subiu' : '↓ Baixou'}{' '}
                      {formatCurrency(Math.abs(item.previousSameStore.diff))} (
                      {item.previousSameStore.diff > 0 ? '+' : ''}
                      {item.previousSameStore.diffPercent}%) neste mercado
                    </span>
                  )}
                  {item.cheapestOtherStore && (
                    <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                      Mais barato no {item.cheapestOtherStore.storeName}: {formatCurrency(item.cheapestOtherStore.unitPrice)}
                    </span>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>

        {receipt.discountAmount > 0 && (
          <div className="flex items-center justify-between border-t border-slate-100 bg-emerald-50/50 px-4 py-2.5 text-xs font-medium text-emerald-800">
            <span>Descontos aplicados</span>
            <span>-{formatCurrency(receipt.discountAmount)}</span>
          </div>
        )}
      </div>

      {/* Access Key Footer */}
      <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[11px] text-slate-500">
        <ReceiptIcon className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        <span className="truncate">Chave NFC-e: {receipt.accessKey}</span>
      </div>
    </div>
  );
}

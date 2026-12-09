import { useEffect, useMemo, useState } from 'react';
import { QrCode, ReceiptText, Search, ShoppingCart, TrendingDown, AlertCircle, ExternalLink, ShieldAlert, ArrowLeft, LineChart, GitMerge, Check, ArrowUpDown, Trash2, RefreshCw, X } from 'lucide-react';
import {
  checkForOtaUpdate,
  downloadAndApplyOtaUpdate,
  getCurrentBundleVersion,
  getOtaManifestUrl,
  initOtaUpdater,
  setOtaManifestUrl,
  type OtaManifest,
} from './local/otaUpdater';
import {
  comparePrices,
  deleteReceipt,
  fetchDemoQrs,
  fetchMonthlyAnalytics,
  fetchReceiptById,
  fetchReceipts,
  fetchStats,
  formatCurrency,
  formatDateTime,
  importManualReceipt,
  mergeProducts,
  scanReceiptQr,
} from './api';
import type {
  AppStats,
  CaptchaQrMeta,
  ComparedProduct,
  DemoQr,
  MonthlyAnalyticsResponse,
  Receipt,
  ReceiptSummary,
} from './types';
import { QrScanner } from './components/QrScanner';
import { ReceiptDetail } from './components/ReceiptDetail';

type Tab = 'scan' | 'history' | 'compare' | 'analytics';
type CompareSort = 'stores_desc' | 'savings_desc' | 'price_asc' | 'price_desc' | 'alpha_asc' | 'alpha_desc';

export function App() {
  const [activeTab, setActiveTab] = useState<Tab>('scan');
  const [demos, setDemos] = useState<DemoQr[]>([]);
  const [stats, setStats] = useState<AppStats | null>(null);
  const [receipts, setReceipts] = useState<ReceiptSummary[]>([]);
  const [selectedReceipt, setSelectedReceipt] = useState<{ receipt: Receipt; alreadyExists?: boolean } | null>(null);
  const [captchaPrompt, setCaptchaPrompt] = useState<{ message: string; qrMeta: CaptchaQrMeta } | null>(null);
  const [manualContent, setManualContent] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Price comparison state
  const [searchQuery, setSearchQuery] = useState('');
  const [compareProducts, setCompareProducts] = useState<ComparedProduct[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [mergeMode, setMergeMode] = useState(false);
  const [selectedForMerge, setSelectedForMerge] = useState<ComparedProduct[]>([]);
  const [isMerging, setIsMerging] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<string>('Todos');
  const [onlyMultiStore, setOnlyMultiStore] = useState(false);
  const [sortBy, setSortBy] = useState<CompareSort>('stores_desc');

  // Monthly analytics state
  const [analytics, setAnalytics] = useState<MonthlyAnalyticsResponse | null>(null);
  const [selectedStoreId, setSelectedStoreId] = useState<number | null>(null);

  // OTA Update state
  const [otaOpen, setOtaOpen] = useState(false);
  const [otaUrlInput, setOtaUrlInput] = useState(() => getOtaManifestUrl());
  const [otaVersion, setOtaVersion] = useState('1.0.0');
  const [otaAvailable, setOtaAvailable] = useState<OtaManifest | null>(null);
  const [otaStatus, setOtaStatus] = useState<string | null>(null);
  const [isCheckingOta, setIsCheckingOta] = useState(false);
  const [isApplyingOta, setIsApplyingOta] = useState(false);

  async function loadInitialData() {
    try {
      const [demoRes, receiptsRes, statsRes] = await Promise.all([
        fetchDemoQrs(),
        fetchReceipts(),
        fetchStats(),
      ]);
      setDemos(demoRes.demos);
      setReceipts(receiptsRes.receipts);
      setStats(statsRes);
    } catch {
      // Backend might still be starting
    }
  }

  useEffect(() => {
    loadInitialData();
    initOtaUpdater();
    getCurrentBundleVersion().then(setOtaVersion);
    if (getOtaManifestUrl()) {
      checkForOtaUpdate()
        .then((res) => {
          setOtaVersion(res.currentVersion);
          if (res.hasUpdate && res.manifest) {
            setOtaAvailable(res.manifest);
          }
        })
        .catch(() => {});
    }
  }, []);

  async function handleCheckOta() {
    setOtaManifestUrl(otaUrlInput);
    setOtaStatus(null);
    if (!otaUrlInput.trim()) {
      setOtaStatus('Cole a URL do arquivo version.json do seu GitHub.');
      return;
    }
    setIsCheckingOta(true);
    try {
      const res = await checkForOtaUpdate();
      setOtaVersion(res.currentVersion);
      if (res.hasUpdate && res.manifest) {
        setOtaAvailable(res.manifest);
        setOtaStatus(`Nova versão ${res.manifest.version} encontrada!`);
      } else {
        setOtaAvailable(null);
        setOtaStatus(`Você já está na versão mais recente (v${res.currentVersion}).`);
      }
    } catch (err) {
      setOtaStatus(err instanceof Error ? err.message : 'Erro ao verificar atualização.');
    } finally {
      setIsCheckingOta(false);
    }
  }

  async function handleApplyOta() {
    if (!otaAvailable || isApplyingOta) return;
    setIsApplyingOta(true);
    setOtaStatus('Baixando atualização...');
    try {
      await downloadAndApplyOtaUpdate(otaAvailable);
    } catch (err) {
      setOtaStatus(err instanceof Error ? err.message : 'Erro ao aplicar atualização.');
      setIsApplyingOta(false);
    }
  }

  useEffect(() => {
    if (activeTab === 'compare') {
      handleCompare(searchQuery);
    } else if (activeTab === 'analytics') {
      loadAnalytics(selectedStoreId);
    }
  }, [activeTab]);

  async function loadAnalytics(storeId: number | null) {
    try {
      const data = await fetchMonthlyAnalytics(storeId);
      setAnalytics(data);
    } catch {
      setAnalytics(null);
    }
  }

  async function handleScanSuccess(qrUrl: string) {
    setErrorMsg(null);
    setCaptchaPrompt(null);
    setIsProcessing(true);
    try {
      const res = await scanReceiptQr(qrUrl);
      if (res.captchaRequired) {
        setCaptchaPrompt({ message: res.message, qrMeta: res.qrMeta });
        return;
      }
      setSelectedReceipt({ receipt: res.receipt, alreadyExists: res.alreadyExists });
      await loadInitialData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao ler QR Code da nota fiscal.');
    } finally {
      setIsProcessing(false);
    }
  }

  async function handleManualImport(e: React.FormEvent) {
    e.preventDefault();
    if (!captchaPrompt || !manualContent.trim() || isProcessing) return;
    setErrorMsg(null);
    setIsProcessing(true);
    try {
      const res = await importManualReceipt(captchaPrompt.qrMeta.rawQrUrl, manualContent.trim());
      setCaptchaPrompt(null);
      setManualContent('');
      setSelectedReceipt({ receipt: res.receipt, alreadyExists: res.alreadyExists });
      await loadInitialData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao importar texto da nota.');
    } finally {
      setIsProcessing(false);
    }
  }

  async function handleOpenReceipt(id: number) {
    setErrorMsg(null);
    setIsProcessing(true);
    try {
      const res = await fetchReceiptById(id);
      setSelectedReceipt({ receipt: res.receipt, alreadyExists: true });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao carregar nota fiscal.');
    } finally {
      setIsProcessing(false);
    }
  }

  async function handleDeleteReceipt(id: number) {
    if (!window.confirm('Deseja excluir esta nota fiscal? Os itens dela serão removidos da comparação.')) {
      return;
    }
    setErrorMsg(null);
    try {
      await deleteReceipt(id);
      if (selectedReceipt?.receipt.id === id) {
        setSelectedReceipt(null);
      }
      await loadInitialData();
      if (activeTab === 'compare') {
        await handleCompare(searchQuery);
      } else if (activeTab === 'analytics') {
        await loadAnalytics(selectedStoreId);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao excluir nota fiscal.');
    }
  }

  async function handleCompare(query: string) {
    setIsSearching(true);
    try {
      const res = await comparePrices(query);
      setCompareProducts(res.products);
    } catch {
      setCompareProducts([]);
    } finally {
      setIsSearching(false);
    }
  }

  function toggleProductForMerge(product: ComparedProduct) {
    if (!product.canonicalProductId) return;
    setSelectedForMerge((prev) => {
      const exists = prev.some((p) => p.canonicalProductId === product.canonicalProductId);
      if (exists) {
        return prev.filter((p) => p.canonicalProductId !== product.canonicalProductId);
      }
      if (prev.length >= 2) {
        return [prev[1], product];
      }
      return [...prev, product];
    });
  }

  async function handleConfirmMerge() {
    if (selectedForMerge.length !== 2 || isMerging) return;
    const [a, b] = selectedForMerge;
    if (!a.canonicalProductId || !b.canonicalProductId) return;

    // Keep the longer/clearer display name as target
    const target = a.displayName.length >= b.displayName.length ? a : b;
    const source = target === a ? b : a;

    setIsMerging(true);
    setErrorMsg(null);
    try {
      await mergeProducts(source.canonicalProductId!, target.canonicalProductId!, target.displayName);
      setSelectedForMerge([]);
      setMergeMode(false);
      await handleCompare(searchQuery);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao mesclar produtos.');
    } finally {
      setIsMerging(false);
    }
  }

  const availableCategories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of compareProducts) {
      counts.set(p.category, (counts.get(p.category) || 0) + 1);
    }
    return ['Todos', ...Array.from(counts.keys()).sort((a, b) => a.localeCompare(b))];
  }, [compareProducts]);

  const filteredAndSortedProducts = useMemo(() => {
    const filtered = compareProducts.filter((p) => {
      if (categoryFilter !== 'Todos' && p.category !== categoryFilter) return false;
      if (onlyMultiStore && p.storesCount < 2) return false;
      return true;
    });

    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case 'alpha_asc':
          return a.displayName.localeCompare(b.displayName, 'pt-BR');
        case 'alpha_desc':
          return b.displayName.localeCompare(a.displayName, 'pt-BR');
        case 'price_asc':
          return a.cheapestPrice - b.cheapestPrice;
        case 'price_desc':
          return b.cheapestPrice - a.cheapestPrice;
        case 'savings_desc':
          return b.savingsPercent - a.savingsPercent || b.storesCount - a.storesCount;
        case 'stores_desc':
        default:
          return b.storesCount - a.storesCount || a.displayName.localeCompare(b.displayName, 'pt-BR');
      }
    });
  }, [compareProducts, categoryFilter, onlyMultiStore, sortBy]);

  return (
    <div className="min-h-screen bg-slate-50 pb-24">
      {/* Top Header */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-2xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm">
              <ShoppingCart className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold leading-tight text-slate-900">Comparador Mercado</h1>
              <p className="text-[11px] text-slate-500">Leitor de NFC-e &amp; Preços</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {stats && (
              <div className="rounded-xl bg-slate-100 px-3 py-1.5 text-right">
                <p className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                  {stats.totalReceipts} {stats.totalReceipts === 1 ? 'nota' : 'notas'}
                </p>
                <p className="text-xs font-bold text-slate-900">{formatCurrency(stats.totalSpent)}</p>
              </div>
            )}
            <button
              type="button"
              onClick={() => setOtaOpen(true)}
              title="Atualizações do App"
              className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50"
            >
              <RefreshCw className="h-4 w-4" />
              {otaAvailable && (
                <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* OTA Update Modal */}
      {otaOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-4 sm:items-center">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">Atualização via GitHub (OTA)</h3>
                <p className="text-xs text-slate-500">Versão instalada: v{otaVersion}</p>
              </div>
              <button
                type="button"
                onClick={() => setOtaOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  URL do manifesto (version.json no GitHub)
                </label>
                <input
                  type="url"
                  value={otaUrlInput}
                  onChange={(e) => setOtaUrlInput(e.target.value)}
                  placeholder="https://raw.githubusercontent.com/usuario/repo/main/ota/version.json"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-xs outline-none focus:border-emerald-500"
                />
              </div>

              {otaStatus && (
                <p className="rounded-xl bg-slate-50 p-2.5 text-xs text-slate-700">{otaStatus}</p>
              )}

              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={isCheckingOta || isApplyingOta}
                  onClick={handleCheckOta}
                  className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {isCheckingOta ? 'Verificando...' : 'Verificar agora'}
                </button>
                {otaAvailable && (
                  <button
                    type="button"
                    disabled={isApplyingOta}
                    onClick={handleApplyOta}
                    className="flex-1 rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {isApplyingOta ? 'Atualizando...' : `Atualizar v${otaAvailable.version}`}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto max-w-2xl px-4 pt-4">
        {otaAvailable && !otaOpen && (
          <div className="mb-4 flex items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
            <span className="font-medium">Nova versão v{otaAvailable.version} disponível!</span>
            <button
              type="button"
              onClick={handleApplyOta}
              disabled={isApplyingOta}
              className="shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700"
            >
              {isApplyingOta ? 'Baixando...' : 'Atualizar'}
            </button>
          </div>
        )}
        {errorMsg && (
          <div className="mb-4 flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <div className="flex-1">
              <p className="font-medium">Não foi possível ler a nota</p>
              <p className="mt-0.5 text-xs text-rose-700">{errorMsg}</p>
            </div>
          </div>
        )}

        {activeTab === 'scan' && (
          selectedReceipt ? (
            <ReceiptDetail
              receipt={selectedReceipt.receipt}
              alreadyExists={selectedReceipt.alreadyExists}
              onBack={() => setSelectedReceipt(null)}
              onDelete={() => handleDeleteReceipt(selectedReceipt.receipt.id)}
            />
          ) : captchaPrompt ? (
            <div className="space-y-4">
              <button
                type="button"
                onClick={() => {
                  setCaptchaPrompt(null);
                  setManualContent('');
                }}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
              >
                <ArrowLeft className="h-4 w-4" />
                Voltar ao leitor
              </button>

              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
                <div className="flex items-start gap-2.5">
                  <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                  <div>
                    <h2 className="text-sm font-bold">SEFAZ ({captchaPrompt.qrMeta.uf}) pediu verificação humana</h2>
                    <p className="mt-1 text-xs text-amber-800">
                      O QR Code foi lido com sucesso! Como o portal da SEFAZ exige CAPTCHA, abra o link oficial abaixo no seu celular, resolva o CAPTCHA e cole o texto da nota aqui.
                    </p>
                  </div>
                </div>
                <div className="mt-3 rounded-xl bg-white/80 p-2.5 text-[11px] text-slate-700">
                  <p><strong>CNPJ do Mercado:</strong> {captchaPrompt.qrMeta.cnpj}</p>
                  <p className="mt-0.5 truncate"><strong>Chave:</strong> {captchaPrompt.qrMeta.accessKey}</p>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Passo 1</p>
                  <p className="mt-0.5 text-sm font-medium text-slate-900">Abra a nota na SEFAZ e resolva o CAPTCHA</p>
                  <a
                    href={captchaPrompt.qrMeta.rawQrUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2.5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700"
                  >
                    <ExternalLink className="h-4 w-4" />
                    Abrir página oficial da SEFAZ
                  </a>
                </div>

                <form onSubmit={handleManualImport} className="border-t border-slate-100 pt-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Passo 2</p>
                  <p className="mt-0.5 text-sm font-medium text-slate-900">
                    Na página da nota aberta, selecione tudo, copie e cole aqui:
                  </p>
                  <textarea
                    rows={5}
                    value={manualContent}
                    onChange={(e) => setManualContent(e.target.value)}
                    placeholder="Cole aqui o texto copiado da página da SEFAZ..."
                    className="mt-2 w-full rounded-xl border border-slate-300 p-3 text-xs outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                  />
                  <button
                    type="submit"
                    disabled={isProcessing || !manualContent.trim()}
                    className="mt-2.5 w-full rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40"
                  >
                    {isProcessing ? 'Importando...' : 'Importar Itens da Nota'}
                  </button>
                </form>
              </div>
            </div>
          ) : (
            <QrScanner
              onScanSuccess={handleScanSuccess}
              demos={demos}
              isProcessing={isProcessing}
            />
          )
        )}

        {activeTab === 'history' && (
          selectedReceipt ? (
            <ReceiptDetail
              receipt={selectedReceipt.receipt}
              alreadyExists={selectedReceipt.alreadyExists}
              onBack={() => setSelectedReceipt(null)}
              onDelete={() => handleDeleteReceipt(selectedReceipt.receipt.id)}
            />
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">Minhas Notas Salvas</h2>
                <span className="text-xs text-slate-500">{receipts.length} registros</span>
              </div>

              {receipts.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
                  <ReceiptText className="mx-auto mb-2 h-8 w-8 text-slate-400" />
                  <p className="text-sm font-medium text-slate-700">Nenhuma nota escaneada ainda</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Vá na aba "Escanear" para ler o QR Code de uma nota fiscal.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {receipts.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-emerald-400"
                    >
                      <button
                        type="button"
                        onClick={() => handleOpenReceipt(r.id)}
                        className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-slate-900">
                            {r.storeTradeName || r.storeName}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {formatDateTime(r.issuedAt)} · {r.itemsCount} itens
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="text-sm font-bold text-emerald-700">{formatCurrency(r.netAmount)}</p>
                          <span className="text-[11px] font-medium text-slate-400">{r.uf}</span>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteReceipt(r.id)}
                        title="Excluir nota"
                        className="shrink-0 rounded-xl p-2 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        )}

        {activeTab === 'compare' && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-900">Comparar Preços na Região</h2>
                <p className="text-xs text-slate-500">
                  Busque produtos das notas salvas para ver onde está mais barato
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMergeMode((v) => !v);
                  setSelectedForMerge([]);
                }}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                  mergeMode
                    ? 'bg-slate-900 text-white'
                    : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <GitMerge className="h-3.5 w-3.5" />
                {mergeMode ? 'Cancelar' : 'Mesclar iguais'}
              </button>
            </div>

            {mergeMode && (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                <p className="font-semibold">Selecione 2 produtos abaixo que são o mesmo item:</p>
                {selectedForMerge.length === 2 ? (
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="truncate font-medium">
                      {selectedForMerge[0].displayName} + {selectedForMerge[1].displayName}
                    </span>
                    <button
                      type="button"
                      disabled={isMerging}
                      onClick={handleConfirmMerge}
                      className="shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {isMerging ? 'Mesclando...' : 'Confirmar mesclagem'}
                    </button>
                  </div>
                ) : (
                  <p className="mt-1 text-emerald-800/80">
                    Selecionados: {selectedForMerge.length}/2
                  </p>
                )}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleCompare(searchQuery);
              }}
              className="flex gap-2"
            >
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Ex: Arroz, Feijão, Leite, Café..."
                  className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
                />
              </div>
              <button
                type="submit"
                disabled={isSearching}
                className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700"
              >
                Buscar
              </button>
            </form>

            {/* Category filter chips */}
            {availableCategories.length > 1 && (
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {availableCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                      categoryFilter === cat
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}

            {/* Sort & Multi-store filter bar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setOnlyMultiStore((v) => !v)}
                className={`rounded-xl px-3 py-2 text-xs font-semibold transition ${
                  onlyMultiStore
                    ? 'bg-emerald-100 text-emerald-800 ring-1 ring-emerald-400'
                    : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {onlyMultiStore ? '✓ Só em 2+ mercados' : 'Só em 2+ mercados'}
              </button>

              <div className="flex items-center gap-1.5">
                <ArrowUpDown className="h-3.5 w-3.5 text-slate-400" />
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as CompareSort)}
                  className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 outline-none focus:border-emerald-500"
                >
                  <option value="stores_desc">Mais mercados primeiro</option>
                  <option value="savings_desc">Maior economia (%)</option>
                  <option value="price_asc">Menor preço</option>
                  <option value="price_desc">Maior preço</option>
                  <option value="alpha_asc">Ordem alfabética (A–Z)</option>
                  <option value="alpha_desc">Ordem alfabética (Z–A)</option>
                </select>
              </div>
            </div>

            {filteredAndSortedProducts.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
                <TrendingDown className="mx-auto mb-2 h-8 w-8 text-slate-400" />
                <p className="text-sm font-medium text-slate-700">Nenhum produto encontrado</p>
                <p className="mt-1 text-xs text-slate-500">
                  {onlyMultiStore
                    ? 'Nenhum item nesta categoria apareceu em 2 ou mais mercados ainda.'
                    : 'Escaneie notas fiscais de diferentes mercados para comparar preços.'}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredAndSortedProducts.map((product, idx) => {
                  const isSelected = selectedForMerge.some(
                    (p) => p.canonicalProductId && p.canonicalProductId === product.canonicalProductId
                  );
                  return (
                  <div
                    key={`${product.canonicalProductId ?? product.displayName}-${idx}`}
                    onClick={() => mergeMode && toggleProductForMerge(product)}
                    className={`rounded-2xl border bg-white p-4 shadow-sm transition ${
                      mergeMode ? 'cursor-pointer' : ''
                    } ${
                      isSelected
                        ? 'border-emerald-500 ring-2 ring-emerald-500/20'
                        : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          {mergeMode && (
                            <span
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                                isSelected
                                  ? 'border-emerald-600 bg-emerald-600 text-white'
                                  : 'border-slate-300 bg-white'
                              }`}
                            >
                              {isSelected && <Check className="h-3.5 w-3.5" />}
                            </span>
                          )}
                          <p className="text-sm font-bold text-slate-900">{product.displayName}</p>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-500">
                          <span className="mr-1.5 inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                            {product.category}
                          </span>
                          {product.storesCount === 1
                            ? `1 supermercado registrado`
                            : `${product.storesCount} supermercados · Mais barato no ${product.cheapestStoreName}`}
                        </p>
                      </div>
                      {product.savingsPercent > 0 && (
                        <span className="shrink-0 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                          -{product.savingsPercent}%
                        </span>
                      )}
                    </div>

                    <ul className="mt-3 divide-y divide-slate-100 border-t border-slate-100">
                      {product.stores.map((offer, sIdx) => (
                        <li key={offer.storeId} className="flex items-center justify-between gap-2 py-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              {sIdx === 0 && product.storesCount > 1 && (
                                <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                                  Menor preço
                                </span>
                              )}
                              <span className="truncate text-xs font-semibold text-slate-800">
                                {offer.storeName}
                              </span>
                            </div>
                            <p className="truncate text-[11px] text-slate-400">
                              Na nota: {offer.originalDescription}
                            </p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="text-sm font-bold text-emerald-700">
                              {formatCurrency(offer.unitPrice)}
                            </p>
                            <p className="text-[10px] text-slate-400">/{offer.unit}</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === 'analytics' && (
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Variação do Mês &amp; Histórico</h2>
              <p className="text-xs text-slate-500">
                Acompanhe se os produtos subiram ou baixaram ao comprar novamente no mesmo mercado
              </p>
            </div>

            {analytics && analytics.monthlyTotals.length > 0 && (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {analytics.monthlyTotals.map((m) => (
                  <div key={m.month} className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
                    <p className="text-[11px] font-semibold uppercase text-slate-500">{m.month}</p>
                    <p className="mt-1 text-base font-bold text-slate-900">{formatCurrency(m.totalSpent)}</p>
                    <p className="text-[11px] text-slate-500">
                      {m.receiptsCount} {m.receiptsCount === 1 ? 'nota' : 'notas'} · {m.totalItems} itens
                    </p>
                  </div>
                ))}
              </div>
            )}

            {analytics && analytics.stores.length > 0 && (
              <div>
                <select
                  value={selectedStoreId ?? ''}
                  onChange={(e) => {
                    const val = e.target.value ? Number(e.target.value) : null;
                    setSelectedStoreId(val);
                    loadAnalytics(val);
                  }}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm outline-none focus:border-emerald-500"
                >
                  <option value="">Todos os supermercados</option>
                  {analytics.stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.tradeName}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!analytics || analytics.priceChanges.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
                <LineChart className="mx-auto mb-2 h-8 w-8 text-slate-400" />
                <p className="text-sm font-medium text-slate-700">Sem histórico repetido ainda</p>
                <p className="mt-1 text-xs text-slate-500">
                  Quando você escanear uma nova compra em um mercado onde já comprou antes, mostraremos aqui quais itens subiram ou baixaram de preço.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {analytics.priceChanges.map((item, idx) => (
                  <div
                    key={`${item.storeId}-${item.canonicalProductId}-${idx}`}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-slate-900">{item.productName}</p>
                      <p className="mt-0.5 truncate text-xs text-slate-500">{item.storeName}</p>
                      <p className="mt-1 text-[11px] text-slate-400">
                        Antes: {formatCurrency(item.previousPrice)} → Agora: {formatCurrency(item.currentPrice)}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <span
                        className={`inline-block rounded-full px-2.5 py-1 text-xs font-bold ${
                          item.status === 'up'
                            ? 'bg-rose-50 text-rose-700'
                            : item.status === 'down'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {item.status === 'up'
                          ? `↑ +${item.diffPercent}%`
                          : item.status === 'down'
                            ? `↓ ${item.diffPercent}%`
                            : '0%'}
                      </span>
                      <p className="mt-1 text-[11px] text-slate-500">
                        {item.diff > 0 ? '+' : ''}
                        {formatCurrency(item.diff)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Bottom Navigation */}
      <nav className="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto grid max-w-2xl grid-cols-4">
          <button
            type="button"
            onClick={() => {
              setActiveTab('scan');
              setSelectedReceipt(null);
              setErrorMsg(null);
            }}
            className={`flex flex-col items-center gap-1 py-2.5 text-xs font-medium transition ${
              activeTab === 'scan' ? 'text-emerald-600' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <QrCode className="h-5 w-5" />
            <span>Escanear</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('history');
              setSelectedReceipt(null);
              setErrorMsg(null);
            }}
            className={`flex flex-col items-center gap-1 py-2.5 text-xs font-medium transition ${
              activeTab === 'history' ? 'text-emerald-600' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <ReceiptText className="h-5 w-5" />
            <span>Notas</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('compare');
              setSelectedReceipt(null);
              setErrorMsg(null);
            }}
            className={`flex flex-col items-center gap-1 py-2.5 text-xs font-medium transition ${
              activeTab === 'compare' ? 'text-emerald-600' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <TrendingDown className="h-5 w-5" />
            <span>Comparar</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('analytics');
              setSelectedReceipt(null);
              setErrorMsg(null);
            }}
            className={`flex flex-col items-center gap-1 py-2.5 text-xs font-medium transition ${
              activeTab === 'analytics' ? 'text-emerald-600' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <LineChart className="h-5 w-5" />
            <span>Variação</span>
          </button>
        </div>
      </nav>
    </div>
  );
}

export default App;

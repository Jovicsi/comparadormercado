import { useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { Camera, CameraOff, ImageUp, Link2, Loader2 } from 'lucide-react';
import type { DemoQr } from '../types';

interface QrScannerProps {
  onScanSuccess: (qrUrl: string) => Promise<void>;
  demos: DemoQr[];
  isProcessing: boolean;
}

const SCANNER_REGION_ID = 'nfce-qr-reader';

export function QrScanner({ onScanSuccess, isProcessing }: QrScannerProps) {
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualUrl, setManualUrl] = useState('');

  useEffect(() => {
    return () => {
      if (scannerRef.current && scannerRef.current.isScanning) {
        scannerRef.current.stop().catch(() => {});
      }
    };
  }, []);

  async function stopCamera() {
    if (scannerRef.current && scannerRef.current.isScanning) {
      await scannerRef.current.stop().catch(() => {});
    }
    setCameraActive(false);
  }

  async function startCamera() {
    setCameraError(null);

    if (
      typeof window !== 'undefined' &&
      !window.isSecureContext &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '127.0.0.1'
    ) {
      setCameraError(
        'O navegador bloqueia a câmera ao vivo em endereços HTTP da rede local. Use o botão "Enviar Foto" (abre a câmera do celular) ou cole o link da nota abaixo.'
      );
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        'Câmera ao vivo não disponível neste navegador/contexto. Use "Enviar Foto" ou cole o link da nota abaixo.'
      );
      return;
    }

    try {
      if (!scannerRef.current) {
        scannerRef.current = new Html5Qrcode(SCANNER_REGION_ID, {
          formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
          experimentalFeatures: { useBarCodeDetectorIfSupported: true },
          verbose: false,
        });
      }
      setCameraActive(true);
      await scannerRef.current.start(
        { facingMode: 'environment' },
        {
          fps: 15,
          qrbox: (viewfinderWidth, viewfinderHeight) => {
            const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
            const size = Math.max(200, Math.floor(minEdge * 0.78));
            return { width: size, height: size };
          },
          videoConstraints: {
            facingMode: 'environment',
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        },
        async (decodedText) => {
          await stopCamera();
          await onScanSuccess(decodedText);
        },
        () => {
          // Ignore per-frame decode misses
        }
      );
    } catch (err) {
      setCameraActive(false);
      const msg = err instanceof Error ? err.message : 'Não foi possível acessar a câmera.';
      setCameraError(
        `Câmera indisponível (${msg}). Você pode usar "Enviar Foto" ou colar a URL da nota abaixo.`
      );
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setCameraError(null);

    try {
      if (cameraActive) {
        await stopCamera();
      }
      if (!scannerRef.current) {
        scannerRef.current = new Html5Qrcode(SCANNER_REGION_ID, {
          formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
          experimentalFeatures: { useBarCodeDetectorIfSupported: true },
          verbose: false,
        });
      }
      const decodedText = await scannerRef.current.scanFile(file, false);
      await onScanSuccess(decodedText);
    } catch {
      setCameraError('Não foi possível ler um QR Code válido nesta imagem. Tente uma foto mais nítida.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!manualUrl.trim() || isProcessing) return;
    await onScanSuccess(manualUrl.trim());
    setManualUrl('');
  }

  return (
    <div className="space-y-5">
      {/* Camera Scanner Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Escanear QR Code da Nota</h2>
            <p className="text-xs text-slate-500">Aponte a câmera para o QR Code da NFC-e do supermercado</p>
          </div>
          {isProcessing && <Loader2 className="h-5 w-5 animate-spin text-emerald-600" />}
        </div>

        <div className="relative overflow-hidden rounded-xl border border-dashed border-slate-300 bg-slate-950/5">
          {/* Keep html5-qrcode mount node empty so React never conflicts with its DOM mutations */}
          <div
            id={SCANNER_REGION_ID}
            className={cameraActive ? 'min-h-[280px] w-full' : 'hidden'}
          />
          {!cameraActive && (
            <div className="flex min-h-[160px] flex-col items-center justify-center p-6 text-center">
              <Camera className="mx-auto mb-2 h-9 w-9 text-slate-400" />
              <p className="text-sm text-slate-600">Câmera desligada</p>
              <p className="mt-1 text-xs text-slate-400">Clique em "Abrir Câmera" ou envie uma foto do QR Code</p>
            </div>
          )}
        </div>

        {cameraError && (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
            {cameraError}
          </div>
        )}

        <div className="mt-4 grid grid-cols-2 gap-3">
          {!cameraActive ? (
            <button
              type="button"
              onClick={startCamera}
              disabled={isProcessing}
              className="flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
            >
              <Camera className="h-4 w-4" />
              Abrir Câmera
            </button>
          ) : (
            <button
              type="button"
              onClick={stopCamera}
              className="flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-700"
            >
              <CameraOff className="h-4 w-4" />
              Parar Câmera
            </button>
          )}

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isProcessing}
            className="flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <ImageUp className="h-4 w-4" />
            Enviar Foto
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileUpload}
            className="hidden"
          />
        </div>
      </div>

      {/* Manual URL Paste */}
      <form onSubmit={handleManualSubmit} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <label htmlFor="manual-qr-url" className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-slate-800">
          <Link2 className="h-4 w-4 text-emerald-600" />
          Ou cole o link do QR Code da NFC-e
        </label>
        <div className="flex gap-2">
          <input
            id="manual-qr-url"
            type="text"
            value={manualUrl}
            onChange={(e) => setManualUrl(e.target.value)}
            placeholder="https://www.nfce.fazenda.sp.gov.br/..."
            className="flex-1 rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
          />
          <button
            type="submit"
            disabled={isProcessing || !manualUrl.trim()}
            className="rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40"
          >
            Ler Nota
          </button>
        </div>
      </form>
    </div>
  );
}

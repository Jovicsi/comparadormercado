import type { ParsedReceiptInput } from './localDb';

const UF_BY_CODE: Record<string, string> = {
  '11': 'RO', '12': 'AC', '13': 'AM', '14': 'RR', '15': 'PA', '16': 'AP', '17': 'TO',
  '21': 'MA', '22': 'PI', '23': 'CE', '24': 'RN', '25': 'PB', '26': 'PE', '27': 'AL',
  '28': 'SE', '29': 'BA', '31': 'MG', '32': 'ES', '33': 'RJ', '35': 'SP', '41': 'PR',
  '42': 'SC', '43': 'RS', '50': 'MS', '51': 'MT', '52': 'GO', '53': 'DF',
};

function parseBrNumber(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  if (!raw) return 0;
  const cleaned = String(raw)
    .replace(/[^\d,.-]/g, '')
    .replace(/\.(?=\d{3}(?:,|$))/g, '')
    .replace(',', '.');
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : 0;
}

function formatCnpj(digits: string): string {
  const clean = String(digits || '').replace(/\D/g, '');
  if (clean.length !== 14) return digits || '00.000.000/0000-00';
  return clean.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
}

function toTitleCase(str: string): string {
  if (!str) return '';
  const minor = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
  return String(str)
    .toLowerCase()
    .split(/\s+/)
    .map((word, idx) => (idx > 0 && minor.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ');
}

export interface QrMeta {
  rawUrl: string;
  accessKey: string;
  uf: string;
  cnpj: string;
  qrTotalValue: number | null;
}

export function extractQrMetadataLocal(qrUrl: string): QrMeta {
  const trimmed = String(qrUrl || '').trim();
  if (!trimmed) {
    throw new Error('O conteúdo do QR Code está vazio.');
  }

  let accessKey = '';
  let qrTotalValue: number | null = null;

  try {
    const urlObj = new URL(trimmed);
    const pParam = urlObj.searchParams.get('p') || '';
    const chNFeParam = urlObj.searchParams.get('chNFe') || '';

    if (pParam) {
      const parts = pParam.split('|');
      const candidate = (parts[0] || '').replace(/\D/g, '');
      if (candidate.length === 44) accessKey = candidate;
      if (parts[4]) {
        const val = parseBrNumber(parts[4]);
        if (val > 0) qrTotalValue = val;
      }
    }

    if (!accessKey && chNFeParam) {
      const candidate = chNFeParam.replace(/\D/g, '');
      if (candidate.length === 44) accessKey = candidate;
    }
  } catch {
    // Fallback to raw 44 digits
  }

  if (!accessKey) {
    const match44 = trimmed.match(/\d{44}/);
    if (match44) accessKey = match44[0];
  }

  if (!accessKey) {
    throw new Error('Não foi possível identificar a chave de acesso (44 dígitos) da NFC-e no QR Code.');
  }

  const uf = UF_BY_CODE[accessKey.slice(0, 2)] || 'BR';
  const cnpj = formatCnpj(accessKey.slice(6, 20));

  return { rawUrl: trimmed, accessKey, uf, cnpj, qrTotalValue };
}

async function enrichStoreByCnpjLocal(store: ParsedReceiptInput['store']): Promise<ParsedReceiptInput['store']> {
  const digits = store.cnpj.replace(/\D/g, '');
  if (digits.length !== 14) return store;

  try {
    const res = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${digits}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return store;
    const data = await res.json();

    const rawFantasia = String(data.nome_fantasia || '').trim();
    const street = [data.descricao_tipo_de_logradouro, data.logradouro].filter(Boolean).join(' ').trim();
    const num = String(data.numero || '').trim();
    const bairro = String(data.bairro || '').trim();
    const city = String(data.municipio || '').trim();
    const state = String(data.uf || '').trim();

    const formattedAddress = [
      street && `${toTitleCase(street)}${num ? `, ${num}` : ''}`,
      bairro && toTitleCase(bairro),
      city && `${toTitleCase(city)} - ${state}`,
    ]
      .filter(Boolean)
      .join(' - ');

    return {
      ...store,
      tradeName: rawFantasia ? toTitleCase(rawFantasia) : store.tradeName || store.name,
      address: store.address || formattedAddress || null,
      city: store.city || (city ? toTitleCase(city) : null),
      state: store.state || state || null,
    };
  } catch {
    return store;
  }
}

async function fetchWithInfosimplesLocal(meta: QrMeta): Promise<ParsedReceiptInput | null> {
  const token = import.meta.env.VITE_INFOSIMPLES_TOKEN;
  if (!token) return null;

  const body = new URLSearchParams({
    token,
    nfce: meta.accessKey,
    timeout: '60',
  });

  const res = await fetch('https://api.infosimples.com/api/v2/consultas/sefaz/nfce', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  const payload = await res.json();
  if (payload.code !== 200) {
    throw new Error(`Infosimples (${payload.code}): ${payload.code_message || 'Falha ao consultar NFC-e.'}`);
  }

  const doc = Array.isArray(payload.data) ? payload.data[0] : payload.data;
  if (!doc) {
    throw new Error('Infosimples não retornou dados para esta nota.');
  }

  const emitente = doc.emitente || {};
  const info = doc.informacoes_nota || {};
  const produtos = Array.isArray(doc.produtos) ? doc.produtos : [];
  const pagamentos = Array.isArray(doc.formas_pagamento) ? doc.formas_pagamento : [];

  const cnpj = formatCnpj(emitente.cnpj || meta.cnpj);
  const storeName =
    emitente.nome_razao_social || emitente.razao_social || emitente.nome || `Estabelecimento CNPJ ${cnpj}`;

  const items = produtos.map((p: Record<string, unknown>, idx: number) => {
    const description = String(p.nome || p.descricao || `Item ${idx + 1}`).trim();
    const quantity = parseBrNumber(p.normalizado_quantidade ?? p.quantidade) || 1;
    const unit = String(p.unidade || 'UN').trim().toUpperCase();
    const unitPrice = parseBrNumber(p.normalizado_valor_unitario ?? p.valor_unitario);
    const totalPrice =
      parseBrNumber(
        p.normalizado_valor_total_produto ??
          p.normalizado_valor_total_do_produto ??
          p.valor_total_produto ??
          p.valor_total_do_produto
      ) || Number((quantity * unitPrice).toFixed(2));

    return {
      itemIndex: idx + 1,
      code: p.codigo ? String(p.codigo).trim() : null,
      description,
      quantity,
      unit,
      unitPrice: unitPrice || (quantity > 0 ? Number((totalPrice / quantity).toFixed(2)) : 0),
      totalPrice,
    };
  });

  if (items.length === 0) {
    throw new Error('Nenhum item retornado pela Infosimples para esta nota.');
  }

  const computedSum = Number(items.reduce((acc: number, it: { totalPrice: number }) => acc + it.totalPrice, 0).toFixed(2));
  const totalAmount = parseBrNumber(doc.normalizado_valor_total ?? doc.valor_total) || computedSum;
  const discountAmount = parseBrNumber(doc.normalizado_valor_desconto ?? doc.valor_desconto) || 0;
  const netAmount =
    parseBrNumber(doc.normalizado_valor_a_pagar ?? doc.valor_a_pagar) ||
    Number((totalAmount - discountAmount).toFixed(2));

  let issuedAt = new Date().toISOString();
  if (info.data_emissao) {
    const dateMatch = String(info.data_emissao).match(/(\d{2})\/(\d{2})\/(\d{4})/);
    if (dateMatch) {
      const timeStr = info.hora_emissao && /\d{2}:\d{2}/.test(String(info.hora_emissao))
        ? String(info.hora_emissao)
        : '12:00:00';
      issuedAt = `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}T${timeStr}`;
    } else {
      issuedAt = String(info.data_emissao);
    }
  }

  const store = await enrichStoreByCnpjLocal({
    cnpj,
    name: storeName,
    tradeName: emitente.nome_fantasia || storeName,
    address: emitente.endereco || null,
    city: emitente.municipio || null,
    state: emitente.uf || meta.uf,
  });

  return {
    accessKey: meta.accessKey,
    uf: meta.uf,
    rawQrUrl: meta.rawUrl,
    sourceType: 'sefaz',
    store,
    issuedAt,
    totalAmount,
    discountAmount,
    netAmount,
    itemsCount: items.length,
    paymentMethod: pagamentos[0]?.forma_pagamento || 'Não informado',
    items,
  };
}

export function parseManualContentLocal(content: string, meta: QrMeta): ParsedReceiptInput {
  const trimmed = String(content || '').trim();
  const isHtml = /<(?:html|table|tr|div|body)\b/i.test(trimmed);

  if (isHtml) {
    const doc = new DOMParser().parseFromString(trimmed, 'text/html');
    const fullText = doc.body?.textContent || '';
    const cnpjMatch = fullText.match(/CNPJ[:\s]*(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/i);
    const cnpj = cnpjMatch ? formatCnpj(cnpjMatch[1]) : meta.cnpj;
    const storeName =
      doc.querySelector('#u20, .txtTopo')?.textContent?.trim() || `Estabelecimento CNPJ ${cnpj}`;

    const items: ParsedReceiptInput['items'] = [];
    doc.querySelectorAll('#tabResult tr').forEach((row, idx) => {
      const description = row.querySelector('.txtTit, .txtTit2')?.textContent?.replace(/\s+/g, ' ').trim();
      if (!description) return;
      const qtdMatch = (row.querySelector('.Rqtd')?.textContent || '').match(/(\d[\d.,]*)/);
      const quantity = qtdMatch ? parseBrNumber(qtdMatch[1]) : 1;
      const unit = (row.querySelector('.RUN')?.textContent || '').replace(/UN:\s*/i, '').trim() || 'UN';
      const unitPriceMatch = (row.querySelector('.RvlUnit')?.textContent || '').match(/(\d[\d.,]*)/);
      const unitPrice = unitPriceMatch ? parseBrNumber(unitPriceMatch[1]) : 0;
      const totalPrice =
        parseBrNumber(row.querySelector('.valor')?.textContent || '') ||
        Number((quantity * unitPrice).toFixed(2));

      items.push({
        itemIndex: idx + 1,
        code: null,
        description,
        quantity,
        unit,
        unitPrice,
        totalPrice,
      });
    });

    if (items.length === 0) {
      throw new Error('Não foi possível extrair os itens do HTML colado.');
    }

    const total = Number(items.reduce((acc, it) => acc + it.totalPrice, 0).toFixed(2));
    return {
      accessKey: meta.accessKey,
      uf: meta.uf,
      rawQrUrl: meta.rawUrl,
      sourceType: 'sefaz',
      store: { cnpj, name: storeName, tradeName: storeName, address: null, city: null, state: meta.uf },
      issuedAt: new Date().toISOString(),
      totalAmount: total,
      discountAmount: 0,
      netAmount: total,
      itemsCount: items.length,
      paymentMethod: 'Não informado',
      items,
    };
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) throw new Error('O texto colado está vazio.');

  const cnpjMatch = trimmed.match(/CNPJ[:\s]*(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/i);
  const cnpj = cnpjMatch ? formatCnpj(cnpjMatch[1]) : meta.cnpj;
  const storeName =
    lines.find((l) => l.length > 3 && !/cnpj|documento auxiliar|nfce|nfc-e|nota fiscal|chave|http/i.test(l)) ||
    `Estabelecimento CNPJ ${cnpj}`;

  const items: ParsedReceiptInput['items'] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const codeMatch = line.match(/^(.*?)\s*\(Código:\s*([A-Za-z0-9-]+)\)/i);
    const nextLine = lines[i + 1] || '';
    const thirdLine = lines[i + 2] || '';
    const qtdeMatch = nextLine.match(/Qtde\.?:?\s*(\d[\d.,]*)/i) || line.match(/Qtde\.?:?\s*(\d[\d.,]*)/i);

    if (qtdeMatch && (codeMatch || (i > 0 && !/cnpj|total|tributos|chave/i.test(line)))) {
      const description = codeMatch ? codeMatch[1].trim() : line.replace(/Qtde\.?:?.*$/i, '').trim();
      if (!description || /qtde|vl\.\s*total|valor total/i.test(description)) continue;

      const quantity = parseBrNumber(qtdeMatch[1]) || 1;
      const unitMatch = nextLine.match(/UN:\s*([A-Za-z0-9]+)/i);
      const unit = unitMatch ? unitMatch[1].toUpperCase() : 'UN';
      const unitPriceMatch = nextLine.match(/Vl\.?\s*Unit\.?:?\s*(\d[\d.,]*)/i);
      const unitPrice = unitPriceMatch ? parseBrNumber(unitPriceMatch[1]) : 0;
      const totalMatch = thirdLine.match(/(\d[\d.,]*)$/) || nextLine.match(/Vl\.?\s*Total\s*:?\s*(\d[\d.,]*)/i);
      const totalPrice = totalMatch ? parseBrNumber(totalMatch[1]) : Number((quantity * unitPrice).toFixed(2));

      items.push({
        itemIndex: items.length + 1,
        code: codeMatch ? codeMatch[2].trim() : null,
        description,
        quantity,
        unit,
        unitPrice: unitPrice || (quantity > 0 ? Number((totalPrice / quantity).toFixed(2)) : 0),
        totalPrice,
      });
    }
  }

  if (items.length === 0) {
    throw new Error('Não foi possível identificar itens no texto colado.');
  }

  const total = Number(items.reduce((acc, it) => acc + it.totalPrice, 0).toFixed(2));
  return {
    accessKey: meta.accessKey,
    uf: meta.uf,
    rawQrUrl: meta.rawUrl,
    sourceType: 'sefaz',
    store: { cnpj, name: storeName, tradeName: storeName, address: null, city: null, state: meta.uf },
    issuedAt: new Date().toISOString(),
    totalAmount: total,
    discountAmount: 0,
    netAmount: total,
    itemsCount: items.length,
    paymentMethod: 'Não informado',
    items,
  };
}

export async function fetchReceiptStandalone(qrUrl: string): Promise<
  | { captchaRequired: true; message: string; qrMeta: QrMeta }
  | { captchaRequired: false; parsed: ParsedReceiptInput }
> {
  const meta = extractQrMetadataLocal(qrUrl);

  const infosimplesParsed = await fetchWithInfosimplesLocal(meta);
  if (infosimplesParsed) {
    return { captchaRequired: false, parsed: infosimplesParsed };
  }

  // Fallback: try direct SEFAZ page fetch
  const res = await fetch(meta.rawUrl, { redirect: 'follow' });
  const html = await res.text();
  if (/recaptcha|hcaptcha|captcha|sou humano|cf-turnstile/i.test(html)) {
    return {
      captchaRequired: true,
      message: `O portal da SEFAZ (${meta.uf}) solicitou verificação CAPTCHA.`,
      qrMeta: meta,
    };
  }

  const parsed = parseManualContentLocal(html, meta);
  parsed.store = await enrichStoreByCnpjLocal(parsed.store);
  return { captchaRequired: false, parsed };
}

export { enrichStoreByCnpjLocal };

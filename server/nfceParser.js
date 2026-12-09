const cheerio = require('cheerio');
const { DEMO_RECEIPTS } = require('./sampleData');
const { normalizeProductName, formatCnpj } = require('./nfceParserHelpers');
const { lookupWithConsultaDanfe } = require('./consultaDanfeProvider');
const { lookupWithInfosimples } = require('./infosimplesProvider');

const UF_BY_CODE = {
  '11': 'RO', '12': 'AC', '13': 'AM', '14': 'RR', '15': 'PA', '16': 'AP', '17': 'TO',
  '21': 'MA', '22': 'PI', '23': 'CE', '24': 'RN', '25': 'PB', '26': 'PE', '27': 'AL',
  '28': 'SE', '29': 'BA', '31': 'MG', '32': 'ES', '33': 'RJ', '35': 'SP', '41': 'PR',
  '42': 'SC', '43': 'RS', '50': 'MS', '51': 'MT', '52': 'GO', '53': 'DF',
};

function parseBrNumber(raw) {
  if (typeof raw === 'number') return raw;
  if (!raw) return 0;
  const cleaned = String(raw)
    .replace(/[^\d,.-]/g, '')
    .replace(/\.(?=\d{3}(?:,|$))/g, '')
    .replace(',', '.');
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : 0;
}

function decodeHtmlBuffer(buffer, contentType = '') {
  const ct = String(contentType).toLowerCase();
  let encoding = 'utf-8';
  if (ct.includes('iso-8859-1') || ct.includes('latin1') || ct.includes('windows-1252')) {
    encoding = 'windows-1252';
  } else {
    // Peek ASCII header for <meta charset="iso-8859-1">
    const asciiPreview = Buffer.from(buffer).subarray(0, 2048).toString('latin1').toLowerCase();
    if (asciiPreview.includes('iso-8859-1') || asciiPreview.includes('windows-1252')) {
      encoding = 'windows-1252';
    }
  }
  return new TextDecoder(encoding).decode(buffer);
}

function extractQrMetadata(qrUrl) {
  const trimmed = String(qrUrl || '').trim();
  if (!trimmed) {
    throw new Error('O conteúdo do QR Code está vazio.');
  }

  let urlObj;
  try {
    urlObj = new URL(trimmed);
  } catch {
    const keyOnly = trimmed.replace(/\D/g, '');
    if (keyOnly.length === 44) {
      return {
        rawUrl: trimmed,
        accessKey: keyOnly,
        uf: UF_BY_CODE[keyOnly.slice(0, 2)] || 'BR',
        portalHost: null,
        environment: 'producao',
        isDemo: Boolean(DEMO_RECEIPTS[keyOnly]),
      };
    }
    throw new Error('QR Code inválido: esperado uma URL de NFC-e da SEFAZ ou chave de 44 dígitos.');
  }

  const pParam = urlObj.searchParams.get('p') || '';
  const chNFeParam = urlObj.searchParams.get('chNFe') || '';

  let accessKey = '';
  let qrTotalValue = null;
  let environment = 'producao';

  if (pParam) {
    const parts = pParam.split('|');
    const candidate = (parts[0] || '').replace(/\D/g, '');
    if (candidate.length === 44) accessKey = candidate;
    if (parts[2] === '2') environment = 'homologacao';
    if (parts[4]) {
      const val = parseBrNumber(parts[4]);
      if (val > 0) qrTotalValue = val;
    }
  }

  if (!accessKey && chNFeParam) {
    const candidate = chNFeParam.replace(/\D/g, '');
    if (candidate.length === 44) accessKey = candidate;
  }

  if (!accessKey) {
    const match44 = trimmed.match(/\d{44}/);
    if (match44) accessKey = match44[0];
  }

  if (!accessKey) {
    throw new Error('Não foi possível identificar a chave de acesso (44 dígitos) da NFC-e no QR Code.');
  }

  const uf = UF_BY_CODE[accessKey.slice(0, 2)] || 'BR';
  const isDemo =
    urlObj.hostname === 'demo.comparadormercado.local' ||
    urlObj.protocol === 'demo:' ||
    Boolean(DEMO_RECEIPTS[accessKey]);

  return {
    rawUrl: trimmed,
    accessKey,
    uf,
    portalHost: urlObj.hostname,
    environment,
    qrTotalValue,
    isDemo,
  };
}

function parseSvrsLayout($) {
  const items = [];
  $('#tabResult tr').each((idx, row) => {
    const $row = $(row);
    const description = $row.find('.txtTit, .txtTit2').first().text().replace(/\s+/g, ' ').trim();
    if (!description) return;

    const codeText = $row.find('.RCod').first().text();
    const codeMatch = codeText.match(/Código:\s*([A-Za-z0-9-]+)/i);
    const productCode = codeMatch ? codeMatch[1].trim() : null;

    const qtdText = $row.find('.Rqtd').first().text();
    const qtdMatch = qtdText.match(/(\d[\d.,]*)/);
    const quantity = qtdMatch ? parseBrNumber(qtdMatch[1]) : 1;

    const unitText = $row.find('.RUN').first().text().replace(/UN:\s*/i, '').trim();
    const unit = unitText || 'UN';

    const unitPriceText = $row.find('.RvlUnit').first().text();
    const unitPriceMatch = unitPriceText.match(/(\d[\d.,]*)/);
    const unitPrice = unitPriceMatch ? parseBrNumber(unitPriceMatch[1]) : 0;

    const totalPriceText = $row.find('.valor').first().text();
    const totalPrice = parseBrNumber(totalPriceText) || Number((quantity * unitPrice).toFixed(2));

    items.push({
      itemIndex: idx + 1,
      code: productCode,
      description,
      normalizedName: normalizeProductName(description),
      quantity,
      unit,
      unitPrice,
      totalPrice,
    });
  });
  return items;
}

function parseMgLayout($) {
  const items = [];
  const rows = $('#myTable tr, table.table-striped tbody tr, table.table-hover tbody tr');
  rows.each((idx, row) => {
    const cells = $(row).find('td');
    if (cells.length < 3) return;

    const col0 = $(cells[0]).text().replace(/\s+/g, ' ').trim();
    const col1 = $(cells[1]).text().replace(/\s+/g, ' ').trim();
    const col2 = $(cells[2]).text().replace(/\s+/g, ' ').trim();
    const col3 = cells[3] ? $(cells[3]).text().replace(/\s+/g, ' ').trim() : '';

    if (!col0 || /descrição|produto/i.test(col0)) return;

    const codeMatch = col0.match(/\(Código:\s*([A-Za-z0-9-]+)\)/i);
    const productCode = codeMatch ? codeMatch[1].trim() : null;
    const description = col0.replace(/\(Código:[^)]+\)/i, '').trim();
    if (!description) return;

    const qtdMatch = col1.match(/(\d[\d.,]*)/);
    const quantity = qtdMatch ? parseBrNumber(qtdMatch[1]) : 1;

    const unitMatch = col2.match(/UN:\s*([A-Za-z0-9]+)/i);
    const unit = unitMatch ? unitMatch[1].toUpperCase() : col2.replace(/UN:/i, '').trim() || 'UN';

    const totalMatch = (col3 || col2).match(/(\d[\d.,]*)$/);
    const totalPrice = totalMatch ? parseBrNumber(totalMatch[1]) : 0;
    const unitPrice = quantity > 0 ? Number((totalPrice / quantity).toFixed(2)) : totalPrice;

    items.push({
      itemIndex: idx + 1,
      code: productCode,
      description,
      normalizedName: normalizeProductName(description),
      quantity,
      unit,
      unitPrice,
      totalPrice,
    });
  });
  return items;
}

function parseSefazHtml(html, meta) {
  const $ = cheerio.load(html);
  const fullText = $('body').text();

  // Detect CAPTCHA or anti-bot block
  if (
    /recaptcha|hcaptcha|captcha|sou humano|verificação de segurança|cf-turnstile/i.test(fullText) &&
    $('#tabResult tr').length === 0 &&
    $('#myTable tr').length === 0
  ) {
    const err = new Error(
      `O portal da SEFAZ (${meta.uf}) solicitou verificação CAPTCHA para esta consulta.`
    );
    err.code = 'CAPTCHA_REQUIRED';
    throw err;
  }

  const storeName =
    $('#u20').first().text().trim() ||
    $('.txtTopo').first().text().trim() ||
    $('div.txtCenter > div.txtTopo').first().text().trim() ||
    $('h4, h3').first().text().replace(/\s+/g, ' ').trim() ||
    'Estabelecimento Não Identificado';

  const centerTexts = [];
  $('.txtCenter .text, .txtCenter div, .panel-body div, p').each((_, el) => {
    const txt = $(el).text().replace(/\s+/g, ' ').trim();
    if (txt) centerTexts.push(txt);
  });

  const cnpjMatch = fullText.match(/CNPJ[:\s]*(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/i);
  const cnpj = cnpjMatch
    ? formatCnpj(cnpjMatch[1])
    : formatCnpj(meta.accessKey.slice(6, 20));

  const addressCandidate =
    centerTexts.find(
      (t) =>
        t.length < 180 &&
        /,\s*\d+|rua|av\.|avenida|estrada|rod\.|praça|cep/i.test(t) &&
        !/cnpj/i.test(t)
    ) || '';

  // Try SVRS/ENCAT layout first, then MG/Bootstrap layout
  let items = parseSvrsLayout($);
  if (items.length === 0) {
    items = parseMgLayout($);
  }

  if (items.length === 0) {
    throw new Error(
      `Não foi possível extrair os itens da página da SEFAZ (${meta.uf}). O layout deste portal pode exigir ajuste.`
    );
  }

  // Totals
  let totalAmount = 0;
  let discountAmount = 0;
  let netAmount = 0;
  let paymentMethod = 'Não informado';

  $('#totalNota #linhaTotal').each((_, el) => {
    const label = $(el).find('label').text().toLowerCase();
    const val = parseBrNumber($(el).find('.totalNumb').text());
    if (label.includes('valor total')) totalAmount = val;
    else if (label.includes('desconto')) discountAmount = val;
    else if (label.includes('valor a pagar')) netAmount = val;
    else if (label.includes('forma de pagamento')) {
      const nextLabel = $(el).next().find('label.tx').text().trim();
      if (nextLabel) paymentMethod = nextLabel;
    }
  });

  if (!totalAmount && meta.qrTotalValue) {
    totalAmount = meta.qrTotalValue;
  }

  const computedSum = items.reduce((acc, it) => acc + it.totalPrice, 0);
  if (!totalAmount) totalAmount = Number(computedSum.toFixed(2));
  if (!netAmount) netAmount = Number((totalAmount - discountAmount).toFixed(2));

  const dateMatch = fullText.match(/(\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}:\d{2})/);
  let issuedAt = new Date().toISOString();
  if (dateMatch) {
    const [d, t] = dateMatch[1].split(/\s+/);
    const [day, month, year] = d.split('/');
    issuedAt = `${year}-${month}-${day}T${t}`;
  }

  return {
    accessKey: meta.accessKey,
    uf: meta.uf,
    rawQrUrl: meta.rawUrl,
    sourceType: 'sefaz',
    store: {
      cnpj,
      name: storeName,
      tradeName: storeName,
      address: addressCandidate,
      city: null,
      state: meta.uf,
    },
    issuedAt,
    totalAmount,
    discountAmount,
    netAmount,
    itemsCount: items.length,
    paymentMethod,
    items,
  };
}

async function fetchAndParseNfce(qrUrl) {
  const meta = extractQrMetadata(qrUrl);

  if (meta.isDemo && DEMO_RECEIPTS[meta.accessKey]) {
    const demo = DEMO_RECEIPTS[meta.accessKey];
    return {
      accessKey: demo.accessKey,
      uf: demo.uf,
      rawQrUrl: meta.rawUrl,
      sourceType: 'demo',
      store: demo.store,
      issuedAt: demo.issuedAt,
      totalAmount: demo.totalAmount,
      discountAmount: demo.discountAmount,
      netAmount: demo.netAmount,
      itemsCount: demo.items.length,
      paymentMethod: demo.paymentMethod,
      items: demo.items.map((it, idx) => ({
        itemIndex: idx + 1,
        code: it.code,
        description: it.description,
        normalizedName: normalizeProductName(it.description),
        quantity: it.quantity,
        unit: it.unit,
        unitPrice: it.unitPrice,
        totalPrice: it.totalPrice,
      })),
    };
  }

  // Try Consulta DANFE API automatically for NF-e (model 55) if API key is configured
  const danfeResult = await lookupWithConsultaDanfe(meta);
  if (danfeResult) {
    return danfeResult;
  }

  // Try Infosimples API for NFC-e (model 65) if INFOSIMPLES_TOKEN is configured
  const infosimplesResult = await lookupWithInfosimples(meta);
  if (infosimplesResult) {
    return infosimplesResult;
  }

  if (!/^https?:\/\//i.test(meta.rawUrl)) {
    throw new Error(
      'Para consultar uma nota real na SEFAZ, o QR Code deve conter a URL http/https completa da nota.'
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  let html;
  try {
    const response = await fetch(meta.rawUrl, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
      },
    });
    if (!response.ok) {
      throw new Error(`SEFAZ (${meta.uf}) retornou status HTTP ${response.status}`);
    }
    const buffer = await response.arrayBuffer();
    html = decodeHtmlBuffer(buffer, response.headers.get('content-type') || '');
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error(`Tempo esgotado ao consultar o portal da SEFAZ (${meta.uf}).`);
    }
    throw new Error(`Falha ao consultar SEFAZ (${meta.uf}): ${err.message}`);
  } finally {
    clearTimeout(timeout);
  }

  const parsed = parseSefazHtml(html, meta);
  parsed.rawHtml = html;
  return parsed;
}

function parseSefazPlainText(text, meta) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    throw new Error('O texto colado está vazio.');
  }

  const cnpjMatch = text.match(/CNPJ[:\s]*(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})/i);
  const cnpj = cnpjMatch ? formatCnpj(cnpjMatch[1]) : formatCnpj(meta.accessKey.slice(6, 20));

  const storeName =
    lines.find(
      (l) =>
        l.length > 3 &&
        !/cnpj|documento auxiliar|nfce|nfc-e|nota fiscal|chave de acesso|http/i.test(l)
    ) || `Estabelecimento CNPJ ${cnpj}`;

  const addressCandidate =
    lines.find(
      (l) =>
        l.length < 180 &&
        /,\s*\d+|rua|av\.|avenida|estrada|rod\.|praça|cep/i.test(l) &&
        !/cnpj/i.test(l)
    ) || '';

  const items = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Pattern 1: "PRODUTO (Código: 123)" followed by "Qtde.: 2 UN: UN Vl. Unit.: 10,00"
    const codeMatch = line.match(/^(.*?)\s*\(Código:\s*([A-Za-z0-9-]+)\)/i);
    const nextLine = lines[i + 1] || '';
    const thirdLine = lines[i + 2] || '';

    const qtdeMatch =
      nextLine.match(/Qtde\.?:?\s*(\d[\d.,]*)/i) ||
      line.match(/Qtde\.?:?\s*(\d[\d.,]*)/i);

    if (qtdeMatch && (codeMatch || (i > 0 && !/cnpj|total|tributos|chave/i.test(line)))) {
      const description = codeMatch
        ? codeMatch[1].trim()
        : line.replace(/Qtde\.?:?.*$/i, '').trim();
      if (!description || /qtde|vl\.\s*total|valor total/i.test(description)) continue;

      const quantity = parseBrNumber(qtdeMatch[1]) || 1;
      const unitMatch = nextLine.match(/UN:\s*([A-Za-z0-9]+)/i);
      const unit = unitMatch ? unitMatch[1].toUpperCase() : 'UN';
      const unitPriceMatch = nextLine.match(/Vl\.?\s*Unit\.?:?\s*(\d[\d.,]*)/i);
      const unitPrice = unitPriceMatch ? parseBrNumber(unitPriceMatch[1]) : 0;

      const totalMatch =
        thirdLine.match(/(\d[\d.,]*)$/) ||
        nextLine.match(/Vl\.?\s*Total\s*:?\s*(\d[\d.,]*)/i);
      const totalPrice = totalMatch
        ? parseBrNumber(totalMatch[1])
        : Number((quantity * unitPrice).toFixed(2));

      items.push({
        itemIndex: items.length + 1,
        code: codeMatch ? codeMatch[2].trim() : null,
        description,
        normalizedName: normalizeProductName(description),
        quantity,
        unit,
        unitPrice: unitPrice || (quantity > 0 ? Number((totalPrice / quantity).toFixed(2)) : 0),
        totalPrice,
      });
    }
  }

  if (items.length === 0) {
    throw new Error(
      'Não foi possível identificar itens no texto colado. Certifique-se de copiar todo o conteúdo da página da nota na SEFAZ.'
    );
  }

  const computedSum = Number(items.reduce((acc, it) => acc + it.totalPrice, 0).toFixed(2));
  const totalMatch = text.match(/Valor\s+(?:a\s+pagar|total)\s*R?\$?:?\s*(\d[\d.,]*)/i);
  const netAmount = totalMatch ? parseBrNumber(totalMatch[1]) : computedSum;

  return {
    accessKey: meta.accessKey,
    uf: meta.uf,
    rawQrUrl: meta.rawUrl,
    sourceType: 'sefaz',
    store: {
      cnpj,
      name: storeName,
      tradeName: storeName,
      address: addressCandidate,
      city: null,
      state: meta.uf,
    },
    issuedAt: new Date().toISOString(),
    totalAmount: netAmount,
    discountAmount: 0,
    netAmount,
    itemsCount: items.length,
    paymentMethod: 'Não informado',
    items,
  };
}

module.exports = {
  extractQrMetadata,
  parseSefazHtml,
  parseSefazPlainText,
  decodeHtmlBuffer,
  fetchAndParseNfce,
  normalizeProductName,
  formatCnpj,
};

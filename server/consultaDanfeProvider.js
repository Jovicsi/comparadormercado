const cheerio = require('cheerio');
const { formatCnpj, normalizeProductName } = require('./nfceParserHelpers');

const BASE_URL = 'https://app.consultadanfe.com/api/ext/v1';

function parseNfeXml(xmlString, meta) {
  const $ = cheerio.load(xmlString, { xmlMode: true });

  const emit = $('emit').first();
  const cnpj = formatCnpj(emit.find('CNPJ').first().text().trim() || meta.accessKey.slice(6, 20));
  const name = emit.find('xNome').first().text().trim() || 'Estabelecimento';
  const tradeName = emit.find('xFant').first().text().trim() || name;

  const ender = emit.find('enderEmit').first();
  const street = ender.find('xLgr').text().trim();
  const num = ender.find('nro').text().trim();
  const bairro = ender.find('xBairro').text().trim();
  const city = ender.find('xMun').text().trim();
  const state = ender.find('UF').text().trim() || meta.uf;
  const address = [street && `${street}${num ? `, ${num}` : ''}`, bairro, city && `${city} - ${state}`]
    .filter(Boolean)
    .join(' - ');

  const issuedAt = $('ide > dhEmi').first().text().trim() || new Date().toISOString();
  const totalAmount = parseFloat($('total > ICMSTot > vProd').first().text() || '0') || 0;
  const discountAmount = parseFloat($('total > ICMSTot > vDesc').first().text() || '0') || 0;
  const netAmount = parseFloat($('total > ICMSTot > vNF').first().text() || '0') || totalAmount;

  const items = [];
  $('det').each((idx, el) => {
    const $det = $(el);
    const prod = $det.find('prod').first();
    const description = prod.find('xProd').first().text().trim();
    if (!description) return;

    const code = prod.find('cEAN').first().text().trim() || prod.find('cProd').first().text().trim() || null;
    const quantity = parseFloat(prod.find('qCom').first().text() || '1') || 1;
    const unit = prod.find('uCom').first().text().trim().toUpperCase() || 'UN';
    const unitPrice = parseFloat(prod.find('vUnCom').first().text() || '0') || 0;
    const totalPrice = parseFloat(prod.find('vProd').first().text() || '0') || Number((quantity * unitPrice).toFixed(2));

    items.push({
      itemIndex: idx + 1,
      code: code === 'SEM GTIN' ? null : code,
      description,
      normalizedName: normalizeProductName(description),
      quantity,
      unit,
      unitPrice,
      totalPrice,
    });
  });

  if (items.length === 0) {
    throw new Error('XML retornado pelo Consulta DANFE não contém itens.');
  }

  return {
    accessKey: meta.accessKey,
    uf: state,
    rawQrUrl: meta.rawUrl,
    sourceType: 'sefaz',
    store: {
      cnpj,
      name,
      tradeName,
      address,
      city: city || null,
      state,
    },
    issuedAt,
    totalAmount: totalAmount || netAmount,
    discountAmount,
    netAmount,
    itemsCount: items.length,
    paymentMethod: 'NF-e',
    items,
  };
}

async function lookupWithConsultaDanfe(meta) {
  const apiKey = process.env.CONSULTA_DANFE_API_KEY;
  if (!apiKey) return null;

  // Consulta DANFE /lookup supports models 55 (NF-e), 57 (CT-e), 58 (MDF-e) — not model 65 (NFC-e)
  const model = meta.accessKey.slice(20, 22);
  if (model !== '55') {
    return null;
  }

  const res = await fetch(`${BASE_URL}/lookup`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Api-Key': apiKey,
    },
    body: JSON.stringify({ access_key: meta.accessKey }),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.detail || `Consulta DANFE retornou erro ${res.status}`);
  }

  const data = await res.json();
  if (!data.xml_base64) {
    throw new Error('Consulta DANFE não retornou o XML da nota.');
  }

  const xmlString = Buffer.from(data.xml_base64, 'base64').toString('utf-8');
  return parseNfeXml(xmlString, meta);
}

module.exports = {
  lookupWithConsultaDanfe,
  parseNfeXml,
};

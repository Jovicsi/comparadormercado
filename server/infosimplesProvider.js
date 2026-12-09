const { formatCnpj, normalizeProductName } = require('./nfceParserHelpers');

const INFOSIMPLES_NFCE_URL = 'https://api.infosimples.com/api/v2/consultas/sefaz/nfce';

function toNumber(val) {
  if (typeof val === 'number') return val;
  if (!val) return 0;
  const cleaned = String(val)
    .replace(/[^\d,.-]/g, '')
    .replace(/\.(?=\d{3}(?:,|$))/g, '')
    .replace(',', '.');
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : 0;
}

function mapInfosimplesResponse(payload, meta) {
  const doc = Array.isArray(payload.data) ? payload.data[0] : payload.data;
  if (!doc) {
    throw new Error('Infosimples não retornou dados para esta nota.');
  }

  const emitente = doc.emitente || {};
  const info = doc.informacoes_nota || {};
  const produtos = Array.isArray(doc.produtos) ? doc.produtos : [];
  const pagamentos = Array.isArray(doc.formas_pagamento) ? doc.formas_pagamento : [];

  const cnpj = formatCnpj(emitente.cnpj || meta.accessKey.slice(6, 20));
  const storeName =
    emitente.nome_razao_social ||
    emitente.razao_social ||
    emitente.nome ||
    `Estabelecimento CNPJ ${cnpj}`;

  const items = produtos.map((p, idx) => {
    const description = String(p.nome || p.descricao || `Item ${idx + 1}`).trim();
    const quantity = toNumber(p.normalizado_quantidade ?? p.quantidade) || 1;
    const unit = String(p.unidade || 'UN').trim().toUpperCase();
    const unitPrice = toNumber(p.normalizado_valor_unitario ?? p.valor_unitario);
    const totalPrice =
      toNumber(
        p.normalizado_valor_total_produto ??
          p.normalizado_valor_total_do_produto ??
          p.valor_total_produto ??
          p.valor_total_do_produto
      ) || Number((quantity * unitPrice).toFixed(2));

    return {
      itemIndex: idx + 1,
      code: p.codigo ? String(p.codigo).trim() : null,
      description,
      normalizedName: normalizeProductName(description),
      quantity,
      unit,
      unitPrice: unitPrice || (quantity > 0 ? Number((totalPrice / quantity).toFixed(2)) : 0),
      totalPrice,
    };
  });

  if (items.length === 0) {
    throw new Error('Nenhum item retornado pela Infosimples para esta nota.');
  }

  const computedSum = Number(items.reduce((acc, it) => acc + it.totalPrice, 0).toFixed(2));
  const totalAmount = toNumber(doc.normalizado_valor_total ?? doc.valor_total) || computedSum;
  const discountAmount = toNumber(doc.normalizado_valor_desconto ?? doc.valor_desconto) || 0;
  const netAmount =
    toNumber(doc.normalizado_valor_a_pagar ?? doc.valor_a_pagar) ||
    Number((totalAmount - discountAmount).toFixed(2));

  let issuedAt = new Date().toISOString();
  if (info.data_emissao) {
    const dateMatch = String(info.data_emissao).match(/(\d{2})\/(\d{2})\/(\d{4})/);
    if (dateMatch) {
      const timeStr = info.hora_emissao && /\d{2}:\d{2}/.test(info.hora_emissao)
        ? info.hora_emissao
        : '12:00:00';
      issuedAt = `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}T${timeStr}`;
    } else {
      issuedAt = String(info.data_emissao);
    }
  }

  const paymentMethod = pagamentos[0]?.forma_pagamento || 'Não informado';

  return {
    accessKey: meta.accessKey,
    uf: meta.uf,
    rawQrUrl: meta.rawUrl,
    sourceType: 'sefaz',
    store: {
      cnpj,
      name: storeName,
      tradeName: emitente.nome_fantasia || storeName,
      address: emitente.endereco || '',
      city: emitente.municipio || null,
      state: emitente.uf || meta.uf,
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

async function lookupWithInfosimples(meta) {
  const token = process.env.INFOSIMPLES_TOKEN;
  if (!token) return null;

  const body = new URLSearchParams({
    token,
    nfce: meta.accessKey,
    timeout: '60',
  });

  const res = await fetch(INFOSIMPLES_NFCE_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });

  const json = await res.json();
  if (json.code !== 200) {
    throw new Error(
      `Infosimples (${json.code}): ${json.code_message || 'Falha ao consultar NFC-e na SEFAZ.'}`
    );
  }

  return mapInfosimplesResponse(json, meta);
}

module.exports = {
  lookupWithInfosimples,
  mapInfosimplesResponse,
};

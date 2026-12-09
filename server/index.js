const path = require('path');
const fs = require('fs');
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envPath);
}

const express = require('express');
const cors = require('cors');
const db = require('./db');
const {
  fetchAndParseNfce,
  extractQrMetadata,
  normalizeProductName,
  parseSefazHtml,
  parseSefazPlainText,
  formatCnpj,
} = require('./nfceParser');
const { enrichStore, fetchCnpjData } = require('./cnpjEnricher');
const { standardizeProduct, computeTokenSimilarity, categorizeProduct } = require('./productStandardizer');
const { DEMO_RECEIPTS } = require('./sampleData');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json({ limit: '1mb' }));

function resolveCanonicalProduct(description) {
  const std = standardizeProduct(description);

  const alias = db
    .prepare('SELECT target_canonical_id AS targetId FROM product_aliases WHERE alias_key = ?')
    .get(std.canonicalKey);
  if (alias) return alias.targetId;

  const exact = db
    .prepare('SELECT id, display_name AS displayName FROM canonical_products WHERE canonical_key = ?')
    .get(std.canonicalKey);
  if (exact) return exact.id;

  const candidates = db
    .prepare('SELECT id, measure, tokens_json FROM canonical_products WHERE COALESCE(measure, \'\') = ?')
    .all(std.measure || '');

  let bestMatch = null;
  let bestScore = 0;
  for (const cand of candidates) {
    let candTokens = [];
    try {
      candTokens = JSON.parse(cand.tokens_json || '[]');
    } catch {
      candTokens = [];
    }
    const score = computeTokenSimilarity(std.tokens, candTokens);
    if (score >= 0.8 && score > bestScore) {
      bestScore = score;
      bestMatch = cand;
    }
  }

  if (bestMatch) return bestMatch.id;

  const category = categorizeProduct(`${std.displayName} ${description}`);
  const inserted = db
    .prepare(
      `INSERT INTO canonical_products (canonical_key, display_name, category, measure, tokens_json)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(std.canonicalKey, std.displayName, category, std.measure || null, JSON.stringify(std.tokens));

  return inserted.lastInsertRowid;
}

function getFullReceiptById(id) {
  const receipt = db
    .prepare(
      `SELECT r.id, r.access_key AS accessKey, r.uf, r.raw_qr_url AS rawQrUrl,
              r.issued_at AS issuedAt, r.total_amount AS totalAmount,
              r.discount_amount AS discountAmount, r.net_amount AS netAmount,
              r.items_count AS itemsCount, r.payment_method AS paymentMethod,
              r.source_type AS sourceType, r.created_at AS createdAt,
              s.id AS storeId, s.cnpj AS storeCnpj, s.name AS storeName,
              s.trade_name AS storeTradeName, s.address AS storeAddress,
              s.city AS storeCity, s.state AS storeState
       FROM receipts r
       JOIN stores s ON s.id = r.store_id
       WHERE r.id = ?`
    )
    .get(id);

  if (!receipt) return null;

  const rawItems = db
    .prepare(
      `SELECT ri.id, ri.item_index AS itemIndex, ri.product_code AS code,
              ri.description, ri.normalized_name AS normalizedName,
              ri.canonical_product_id AS canonicalProductId,
              cp.display_name AS canonicalName,
              ri.quantity, ri.unit, ri.unit_price AS unitPrice, ri.total_price AS totalPrice
       FROM receipt_items ri
       LEFT JOIN canonical_products cp ON cp.id = ri.canonical_product_id
       WHERE ri.receipt_id = ?
       ORDER BY ri.item_index ASC`
    )
    .all(id);

  const prevSameStoreStmt = db.prepare(
    `SELECT ri.unit_price AS unitPrice, r.issued_at AS issuedAt
     FROM receipt_items ri
     JOIN receipts r ON r.id = ri.receipt_id
     WHERE ri.canonical_product_id = ?
       AND r.store_id = ?
       AND r.id != ?
       AND (r.issued_at < ? OR (r.issued_at = ? AND r.id < ?))
     ORDER BY r.issued_at DESC, r.id DESC
     LIMIT 1`
  );

  const cheapestOtherStmt = db.prepare(
    `SELECT ri.unit_price AS unitPrice, r.issued_at AS issuedAt, s.trade_name AS storeName
     FROM receipt_items ri
     JOIN receipts r ON r.id = ri.receipt_id
     JOIN stores s ON s.id = r.store_id
     WHERE ri.canonical_product_id = ?
       AND r.store_id != ?
     ORDER BY ri.unit_price ASC, r.issued_at DESC
     LIMIT 1`
  );

  const items = rawItems.map((it) => {
    let previousSameStore = null;
    let cheapestOtherStore = null;

    if (it.canonicalProductId) {
      const prev = prevSameStoreStmt.get(
        it.canonicalProductId,
        receipt.storeId,
        receipt.id,
        receipt.issuedAt,
        receipt.issuedAt,
        receipt.id
      );
      if (prev && prev.unitPrice > 0) {
        const diff = Number((it.unitPrice - prev.unitPrice).toFixed(2));
        const diffPercent = Number(((diff / prev.unitPrice) * 100).toFixed(1));
        previousSameStore = {
          unitPrice: prev.unitPrice,
          issuedAt: prev.issuedAt,
          diff,
          diffPercent,
        };
      }

      const other = cheapestOtherStmt.get(it.canonicalProductId, receipt.storeId);
      if (other && other.unitPrice < it.unitPrice) {
        cheapestOtherStore = {
          storeName: other.storeName,
          unitPrice: other.unitPrice,
          issuedAt: other.issuedAt,
          savings: Number((it.unitPrice - other.unitPrice).toFixed(2)),
        };
      }
    }

    return {
      ...it,
      previousSameStore,
      cheapestOtherStore,
    };
  });

  return {
    id: receipt.id,
    accessKey: receipt.accessKey,
    uf: receipt.uf,
    rawQrUrl: receipt.rawQrUrl,
    issuedAt: receipt.issuedAt,
    totalAmount: receipt.totalAmount,
    discountAmount: receipt.discountAmount,
    netAmount: receipt.netAmount,
    itemsCount: receipt.itemsCount,
    paymentMethod: receipt.paymentMethod,
    sourceType: receipt.sourceType,
    createdAt: receipt.createdAt,
    store: {
      id: receipt.storeId,
      cnpj: receipt.storeCnpj,
      name: receipt.storeName,
      tradeName: receipt.storeTradeName,
      address: receipt.storeAddress,
      city: receipt.storeCity,
      state: receipt.storeState,
    },
    items,
  };
}

const saveReceiptTransaction = db.transaction((parsed) => {
  const existingStore = db
    .prepare('SELECT id FROM stores WHERE cnpj = ?')
    .get(parsed.store.cnpj);

  let storeId;
  if (existingStore) {
    storeId = existingStore.id;
  } else {
    const storeResult = db
      .prepare(
        `INSERT INTO stores (cnpj, name, trade_name, address, city, state)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        parsed.store.cnpj,
        parsed.store.name,
        parsed.store.tradeName || parsed.store.name,
        parsed.store.address || null,
        parsed.store.city || null,
        parsed.store.state || parsed.uf
      );
    storeId = storeResult.lastInsertRowid;
  }

  const receiptResult = db
    .prepare(
      `INSERT INTO receipts (
        access_key, uf, raw_qr_url, store_id, issued_at,
        total_amount, discount_amount, net_amount, items_count,
        payment_method, source_type, raw_html
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      parsed.accessKey,
      parsed.uf,
      parsed.rawQrUrl,
      storeId,
      parsed.issuedAt,
      parsed.totalAmount,
      parsed.discountAmount,
      parsed.netAmount,
      parsed.itemsCount,
      parsed.paymentMethod,
      parsed.sourceType || 'sefaz',
      parsed.rawHtml || null
    );

  const receiptId = receiptResult.lastInsertRowid;
  const insertItem = db.prepare(
    `INSERT INTO receipt_items (
      receipt_id, item_index, product_code, description,
      normalized_name, canonical_product_id, quantity, unit, unit_price, total_price
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const item of parsed.items) {
    const canonicalId = resolveCanonicalProduct(item.description);
    insertItem.run(
      receiptId,
      item.itemIndex,
      item.code || null,
      item.description,
      item.normalizedName,
      canonicalId,
      item.quantity,
      item.unit,
      item.unitPrice,
      item.totalPrice
    );
  }

  return receiptId;
});

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', service: 'comparador-mercado-api' });
});

app.get('/api/demo-qrs', (_req, res) => {
  const demos = Object.values(DEMO_RECEIPTS).map((d) => ({
    accessKey: d.accessKey,
    storeName: d.store.tradeName,
    totalAmount: d.netAmount,
    itemsCount: d.items.length,
    qrUrl: `https://demo.comparadormercado.local/nfce?p=${d.accessKey}|2|1|1|${d.netAmount.toFixed(2)}`,
  }));
  res.json({ demos });
});

app.post('/api/receipts/scan', async (req, res) => {
  let meta;
  try {
    const { qrUrl } = req.body || {};
    meta = extractQrMetadata(qrUrl);

    const existing = db
      .prepare('SELECT id FROM receipts WHERE access_key = ?')
      .get(meta.accessKey);

    if (existing) {
      return res.json({
        alreadyExists: true,
        receipt: getFullReceiptById(existing.id),
      });
    }

    const parsed = await fetchAndParseNfce(qrUrl);
    if (parsed.sourceType !== 'demo') {
      parsed.store = await enrichStore(parsed.store);
    }
    const newId = saveReceiptTransaction(parsed);

    return res.status(201).json({
      alreadyExists: false,
      receipt: getFullReceiptById(newId),
    });
  } catch (err) {
    if (err.code === 'CAPTCHA_REQUIRED' && meta) {
      return res.json({
        captchaRequired: true,
        message: err.message,
        qrMeta: {
          accessKey: meta.accessKey,
          uf: meta.uf,
          cnpj: formatCnpj(meta.accessKey.slice(6, 20)),
          rawQrUrl: meta.rawUrl,
          qrTotalValue: meta.qrTotalValue || null,
        },
      });
    }
    return res.status(400).json({
      error: err.message || 'Erro ao processar QR Code da nota fiscal.',
    });
  }
});

app.post('/api/receipts/import-manual', async (req, res) => {
  try {
    const { qrUrl, content } = req.body || {};
    const meta = extractQrMetadata(qrUrl);

    const existing = db
      .prepare('SELECT id FROM receipts WHERE access_key = ?')
      .get(meta.accessKey);

    if (existing) {
      return res.json({
        alreadyExists: true,
        receipt: getFullReceiptById(existing.id),
      });
    }

    const trimmed = String(content || '').trim();
    const isHtml = /<(?:html|table|tr|div|body)\b/i.test(trimmed);
    const parsed = isHtml
      ? parseSefazHtml(trimmed, meta)
      : parseSefazPlainText(trimmed, meta);
    parsed.store = await enrichStore(parsed.store);

    const newId = saveReceiptTransaction(parsed);
    return res.status(201).json({
      alreadyExists: false,
      receipt: getFullReceiptById(newId),
    });
  } catch (err) {
    return res.status(400).json({
      error: err.message || 'Erro ao importar conteúdo da nota fiscal.',
    });
  }
});

app.get('/api/receipts', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT r.id, r.access_key AS accessKey, r.uf, r.issued_at AS issuedAt,
              r.total_amount AS totalAmount, r.discount_amount AS discountAmount,
              r.net_amount AS netAmount, r.items_count AS itemsCount,
              r.payment_method AS paymentMethod, r.source_type AS sourceType,
              r.created_at AS createdAt,
              s.id AS storeId, s.cnpj AS storeCnpj, s.name AS storeName,
              s.trade_name AS storeTradeName, s.address AS storeAddress
       FROM receipts r
       JOIN stores s ON s.id = r.store_id
       ORDER BY r.issued_at DESC, r.id DESC`
    )
    .all();

  res.json({ receipts: rows });
});

app.get('/api/receipts/:id', (req, res) => {
  const receipt = getFullReceiptById(Number(req.params.id));
  if (!receipt) {
    return res.status(404).json({ error: 'Nota fiscal não encontrada.' });
  }
  return res.json({ receipt });
});

app.delete('/api/receipts/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT id FROM receipts WHERE id = ?').get(id);
  if (!existing) {
    return res.status(404).json({ error: 'Nota fiscal não encontrada.' });
  }

  const deleteTx = db.transaction(() => {
    db.prepare('DELETE FROM receipts WHERE id = ?').run(id);
    db.prepare(
      'DELETE FROM canonical_products WHERE id NOT IN (SELECT DISTINCT canonical_product_id FROM receipt_items WHERE canonical_product_id IS NOT NULL)'
    ).run();
    db.prepare('DELETE FROM stores WHERE id NOT IN (SELECT DISTINCT store_id FROM receipts)').run();
  });

  deleteTx();
  return res.json({ ok: true });
});

app.get('/api/prices/compare', (req, res) => {
  const rawQuery = String(req.query.q || '').trim();
  const normalized = normalizeProductName(rawQuery);
  const stdQuery = rawQuery ? standardizeProduct(rawQuery).tokens.join(' ') : '';

  const rows = db
    .prepare(
      `SELECT ri.description, ri.normalized_name AS normalizedName, ri.product_code AS code,
              ri.canonical_product_id AS canonicalProductId,
              cp.display_name AS canonicalName, cp.measure,
              ri.unit, ri.unit_price AS unitPrice, ri.quantity, ri.total_price AS totalPrice,
              r.issued_at AS issuedAt, s.id AS storeId, s.trade_name AS storeName, s.address AS storeAddress
       FROM receipt_items ri
       JOIN receipts r ON r.id = ri.receipt_id
       JOIN stores s ON s.id = r.store_id
       LEFT JOIN canonical_products cp ON cp.id = ri.canonical_product_id
       ${
         normalized
           ? `WHERE ri.normalized_name LIKE ? OR cp.display_name LIKE ? OR cp.canonical_key LIKE ?`
           : ''
       }
       ORDER BY r.issued_at DESC, ri.id DESC`
    )
    .all(
      ...(normalized
        ? [`%${normalized}%`, `%${stdQuery || normalized}%`, `%${(stdQuery || normalized).replace(/\s+/g, '_')}%`]
        : [])
    );

  // Group by canonicalProductId and keep latest price per store
  const groups = new Map();
  for (const row of rows) {
    const key = row.canonicalProductId || row.normalizedName;
    if (!groups.has(key)) {
      groups.set(key, {
        canonicalProductId: row.canonicalProductId,
        displayName: row.canonicalName || row.description,
        measure: row.measure || null,
        unit: row.unit,
        storesMap: new Map(),
      });
    }
    const group = groups.get(key);
    if (!group.storesMap.has(row.storeId)) {
      group.storesMap.set(row.storeId, {
        storeId: row.storeId,
        storeName: row.storeName,
        storeAddress: row.storeAddress,
        originalDescription: row.description,
        unitPrice: row.unitPrice,
        unit: row.unit,
        issuedAt: row.issuedAt,
      });
    }
  }

  const products = Array.from(groups.values())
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
        category: categorizeProduct(g.displayName),
        measure: g.measure,
        cheapestStoreName: cheapest.storeName,
        cheapestPrice: cheapest.unitPrice,
        highestPrice: highest.unitPrice,
        savingsPercent,
        storesCount: stores.length,
        stores,
      };
    })
    .sort((a, b) => b.storesCount - a.storesCount || a.displayName.localeCompare(b.displayName))
    .slice(0, 200);

  res.json({ products });
});

app.post('/api/products/merge', (req, res) => {
  try {
    const { sourceCanonicalId, targetCanonicalId, newDisplayName } = req.body || {};
    const sourceId = Number(sourceCanonicalId);
    const targetId = Number(targetCanonicalId);

    if (!sourceId || !targetId || sourceId === targetId) {
      return res.status(400).json({ error: 'Selecione dois produtos distintos para mesclar.' });
    }

    const source = db
      .prepare('SELECT id, canonical_key AS canonicalKey FROM canonical_products WHERE id = ?')
      .get(sourceId);
    const target = db
      .prepare('SELECT id FROM canonical_products WHERE id = ?')
      .get(targetId);

    if (!source || !target) {
      return res.status(404).json({ error: 'Produto não encontrado para mesclagem.' });
    }

    const mergeTx = db.transaction(() => {
      db.prepare('UPDATE product_aliases SET target_canonical_id = ? WHERE target_canonical_id = ?').run(
        targetId,
        sourceId
      );
      db.prepare(
        `INSERT INTO product_aliases (alias_key, target_canonical_id)
         VALUES (?, ?)
         ON CONFLICT(alias_key) DO UPDATE SET target_canonical_id = excluded.target_canonical_id`
      ).run(source.canonicalKey, targetId);

      db.prepare('UPDATE receipt_items SET canonical_product_id = ? WHERE canonical_product_id = ?').run(
        targetId,
        sourceId
      );

      if (newDisplayName && String(newDisplayName).trim()) {
        db.prepare('UPDATE canonical_products SET display_name = ? WHERE id = ?').run(
          String(newDisplayName).trim(),
          targetId
        );
      }

      db.prepare('DELETE FROM canonical_products WHERE id = ?').run(sourceId);
    });

    mergeTx();
    return res.json({ ok: true, targetCanonicalId: targetId });
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Erro ao mesclar produtos.' });
  }
});

app.get('/api/analytics/monthly', (req, res) => {
  const storeIdFilter = req.query.storeId ? Number(req.query.storeId) : null;

  const monthlyTotals = db
    .prepare(
      `SELECT strftime('%Y-%m', issued_at) AS month,
              COUNT(*) AS receiptsCount,
              COALESCE(SUM(net_amount), 0) AS totalSpent,
              COALESCE(SUM(items_count), 0) AS totalItems
       FROM receipts
       WHERE issued_at IS NOT NULL
       GROUP BY strftime('%Y-%m', issued_at)
       ORDER BY month DESC
       LIMIT 6`
    )
    .all();

  const allItems = db
    .prepare(
      `SELECT ri.canonical_product_id AS canonicalProductId,
              cp.display_name AS canonicalName,
              ri.description,
              ri.unit,
              ri.unit_price AS unitPrice,
              r.id AS receiptId,
              r.issued_at AS issuedAt,
              s.id AS storeId,
              s.trade_name AS storeName
       FROM receipt_items ri
       JOIN receipts r ON r.id = ri.receipt_id
       JOIN stores s ON s.id = r.store_id
       JOIN canonical_products cp ON cp.id = ri.canonical_product_id
       ${storeIdFilter ? 'WHERE s.id = ?' : ''}
       ORDER BY r.issued_at ASC, r.id ASC`
    )
    .all(...(storeIdFilter ? [storeIdFilter] : []));

  // Track price evolution for each (storeId, canonicalProductId)
  const historyMap = new Map();
  for (const row of allItems) {
    const key = `${row.storeId}:${row.canonicalProductId}`;
    if (!historyMap.has(key)) historyMap.set(key, []);
    historyMap.get(key).push(row);
  }

  const priceChanges = [];
  for (const entries of historyMap.values()) {
    if (entries.length < 2) continue;
    const prev = entries[entries.length - 2];
    const curr = entries[entries.length - 1];
    // Skip duplicate scans on the exact same receipt/timestamp with identical price unless > 0 entries
    if (prev.receiptId === curr.receiptId) continue;

    const diff = Number((curr.unitPrice - prev.unitPrice).toFixed(2));
    const diffPercent = prev.unitPrice > 0 ? Number(((diff / prev.unitPrice) * 100).toFixed(1)) : 0;
    const status = diff > 0 ? 'up' : diff < 0 ? 'down' : 'same';

    priceChanges.push({
      canonicalProductId: curr.canonicalProductId,
      productName: curr.canonicalName || curr.description,
      storeId: curr.storeId,
      storeName: curr.storeName,
      unit: curr.unit,
      previousPrice: prev.unitPrice,
      previousDate: prev.issuedAt,
      currentPrice: curr.unitPrice,
      currentDate: curr.issuedAt,
      diff,
      diffPercent,
      status,
    });
  }

  // Sort biggest absolute percentage changes first
  priceChanges.sort((a, b) => Math.abs(b.diffPercent) - Math.abs(a.diffPercent));

  const stores = db
    .prepare('SELECT id, trade_name AS tradeName FROM stores ORDER BY trade_name ASC')
    .all();

  res.json({
    monthlyTotals,
    priceChanges,
    stores,
  });
});

app.get('/api/stats', (_req, res) => {
  const stats = db
    .prepare(
      `SELECT COUNT(*) AS totalReceipts,
              COALESCE(SUM(net_amount), 0) AS totalSpent,
              COALESCE(SUM(items_count), 0) AS totalItems,
              (SELECT COUNT(*) FROM stores) AS totalStores
       FROM receipts`
    )
    .get();
  res.json(stats);
});

async function backfillExistingStores() {
  const candidates = db
    .prepare(
      `SELECT id, cnpj, name, trade_name, address, city, state
       FROM stores
       WHERE trade_name IS NULL OR trade_name = name OR city IS NULL`
    )
    .all();

  const updateStmt = db.prepare(
    `UPDATE stores
     SET trade_name = COALESCE(?, trade_name),
         address = COALESCE(NULLIF(address, ''), ?),
         city = COALESCE(city, ?),
         state = COALESCE(state, ?)
     WHERE id = ?`
  );

  for (const store of candidates) {
    const info = await fetchCnpjData(store.cnpj);
    if (info) {
      updateStmt.run(info.tradeName, info.address, info.city, info.state, store.id);
    }
  }
}

function backfillCanonicalProducts() {
  const missing = db
    .prepare('SELECT id, description FROM receipt_items WHERE canonical_product_id IS NULL')
    .all();

  if (missing.length > 0) {
    const updateStmt = db.prepare('UPDATE receipt_items SET canonical_product_id = ? WHERE id = ?');
    const runBatch = db.transaction(() => {
      for (const row of missing) {
        const canonicalId = resolveCanonicalProduct(row.description);
        updateStmt.run(canonicalId, row.id);
      }
    });
    runBatch();
  }

  // Refresh categories on existing canonical_products
  const allCanonical = db.prepare('SELECT id, display_name AS displayName, category FROM canonical_products').all();
  const updateCat = db.prepare('UPDATE canonical_products SET category = ? WHERE id = ?');
  const catTx = db.transaction(() => {
    for (const cp of allCanonical) {
      const cat = categorizeProduct(cp.displayName);
      if (cp.category !== cat) {
        updateCat.run(cat, cp.id);
      }
    }
  });
  catTx();
}

app.listen(PORT, () => {
  console.log(`Comparador Mercado API rodando em http://localhost:${PORT}`);
  backfillCanonicalProducts();
  backfillExistingStores().catch(() => {});
});

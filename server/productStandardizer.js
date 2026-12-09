const ABBREVIATION_MAP = {
  LTE: 'LEITE',
  IOG: 'IOGURTE',
  BEB: 'BEBIDA',
  ISOT: 'ISOTONICA',
  ISOTON: 'ISOTONICA',
  LAC: 'LACTEA',
  LACF: 'ZERO LACTOSE',
  ZLAC: 'ZERO LACTOSE',
  Z: 'ZERO',
  W: 'PROTEIN',
  WHEY: 'PROTEIN',
  PROT: 'PROTEIN',
  VDE: 'VERDE',
  CAM: 'CAMPO',
  ITAM: 'ITAMBE',
  JUNG: 'JUNGLE',
  DETERG: 'DETERGENTE',
  LIQ: 'LIQUIDO',
  AMAC: 'AMACIANTE',
  SH: 'SHAMPOO',
  SAB: 'SABONETE',
  HIDRAT: 'HIDRATANTE',
  CR: 'CREME',
  ESC: 'ESCOVA',
  BOV: 'BOVINO',
  RESF: 'RESFRIADO',
  RESFRIA: 'RESFRIADO',
  CH: 'CHOCOLATE',
  CHOC: 'CHOCOLATE',
  KIND: 'KINDER',
  INTEG: 'INTEGRAL',
  REFOR: 'REFORCADO',
  REF: 'REFIL',
  BCO: 'BRANCO',
  MILI: 'MILI',
  HIG: 'HIGIENICO',
  ALGOD: 'ALGODAO',
  HIDROF: 'HIDROFILO',
  TRAD: 'TRADICIONAL',
  ACUC: 'ACUCAR',
  REFIN: 'REFINADO',
  GLIC: 'GLICERINADO',
  ODORIZ: 'ODORIZADOR',
  MILAG: 'MILAGROSO',
  CREM: 'CREMOSO',
  LIMP: 'LIMPADOR',
  EXT: 'EXTRAORDINARIO',
  NUTRI: 'NUTRICAO',
  STA: 'SANTA',
  QUAD: 'QUADRADA',
  REQ: 'REQUEIJAO',
  DESNAT: 'DESNATADO',
  BISC: 'BISCOITO',
  BOL: 'BOLACHA',
  MARG: 'MARGARINA',
  MANT: 'MANTEIGA',
  MAION: 'MAIONESE',
  REFRIG: 'REFRIGERANTE',
  REFR: 'REFRIGERANTE',
  SUC: 'SUCO',
  ACHOC: 'ACHOCOLATADO',
  FGO: 'FRANGO',
  PEITO: 'PEITO',
  CONG: 'CONGELADO',
  MAC: 'MACARRAO',
  ESPAG: 'ESPAGUETE',
  EXTR: 'EXTRATO',
  MOL: 'MOLHO',
  TOM: 'TOMATE',
  AZ: 'AZEITE',
  AZEIT: 'AZEITONA',
  FRG: 'FRANGO',
  PRES: 'PRESUNTO',
  MUSS: 'MUSSARELA',
  QJO: 'QUEIJO',
  QUEIJ: 'QUEIJO',
  FAR: 'FARINHA',
  TRG: 'TRIGO',
  ARR: 'ARROZ',
  FEIJ: 'FEIJAO',
  CAF: 'CAFE',
  TORR: 'TORRADO',
  COND: 'CONDENSADO',
  DESINF: 'DESINFETANTE',
  SANIT: 'SANITARIA',
  PAP: 'PAPEL',
  CONDIC: 'CONDICIONADOR',
  DESOD: 'DESODORANTE',
  CERV: 'CERVEJA',
  CRV: 'CERVEJA',
};

// Packaging/noise words that vary between supermarkets
const NOISE_TOKENS = new Set([
  'FR', 'GL', 'TP', 'PC', 'SC', 'UN', 'DP', 'CJ', 'FD', 'BR', 'PT', 'LT',
  'OF', 'ESP', 'DE', 'DA', 'DO', 'DAS', 'DOS', 'E', 'COM', 'C',
  'M', 'USO', 'T', 'AC', 'L', 'P', 'G', 'FIT',
]);

// Flavor/variant words that one market may omit while another includes
const FLAVOR_TOKENS = new Set([
  'CHOCOLATE', 'MORANGO', 'BAUNILHA', 'COCO', 'AVEIA', 'MENTA',
  'CLEAR', 'NEUTRO', 'AZUL', 'FLORAL', 'TRADICIONAL',
]);

function stripAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

function extractMeasure(text) {
  const normalized = stripAccents(text).replace(',', '.');
  const matches = [...normalized.matchAll(/\b(\d+(?:\.\d+)?)\s*(ML|L|KG|G|UN|F)\b/g)];

  let chosen = null;
  let stripped = normalized;

  if (matches.length > 0) {
    // Prefer ML/L/KG over small nutrition grams like "15G" or "23G"
    const candidates = matches.map((m) => {
      let value = parseFloat(m[1]);
      let unit = m[2];
      if (unit === 'ML' && value >= 1000 && value % 1000 === 0) {
        value = value / 1000;
        unit = 'L';
      } else if (unit === 'G' && value >= 1000 && value % 1000 === 0) {
        value = value / 1000;
        unit = 'KG';
      }
      const isNutrition = unit === 'G' && value <= 35 && matches.some((o) => o[2] === 'ML' || o[2] === 'L');
      return { raw: m[0], value, unit, isNutrition };
    });

    chosen = candidates.find((c) => !c.isNutrition) || candidates[0];
    for (const c of candidates) {
      if (c.isNutrition || c === chosen) {
        stripped = stripped.replace(c.raw, ' ');
      }
    }
    return {
      measure: `${chosen.value}${chosen.unit}`,
      numericSize: String(chosen.value),
      stripped,
    };
  }

  // Fallback: bare pack size number like "250", "480", "500"
  const bareMatch = normalized.match(/\b(100|150|180|200|240|250|300|350|390|400|450|480|500|600|750|900|1000)\b/);
  if (bareMatch) {
    stripped = normalized.replace(bareMatch[0], ' ');
    return {
      measure: null,
      numericSize: bareMatch[1],
      stripped,
    };
  }

  return { measure: null, numericSize: null, stripped };
}

function toDisplayCase(words) {
  return words
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

function standardizeProduct(description) {
  const { measure, numericSize, stripped } = extractMeasure(description);

  const preCleaned = stripped
    .replace(/\bZ\s+LAC\b/g, 'ZERO LACTOSE')
    .replace(/\bL\+P-?\b/g, ' ')
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const rawTokens = preCleaned.split(' ').filter(Boolean);
  const expandedTokens = [];

  for (const tok of rawTokens) {
    if (NOISE_TOKENS.has(tok)) continue;
    if (tok.length === 1 && !/^\d$/.test(tok)) continue;

    const mapped = ABBREVIATION_MAP[tok] || tok;
    for (const part of mapped.split(' ')) {
      if (part && !NOISE_TOKENS.has(part)) {
        expandedTokens.push(part);
      }
    }
  }

  const deduped = expandedTokens.filter((t, i) => i === 0 || t !== expandedTokens[i - 1]);
  const coreTokens = deduped.filter((t) => !FLAVOR_TOKENS.has(t));

  const sizeLabel = measure || (numericSize ? `${numericSize}` : '');
  const keyTokens = [...deduped];
  if (sizeLabel) keyTokens.push(sizeLabel);

  const canonicalKey = keyTokens.join('_') || stripAccents(description).replace(/\W+/g, '_');
  const displayName = toDisplayCase(deduped) + (sizeLabel ? ` ${sizeLabel}` : '');

  return {
    canonicalKey,
    displayName: displayName.trim() || description,
    measure: numericSize || measure || null,
    tokens: coreTokens.length > 0 ? coreTokens : deduped,
  };
}

function tokenMatches(a, b) {
  return a === b || (a.length >= 4 && b.startsWith(a)) || (b.length >= 4 && a.startsWith(b));
}

/**
 * Similarity score [0..1] between two standardized core token lists.
 * Uses overlap coefficient (containment) blended with Dice so abbreviated descriptions
 * (e.g. "Bebida Lactea Protein Itambe") match fuller ones ("Bebida Lactea Itambe Protein 250ML Choc").
 */
function computeTokenSimilarity(tokensA, tokensB) {
  if (!tokensA.length || !tokensB.length) return 0;

  let matchesA = 0;
  for (const a of tokensA) {
    if (tokensB.some((b) => tokenMatches(a, b))) matchesA += 1;
  }

  let matchesB = 0;
  for (const b of tokensB) {
    if (tokensA.some((a) => tokenMatches(a, b))) matchesB += 1;
  }

  const minLen = Math.min(tokensA.length, tokensB.length);
  const containment = Math.min(matchesA, matchesB) / minLen;
  const dice = (matchesA + matchesB) / (tokensA.length + tokensB.length);

  // Require at least 3 matching core tokens (or all tokens if <= 2) for high confidence
  if (minLen >= 3 && Math.min(matchesA, matchesB) < 3) {
    return dice * 0.7;
  }

  return Math.max(dice, containment * 0.92);
}

const CATEGORY_RULES = [
  {
    category: 'Limpeza',
    keywords: [
      'DETERGENTE', 'LAVA ROUPAS', 'TIRA MANCHAS', 'AMACIANTE', 'SABAO',
      'LIMPADOR', 'DESINFETANTE', 'ODORIZADOR', 'SACO LIXO', 'SANITARIA',
      'VANISH', 'YPE', 'CIF', 'GLADE', 'LUVA', 'ESPONJA', 'ALCOOL', 'PANO',
    ],
  },
  {
    category: 'Higiene & Beleza',
    keywords: [
      'SABONETE', 'SHAMPOO', 'CONDICIONADOR', 'CREME DENTAL', 'ESCOVA DENTAL',
      'PAPEL HIGIENICO', 'TOALHA PAPEL', 'ALGODAO', 'DESODORANTE',
      'COLGATE', 'ELSEVE', 'SORRISO', 'FARNESE',
    ],
  },
  {
    category: 'Mercearia',
    keywords: [
      'ARROZ', 'FEIJAO', 'ACUCAR', 'SAL', 'PAO', 'MACARRAO', 'ESPAGUETE',
      'PENNE', 'ERVILHA', 'LENTILHA', 'GRAO BICO', 'AVEIA', 'FLOCOS',
      'GRANOLA', 'MILHO', 'PIPOCA', 'KETCHUP', 'MOLHO', 'PASSATA', 'EXTRATO',
      'OLEO', 'AZEITE', 'FARINHA', 'BISCOITO', 'BOLACHA', 'CHOCOLATE',
      'KINDER', 'PACOQUITA', 'MAIONESE', 'CHICLE', 'TRIDENT', 'BALA', 'BOMBOM',
      'ATUM', 'SARDINHA', 'PALMITO', 'AZEITONA', 'CREME LEITE', 'LEITE CONDENSADO', 'LEITE PO',
    ],
  },
  {
    category: 'Bebidas',
    keywords: [
      'LEITE', 'BEBIDA', 'ISOTONICA', 'SUCO', 'REFRIGERANTE', 'AGUA MINERAL',
      'AGUA COM GAS', 'AGUA SEM GAS', 'CERVEJA', 'CAFE', 'ACHOCOLATADO', 'JUNGLE',
    ],
  },
  {
    category: 'Açougue & Frios',
    keywords: [
      'PERNIL', 'SUINO', 'ACEM', 'BOVINO', 'FRANGO', 'FGO', 'PEITO', 'FIGADO',
      'MOELA', 'COXA', 'SOBRECOXA', 'LINGUICA', 'COSTELA', 'ALCATRA', 'PATINHO',
      'PICANHA', 'CARNE', 'PEIXE', 'TILAPIA', 'BACON', 'SALSICHA',
      'QUEIJO', 'REQUEIJAO', 'PRESUNTO', 'MUSSARELA', 'MANTEIGA', 'MARGARINA', 'IOGURTE',
    ],
  },
  {
    category: 'Hortifruti',
    keywords: [
      'BANANA', 'MACA', 'LARANJA', 'TOMATE', 'BATATA', 'CEBOLA', 'ALHO',
      'LIMAO', 'FRUTA', 'ABOBORA', 'CENOURA', 'VAGEM', 'BERINJELA', 'BROCOLIS',
      'INHAME', 'MARACUJA', 'ALFACE', 'CHUCHU', 'MAMAO', 'ABACAXI', 'PEPINO',
      'MELANCIA', 'UVA', 'PERA', 'GOIABA', 'MANGA', 'REPOLHO', 'COUVE',
      'BETERRABA', 'MANDIOCA', 'QUIABO', 'PIMENTAO',
    ],
  },
];

function categorizeProduct(name) {
  const upper = stripAccents(name);
  for (const rule of CATEGORY_RULES) {
    if (
      rule.keywords.some((kw) => {
        const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`\\b${escaped}\\b`).test(upper);
      })
    ) {
      return rule.category;
    }
  }
  return 'Outros';
}

module.exports = {
  standardizeProduct,
  computeTokenSimilarity,
  categorizeProduct,
};

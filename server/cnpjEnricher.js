function toTitleCase(str) {
  if (!str) return '';
  const minor = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
  return String(str)
    .toLowerCase()
    .split(/\s+/)
    .map((word, idx) => {
      if (idx > 0 && minor.has(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

async function fetchCnpjData(cnpj) {
  const digits = String(cnpj || '').replace(/\D/g, '');
  if (digits.length !== 14) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${digits}`, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 ComparadorMercado/1.0',
      },
    });
    if (!res.ok) return null;
    const data = await res.json();

    const rawFantasia = (data.nome_fantasia || '').trim();
    const rawRazao = (data.razao_social || '').trim();

    const street = [data.descricao_tipo_de_logradouro, data.logradouro]
      .filter(Boolean)
      .join(' ')
      .trim();
    const num = (data.numero || '').trim();
    const bairro = (data.bairro || '').trim();
    const city = (data.municipio || '').trim();
    const state = (data.uf || '').trim();

    const formattedAddress = [
      street && `${toTitleCase(street)}${num ? `, ${num}` : ''}`,
      bairro && toTitleCase(bairro),
      city && `${toTitleCase(city)} - ${state}`,
    ]
      .filter(Boolean)
      .join(' - ');

    return {
      tradeName: rawFantasia ? toTitleCase(rawFantasia) : null,
      legalName: rawRazao || null,
      city: city ? toTitleCase(city) : null,
      state: state || null,
      address: formattedAddress || null,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function enrichStore(store) {
  if (!store || !store.cnpj) return store;
  const info = await fetchCnpjData(store.cnpj);
  if (!info) return store;

  return {
    ...store,
    tradeName: info.tradeName || store.tradeName || store.name,
    address: store.address || info.address || null,
    city: store.city || info.city || null,
    state: store.state || info.state || null,
  };
}

module.exports = {
  fetchCnpjData,
  enrichStore,
  toTitleCase,
};

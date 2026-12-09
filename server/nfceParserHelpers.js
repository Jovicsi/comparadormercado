function normalizeProductName(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatCnpj(digits) {
  const clean = String(digits || '').replace(/\D/g, '');
  if (clean.length !== 14) return digits || '00.000.000/0000-00';
  return clean.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
}

module.exports = {
  normalizeProductName,
  formatCnpj,
};

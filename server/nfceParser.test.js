const test = require('node:test');
const assert = require('node:assert/strict');
const { extractQrMetadata, parseSefazHtml, decodeHtmlBuffer } = require('./nfceParser');

test('extracts UF and accessKey from SP SEFAZ QR URL', () => {
  const url =
    'https://www.nfce.fazenda.sp.gov.br/NFCeConsultaPublica/Paginas/ConsultaQRCode.aspx?p=35261112345678000190650010001234561000123456|2|1|1|A1B2C3D4';
  const meta = extractQrMetadata(url);
  assert.equal(meta.uf, 'SP');
  assert.equal(meta.accessKey, '35261112345678000190650010001234561000123456');
  assert.equal(meta.portalHost, 'www.nfce.fazenda.sp.gov.br');
  assert.equal(meta.environment, 'producao');
});

test('parses SVRS / SP NFC-e HTML layout', () => {
  const html = `
    <html><body>
      <div class="txtCenter">
        <div id="u20" class="txtTopo">SUPERMERCADO TESTE LTDA</div>
        <div class="text">CNPJ: 12.345.678/0001-90</div>
        <div class="text">Rua das Flores, 100 - Centro</div>
      </div>
      <table id="tabResult">
        <tr>
          <td>
            <span class="txtTit">CAFE PILAO 500G</span>
            <span class="RCod">(Código: 7894900011517)</span>
            <span class="Rqtd">Qtde.: 2</span>
            <span class="RUN">UN: UN</span>
            <span class="RvlUnit">Vl. Unit.: 18,90</span>
          </td>
          <td><span class="valor">37,80</span></td>
        </tr>
      </table>
      <div id="totalNota">
        <div id="linhaTotal"><label>Valor total R$:</label><span class="totalNumb">37,80</span></div>
        <div id="linhaTotal"><label>Valor a pagar R$:</label><span class="totalNumb">37,80</span></div>
      </div>
      <div>Emissão: 29/11/2026 14:20:00</div>
    </body></html>
  `;

  const meta = {
    accessKey: '35261112345678000190650010001234561000123456',
    uf: 'SP',
    rawUrl: 'https://www.nfce.fazenda.sp.gov.br/teste',
  };

  const parsed = parseSefazHtml(html, meta);
  assert.equal(parsed.store.name, 'SUPERMERCADO TESTE LTDA');
  assert.equal(parsed.store.cnpj, '12.345.678/0001-90');
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].description, 'CAFE PILAO 500G');
  assert.equal(parsed.items[0].quantity, 2);
  assert.equal(parsed.items[0].unitPrice, 18.9);
  assert.equal(parsed.items[0].totalPrice, 37.8);
  assert.equal(parsed.netAmount, 37.8);
});

test('parses Minas Gerais (MG) table layout', () => {
  const html = `
    <html><body>
      <h4>SUPERMERCADO MINAS BH</h4>
      <p>CNPJ: 98.765.432/0001-11</p>
      <table id="myTable">
        <tbody>
          <tr>
            <td>LEITE INTEGRAL ITAMBE 1L (Código: 7891234567890)</td>
            <td>Qtde total de ítens: 3</td>
            <td>UN: UN</td>
            <td>Valor total R$: 14,97</td>
          </tr>
        </tbody>
      </table>
    </body></html>
  `;

  const meta = {
    accessKey: '31261198765432000111650010000001111000000111',
    uf: 'MG',
    rawUrl: 'https://portalsped.fazenda.mg.gov.br/portalnfce/teste',
  };

  const parsed = parseSefazHtml(html, meta);
  assert.equal(parsed.uf, 'MG');
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].description, 'LEITE INTEGRAL ITAMBE 1L');
  assert.equal(parsed.items[0].code, '7891234567890');
  assert.equal(parsed.items[0].quantity, 3);
  assert.equal(parsed.items[0].totalPrice, 14.97);
  assert.equal(parsed.items[0].unitPrice, 4.99);
});

test('decodes ISO-8859-1 SEFAZ responses without garbling accents', () => {
  const latin1Bytes = Buffer.from('AÇÚCAR UNIÃO FEIJÃO', 'latin1');
  const decoded = decodeHtmlBuffer(latin1Bytes, 'text/html; charset=ISO-8859-1');
  assert.equal(decoded, 'AÇÚCAR UNIÃO FEIJÃO');
});

test('throws clear error when SEFAZ returns CAPTCHA', () => {
  const html = '<html><body><div class="g-recaptcha">Verificação de segurança</div></body></html>';
  assert.throws(
    () =>
      parseSefazHtml(html, {
        accessKey: '35261112345678000190650010001234561000123456',
        uf: 'SP',
        rawUrl: 'https://www.nfce.fazenda.sp.gov.br/teste',
      }),
    /CAPTCHA/
  );
});

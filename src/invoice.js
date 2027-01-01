const { taka, groupCard, showDate } = require('./shared/calc');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Receipt printers leave a margin on both sides, so the text area is narrower than the paper.
const TEXT_WIDTH = { 80: 70, 58: 46 };

function invoiceHtml(o, s) {
  const group = (type, title) => {
    const items = o.items.filter((i) => i.type === type);
    if (!items.length) return '';
    return `<tr><th colspan="2" class="grp">${title}</th></tr>${items.map((i) => `
      <tr><td>${esc(i.name)}${i.label ? ` (${esc(i.label)})` : ''}<br><small>${i.qty} x ${taka(i.price)}</small></td>
      <td class="r">${taka(i.price * i.qty)}</td></tr>`).join('')}`;
  };
  const row = (a, b, cls = '') => `<tr class="${cls}"><td>${a}</td><td class="r">${b}</td></tr>`;
  const time = new Date(o.created_at.replace(' ', 'T')).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(o.no)}</title><style>
    @page { margin: 0; }
    * { box-sizing: border-box; }
    html, body { margin: 0; background: #fff; color: #000; }
    body { width: ${TEXT_WIDTH[s.paper]}mm; padding: 2mm 0 4mm 2mm; font: ${s.paper === 58 ? 11 : 13}px/1.35 'Segoe UI', 'Nirmala UI', sans-serif; overflow-wrap: anywhere; }
    h1 { font-size: 1.45em; line-height: 1.15; margin: 0 0 1mm; }
    .c { text-align: center; } .r { text-align: right; white-space: nowrap; vertical-align: top; }
    small { font-size: .9em; }
    table { width: 100%; border-collapse: collapse; }
    td { padding: .6mm 0; vertical-align: top; }
    .line { border-top: 1px dashed #000; margin: 2mm 0; }
    .grp { text-align: left; padding: 1.5mm 0 .5mm; border-bottom: 1px solid #000; }
    .total td { font-size: 1.35em; font-weight: 700; padding: 1mm 0; }
    .void { border: 2px solid #000; font-weight: 700; text-align: center; margin: 2mm 0; }
  </style></head><body>
    <div class="c"><h1>${esc(s.companyName)}</h1>
      ${s.companyAddress ? `<div>${esc(s.companyAddress)}</div>` : ''}
      ${s.companyPhone ? `<div>Phone: ${esc(s.companyPhone)}</div>` : ''}</div>
    <div class="line"></div>
    ${o.status === 'paid' ? '' : '<div class="void">CANCELLED</div>'}
    <div><b>${esc(o.no)}</b></div><div>${showDate(o.created_at)} ${time}</div>
    ${o.customer_name ? `<div>Customer: ${esc(o.customer_name)}</div><div>Phone: ${esc(o.customer_phone)}</div>` : ''}
    ${o.customer_address ? `<div>Address: ${esc(o.customer_address)}</div>` : ''}
    ${o.note ? `<div><b>Note: ${esc(o.note)}</b></div>` : ''}
    <table>${group('dine', 'DINE IN')}${group('parcel', 'PARCEL')}</table>
    <div class="line"></div>
    <table>
      ${row('Subtotal', taka(o.subtotal))}
      ${o.given ? row(`Discount${o.given_percent ? ` ${o.given_percent}%` : ''}`, `-${taka(o.given)}`) : ''}
      ${o.coupon ? row(`Coupon card<br><small>**** ${esc(groupCard(o.voucher_number).slice(-4))}</small>`, `-${taka(o.coupon)}`) : ''}
      ${o.vat ? row(`VAT ${o.vat_rate}%`, taka(o.vat)) : ''}
      ${row('TOTAL', `Tk ${taka(o.total)}`, 'total')}
      ${row(`Paid (${esc(o.pay_method)})`, taka(o.received))}
      ${o.received > o.total ? row('Change', taka(o.received - o.total)) : ''}
    </table>
    ${s.invoiceFooter ? `<div class="line"></div><div class="c">${esc(s.invoiceFooter)}</div>` : ''}
  </body></html>`;
}

// Real bank card size (85.6 x 54 mm), so it fits a card holder after cutting.
function cardHtml(dataUrl) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>@page { margin: 10mm; } body { margin: 0; }
    img { width: 85.6mm; height: 53.98mm; display: block; }</style></head><body><img src="${esc(dataUrl)}"></body></html>`;
}

module.exports = { invoiceHtml, cardHtml };

/** The item numbers on paper, to keep beside the till. A4, two columns. */
import { formatMoney } from './money.js';

const safe = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function numberListHtml({ shop, groups, numbers }) {
    const row = (i) => `<tr><td class="n">${safe(numbers[i.id])}</td><td>${safe(i.name)}</td><td class="p">${safe(formatMoney(Number(i.pos_price != null ? i.pos_price : i.price) || 0, shop))}</td></tr>`;
    const sections = groups.map((g) => [g.name, g.items.filter((i) => i.is_available !== false && String(numbers[i.id] || '').trim())]).filter(([, items]) => items.length)
        .map(([name, items]) => `<section><h2>${safe(name)}</h2><table>${items.map(row).join('')}</table></section>`).join('');
    return `<!doctype html><html><head><meta charset="utf-8"><title>Item numbers</title><style>
@page{size:A4;margin:12mm}body{font:12pt system-ui,sans-serif;color:#000;margin:0}h1{font-size:18pt;margin:0}p{margin:2mm 0 5mm}
main{columns:2;column-gap:10mm}h2{font-size:12pt;margin:0 0 1mm;border-bottom:1.5pt solid #000;break-after:avoid}section{margin-bottom:5mm}
table{width:100%;border-collapse:collapse}tr{break-inside:avoid}td{padding:1mm 0;border-bottom:.5pt solid #bbb;vertical-align:top}.n{font-weight:800;font-size:14pt;width:14mm}.p{text-align:right;white-space:nowrap;padding-left:3mm}
</style></head><body><h1>${safe(shop?.name || 'Menu')}: item numbers</h1><p>Type the number, then Enter. For three, type 3 * and the number.</p><main>${sections}</main></body></html>`;
}

export function printNumberList(list) {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
    frame.srcdoc = numberListHtml(list);
    frame.onload = () => {
        frame.contentWindow.focus();
        frame.contentWindow.print();
        setTimeout(() => frame.remove(), 60000);   // the print window may still be reading it
    };
    document.body.appendChild(frame);
}

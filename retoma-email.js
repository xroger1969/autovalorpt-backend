const htmlEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => htmlEntities[char]);

function isPhotoLink(value) {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function buildRetomaEmail(record) {
  const vehicle = [record.marca, record.modelo].filter(Boolean).join(' ');
  const reference = `Retoma #${record.id}`;
  const subject = `${reference} — ${vehicle}`.replace(/[\r\n]+/g, ' ');
  const mileage = record.km == null ? '' : `${Number(record.km).toLocaleString('pt-PT')} km`;
  const summary = [record.ano, mileage, record.combustivel].filter(Boolean).join(' · ');
  const fields = [
    ['Nome', record.nome], ['Telemóvel', record.contacto],
    ['E-mail', record.email], ['Observações', record.observacoes]
  ].filter(([, value]) => value);
  const photos = Array.isArray(record.fotos) ? record.fotos.filter(isPhotoLink) : [];
  const buttons = photos.map((url, i) =>
    `<a href="${escapeHtml(url)}" style="display:inline-block;margin:0 6px 8px 0;padding:13px 18px;border-radius:8px;background:#075e56;color:#ffffff;font:600 16px/20px Arial,sans-serif;text-decoration:none;">Ver foto ${i + 1}</a>`
  ).join(' ');
  const details = fields.map(([label, value]) =>
    `<p style="margin:0 0 6px;"><strong>${label}</strong> · ${escapeHtml(value).replace(/\r?\n/g, '<br>')}</p>`
  ).join('');
  const html = `<!doctype html>
<html lang="pt-PT"><body style="margin:0;background:#ffffff;color:#132537;font:16px/1.5 Arial,sans-serif;">
  <div style="max-width:560px;margin:0 auto;padding:20px 16px;overflow-wrap:anywhere;">
    <p style="margin:0;color:#526473;">${escapeHtml(reference)} · AutoValorPT</p>
    <h1 style="margin:4px 0;font-size:24px;line-height:1.2;">${escapeHtml(vehicle)}</h1>
    <p style="margin:0 0 18px;">${escapeHtml(summary)}</p>
    ${photos.length ? `<h2 style="margin:0 0 8px;font-size:18px;">Fotografias (${photos.length})</h2><div style="margin:0 0 12px;">${buttons}</div>` : ''}
    ${details}
  </div>
</body></html>`;
  const text = [reference, vehicle, summary, ...fields.map(([label, value]) => `${label}: ${value}`),
    ...photos.map((url, i) => `Foto ${i + 1}: ${url}`)].filter(Boolean).join('\n');
  return { subject, html, text };
}

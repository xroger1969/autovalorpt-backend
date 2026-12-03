import { randomUUID } from 'node:crypto';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { createClient } from '@supabase/supabase-js';

const app = express();
app.use(cors({ origin: ['https://xroger1969.github.io', 'http://localhost:5500'] }));
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 6 * 1024 * 1024, files: 10, fields: 22, fieldSize: 16000, parts: 34 }
});
const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false }
});
const bucket = db.storage.from('avaliacoes');
const columns = 'id, nome, email, contacto, marca, modelo, ano, km, combustivel, observacoes, fotos, notificado';
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const clean = value => typeof value === 'string' ? value.trim() : '';

const photoTypes = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic',
  heif: 'image/heif', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif' };
function photoType(file) {
  if (/^image\//i.test(file.mimetype)) return file.mimetype;
  if (file.mimetype && file.mimetype !== 'application/octet-stream') return '';
  const extension = file.originalname.split('.').pop().toLowerCase();
  return Object.hasOwn(photoTypes, extension) ? photoTypes[extension] : '';
}

function vehicleDetails(fields) {
  const notes = clean(fields.observacoes);
  const extras = [['Matrícula', fields.matricula], ['Versão', fields.versao], ['Caixa', fields.caixa]];
  const lines = extras.filter(([label, value]) => clean(value) && !notes.includes(`${label}: ${clean(value)}`))
    .map(([label, value]) => `${label}: ${clean(value)}`);
  return {
    nome: clean(fields.nome), email: clean(fields.email), contacto: clean(fields.contacto),
    marca: clean(fields.marca), modelo: clean(fields.modelo), combustivel: clean(fields.combustivel),
    ano: Number(clean(fields.ano) || NaN), km: Number(clean(fields.km) || NaN),
    observacoes: [notes, ...lines].filter(Boolean).join('\n') || null
  };
}

async function existingReceipt(key) {
  const result = await db.from('avaliacoes').select(columns).eq('chave_pedido', key).maybeSingle();
  if (result.error) throw result.error;
  return result.data;
}

async function notify(record) {
  if (record.notificado) return true;
  if (!process.env.RESEND_API_KEY || !process.env.NOTIFY_EMAIL_FROM || !process.env.NOTIFY_EMAIL_TO) return false;
  try {
    const details = [
      `Retoma #${record.id}`, `${record.marca} ${record.modelo} · ${record.ano} · ${record.km} km`,
      record.combustivel, record.nome, record.contacto, record.email, record.observacoes, ...(record.fotos || [])
    ].filter(Boolean).join('\n');
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json',
        'Idempotency-Key': `retoma-autovalorpt-${record.id}` },
      body: JSON.stringify({ from: process.env.NOTIFY_EMAIL_FROM, to: process.env.NOTIFY_EMAIL_TO,
        subject: `Retoma #${record.id} — ${record.marca} ${record.modelo}`, text: details })
    });
    if (!response.ok) {
      console.warn('Aviso de retoma pendente', record.id, response.status);
      return false;
    }
    const update = await db.from('avaliacoes').update({ notificado: true }).eq('id', record.id);
    if (update.error) console.warn('Estado do aviso por confirmar', record.id);
    return true;
  } catch {
    console.warn('Aviso de retoma por confirmar', record.id);
    return false;
  }
}

async function discard(paths) {
  if (!paths.length) return;
  const result = await bucket.remove(paths).catch(() => ({ error: true }));
  if (result.error) console.warn('Limpeza pendente de fotografias de retoma');
}

async function save(key, details, files) {
  const previous = await existingReceipt(key);
  if (previous) return { record: previous, status: 200 };

  // Each attempt owns its own paths, even when two submissions arrive together.
  const paths = [], photos = [];
  const folder = randomUUID();
  try {
    for (const [index, file] of files.entries()) {
      const name = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-90) || 'foto';
      const path = `${folder}/${index + 1}-${name}`;
      paths.push(path);
      const uploaded = await bucket.upload(path, file.buffer, { contentType: photoType(file), upsert: false });
      if (uploaded.error) throw uploaded.error;
      const signed = await bucket.createSignedUrl(path, 7 * 24 * 3600);
      if (signed.error) throw signed.error;
      photos.push(signed.data.signedUrl);
    }
  } catch (error) {
    await discard(paths);
    throw error;
  }
  const inserted = await db.from('avaliacoes').insert({ ...details, chave_pedido: key, fotos: photos }).select(columns).single();
  if (!inserted.error) return { record: inserted.data, status: 201 };

  // A concurrent retry or a lost database response can both follow a successful insert.
  const saved = await existingReceipt(key);
  if (!saved || saved.fotos?.[0] !== photos[0]) await discard(paths);
  if (saved) return { record: saved, status: 200 };
  throw inserted.error;
}

app.get('/health', (req, res) => res.json({ ok: true }));
app.post('/api/avaliacoes', upload.array('fotos', 10), async (req, res) => {
  const fields = req.body || {};
  const data = vehicleDetails(fields);
  const key = fields.idempotencyKey === undefined ? randomUUID() : clean(fields.idempotencyKey);
  const files = req.files || [];
  if (!uuidV4.test(key) || !data.contacto || !data.marca || !data.modelo ||
      !Number.isInteger(data.km) || data.km < 0 || data.km > 9999999 ||
      !Number.isInteger(data.ano) || data.ano < 1886 || data.ano > new Date().getFullYear() + 1) {
    return res.status(400).json({ error: 'Confirma a marca, o modelo, o ano, os quilómetros e o contacto.' });
  }
  if (files.some(file => !file.size || !photoType(file))) {
    return res.status(400).json({ error: 'Escolhe fotografias da viatura em formato de imagem.' });
  }
  try {
    const { record, status } = await save(key, data, files);
    const notificado = await notify(record);
    return res.status(status).json({ ok: true, id: record.id, notificado });
  } catch (error) {
    console.error('Falha ao guardar avaliação', error.code || error.name || 'storage');
    return res.status(503).json({ error: 'Não foi possível confirmar o pedido. Podes tentar novamente.' });
  }
});
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof multer.MulterError) {
    return res.status(413).json({ error: 'Escolhe até 10 fotografias com o máximo de 6 MB cada.' });
  }
  return res.status(400).json({ error: 'Não foi possível ler o formulário. Revê os dados e tenta novamente.' });
});
const port = process.env.PORT || 3000;
app.listen(port, async () => {
  console.log('API running on', port);
  try {
    const [table, storage] = await Promise.all([
      db.from('avaliacoes').select('id,chave_pedido,notificado', { head: true }).limit(0),
      db.storage.getBucket('avaliacoes')
    ]);
    console.info('Retomas: acesso ao armazenamento', { tabela: !table.error,
      fotografiasPrivadas: !storage.error && storage.data?.public === false });
  } catch {
    console.warn('Retomas: acesso ao armazenamento por confirmar');
  }
});

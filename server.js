import express from "express";
import cors from "cors";
import multer from "multer";
import { createClient } from "@supabase/supabase-js";

const app = express();

// CORS aberto para já (depois fechamos ao teu domínio do GitHub Pages)
app.use(cors({
  origin: [
    "https://xroger1969.github.io",
    "http://localhost:5500"
  ]
}));


const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 6 * 1024 * 1024, files: 10 }
});

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } }
);

async function sendEmail(data) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from: process.env.NOTIFY_EMAIL_FROM,
      to: process.env.NOTIFY_EMAIL_TO,
      subject: `Novo pedido avaliação AutoValorPT — ${data.marca || ""} ${data.modelo || ""} ${data.ano || ""}`,
      html: `<h3>Novo pedido de avaliação</h3><pre>${JSON.stringify(data, null, 2)}</pre>`
    })
  });

  if (!res.ok) {
    const t = await res.text();
    throw new Error(`Resend falhou: ${t}`);
  }
}

app.get("/health", (req, res) => res.json({ ok: true }));

app.post("/api/avaliacoes", upload.array("fotos", 10), async (req, res) => {
  try {
    const dados = req.body;

    // Guardar primeiro na BD
    const insert = await supabase
      .from("avaliacoes")
      .insert([{
        nome: dados.nome,
        email: dados.email,
        contacto: dados.contacto,
        ano: Number(dados.ano),
        marca: dados.marca,
        modelo: dados.modelo,
        km: Number(dados.km),
        combustivel: dados.combustivel,
        observacoes: dados.observacoes || null,
        fotos: []
      }])
      .select("id")
      .single();

    if (insert.error) throw new Error(insert.error.message);

    const id = insert.data.id;

    // Upload fotos + links assinados
    const fotos = [];
    for (const file of (req.files || [])) {
      const safeName = (file.originalname || "foto.jpg").replace(/[^a-zA-Z0-9._-]/g, "_");
      const path = `${id}/${Date.now()}_${safeName}`;

      const up = await supabase.storage
        .from("avaliacoes")
        .upload(path, file.buffer, { contentType: file.mimetype, upsert: false });

      if (up.error) throw new Error(up.error.message);

      const link = await supabase.storage
        .from("avaliacoes")
        .createSignedUrl(path, 60 * 60 * 24 * 7);

      if (link.error) throw new Error(link.error.message);

      fotos.push(link.data.signedUrl);
    }

    // Atualizar BD com links
    const upd = await supabase
      .from("avaliacoes")
      .update({ fotos })
      .eq("id", id);

    if (upd.error) throw new Error(upd.error.message);

    // Email (garantido)
    await sendEmail({ ...dados, id, fotos });

    return res.status(201).json({ ok: true, id });

  } catch (e) {
    console.log(e);
    return res.status(500).json({ error: e.message || "Erro interno" });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log("API running on", port));

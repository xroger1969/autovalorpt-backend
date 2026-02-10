import express from "express";
import cors from "cors";
import multer from "multer";
import { createClient } from "@supabase/supabase-js";

const app = express();

app.use(cors());

const upload = multer({ storage: multer.memoryStorage() });

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

async function sendEmail(data) {

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from: process.env.NOTIFY_EMAIL_FROM,
      to: process.env.NOTIFY_EMAIL_TO,
      subject: "Novo pedido avaliação AutoValorPT",
      html: `<pre>${JSON.stringify(data,null,2)}</pre>`
    })
  });

}

app.post("/api/avaliacoes", upload.array("fotos"), async (req,res)=>{

  try{

    const dados = req.body;

    const insert = await supabase
      .from("avaliacoes")
      .insert([dados])
      .select()
      .single();

    const id = insert.data.id;

    let fotos = [];

    for(const file of req.files){

      const path = `${id}/${Date.now()}_${file.originalname}`;

      await supabase.storage
        .from("avaliacoes")
        .upload(path,file.buffer,{contentType:file.mimetype});

      const link = await supabase.storage
        .from("avaliacoes")
        .createSignedUrl(path,604800);

      fotos.push(link.data.signedUrl);

    }

    await supabase
      .from("avaliacoes")
      .update({fotos})
      .eq("id",id);

    await sendEmail({ ...dados, fotos });

    res.json({ok:true});

  }catch(e){

    console.log(e);
    res.status(500).json({error:e.message});

  }

});

app.listen(3000,()=>console.log("API running"));

const express = require("express");
const cors = require("cors");
const nodemailer = require("nodemailer");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));

// Carrega o catálogo de produtos do ficheiro produtos.json
function lerProdutos() {
  const caminho = path.join(__dirname, "produtos.json");
  return JSON.parse(fs.readFileSync(caminho, "utf8"));
}

// Configura o envio de e-mail via Gmail com Senha de App
const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.GMAIL_USER,
    pass: process.env.GMAIL_APP_PASSWORD
  }
});

// Cria uma cobrança Pix na API do Mercado Pago
app.post("/api/criar-pix", async (req, res) => {
  try {
    const { produtoId, emailCliente } = req.body;
    const produtos = lerProdutos();
    const produto = produtos.find((item) => String(item.id) === String(produtoId));

    if (!produto) {
      return res.status(404).json({ erro: "Produto não encontrado." });
    }

    if (!emailCliente) {
      return res.status(400).json({ erro: "E-mail do cliente é obrigatório." });
    }

    const respostaMP = await fetch("https://api.mercadopago.com/v1/payments", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${process.env.MP_ACCESS_TOKEN}`,
        "X-Idempotency-Key": `${Date.now()}-${produto.id}-${Math.random().toString(36).slice(2)}`
      },
      body: JSON.stringify({
        transaction_amount: Number(produto.preco),
        description: produto.nome,
        payment_method_id: "pix",
        payer: {
          email: emailCliente
        },
        metadata: {
          produto_id: produto.id,
          email_cliente: emailCliente
        }
      })
    });

    const dadosMP = await respostaMP.json();

    if (!respostaMP.ok) {
      return res.status(400).json({ erro: "Falha ao gerar Pix no Mercado Pago.", detalhes: dadosMP });
    }

    const transacaoPix = dadosMP.point_of_interaction?.transaction_data || {};

    return res.json({
          paymentId: dadosMP.id,
          status: dadosMP.status,
          qr_code_base64: transacaoPix.qr_code_base64 || null,
          qr_code: transacaoPix.qr_code || null
        });


  } catch (erro) {
    return res.status(500).json({ erro: "Erro interno ao criar o Pix.", detalhe: erro.message });
  }
});
// Função auxiliar para enviar o e-mail com o produto digital
async function enviarEntregaPorEmail(destinatario, produto) {
  await transporter.sendMail({
    from: `"Reisô Jogos" <${process.env.GMAIL_USER}>`,
    to: destinatario,
    subject: `Seu jogo chegou: ${produto.nome} — Reisô Jogos`,
    html: `
      <h2>Obrigado pela compra na Reisô Jogos!</h2>
      <p>O pagamento de <strong>${produto.nome}</strong> foi confirmado.</p>
      <p>Acesse o seu conteúdo digital aqui: <a href="${produto.linkEntrega || produto.link || "#"}">Abrir entrega</a></p>
      ${produto.chave ? `<p><strong>Chave / Código:</strong> ${produto.chave}</p>` : ""}
    `
  });
}

// Webhook / consulta de pagamento aprovado para disparar o e-mail
app.post("/api/webhook-mp", async (req, res) => {
  try {
    const pagamentoId = req.body?.data?.id || req.body?.id;

    if (!pagamentoId) {
      return res.sendStatus(200);
    }

    const consulta = await fetch(`https://api.mercadopago.com/v1/payments/${pagamentoId}`, {
      headers: {
        "Authorization": `Bearer ${process.env.MP_ACCESS_TOKEN}`
      }
    });

    const pagamento = await consulta.json();

    if (pagamento.status === "approved") {
      const produtos = lerProdutos();
      const produtoId = pagamento.metadata?.produto_id;
      const emailCliente = pagamento.metadata?.email_cliente || pagamento.payer?.email;
      const produto = produtos.find((item) => String(item.id) === String(produtoId));

      if (produto && emailCliente) {
        await enviarEntregaPorEmail(emailCliente, produto);
      }
    }

    return res.sendStatus(200);
  } catch (erro) {
    return res.status(500).json({ erro: "Erro ao processar notificação.", detalhe: erro.message });
  }
});
app.get("/api/status/:id", async (req, res) => {
  try {
    const { id } = req.params;

    const consulta = await fetch(`https://api.mercadopago.com/v1/payments/${id}`, {
      headers: {
        Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}`
      }
    });

    const pagamento = await consulta.json();

    if (!consulta.ok) {
      return res.status(consulta.status).json({
        erro: "Não foi possível consultar o status do pagamento.",
        detalhes: pagamento
      });
    }

    return res.json({
      status: pagamento.status
    });
  } catch (erro) {
    return res.status(500).json({
      erro: "Erro interno ao consultar status do pagamento.",
      detalhe: erro.message
    });
  }
});

app.listen(PORT, () => {
  console.log(`Servidor Reisô Jogos a correr na porta ${PORT}`);
});

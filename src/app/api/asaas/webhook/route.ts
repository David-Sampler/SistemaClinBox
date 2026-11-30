// Webhook do ASAAS — o endereço que o Asaas chama sozinho quando algo
// acontece com um boleto (pago, vencido, etc.). É o que faz a venda virar
// "Pago" no ClinBox sem ninguém precisar marcar à mão.
//
// Cadastro no painel do Asaas: Integrações → Webhooks → Novo webhook
//   URL:   https://SEU-DOMINIO/api/asaas/webhook
//   Token de autenticação: o mesmo valor de ASAAS_WEBHOOK_TOKEN
//   Eventos: "Cobrança recebida" e "Cobrança confirmada"
//
// Quem chama é o Asaas, não um usuário logado — por isso a rota fica
// liberada no src/proxy.ts e a segurança vem do token conferido aqui.
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { Sale } from "@/models/Sale";
import { Payment } from "@/models/Payment";

const PAID_EVENTS = ["PAYMENT_RECEIVED", "PAYMENT_CONFIRMED", "PAYMENT_RECEIVED_IN_CASH"];

export async function POST(req: NextRequest) {
  const expected = process.env.ASAAS_WEBHOOK_TOKEN;
  if (!expected || req.headers.get("asaas-access-token") !== expected) {
    return NextResponse.json({ error: "Token inválido" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const event: string | undefined = body?.event;
  const payment = body?.payment;
  const asaasId: string | undefined = payment?.id;

  if (event && asaasId && PAID_EVENTS.includes(event)) {
    await connectDB();
    // Data em que o paciente pagou (clientPaymentDate) — paymentDate é
    // quando o dinheiro compensou no Asaas, que pode ser 1-2 dias depois.
    const paidDay: string | undefined = payment.clientPaymentDate ?? payment.paymentDate;
    const paidAt = paidDay ? new Date(`${paidDay}T12:00:00`) : new Date();
    const net = typeof payment.netValue === "number" ? { "boleto.netValue": payment.netValue } : {};
    // O boleto pode ser de uma VENDA (tela Vendas) ou de uma PARCELA da
    // ficha do paciente (carnê) — atualiza o que achar. Só mexe no que
    // está em aberto: não "ressuscita" nada cancelado.
    await Promise.all([
      Sale.updateOne(
        { "boleto.asaasId": asaasId, status: "pendente" },
        { status: "pago", "boleto.paidAt": paidAt, ...net }
      ),
      Payment.updateOne(
        { "boleto.asaasId": asaasId, status: { $in: ["pendente", "atrasado"] } },
        { status: "pago", paidDate: paidAt, "boleto.paidAt": paidAt, ...net }
      ),
    ]);
  }

  // Sempre 200 pro que não interessa: se o Asaas recebe erro várias
  // vezes seguidas, ele PAUSA a fila de webhooks da conta inteira.
  return NextResponse.json({ ok: true });
}

import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { Payment } from "@/models/Payment";
import { paymentSchema } from "@/lib/validators";
import { requireSession, requireRole } from "@/lib/api-auth";
import { cancelBoleto, markBoletoReceivedInCash, updateBoletoDueDate } from "@/lib/asaas";

const toISODate = (d: Date | string) =>
  new Date(d).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

// Rota de UM pagamento específico: editar (PUT — usado tanto para marcar
// como "pago" quanto para corrigir valor/data/forma de pagamento errados)
// e excluir (DELETE — lançamento removido de vez, sem soft-delete: não
// faz sentido manter na tela um pagamento que nunca deveria ter existido).
// DELETE restrito a ADMIN — mesma lógica de orçamento/venda: apagar
// lançamento financeiro de vez não fica liberado pra qualquer usuário.
type Params = { params: Promise<{ id: string }> };

export async function PUT(req: NextRequest, { params }: Params) {
  const { error } = await requireSession();
  if (error) return error;

  const { id } = await params;
  const body = await req.json();
  // Reaproveita o mesmo schema usado para CRIAR um pagamento, só que com
  // tudo opcional — o formulário de edição manda só o que faz sentido
  // editar (valor/forma/vencimento/descrição), mas "marcar como pago"
  // (status + paidDate) continua passando pela mesma rota.
  const parsed = paymentSchema.partial().safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  await connectDB();

  // Parcela com BOLETO em aberto: o Asaas precisa ficar igual ao sistema.
  // - marcou "pago" aqui (pagou na clínica) → baixa o boleto no Asaas,
  //   senão o paciente ainda conseguiria pagar de novo;
  // - mudou valor/vencimento → altera a mesma cobrança no Asaas.
  const current = await Payment.findById(id);
  if (!current) return NextResponse.json({ error: "Pagamento não encontrado" }, { status: 404 });
  const extra: Record<string, unknown> = {};
  const openBoleto = current.boleto?.asaasId && ["pendente", "atrasado"].includes(current.status);
  if (openBoleto) {
    if (parsed.data.method && parsed.data.method !== "boleto") {
      return NextResponse.json(
        { error: "Esta parcela tem boleto emitido. Pra trocar a forma de pagamento, exclua a parcela (o boleto é cancelado)." },
        { status: 400 }
      );
    }
    try {
      if (parsed.data.status === "pago") {
        await markBoletoReceivedInCash(
          current.boleto!.asaasId,
          parsed.data.amount ?? current.amount,
          toISODate(parsed.data.paidDate ?? new Date())
        );
      } else {
        const newDue = parsed.data.dueDate ? parsed.data.dueDate.slice(0, 10) : toISODate(current.dueDate);
        const newAmount = parsed.data.amount ?? current.amount;
        if (newDue !== toISODate(current.dueDate) || newAmount !== current.amount) {
          const barcode = await updateBoletoDueDate(current.boleto!.asaasId, newDue, newAmount);
          if (barcode) extra["boleto.barcode"] = barcode;
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "erro desconhecido";
      return NextResponse.json({ error: `Não foi possível atualizar o boleto no Asaas: ${msg}` }, { status: 502 });
    }
  }

  const update: Record<string, unknown> = { ...parsed.data, ...extra };
  if (parsed.data.dueDate) update.dueDate = new Date(parsed.data.dueDate);
  if (parsed.data.paidDate) update.paidDate = new Date(parsed.data.paidDate);

  const payment = await Payment.findByIdAndUpdate(id, update, { new: true });
  if (!payment) return NextResponse.json({ error: "Pagamento não encontrado" }, { status: 404 });

  return NextResponse.json({ payment });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { session, error } = await requireSession();
  if (error) return error;
  const forbidden = requireRole(session!.user.role, ["admin"]);
  if (forbidden) return forbidden;

  const { id } = await params;
  await connectDB();
  const payment = await Payment.findById(id);
  if (!payment) return NextResponse.json({ error: "Pagamento não encontrado" }, { status: 404 });

  // Boleto ainda em aberto: cancela no Asaas antes de apagar daqui.
  if (payment.boleto?.asaasId && ["pendente", "atrasado"].includes(payment.status)) {
    try {
      await cancelBoleto(payment.boleto.asaasId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "erro desconhecido";
      return NextResponse.json({ error: `Não foi possível cancelar o boleto no Asaas: ${msg}` }, { status: 502 });
    }
  }
  await payment.deleteOne();

  return NextResponse.json({ ok: true });
}

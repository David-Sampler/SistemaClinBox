// Rota de UMA venda específica — duas ações, ambas restritas a ADMIN
// (mexem em estoque e nos totais do financeiro):
//
// - CANCELAR (PUT com status "cancelada"): é um ESTORNO. A venda continua
//   no histórico, riscada, sai dos totais e devolve os produtos ao estoque.
//   Use quando a venda aconteceu de verdade e foi desfeita.
//
// - EXCLUIR (DELETE): apaga a venda de vez, como se nunca tivesse
//   existido. Use pra venda lançada por ENGANO (item errado, duplicada).
//   Também devolve o estoque — a não ser que ela já estivesse cancelada,
//   porque aí o estoque já foi devolvido no cancelamento.
//
// Nos dois casos, se a venda tem boleto em aberto, ele é cancelado no
// Asaas — senão o paciente ainda conseguiria pagar um boleto que não vale.
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { Sale, type ISale } from "@/models/Sale";
import { Product } from "@/models/Product";
import { requireSession, requireRole } from "@/lib/api-auth";
import { cancelBoleto, updateBoletoDueDate } from "@/lib/asaas";
import type { HydratedDocument } from "mongoose";

type Params = { params: Promise<{ id: string }> };

async function requireAdmin() {
  const { session, error } = await requireSession();
  if (error) return error;
  return requireRole(session!.user.role, ["admin"]);
}

async function returnStock(sale: HydratedDocument<ISale>) {
  const productItems = sale.items.filter((i) => i.type === "product" && i.ref);
  for (const item of productItems) {
    await Product.findByIdAndUpdate(item.ref, { $inc: { stock: item.quantity } });
  }
}

// Devolve uma resposta de erro se não deu pra cancelar o boleto (ex.: já
// foi pago) — aí a venda não é mexida.
async function cancelBoletoIfOpen(sale: HydratedDocument<ISale>) {
  if (!sale.boleto?.asaasId || sale.status !== "pendente") return null;
  try {
    await cancelBoleto(sale.boleto.asaasId);
    return null;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "erro desconhecido";
    return NextResponse.json({ error: `Não foi possível cancelar o boleto no Asaas: ${msg}` }, { status: 502 });
  }
}

export async function PUT(req: NextRequest, { params }: Params) {
  const denied = await requireAdmin();
  if (denied) return denied;

  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  if (body.status !== "cancelada") {
    return NextResponse.json({ error: "Essa rota só cancela vendas (status 'cancelada')" }, { status: 400 });
  }

  await connectDB();
  const sale = await Sale.findById(id);
  if (!sale) return NextResponse.json({ error: "Venda não encontrada" }, { status: 404 });
  if (sale.status === "cancelada") {
    return NextResponse.json({ error: "Esta venda já está cancelada" }, { status: 409 });
  }

  const boletoError = await cancelBoletoIfOpen(sale);
  if (boletoError) return boletoError;

  await returnStock(sale);
  sale.status = "cancelada";
  await sale.save();

  return NextResponse.json({ sale });
}

// ALTERAR VENCIMENTO do boleto (PATCH { dueDate: "AAAA-MM-DD" }) — pra
// quando o paciente pede mais prazo ou o boleto venceu. É a mesma
// cobrança no Asaas, só com data nova. Liberado pra qualquer usuário
// logado: não mexe em valor, estoque nem totais.
export async function PATCH(req: NextRequest, { params }: Params) {
  const { error } = await requireSession();
  if (error) return error;

  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const dueDate: unknown = body.dueDate;
  if (typeof dueDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    return NextResponse.json({ error: "Informe a nova data de vencimento" }, { status: 400 });
  }
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
  if (dueDate < today) {
    return NextResponse.json({ error: "O novo vencimento não pode ser no passado" }, { status: 400 });
  }

  await connectDB();
  const sale = await Sale.findById(id);
  if (!sale) return NextResponse.json({ error: "Venda não encontrada" }, { status: 404 });
  if (!sale.boleto?.asaasId) {
    return NextResponse.json({ error: "Esta venda não tem boleto emitido" }, { status: 400 });
  }
  if (sale.status !== "pendente") {
    return NextResponse.json({ error: "Só dá pra alterar o vencimento de boleto ainda não pago" }, { status: 409 });
  }

  try {
    const barcode = await updateBoletoDueDate(sale.boleto.asaasId, dueDate, sale.total);
    sale.boleto.dueDate = new Date(`${dueDate}T12:00:00`);
    if (barcode) sale.boleto.barcode = barcode;
    sale.markModified("boleto");
    await sale.save();
  } catch (err) {
    const msg = err instanceof Error ? err.message : "erro desconhecido";
    return NextResponse.json({ error: `Não foi possível alterar no Asaas: ${msg}` }, { status: 502 });
  }

  return NextResponse.json({ sale });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const denied = await requireAdmin();
  if (denied) return denied;

  const { id } = await params;
  await connectDB();
  const sale = await Sale.findById(id);
  if (!sale) return NextResponse.json({ error: "Venda não encontrada" }, { status: 404 });

  const boletoError = await cancelBoletoIfOpen(sale);
  if (boletoError) return boletoError;

  if (sale.status !== "cancelada") await returnStock(sale);
  await sale.deleteOne();

  return NextResponse.json({ ok: true });
}

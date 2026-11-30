// Rota de API de VENDAS: listar o histórico (GET) e registrar uma nova
// venda (POST) — o "checkout" da tela de Vendas. Ao vender um produto,
// a rota já dá baixa no estoque automaticamente.
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { Sale } from "@/models/Sale";
import { Product } from "@/models/Product";
import { loadBoletoPatient, type BoletoPatient } from "@/lib/asaas-patient";
import { asaasEnabled, createBoleto, type BoletoInfo } from "@/lib/asaas";
import { saleSchema } from "@/lib/validators";
import { requireSession } from "@/lib/api-auth";
import { requirePermission } from "@/lib/permissions";

export async function GET(req: NextRequest) {
  const { session, error } = await requireSession();
  if (error) return error;
  // Lista com valores da clínica inteira — só quem tem acesso ao Financeiro.
  const denied = await requirePermission(session!.user.role, "finance");
  if (denied) return denied;

  await connectDB();
  const limit = Number(req.nextUrl.searchParams.get("limit") || 50);

  // "from"/"to" alimentam o filtro de período (hoje/semana/mês) do
  // painel de vendas — sem eles, devolve simplesmente as mais recentes.
  const from = req.nextUrl.searchParams.get("from");
  const to = req.nextUrl.searchParams.get("to");
  const filter: Record<string, unknown> = {};
  if (from || to) {
    filter.createdAt = {
      ...(from ? { $gte: new Date(from) } : {}),
      ...(to ? { $lte: new Date(to) } : {}),
    };
  }

  const sales = await Sale.find(filter)
    .populate("patient", "name")
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();

  return NextResponse.json({ sales });
}

export async function POST(req: NextRequest) {
  const { session, error } = await requireSession();
  if (error) return error;

  const body = await req.json();
  const parsed = saleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  // Confere de novo aqui (não só na tela) que nenhum item está com valor
  // zerado — a validação do formulário evita isso na maioria dos casos,
  // mas a API precisa recusar por conta própria também, sem depender só
  // do que o navegador mandou.
  const zeroPrice = parsed.data.items.filter((i) => i.unitPrice <= 0);
  if (zeroPrice.length > 0) {
    return NextResponse.json(
      { error: `Defina o valor de: ${zeroPrice.map((i) => i.name).join(", ")}.` },
      { status: 400 }
    );
  }

  // Pagamento dividido: a soma das partes tem que bater com o total
  // (com desconto) — confere aqui também, não só na tela.
  const splitPayments = parsed.data.payments && parsed.data.payments.length > 1 ? parsed.data.payments : undefined;
  if (splitPayments) {
    const net = parsed.data.items.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0) - (parsed.data.discount ?? 0);
    const paid = splitPayments.reduce((sum, p) => sum + p.amount, 0);
    if (Math.abs(paid - net) > 0.009) {
      return NextResponse.json(
        { error: "A soma das formas de pagamento não bate com o total da venda." },
        { status: 400 }
      );
    }
  }

  // Desconto não pode zerar (nem passar) o valor da venda.
  const grossTotal = parsed.data.items.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0);
  if ((parsed.data.discount ?? 0) >= grossTotal) {
    return NextResponse.json({ error: "O desconto não pode ser igual ou maior que o valor da venda." }, { status: 400 });
  }

  await connectDB();

  // BOLETO: o Asaas só emite boleto pra alguém com nome + CPF, então
  // precisa ter paciente cadastrado com CPF. Confere tudo ANTES de mexer
  // no estoque, pra não ter que desfazer nada se faltar dado.
  const isBoleto = !splitPayments && parsed.data.method === "boleto" && (parsed.data.flow ?? "entrada") === "entrada";
  let boletoPatient: BoletoPatient | null = null;
  if (isBoleto && asaasEnabled()) {
    const found = await loadBoletoPatient(parsed.data.patient);
    if (!found.patient) return NextResponse.json({ error: found.error }, { status: 400 });
    boletoPatient = found.patient;
  }

  // Antes de criar a venda, confere se tem estoque suficiente de cada
  // produto — evita vender mais do que a clínica tem guardado.
  const productItems = parsed.data.items.filter((i) => i.type === "product" && i.ref);
  for (const item of productItems) {
    const product = await Product.findById(item.ref);
    if (!product) {
      return NextResponse.json({ error: `Produto "${item.name}" não encontrado` }, { status: 400 });
    }
    if (product.stock < item.quantity) {
      return NextResponse.json(
        { error: `Estoque insuficiente de "${product.name}" (disponível: ${product.stock})` },
        { status: 400 }
      );
    }
  }

  // Passou na conferência — agora dá baixa de fato no estoque de cada produto.
  for (const item of productItems) {
    await Product.findByIdAndUpdate(item.ref, { $inc: { stock: -item.quantity } });
  }

  const items = parsed.data.items.map((i) => ({ ...i, subtotal: i.unitPrice * i.quantity }));
  const itemsSum = items.reduce((sum, i) => sum + i.subtotal, 0);
  const discount = Math.round((parsed.data.discount ?? 0) * 100) / 100;
  const total = Math.round((itemsSum - discount) * 100) / 100;

  const sale = await Sale.create({
    patient: parsed.data.patient,
    items,
    discount,
    total,
    flow: parsed.data.flow ?? "entrada",
    // Dividido: a forma "principal" é a de maior valor.
    method: splitPayments
      ? [...splitPayments].sort((a, b) => b.amount - a.amount)[0].method
      : parsed.data.method,
    payments: splitPayments?.map((p) => ({ method: p.method, amount: Math.round(p.amount * 100) / 100 })),
    // Boleto emitido nasce "pendente" — vira "pago" sozinho quando o
    // Asaas avisar pelo webhook que o paciente pagou.
    // Sem Asaas configurado, boleto continua sendo só um registro manual —
    // mas também começa "pendente" (a tela não mostra o seletor de status).
    status: isBoleto ? "pendente" : parsed.data.status ?? "pago",
    createdBy: session!.user.id,
  });

  if (boletoPatient) {
    let boleto: BoletoInfo;
    try {
      boleto = await createBoleto({
        patient: boletoPatient,
        value: total,
        dueDate: parsed.data.dueDate ?? defaultDueDate(),
        description: items.map((i) => `${i.quantity}x ${i.name}`).join(", "),
        externalReference: String(sale._id),
      });
    } catch (err) {
      // Não conseguiu emitir: desfaz a venda e devolve o estoque, pra não
      // ficar uma venda "pendente" sem boleto nenhum por trás.
      await Sale.findByIdAndDelete(sale._id);
      for (const item of productItems) {
        await Product.findByIdAndUpdate(item.ref, { $inc: { stock: item.quantity } });
      }
      const msg = err instanceof Error ? err.message : "erro desconhecido";
      return NextResponse.json({ error: `Não foi possível emitir o boleto: ${msg}` }, { status: 502 });
    }
    sale.boleto = boleto;
    await sale.save();
  }

  return NextResponse.json({ sale }, { status: 201 });
}

// Vencimento padrão: 3 dias a partir de hoje (horário de Brasília).
function defaultDueDate() {
  const d = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
  return d.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
}

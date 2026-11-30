// GERAR BOLETOS (carnê) na ficha do paciente: 1 a 12 boletos mensais de
// uma vez. Cada boleto vira uma parcela em Pagamentos ("Parcela 3/10"),
// com o link e a linha digitável já prontos — o paciente pode receber
// todos de uma vez ou um por mês. Quando ele paga, o webhook do Asaas
// (src/app/api/asaas/webhook/route.ts) marca a parcela como paga sozinho.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { Payment } from "@/models/Payment";
import { Budget } from "@/models/Budget";
import { requireSession } from "@/lib/api-auth";
import { asaasEnabled, cancelBoleto, createBoleto, createBoletoInstallments } from "@/lib/asaas";
import { loadBoletoPatient } from "@/lib/asaas-patient";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({
  totalValue: z.number().positive(),
  count: z.number().int().min(1).max(12),
  firstDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  budget: z
    .string()
    .optional()
    .transform((v) => v || undefined),
  notes: z.string().optional(),
});

export async function POST(req: NextRequest, { params }: Params) {
  const { session, error } = await requireSession();
  if (error) return error;

  if (!asaasEnabled()) {
    return NextResponse.json(
      { error: "Boleto ainda não configurado (falta a chave do Asaas — ASAAS_API_KEY)." },
      { status: 400 }
    );
  }

  const { id } = await params;
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Confira valor, número de parcelas e vencimento." }, { status: 400 });
  }
  const { totalValue, count, firstDueDate, budget, notes } = parsed.data;

  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
  if (firstDueDate < today) {
    return NextResponse.json({ error: "O 1º vencimento não pode ser no passado." }, { status: 400 });
  }
  // O Asaas exige no mínimo R$ 5,00 por boleto.
  if (totalValue / count < 5) {
    return NextResponse.json({ error: "Cada parcela precisa ser de pelo menos R$ 5,00." }, { status: 400 });
  }

  await connectDB();
  const found = await loadBoletoPatient(id);
  if (!found.patient) return NextResponse.json({ error: found.error }, { status: 400 });

  // Descrição que aparece no boleto: os itens do orçamento, ou o texto livre.
  let description = notes?.trim() || "Tratamento odontológico";
  if (budget) {
    const b = await Budget.findById(budget).select("items patient").lean();
    if (!b || String(b.patient) !== id) {
      return NextResponse.json({ error: "Orçamento não encontrado pra este paciente." }, { status: 400 });
    }
    if (!notes?.trim()) {
      description = b.items.map((i: { description: string }) => i.description).join(", ");
    }
  }

  // 1) Emite no Asaas.
  let parcels: { number: number; value: number; asaasId: string; url: string; barcode?: string; dueDate: Date }[];
  let installmentId: string | undefined;
  try {
    if (count === 1) {
      const b = await createBoleto({
        patient: found.patient,
        value: totalValue,
        dueDate: firstDueDate,
        description,
        externalReference: `patient:${id}`,
      });
      parcels = [{ ...b, number: 1, value: totalValue }];
    } else {
      const r = await createBoletoInstallments({
        patient: found.patient,
        totalValue,
        count,
        firstDueDate,
        description,
        externalReference: `patient:${id}`,
      });
      parcels = r.parcels;
      installmentId = r.installmentId;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "erro desconhecido";
    return NextResponse.json({ error: `Não foi possível emitir no Asaas: ${msg}` }, { status: 502 });
  }

  // 2) Registra cada parcela na ficha. Se o banco falhar, desfaz no Asaas
  // pra não ficar boleto "solto" que o sistema não conhece.
  try {
    const payments = await Payment.insertMany(
      parcels.map((p) => ({
        patient: id,
        budget,
        amount: p.value,
        method: "boleto",
        installment: { number: p.number, total: count },
        dueDate: p.dueDate,
        status: "pendente",
        notes: budget ? notes?.trim() || undefined : description,
        boleto: { asaasId: p.asaasId, url: p.url, barcode: p.barcode },
        asaasInstallment: installmentId,
        createdBy: session!.user.id,
      }))
    );
    return NextResponse.json({ payments, installmentId }, { status: 201 });
  } catch {
    await Promise.allSettled(parcels.map((p) => cancelBoleto(p.asaasId)));
    return NextResponse.json(
      { error: "Os boletos foram emitidos mas não deu pra salvar no sistema — foram cancelados no Asaas. Tente de novo." },
      { status: 500 }
    );
  }
}

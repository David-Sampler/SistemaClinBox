// CANCELAR O RESTANTE DE UM CARNÊ (DELETE): cancela no Asaas todas as
// parcelas ainda em aberto e marca como "cancelado" na ficha. As já
// pagas ficam como estão (é dinheiro que entrou de verdade). Usado
// quando o paciente desiste do tratamento ou a negociação muda.
// Restrito a ADMIN, como excluir pagamento.
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { Payment } from "@/models/Payment";
import { requireRole, requireSession } from "@/lib/api-auth";
import { cancelBoleto } from "@/lib/asaas";

type Params = { params: Promise<{ installmentId: string }> };

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { session, error } = await requireSession();
  if (error) return error;
  const forbidden = requireRole(session!.user.role, ["admin"]);
  if (forbidden) return forbidden;

  const { installmentId } = await params;
  await connectDB();
  const open = await Payment.find({
    asaasInstallment: installmentId,
    status: { $in: ["pendente", "atrasado"] },
  });
  if (open.length === 0) {
    return NextResponse.json({ error: "Não há parcelas em aberto neste carnê." }, { status: 404 });
  }

  // Cancela uma por uma — se alguma falhar (ex.: foi paga agora há pouco),
  // as outras seguem, e a tela avisa quantas não deu.
  const failed: number[] = [];
  for (const p of open) {
    try {
      if (p.boleto?.asaasId) await cancelBoleto(p.boleto.asaasId);
      p.status = "cancelado";
      await p.save();
    } catch {
      failed.push(p.installment.number);
    }
  }

  return NextResponse.json({
    cancelled: open.length - failed.length,
    failed,
  });
}

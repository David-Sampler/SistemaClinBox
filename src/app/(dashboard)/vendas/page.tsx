// Página de VENDAS: o "checkout" da clínica — escolhe (opcionalmente)
// um paciente, adiciona serviços e/ou produtos do catálogo, e finaliza
// a venda. Busca a lista de pacientes no servidor; o resto (catálogo,
// carrinho) é interativo, então fica no client component.
import { connectDB } from "@/lib/db";
import { Patient } from "@/models/Patient";
import { VendaView } from "@/components/venda-view";
import Link from "next/link";
import { auth } from "@/auth";
import { hasPermission } from "@/lib/permissions";

export default async function VendasPage() {
  const session = await auth();
  const canFinance = await hasPermission(session?.user?.role, "finance");
  await connectDB();
  const patients = await Patient.find({ active: true }).select("name cpf phone").sort({ name: 1 }).lean();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-ink">Nova venda</h1>
          <p className="text-ink-muted">Escolha o paciente, adicione os itens e finalize no caixa ao lado</p>
        </div>
        {/* Histórico e totais ficam no Financeiro (só pra quem tem acesso). */}
        {canFinance && (
          <Link href="/financeiro?tab=lancamentos" className="text-sm text-blue hover:underline">
            Histórico de vendas no Financeiro →
          </Link>
        )}
      </div>

      {/* Manda só SE tem CPF (não o número) — a tela usa pra avisar antes
          de tentar emitir boleto pra paciente sem CPF. */}
      <VendaView
        patients={patients.map((p) => ({
          id: String(p._id),
          name: p.name,
          hasCpf: (p.cpf ?? "").replace(/\D/g, "").length === 11,
          phone: p.phone,
        }))}
      />
    </div>
  );
}

// Página de LEMBRETES da clínica (compromissos que não são consulta:
// pagar fornecedor, conferir autoclave, reunião...). Busca a equipe no
// servidor (pra escolher "para quem"); o resto é interativo.
import { auth } from "@/auth";
import { connectDB } from "@/lib/db";
import { User } from "@/models/User";
import { LembretesView } from "@/components/lembretes-view";

export const metadata = { title: "Lembretes" };

export default async function LembretesPage() {
  const session = await auth();
  await connectDB();
  const team = await User.find({ active: true }).select("name").sort({ name: 1 }).lean();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-ink">Lembretes</h1>
        <p className="text-ink-muted">Compromissos da clínica — o sistema avisa na hora certa</p>
      </div>
      <LembretesView
        userId={session?.user?.id ?? ""}
        isAdmin={session?.user?.role === "admin"}
        team={team.map((u) => ({ id: String(u._id), name: u.name }))}
      />
    </div>
  );
}

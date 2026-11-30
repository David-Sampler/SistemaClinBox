// Página de AGENDA (server component): busca a lista de dentistas e pacientes
// no servidor (para preencher os seletores do formulário) e delega a parte
// interativa (ver consultas por dia, criar novo agendamento) para um client component.
import { connectDB } from "@/lib/db";
import { User } from "@/models/User";
import { Patient } from "@/models/Patient";
import { AgendaView } from "@/components/agenda-view";
import { getClinicSettings } from "@/models/ClinicSettings";
import { normalizeSchedule } from "@/lib/clinic-schedule";

export default async function AgendaPage({
  searchParams,
}: {
  // "?novo=1" abre o formulário de nova consulta já ao carregar — usado
  // pelo atalho "Novo agendamento" do painel inicial.
  searchParams: Promise<{ novo?: string }>;
}) {
  await connectDB();

  const [dentists, patients, { novo }, settings] = await Promise.all([
    User.find({ role: "dentist", active: true }).select("name").sort({ name: 1 }).lean(),
    Patient.find({ active: true }).select("name phone").sort({ name: 1 }).lean(),
    searchParams,
    getClinicSettings(),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-ink">Agenda</h1>
        <p className="text-ink-muted">Consultas marcadas por dentista e por dia</p>
      </div>

      <AgendaView
        dentists={dentists.map((d) => ({ id: String(d._id), name: d.name }))}
        patients={patients.map((p) => ({ id: String(p._id), name: p.name }))}
        autoOpenNew={novo === "1"}
        // Horário de funcionamento (Configurações → Agenda): define as horas
        // da grade, esconde dias fechados e pinta almoço/fora do horário.
        schedule={JSON.parse(JSON.stringify(normalizeSchedule(settings.schedule)))}
      />
    </div>
  );
}

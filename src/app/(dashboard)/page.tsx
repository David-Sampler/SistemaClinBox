// Página INICIAL do painel (rota "/"): a primeira coisa que a equipe vê
// ao entrar. Versão ENXUTA: só o que pede ação no dia — 3 atalhos,
// 4 cartões de atenção (consultas hoje, sem baixa, pagamentos atrasados,
// amanhã) e a agenda de hoje em destaque, com aniversários e o recebido
// do mês ao lado. Gráficos e histórico de vendas ficam no Financeiro.
// É um server component: busca os dados direto no banco.
import Link from "next/link";
import { auth } from "@/auth";
import { connectDB } from "@/lib/db";
import { Patient } from "@/models/Patient";
import { Appointment } from "@/models/Appointment";
import { Payment } from "@/models/Payment";
import { ClinicDocument } from "@/models/ClinicDocument";
import { hasPermission } from "@/lib/permissions";
import { AlertTriangle, CalendarClock, CalendarDays, Wallet, ArrowRight, UserPlus, CalendarPlus, ShoppingCart, Cake, FileSignature } from "lucide-react";
import { brazilDayBounds, brazilHour, brazilMonthStart, brazilNow } from "@/lib/timezone";
import { getClinicSettings } from "@/models/ClinicSettings";
import { StatusBadge, isAppointmentOverdue } from "@/components/status-badge";
import { PatientAvatar } from "@/components/patient-avatar";
import { WhatsAppLink } from "@/components/whatsapp-link";

const currency = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const hourMinute = (d: Date | string) =>
  new Date(d).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

function greeting() {
  const hour = brazilHour();
  if (hour < 12) return "Bom dia";
  if (hour < 18) return "Boa tarde";
  return "Boa noite";
}

// Aniversariantes de hoje até os próximos 6 dias — compara só mês/dia
// (não o ano), então funciona mesmo virando o ano no meio da janela.
// Usa getters/setters UTC de propósito: "today" vem de brazilNow(), que
// codifica o dia de Brasília nos campos UTC do Date (ver
// src/lib/timezone.ts) — ler com os getters LOCAIS aqui misturaria o
// fuso do servidor de novo e desfaria a correção.
function daysUntilBirthday(birthDate: Date, today: Date, windowDays: number) {
  for (let i = 0; i <= windowDays; i++) {
    const d = new Date(today);
    d.setUTCDate(d.getUTCDate() + i);
    if (d.getUTCMonth() === birthDate.getUTCMonth() && d.getUTCDate() === birthDate.getUTCDate()) {
      return i;
    }
  }
  return null;
}

// Junta os nomes dos dentistas numa frase curta: "com Ana", "com Ana e
// João", "com Ana, João e mais 2".
function dentistsPhrase(names: string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return `com ${names[0]}`;
  if (names.length === 2) return `com ${names[0]} e ${names[1]}`;
  return `com ${names[0]}, ${names[1]} e mais ${names.length - 2}`;
}

async function getDashboardData() {
  await connectDB();

  const { startOfDay, endOfDay } = brazilDayBounds();
  // Amanhã em Brasília: desloca a referência 24h (o Brasil não tem mais
  // horário de verão, então +24h é sempre o dia seguinte do calendário).
  const tomorrow = brazilDayBounds(new Date(Date.now() + 24 * 60 * 60 * 1000));
  const startOfMonth = brazilMonthStart();

  const [todayAppointments, tomorrowAppointments, overdueCount, latePayments, receivedThisMonth, patientsWithBirthday, clinicSettings, pendingTerms] =
    await Promise.all([
      Appointment.find({
        start: { $gte: startOfDay, $lte: endOfDay },
        status: { $nin: ["cancelado"] },
      })
        .populate("patient", "name phone")
        .populate("dentist", "name")
        .sort({ start: 1 })
        .lean(),
      Appointment.find({
        start: { $gte: tomorrow.startOfDay, $lte: tomorrow.endOfDay },
        status: { $nin: ["cancelado"] },
      })
        .populate("dentist", "name")
        .sort({ start: 1 })
        .lean(),
      // Qualquer consulta (não só as de hoje) que passou do horário e
      // continua Agendada/Confirmada — mesmo critério de
      // isAppointmentOverdue() em status-badge.tsx.
      Appointment.countDocuments({
        status: { $in: ["agendado", "confirmado"] },
        end: { $lt: new Date() },
      }),
      // Cobranças de paciente em aberto com vencimento ANTES de hoje.
      Payment.find({ status: { $in: ["pendente", "atrasado"] }, dueDate: { $lt: startOfDay } })
        .select("amount")
        .lean(),
      Payment.aggregate([
        { $match: { status: "pago", paidDate: { $gte: startOfMonth } } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ]),
      Patient.find({ active: true, birthDate: { $ne: null } }).select("name birthDate phone").lean(),
      getClinicSettings(),
      // Termos criados que o paciente ainda não assinou.
      ClinicDocument.find({ type: "termo", signature: { $exists: false } })
        .select("title patient")
        .populate("patient", "name")
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
    ]);

  // Mesmo critério do papel timbrado (ClinicLetterhead): "Minha Clínica"
  // é o valor padrão de quem nunca abriu Configurações.
  const clinicName =
    clinicSettings.name && clinicSettings.name !== "Minha Clínica" ? clinicSettings.name : "nossa equipe";

  const todayForBirthdays = brazilNow();
  const birthdaysThisWeek = patientsWithBirthday
    .map((p) => ({
      name: p.name,
      phone: p.phone as string | undefined,
      daysAway: p.birthDate ? daysUntilBirthday(new Date(p.birthDate), todayForBirthdays, 6) : null,
    }))
    .filter((p): p is { name: string; phone: string | undefined; daysAway: number } => p.daysAway !== null)
    .sort((a, b) => a.daysAway - b.daysAway);

  const tomorrowDentists = [
    ...new Set(
      tomorrowAppointments
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .map((a) => (a.dentist as any)?.name as string | undefined)
        .filter((n): n is string => !!n)
    ),
  ];

  const now = new Date();
  const nextToday = todayAppointments.find((a) => new Date(a.start) > now && ["agendado", "confirmado"].includes(a.status));

  return {
    todayAppointments,
    nextTodayTime: nextToday ? hourMinute(nextToday.start) : null,
    tomorrowCount: tomorrowAppointments.length,
    tomorrowDentistsPhrase: dentistsPhrase(tomorrowDentists),
    overdueCount,
    lateCount: latePayments.length,
    lateTotal: latePayments.reduce((sum, p) => sum + p.amount, 0),
    receivedTotal: receivedThisMonth[0]?.total ?? 0,
    birthdaysThisWeek,
    clinicName,
    pendingTerms: pendingTerms
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((t) => ({ id: String(t._id), title: t.title ?? "Termo", patient: t.patient as any }))
      .filter((t) => t.patient?._id)
      .map((t) => ({ id: t.id, title: t.title, patientId: String(t.patient._id), patientName: t.patient.name as string })),
  };
}

export default async function DashboardHome() {
  const session = await auth();
  const {
    todayAppointments,
    nextTodayTime,
    tomorrowCount,
    tomorrowDentistsPhrase,
    overdueCount,
    lateCount,
    lateTotal,
    receivedTotal,
    birthdaysThisWeek,
    clinicName,
    pendingTerms,
  } = await getDashboardData();

  const userName = session?.user?.name ?? "Usuário";
  // Sem acesso ao Financeiro (Equipe → Permissões): esconde valores da
  // clínica — a pessoa ainda vê a agenda e lança venda.
  const canFinance = await hasPermission(session?.user?.role, "finance");
  const todayLabel = new Date().toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "America/Sao_Paulo",
  });

  return (
    <div className="space-y-5">
      {/* TOPO: saudação + 3 atalhos */}
      <div className="fade-up flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold text-ink">
            {greeting()}, {userName.split(" ")[0]}!
          </h1>
          <p className="mt-1 text-[15px] capitalize text-ink-muted">{todayLabel}</p>
        </div>
        {/* Celular: 3 botões iguais lado a lado (ícone em cima, nome curto);
            computador: uma linha com o nome completo. */}
        <div className="grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
          <Link href="/pacientes/novo" className="btn-secondary !h-auto flex-col gap-1 py-2.5 sm:!h-11 sm:flex-row sm:gap-1.5 sm:py-0">
            <UserPlus size={18} /> <span className="sm:hidden">Paciente</span>
            <span className="hidden sm:inline">Novo paciente</span>
          </Link>
          <Link href="/agenda?novo=1" className="btn-secondary !h-auto flex-col gap-1 py-2.5 sm:!h-11 sm:flex-row sm:gap-1.5 sm:py-0">
            <CalendarPlus size={18} /> <span className="sm:hidden">Agendar</span>
            <span className="hidden sm:inline">Novo agendamento</span>
          </Link>
          <Link href="/vendas" className="btn-primary !h-auto flex-col gap-1 py-2.5 sm:!h-11 sm:flex-row sm:gap-1.5 sm:py-0">
            <ShoppingCart size={18} /> <span className="sm:hidden">Venda</span>
            <span className="hidden sm:inline">Nova venda</span>
          </Link>
        </div>
      </div>

      {/* 4 CARTÕES QUE PEDEM AÇÃO */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <AttentionCard
          icon={CalendarDays}
          label="Consultas hoje"
          value={todayAppointments.length}
          detail={nextTodayTime ? `próxima às ${nextTodayTime}` : todayAppointments.length > 0 ? "nenhuma a seguir" : "agenda livre"}
          href="/agenda"
        />
        <AttentionCard
          icon={AlertTriangle}
          label="Sem baixa"
          value={overdueCount}
          detail={overdueCount > 0 ? "consultas passadas sem status" : "tudo em dia"}
          href="/agenda"
          tone={overdueCount > 0 ? "warning" : "default"}
        />
        <AttentionCard
          icon={Wallet}
          label="Pagamentos atrasados"
          value={lateCount}
          detail={lateCount > 0 ? (canFinance ? `${currency(lateTotal)} em atraso` : "cobranças vencidas") : "nenhum atraso"}
          href={canFinance ? "/financeiro" : "/pacientes"}
          tone={lateCount > 0 ? "danger" : "default"}
        />
        <AttentionCard
          icon={CalendarClock}
          label="Amanhã"
          value={tomorrowCount}
          detail={tomorrowCount > 0 ? `consultas${tomorrowDentistsPhrase ? ` ${tomorrowDentistsPhrase}` : ""}` : "nenhuma marcada"}
          href="/agenda"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.8fr)_minmax(300px,0.9fr)] xl:items-start">
        {/* AGENDA DE HOJE — destaque */}
        <div className="min-w-0 overflow-hidden rounded-[20px] bg-surface shadow-[0_8px_18px_rgba(0,0,0,0.06)]">
          <div className="flex items-center justify-between border-b border-line px-5 py-4">
            <h2 className="text-lg font-semibold text-ink">Agenda de hoje</h2>
            <Link href="/agenda" className="flex items-center gap-1 text-[15px] text-blue hover:text-blue-strong hover:underline">
              Abrir agenda <ArrowRight size={15} />
            </Link>
          </div>

          {todayAppointments.length === 0 ? (
            <p className="px-5 py-12 text-center text-[15px] text-ink-muted">Nenhuma consulta marcada para hoje.</p>
          ) : (
            <ul className="divide-y divide-line-soft">
              {todayAppointments.map((appt) => {
                const patient = appt.patient as { name?: string; phone?: string } | null | undefined;
                const dentist = appt.dentist as { name?: string } | null | undefined;
                return (
                  <li
                    key={String(appt._id)}
                    className="flex flex-col gap-3 px-5 py-4 text-[15px] transition hover:bg-surface-soft/80 sm:flex-row sm:items-center"
                  >
                    <p className="w-14 shrink-0 text-lg font-semibold text-ink tabular">{hourMinute(appt.start)}</p>
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <PatientAvatar name={patient?.name ?? appt.patientName ?? "?"} size={38} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-ink">{patient?.name ?? appt.patientName ?? "Paciente"}</p>
                        <p className="mt-0.5 truncate text-sm text-ink-muted">
                          {appt.procedure ? `${appt.procedure} · ` : ""}com {dentist?.name ?? "—"}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <StatusBadge
                        status={appt.status}
                        overdue={isAppointmentOverdue({ status: appt.status, end: appt.end as string | Date })}
                      />
                      <WhatsAppLink phone={patient?.phone} size={16} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* COLUNA LATERAL */}
        <div className="min-w-0 space-y-4">
          {canFinance && (
            <div className="rounded-[20px] bg-surface p-5 shadow-[0_8px_18px_rgba(0,0,0,0.06)]">
              <p className="text-[12px] font-semibold uppercase tracking-[0.18em] text-ink-faint">Recebido no mês</p>
              <p className="mt-2 font-display text-3xl font-semibold text-success tabular">{currency(receivedTotal)}</p>
              <Link href="/financeiro" className="mt-2 inline-flex items-center gap-1 text-[15px] text-blue hover:text-blue-strong hover:underline">
                Ver Financeiro <ArrowRight size={14} />
              </Link>
            </div>
          )}

          {pendingTerms.length > 0 && (
            <div className="overflow-hidden rounded-[20px] bg-surface shadow-[0_8px_18px_rgba(0,0,0,0.06)]">
              <div className="flex items-center gap-2 border-b border-line px-5 py-4">
                <FileSignature size={17} className="text-warning" />
                <h2 className="font-semibold text-ink">Termos aguardando assinatura</h2>
                <span className="ml-auto rounded-full bg-warning-soft px-2 py-0.5 text-xs font-medium text-warning">{pendingTerms.length}</span>
              </div>
              <ul className="divide-y divide-line-soft">
                {pendingTerms.slice(0, 5).map((t) => (
                  <li key={t.id}>
                    <Link
                      href={`/pacientes/${t.patientId}?tab=emitir`}
                      className="flex items-center justify-between gap-2 px-5 py-3 text-[15px] hover:bg-surface-soft/70"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-ink">{t.patientName}</span>
                        <span className="block truncate text-[13px] text-ink-faint">{t.title}</span>
                      </span>
                      <ArrowRight size={14} className="shrink-0 text-ink-faint" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="overflow-hidden rounded-[20px] bg-surface shadow-[0_8px_18px_rgba(0,0,0,0.06)]">
            <div className="flex items-center gap-2 border-b border-line px-5 py-4">
              <Cake size={17} className="text-brass" />
              <h2 className="font-semibold text-ink">Aniversários da semana</h2>
            </div>
            {birthdaysThisWeek.length === 0 ? (
              <p className="px-5 py-6 text-center text-sm text-ink-muted">Nenhum aniversário nos próximos dias.</p>
            ) : (
              <ul className="divide-y divide-line-soft">
                {birthdaysThisWeek.map((b, i) => (
                  <li key={i} className="flex items-center justify-between gap-2 px-5 py-3 text-[15px]">
                    <div className="min-w-0">
                      <span className="block truncate text-ink">{b.name}</span>
                      <span className="block text-[13px] text-ink-faint">
                        {b.daysAway === 0 ? "Hoje" : b.daysAway === 1 ? "Amanhã" : `em ${b.daysAway} dias`}
                      </span>
                    </div>
                    {b.phone && (
                      <WhatsAppLink
                        phone={b.phone}
                        message={
                          b.daysAway === 0
                            ? `Feliz aniversário, ${b.name.split(" ")[0]}! 🎉 Toda a equipe da ${clinicName} deseja um dia maravilhoso, cheio de saúde e sorrisos!`
                            : `Oi, ${b.name.split(" ")[0]}! Passando para desejar um feliz aniversário! 🎉 Toda a equipe da ${clinicName} deseja um dia maravilhoso, cheio de saúde e sorrisos!`
                        }
                        label="Parabéns"
                        className="shrink-0 !text-sm !py-1.5"
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function AttentionCard({
  icon: Icon,
  label,
  value,
  detail,
  href,
  tone = "default",
}: {
  icon: React.ElementType;
  label: string;
  value: number;
  detail: string;
  href: string;
  // "warning"/"danger" só quando o número pede atenção (acima de zero).
  tone?: "default" | "warning" | "danger";
}) {
  const iconTone =
    tone === "danger" ? "bg-danger-soft text-danger" : tone === "warning" ? "bg-warning-soft text-warning" : "bg-blue-soft text-blue";
  const valueTone = tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning" : "text-ink";
  return (
    <Link
      href={href}
      className="card-hover fade-up flex items-start gap-3.5 rounded-[18px] bg-surface p-4 shadow-[0_10px_18px_rgba(0,0,0,0.05)] transition-all hover:-translate-y-0.5 hover:shadow-[0_0_0_1px_var(--blue)]"
    >
      <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] ${iconTone}`}>
        <Icon size={20} />
      </div>
      <div className="min-w-0">
        <p className="text-[13px] font-semibold uppercase tracking-[0.1em] text-ink-faint">{label}</p>
        <p className={`mt-1 font-display text-[2rem] font-semibold leading-none tabular ${valueTone}`}>{value}</p>
        <p className="mt-1.5 text-sm text-ink-muted">{detail}</p>
      </div>
    </Link>
  );
}

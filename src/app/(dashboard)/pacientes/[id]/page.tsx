// Página de DETALHE de um paciente (Modelo A "cabeçalho compacto"):
// cabeçalho com resumo, selos e atalhos,
// indicadores rápidos (próxima consulta, financeiro) e abas de
// prontuário/odontograma/documentos/financeiro/dados. Busca os dados
// iniciais no servidor e delega a parte interativa (abas) para um client
// component.
//
// O layout segue o padrão de prontuário eletrônico usado por sistemas
// odontológicos maiores (iClinic, Clinicorp, Dentrix): cabeçalho com
// ações rápidas, uma faixa de indicadores (é a primeira coisa que a
// recepção/dentista precisa saber: tem consulta marcada? tem pendência
// financeira?), alertas de saúde em destaque, e só depois os dados
// cadastrais completos, organizados por assunto em vez de uma lista única.
import Link from "next/link";
import { notFound } from "next/navigation";
import { Types } from "mongoose";
import {
  ArrowLeft,
  AlertTriangle,
  CalendarPlus,
  ShoppingCart,
  Pencil,
  CalendarClock,
  History,
  Wallet,
  CircleCheck,
  MapPin,
  MoreHorizontal,
  ShieldPlus,
} from "lucide-react";
import { hasAnamnesisData } from "@/lib/anamnesis";
import { connectDB } from "@/lib/db";
import { Patient } from "@/models/Patient";
import { User } from "@/models/User";
import { Appointment } from "@/models/Appointment";
import { Payment } from "@/models/Payment";
import { ClinicalRecord } from "@/models/ClinicalRecord";
import { brazilNow } from "@/lib/timezone";
import { PatientTabs } from "@/components/patient-tabs";
import { PatientAvatar } from "@/components/patient-avatar";
import { WhatsAppLink } from "@/components/whatsapp-link";
import { PrintPageButton } from "@/components/print-page-button";
import { DeactivatePatientButton } from "@/components/deactivate-patient-button";

type Props = { params: Promise<{ id: string }> };

const currency = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const genderLabels: Record<string, string> = { masculino: "Masculino", feminino: "Feminino", outro: "Outro" };

// Calcula a idade a partir da data de nascimento — só mais um jeito
// rápido de "ler" o paciente sem precisar fazer conta de cabeça.
// Retorna null pra data no futuro (cadastro com erro de digitação) em
// vez de uma "idade" negativa sem sentido na tela.
function calculateAge(birthDate: Date) {
  // brazilNow() + getters UTC: mesmo motivo do painel inicial (ver
  // src/lib/timezone.ts) — sem isso, o servidor (que roda em UTC) podia
  // achar que já virou o dia do aniversário (ou ainda não) por até 3
  // horas de diferença do horário de Brasília.
  const today = brazilNow();
  if (birthDate > today) return null;

  let age = today.getUTCFullYear() - birthDate.getUTCFullYear();
  const hasHadBirthdayThisYear =
    today.getUTCMonth() > birthDate.getUTCMonth() ||
    (today.getUTCMonth() === birthDate.getUTCMonth() && today.getUTCDate() >= birthDate.getUTCDate());
  if (!hasHadBirthdayThisYear) age--;
  return age;
}

// Junta as partes do endereço numa única linha legível, pulando o que
// não foi preenchido — evita "Rua , 12, - -" quando falta algum campo.
function formatAddress(addr?: {
  street?: string;
  number?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  zip?: string;
}) {
  if (!addr) return null;
  const line1 = [addr.street, addr.number].filter(Boolean).join(", ");
  const line2 = [addr.neighborhood, addr.city && addr.state ? `${addr.city}/${addr.state}` : addr.city].filter(Boolean).join(" — ");
  const full = [line1, line2, addr.zip].filter(Boolean).join(" · ");
  return full || null;
}

export default async function PatientDetailPage({ params }: Props) {
  const { id } = await params;
  await connectDB();

  const now = new Date();
  const objectId = Types.ObjectId.isValid(id) ? new Types.ObjectId(id) : null;

  const [patient, dentists, nextAppointment, lastAppointment, lastClinicalRecord, paymentsByStatus] = await Promise.all([
    Patient.findById(id).lean(),
    User.find({ role: "dentist", active: true }).select("name").lean(),
    Appointment.findOne({ patient: id, start: { $gte: now }, status: { $nin: ["cancelado"] } })
      .sort({ start: 1 })
      .populate("dentist", "name")
      .lean(),
    Appointment.findOne({ patient: id, start: { $lt: now }, status: { $nin: ["cancelado"] } })
      .sort({ start: -1 })
      .populate("dentist", "name")
      .lean(),
    // "Última visita" também precisa enxergar registros lançados direto
    // no prontuário (Novo registro), não só consulta marcada na agenda —
    // senão um atendimento sem agendamento prévio nunca atualiza o card.
    ClinicalRecord.findOne({ patient: id }).sort({ date: -1 }).populate("dentist", "name").lean(),
    objectId
      ? Payment.aggregate([
          { $match: { patient: objectId } },
          { $group: { _id: "$status", total: { $sum: "$amount" }, count: { $sum: 1 } } },
        ])
      : Promise.resolve([]),
  ]);

  if (!patient) notFound();

  // Entre o último agendamento passado e o último registro de prontuário,
  // vale o mais recente dos dois — cobre tanto quem sempre agenda pelo
  // sistema quanto quem às vezes só lança o atendimento direto no prontuário.
  const lastVisitDate = [
    lastAppointment ? new Date(lastAppointment.start) : null,
    lastClinicalRecord ? new Date(lastClinicalRecord.date) : null,
  ]
    .filter((d): d is Date => d !== null)
    .sort((a, b) => b.getTime() - a.getTime())[0];
  const lastVisitFromRecord = !!(
    lastVisitDate &&
    lastClinicalRecord &&
    (!lastAppointment || lastVisitDate.getTime() === new Date(lastClinicalRecord.date).getTime())
  );
  const lastVisitDentistName = lastVisitFromRecord
    ? (lastClinicalRecord?.dentist as unknown as { name?: string } | undefined)?.name
    : (lastAppointment?.dentist as unknown as { name?: string } | undefined)?.name;

  const age = patient.birthDate ? calculateAge(new Date(patient.birthDate)) : null;

  const pendingTotal = paymentsByStatus
    .filter((p) => p._id === "pendente" || p._id === "atrasado")
    .reduce((sum, p) => sum + p.total, 0);
  const pendingCount = paymentsByStatus
    .filter((p) => p._id === "pendente" || p._id === "atrasado")
    .reduce((sum, p) => sum + p.count, 0);
  const paidTotal = paymentsByStatus.find((p) => p._id === "pago")?.total ?? 0;

  // Condições marcadas no checklist de anamnese que merecem destaque
  // logo no topo da ficha — o dentista precisa ver isso antes de tratar,
  // não só se abrir a aba "Dados e anamnese".
  const mh = patient.medicalHistory;
  const healthAlerts = [
    mh?.isPregnant && "Gestante",
    mh?.isSmoker && "Fumante",
    mh?.hasDiabetes && "Diabetes",
    mh?.hasHypertension && "Pressão alta",
    mh?.hasHeartCondition && "Cardiopatia",
    mh?.hasBleedingDisorder && "Problema de coagulação",
    mh?.hadAnesthesiaReaction && "Reação a anestésico",
  ].filter((v): v is string => Boolean(v));

  const addressLine = formatAddress(patient.address);
  const nextDentistName = (nextAppointment?.dentist as unknown as { name?: string } | undefined)?.name;

  // O "#patient-tabs" no final faz o navegador rolar até as abas — sem
  // isso, clicar em "Editar dados" trocava a aba certinho por baixo dos
  // panos, mas como as abas ficam mais abaixo na página (depois dos
  // cartões e indicadores), na prática parecia que "não acontecia nada".
  const editHref = `/pacientes/${id}?tab=dados#patient-tabs`;
  // Anamnese agora tem aba própria (separada do cadastro) — cada cartão
  // aponta pro atalho de edição certo em vez de os dois caírem em "dados".
  const anamneseHref = `/pacientes/${id}?tab=anamnese#patient-tabs`;
  const anamnesisDone = hasAnamnesisData(mh);

  const genderLabel = patient.gender ? genderLabels[patient.gender] ?? patient.gender : null;
  const hasCpf = (patient.cpf ?? "").replace(/\D/g, "").length === 11;
  const allergies = patient.medicalHistory?.allergies?.trim();
  const pill = "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] font-medium";

  return (
    <div className="space-y-4">
      {/* MODELO A ("Cabeçalho compacto"), escolhido em 02/12/2026: uma faixa
          com quem é a paciente (selos de idade, CPF, anamnese e alertas de
          saúde) e só 3 botões à vista — o resto fica no menu "⋯". Embaixo,
          uma faixa fina com os 4 números e, depois, as abas. */}
      <Link
        href="/pacientes"
        className="print:hidden inline-flex items-center gap-1.5 text-[15px] text-ink-muted hover:text-ink transition-colors"
      >
        <ArrowLeft size={16} /> Pacientes
      </Link>

      <section className="fade-up print:break-inside-avoid rounded-2xl border border-line bg-surface p-5 sm:p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-4 sm:gap-5">
            <PatientAvatar name={patient.name} size={76} className="shrink-0 text-2xl" />
            <div className="min-w-0">
              <h1 className="font-display text-[22px] font-bold leading-tight text-ink sm:text-[24px]">{patient.name}</h1>
              {patient.email && <p className="mt-0.5 truncate text-sm text-ink-muted">{patient.email}</p>}
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {age !== null && (
                  <span
                    className={`${pill} border-line bg-surface-soft text-ink-muted`}
                    title={patient.birthDate ? `Nasceu em ${new Date(patient.birthDate).toLocaleDateString("pt-BR")}` : undefined}
                  >
                    {age} anos
                  </span>
                )}
                {genderLabel && <span className={`${pill} border-line bg-surface-soft text-ink-muted`}>{genderLabel}</span>}
                {patient.healthInsurance && (
                  <span className={`${pill} border-blue/30 bg-blue-soft text-blue-strong`}>{patient.healthInsurance}</span>
                )}
                {hasCpf ? (
                  <span className={`${pill} border-success/30 bg-success-soft text-success`}>
                    <CircleCheck size={14} /> CPF {patient.cpf}
                  </span>
                ) : (
                  <Link href={editHref} className={`${pill} border-warning/30 bg-warning-soft text-warning print:hidden`}>
                    <AlertTriangle size={14} /> Sem CPF
                  </Link>
                )}
                {!anamnesisDone && (
                  <Link href={anamneseHref} className={`${pill} border-warning/30 bg-warning-soft text-warning print:hidden`}>
                    <AlertTriangle size={14} /> Sem anamnese
                  </Link>
                )}
                {/* Alertas de saúde da anamnese — o dentista vê antes de tratar. */}
                {allergies && (
                  <span className={`${pill} border-danger/30 bg-danger-soft text-danger`}>
                    <AlertTriangle size={14} /> Alergia: {allergies.length > 40 ? `${allergies.slice(0, 40)}…` : allergies}
                  </span>
                )}
                {healthAlerts.map((label) => (
                  <span key={label} className={`${pill} border-warning/30 bg-warning-soft text-warning`}>
                    <AlertTriangle size={14} /> {label}
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="print:hidden flex flex-wrap items-center gap-2 lg:shrink-0 lg:justify-end">
            {patient.phone && (
              <WhatsAppLink
                phone={patient.phone}
                label={patient.phone}
                className="!h-11 !rounded-xl !border !border-line !bg-surface-soft !px-4 !text-[15px] !font-medium !text-success hover:!bg-success-soft"
              />
            )}
            <Link href="/vendas" className="btn-secondary !h-11 !px-4 !text-[15px]">
              <ShoppingCart size={16} /> Venda
            </Link>
            <Link href="/agenda" className="btn-primary !h-11 !px-5 !text-[15px] !font-bold">
              <CalendarPlus size={16} /> Nova consulta
            </Link>
            {/* Menu "⋯" sem JavaScript: editar, imprimir e desativar. */}
            <details className="group relative">
              <summary
                className="btn-secondary !h-11 !w-11 !px-0 cursor-pointer list-none [&::-webkit-details-marker]:hidden"
                aria-label="Mais ações"
                title="Mais ações"
              >
                <MoreHorizontal size={18} />
              </summary>
              <div className="absolute right-0 z-30 mt-2 flex w-56 flex-col gap-1.5 rounded-xl border border-line bg-surface p-2 shadow-2xl [&>button]:w-full [&>button]:justify-start [&>a]:w-full [&>a]:justify-start">
                <Link href={editHref} className="btn-secondary">
                  <Pencil size={15} /> Editar dados
                </Link>
                <PrintPageButton />
                <DeactivatePatientButton patientId={id} patientName={patient.name} />
              </div>
            </details>
          </div>
        </div>

        {/* Só na impressão: os dados cadastrais que na tela ficam na aba "Dados". */}
        <div className="mt-5 hidden grid-cols-2 gap-3 border-t border-line pt-4 print:grid">
          <InfoItem label="Telefone" value={patient.phone} />
          <InfoItem
            label="Nascimento"
            value={patient.birthDate ? new Date(patient.birthDate).toLocaleDateString("pt-BR") : undefined}
          />
          <InfoItem label="Endereço" value={addressLine ?? undefined} icon={MapPin} />
          <InfoItem
            label={`Emergência${patient.emergencyContact?.name ? `: ${patient.emergencyContact.name}` : ""}`}
            value={patient.emergencyContact?.phone}
            icon={ShieldPlus}
          />
        </div>
      </section>

      {/* Os 4 números numa faixa só: consulta marcada? última visita?
          pendência financeira? quanto já pagou? */}
      <section className="fade-up print:break-inside-avoid grid grid-cols-2 overflow-hidden rounded-2xl border border-line bg-surface lg:grid-cols-4">
        <StatCard
          icon={CalendarClock}
          label="Próxima consulta"
          value={
            nextAppointment
              ? new Date(nextAppointment.start).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" })
              : "Nenhuma"
          }
          detail={
            nextAppointment
              ? `${new Date(nextAppointment.start).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · ${nextDentistName ?? "—"}`
              : undefined
          }
          action={nextAppointment ? undefined : { href: "/agenda", label: "agendar" }}
        />
        <StatCard
          icon={History}
          label="Última visita"
          value={lastVisitDate ? lastVisitDate.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }) : "—"}
          detail={lastVisitDate ? lastVisitDentistName ?? undefined : "Sem histórico"}
        />
        <StatCard
          icon={pendingCount > 0 ? Wallet : CircleCheck}
          label={pendingCount > 0 ? `${pendingCount} cobrança${pendingCount > 1 ? "s" : ""} pendente${pendingCount > 1 ? "s" : ""}` : "Nada pendente"}
          value={pendingCount > 0 ? currency(pendingTotal) : "Em dia"}
          tone={pendingCount > 0 ? "warning" : "success"}
        />
        <StatCard icon={Wallet} label="Total pago" value={currency(paidTotal)} />
      </section>

      <div id="patient-tabs" />
      <PatientTabs
        patientId={String(patient._id)}
        dentists={dentists.map((d) => ({ id: String(d._id), name: d.name }))}
        patient={{
          _id: String(patient._id),
          name: patient.name,
          cpf: patient.cpf,
          birthDate: patient.birthDate ? new Date(patient.birthDate).toISOString() : undefined,
          gender: patient.gender,
          phone: patient.phone,
          email: patient.email,
          healthInsurance: patient.healthInsurance,
          emergencyContact: patient.emergencyContact,
          medicalHistory: patient.medicalHistory,
          address: patient.address,
        }}
      />
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  detail,
  tone,
  action,
}: {
  icon: React.ElementType;
  label: string;
  value: string;
  detail?: string;
  tone?: "warning" | "success";
  action?: { href: string; label: string };
}) {
  const toneClass =
    tone === "warning" ? "bg-warning-soft text-warning" : tone === "success" ? "bg-success-soft text-success" : "bg-blue-soft text-blue";
  return (
    // Faixa única: cada número separado só por uma linha fina (as bordas
    // de cima/esquerda somem na primeira linha/coluna via -m-px do grid).
    <div className="-ml-px -mt-px flex items-center gap-3.5 border-l border-t border-line p-4 sm:p-5">
      <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${toneClass}`}>
        <Icon size={19} />
      </div>
      <div className="min-w-0">
        <p className={`font-display text-[19px] font-bold leading-tight tabular ${tone === "warning" ? "text-warning" : "text-ink"}`}>
          {value}
        </p>
        <p className="mt-0.5 truncate text-[13px] text-ink-muted">
          {label}
          {detail && ` · ${detail}`}
          {action && (
            <>
              {" · "}
              <Link href={action.href} className="print:hidden font-medium text-blue hover:underline">
                {action.label}
              </Link>
            </>
          )}
        </p>
      </div>
    </div>
  );
}

function InfoItem({
  label,
  value,
  icon: Icon,
  action,
}: {
  label: string;
  value?: string | null;
  icon?: React.ElementType;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-2 text-sm">
      <div className="min-w-0">
        <p className="text-ink-faint text-xs uppercase tracking-wide">{label}</p>
        <p className="text-ink inline-flex items-center gap-1.5">
          {Icon && <Icon size={13} className="text-ink-faint shrink-0" />}
          {value || "—"}
        </p>
      </div>
      {action}
    </div>
  );
}

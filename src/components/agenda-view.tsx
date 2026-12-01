// Visão interativa da AGENDA (abre na "Semana"): duas formas de ver as consultas — "Dia"
// (uma coluna por dentista) e "Semana" (uma coluna por dia, com as
// consultas de todos os dentistas juntas) — com navegação por
// dia/semana, criação de consulta num modal e um painel lateral para
// ver/alterar o status de uma consulta.
"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Ban, CalendarCheck2, ChevronLeft, ChevronRight, Clock3, Pencil, Plus, Trash2, X } from "lucide-react";
import { addDays, format, isSameDay, isToday, parseISO, startOfWeek } from "date-fns";
import { ptBR } from "date-fns/locale";
import { StatusBadge, isAppointmentOverdue } from "@/components/status-badge";
import { PatientAvatar } from "@/components/patient-avatar";
import { WhatsAppLink } from "@/components/whatsapp-link";
import { Modal } from "@/components/modal";
import { ScheduleBlockForm } from "@/components/schedule-block-form";
import { ConfirmTomorrow } from "@/components/confirm-tomorrow";
import {
  closedSegmentsForDay,
  gridHours,
  type ClinicSchedule,
  type ClosedSegment,
  type ScheduleBlockDTO,
} from "@/lib/clinic-schedule";

type Appointment = {
  _id: string;
  start: string;
  end: string;
  status: string;
  type?: string;
  procedure?: string;
  patient?: { _id: string; name: string; phone?: string };
  // Preenchido quando a consulta foi marcada só com o nome, sem
  // paciente cadastrado ainda (ver PatientField mais abaixo).
  patientName?: string;
  dentist?: { _id: string; name: string };
};

type Dentist = { id: string; name: string };
type View = "day" | "week";

// Altura (em px) de cada hora na grade. A faixa de horas exibida vem do
// HORÁRIO DE FUNCIONAMENTO da clínica (Configurações → Agenda).
// Altura de 1 hora na grade: 128px faz uma consulta de 30 min (64px)
// caber hora + nome em até 2 linhas, sem cortar.
const HOUR_PX = 128;
// Altura mínima do cartão = 30 min (64px). Com a etiqueta ao lado da hora,
// hora + nome + procedimento cabem em 3 linhas, então consultas seguidas
// de 30 min ficam em largura total (uma embaixo da outra, sem espremer).
const MIN_BLOCK_PX = 62;
const MIN_BLOCK_PROCEDURE_PX = 62;

const STATUS_FLOW: { value: string; label: string }[] = [
  { value: "agendado", label: "Agendado" },
  { value: "confirmado", label: "Confirmado" },
  { value: "em_atendimento", label: "Em atendimento" },
  { value: "concluido", label: "Concluído" },
  { value: "falta", label: "Faltou" },
  { value: "cancelado", label: "Cancelado" },
];

// Tipo de consulta — categoriza PARA QUE é a consulta (diferente do
// status, que muda ao longo do dia). Cada um tem uma cor própria, usada
// como uma bolinha no bloco da agenda pra identificar de relance sem
// precisar abrir o painel de detalhe.
const TYPE_OPTIONS: { value: string; label: string }[] = [
  { value: "avaliacao", label: "Avaliação" },
  { value: "retorno", label: "Retorno" },
  { value: "urgencia", label: "Urgência" },
  { value: "procedimento", label: "Procedimento" },
  { value: "manutencao", label: "Manutenção" },
];
const TYPE_LABELS: Record<string, string> = Object.fromEntries(TYPE_OPTIONS.map((t) => [t.value, t.label]));
const TYPE_DOT_COLORS: Record<string, string> = {
  avaliacao: "bg-blue",
  retorno: "bg-tooth-mauve",
  urgencia: "bg-danger",
  procedimento: "bg-success",
  manutencao: "bg-brass",
};
// Cor da borda esquerda do bloco na agenda quando a consulta tem um tipo
// definido — mais visível que só a bolinha, dá pra notar de relance sem
// precisar clicar. Mesma paleta de TYPE_DOT_COLORS, só que como borda.
const TYPE_BORDER_COLORS: Record<string, string> = {
  avaliacao: "border-blue",
  retorno: "border-tooth-mauve",
  urgencia: "border-danger",
  procedimento: "border-success",
  manutencao: "border-brass",
};

function todayISO() {
  return format(new Date(), "yyyy-MM-dd");
}

// Converte um horário (Date) na posição vertical (em px) dentro da grade.
function minutesToTop(date: Date, startHour: number) {
  const minutes = (date.getHours() - startHour) * 60 + date.getMinutes();
  return (minutes / 60) * HOUR_PX;
}

// Distribui consultas que se sobrepõem em "raias" lado a lado (como o
// Google Calendar) — necessário na visão semanal, onde uma coluna de
// dia pode ter consultas de vários dentistas no mesmo horário.
function assignLanes(appts: Appointment[]) {
  const sorted = [...appts].sort(
    (a, b) => new Date(a.start).getTime() - new Date(b.start).getTime()
  );
  // Agrupa em "blocos" de consultas que se cruzam: só dentro de cada bloco
  // os cartões dividem a largura; o resto do dia continua em largura total.
  const result: { appt: Appointment; lane: number; laneCount: number }[] = [];
  let group: { appt: Appointment; lane: number }[] = [];
  let laneEndTimes: number[] = [];
  let groupEnd = -Infinity;
  const flush = () => {
    const laneCount = laneEndTimes.length || 1;
    group.forEach((g) => result.push({ ...g, laneCount }));
    group = [];
    laneEndTimes = [];
  };
  for (const appt of sorted) {
    const start = new Date(appt.start).getTime();
    // Usa o fim "visual" (altura mínima do cartão) pra que consultas
    // curtas e coladas não fiquem uma por cima da outra.
    const minPx = appt.procedure ? MIN_BLOCK_PROCEDURE_PX : MIN_BLOCK_PX;
    const end = Math.max(new Date(appt.end).getTime(), start + minPx * (3600000 / HOUR_PX));
    if (start >= groupEnd) flush();
    let lane = laneEndTimes.findIndex((endTime) => endTime <= start);
    if (lane === -1) {
      lane = laneEndTimes.length;
      laneEndTimes.push(end);
    } else {
      laneEndTimes[lane] = end;
    }
    group.push({ appt, lane });
    groupEnd = Math.max(groupEnd, end);
  }
  flush();
  return result;
}

export function AgendaView({
  dentists,
  patients,
  autoOpenNew,
  schedule,
}: {
  dentists: Dentist[];
  patients: { id: string; name: string }[];
  schedule: ClinicSchedule;
  // Abre o modal de "novo agendamento" já ao carregar — usado pelo atalho
  // "Novo agendamento" do painel inicial (/agenda?novo=1), que antes só
  // levava pra agenda e exigia mais um clique pra abrir o formulário.
  autoOpenNew?: boolean;
}) {
  // Abre na SEMANA por padrão (pedido da clínica: é a visão mais usada
  // pra encaixar paciente). "Dia" continua a um clique, e clicar no nome
  // de um dentista ainda leva pro dia da próxima consulta dele.
  const [view, setView] = useState<View>("week");
  const [date, setDate] = useState(todayISO());
  // Enquanto isso for true, a tela "segue" o dia de hoje sozinha — se a
  // pessoa deixar a aba aberta passando da meia-noite, o "Hoje" nunca
  // ficava preso no dia de ontem (o destaque de "hoje" na visão Semana
  // corrigia sozinho, mas o dia mostrado na tela não). Vira false assim
  // que a pessoa navega manualmente (setas, calendário), pra nunca
  // "puxar" o usuário de volta pra hoje contra a vontade dele; volta a
  // ser true ao clicar em "Hoje" de novo.
  const [followingToday, setFollowingToday] = useState(true);
  const [dentistFilter, setDentistFilter] = useState("");
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [formDate, setFormDate] = useState(date);
  const [formTime, setFormTime] = useState("");
  const [formDentist, setFormDentist] = useState("");
  const [selected, setSelected] = useState<Appointment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(new Date());
  // Controla o formulário de "reagendar" dentro do painel lateral —
  // separado do modal de "novo agendamento" (mesmos campos, contexto
  // diferente). Fecha sozinho sempre que a consulta selecionada muda,
  // pra nunca abrir já em modo de edição de uma consulta diferente.
  const [editingSchedule, setEditingSchedule] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  // Bloqueios (férias, folga, feriado) do período visível + modais.
  const [blocks, setBlocks] = useState<ScheduleBlockDTO[]>([]);
  const [showBlockForm, setShowBlockForm] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [toConfirmCount, setToConfirmCount] = useState(0);

  const { startHour, endHour } = gridHours(schedule);
  const GRID_HEIGHT = (endHour - startHour) * HOUR_PX;

  const activeDate = followingToday ? todayISO() : date;

  const weekStart = startOfWeek(parseISO(activeDate), { weekStartsOn: 1 });
  const weekDays = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)),
    [weekStart]
  );

  useEffect(() => {
    loadAppointments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDate, view, dentistFilter]);

  // Atualiza a linha de "agora" a cada minuto.
  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(interval);
  }, []);

  // A data visível deriva do "seguir hoje" sem precisar sincronizar o
  // estado da data em um effect — isso evita render cascata enquanto a
  // hora real continua avançando no relógio do navegador.

  // Devolve a lista carregada (não só guarda no estado) pra quem precisa
  // conferir o resultado logo em seguida — ex: depois de editar uma
  // consulta, pra atualizar o painel lateral com os dados já populados
  // (nome do dentista/paciente), que a resposta do PUT sozinha não traz.
  async function loadAppointments() {
    setLoading(true);
    const rangeStart = view === "week" ? weekDays[0] : parseISO(activeDate);
    const rangeEnd = view === "week" ? weekDays[6] : parseISO(activeDate);
    const from = new Date(`${format(rangeStart, "yyyy-MM-dd")}T00:00:00`).toISOString();
    const to = new Date(`${format(rangeEnd, "yyyy-MM-dd")}T23:59:59`).toISOString();
    const params = new URLSearchParams({ from, to });
    if (dentistFilter) params.set("dentist", dentistFilter);

    const [res, bRes] = await Promise.all([
      fetch(`/api/appointments?${params.toString()}`),
      fetch(`/api/schedule-blocks?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
    ]);
    const data = await res.json();
    const bData = await bRes.json().catch(() => ({}));
    const list: Appointment[] = data.appointments ?? [];
    setAppointments(list);
    setBlocks(bData.blocks ?? []);
    setLoading(false);
    return list;
  }

  const openNewAppointment = useCallback(
    (opts?: { dayISO?: string; time?: string; dentistId?: string }) => {
      setFormDate(opts?.dayISO ?? activeDate);
      setFormTime(opts?.time ?? "");
      setFormDentist(opts?.dentistId ?? "");
      setShowForm(true);
    },
    [activeDate]
  );

  // Veio de "/agenda?novo=1" (atalho "Novo agendamento" do painel
  // inicial) — abre o formulário direto, sem exigir mais um clique.
  useEffect(() => {
    if (!autoOpenNew) return;
    const timer = setTimeout(() => {
      openNewAppointment();
    }, 0);
    return () => clearTimeout(timer);
  }, [autoOpenNew, openNewAppointment]);

  // Clicar no nome de um dentista filtra a agenda só pra ele E já pula
  // direto pro dia da próxima consulta marcada dele (a partir de hoje)
  // — sem isso, a pessoa clicava no filtro e podia cair numa tela vazia
  // se a data atual não tivesse nada marcado pra esse dentista.
  async function goToDentistNextAppointment(dentistId: string) {
    setDentistFilter(dentistId);
    setView("day");
    const res = await fetch(`/api/appointments?dentist=${dentistId}&from=${todayISO()}T00:00:00.000Z&limit=1`);
    const data = await res.json();
    const next = data.appointments?.[0];
    if (next) {
      setFollowingToday(false);
      setDate(format(new Date(next.start), "yyyy-MM-dd"));
    }
  }

  // Converte onde a pessoa clicou na grade (posição vertical, em px) num
  // horário "redondo" (arredondado pros 15 min mais próximos) — é isso
  // que permite clicar num espaço vazio da agenda e já abrir o
  // formulário com o horário daquele lugar preenchido.
  function clickPositionToTime(e: React.MouseEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const offsetY = e.clientY - rect.top;
    const totalMinutes = (offsetY / HOUR_PX) * 60;
    const snapped = Math.max(0, Math.min(Math.round(totalMinutes / 15) * 15, (endHour - startHour) * 60));
    const hour = startHour + Math.floor(snapped / 60);
    const minute = snapped % 60;
    return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = new FormData(e.currentTarget);

    const day = form.get("date") as string;
    const time = form.get("time") as string;
    const durationMin = Number(form.get("duration") || 30);
    const start = new Date(`${day}T${time}:00`);
    const end = new Date(start.getTime() + durationMin * 60000);

    const payload = {
      patient: form.get("patient") || undefined,
      patientName: form.get("patientName") || undefined,
      dentist: form.get("dentist"),
      start: start.toISOString(),
      end: end.toISOString(),
      type: form.get("type") || undefined,
      procedure: form.get("procedure") || undefined,
    };

    let res = await fetch("/api/appointments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    // Fora do horário / almoço / bloqueio: pergunta antes (encaixe é permitido).
    if (res.status === 409) {
      const data = await res.clone().json().catch(() => ({}));
      if (data.code === "BLOCKED") {
        if (!confirm(`${data.error}\n\nMarcar mesmo assim?`)) return;
        res = await fetch("/api/appointments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, force: true }),
        });
      }
    }

    if (!res.ok) {
      const data = await res.json();
      setError(typeof data.error === "string" ? data.error : "Não foi possível agendar.");
      return;
    }

    (e.target as HTMLFormElement).reset();
    setShowForm(false);
    loadAppointments();
  }

  async function updateStatus(id: string, status: string) {
    await fetch(`/api/appointments/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    setSelected((s) => (s && s._id === id ? { ...s, status } : s));
    loadAppointments();
  }

  // Diferente de "Cancelado" (só um status, a consulta continua visível
  // riscada na agenda) — isso tira a consulta do banco de vez, pra quando
  // ela foi um engano e nem deveria contar como histórico.
  async function handleDeleteAppointment(id: string) {
    if (!confirm("Excluir esta consulta? Essa ação não pode ser desfeita.")) return;
    await fetch(`/api/appointments/${id}`, { method: "DELETE" });
    setSelected(null);
    loadAppointments();
  }

  // Reagenda uma consulta já existente (dentista/data/horário/duração/
  // procedimento) — a API já aceitava isso (PUT parcial), só faltava
  // esse formulário no painel lateral pra usar.
  async function handleEditSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selected) return;
    setEditError(null);

    const form = new FormData(e.currentTarget);
    const day = form.get("date") as string;
    const time = form.get("time") as string;
    const durationMin = Number(form.get("duration") || 30);
    const start = new Date(`${day}T${time}:00`);
    const end = new Date(start.getTime() + durationMin * 60000);

    const payload = {
      patient: form.get("patient") || undefined,
      patientName: form.get("patientName") || undefined,
      dentist: form.get("dentist"),
      start: start.toISOString(),
      end: end.toISOString(),
      type: form.get("type") || undefined,
      procedure: form.get("procedure") || undefined,
    };

    let res = await fetch(`/api/appointments/${selected._id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (res.status === 409) {
      const data = await res.clone().json().catch(() => ({}));
      if (data.code === "BLOCKED") {
        if (!confirm(`${data.error}\n\nReagendar mesmo assim?`)) return;
        res = await fetch(`/api/appointments/${selected._id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, force: true }),
        });
      }
    }

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setEditError(data.error || "Não foi possível salvar as alterações.");
      return;
    }

    setEditingSchedule(false);
    // Recarrega a lista (com dentista/paciente já populados, que a
    // resposta do PUT sozinha não traz) e sincroniza o painel lateral
    // com os dados atualizados dessa mesma consulta.
    const list = await loadAppointments();
    const updated = list.find((a) => a._id === selected._id);
    if (updated) setSelected(updated);
  }

  function goPrev() {
    setFollowingToday(false);
    setDate(format(addDays(parseISO(date), view === "week" ? -7 : -1), "yyyy-MM-dd"));
  }
  function goNext() {
    setFollowingToday(false);
    setDate(format(addDays(parseISO(date), view === "week" ? 7 : 1), "yyyy-MM-dd"));
  }

  // Colunas da visão "Dia": só o dentista selecionado, ou todos.
  const dayColumns = dentistFilter ? dentists.filter((d) => d.id === dentistFilter) : dentists;
  const hours = useMemo(
    () => Array.from({ length: endHour - startHour }, (_, i) => startHour + i),
    [startHour, endHour]
  );
  const viewingToday = isToday(parseISO(date));
  const nowTop = minutesToTop(now, startHour);
  // Se hoje está visível na tela (seja a visão Dia nele, seja a semana
  // que contém hoje), mostra a etiqueta de horário atual na coluna da
  // esquerda — só entre o horário de início/fim exibido na grade.
  const todayVisibleInRange =
    (view === "day" ? viewingToday : weekDays.some((d) => isToday(d))) &&
    now.getHours() >= startHour &&
    now.getHours() < endHour;
  // Semana: só os dias em que a clínica abre (ex.: esconde o domingo).
  // (um dia fechado volta a aparecer se tiver consulta marcada — encaixe).
  const visibleWeekDays = weekDays.filter(
    (d) => schedule.days[d.getDay()]?.open || appointments.some((a) => isSameDay(new Date(a.start), d))
  );
  const segmentsFor = (day: Date) => closedSegmentsForDay(day, schedule, blocks, startHour * 60, endHour * 60);

  const periodLabel =
    view === "week"
      ? `${format(weekDays[0], "d MMM", { locale: ptBR })} – ${format(weekDays[6], "d MMM", { locale: ptBR })}`
      : format(parseISO(date), "EEEE, d 'de' MMMM", { locale: ptBR });

  return (
    <div className="space-y-4">
      {/* Barra de navegação: período + alternador de visão + filtro + ação principal */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-surface/80 p-2 shadow-sm shadow-ink/[0.02] backdrop-blur-sm xl:flex-nowrap">
        <div className="flex h-10 shrink-0 items-center gap-1 bg-surface-soft rounded-lg p-1">
          <button
            onClick={goPrev}
            className="w-8 h-8 flex items-center justify-center rounded-md text-ink-muted hover:bg-surface transition-colors"
            aria-label={view === "week" ? "Semana anterior" : "Dia anterior"}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            onClick={() => {
              setFollowingToday(true);
              setDate(todayISO());
            }}
            className="px-2.5 h-8 text-xs font-medium rounded-md text-ink-muted hover:bg-surface transition-colors"
          >
            Hoje
          </button>
          <button
            onClick={goNext}
            className="w-8 h-8 flex items-center justify-center rounded-md text-ink-muted hover:bg-surface transition-colors"
            aria-label={view === "week" ? "Próxima semana" : "Próximo dia"}
          >
            <ChevronRight size={16} />
          </button>
        </div>

        <p className="shrink-0 whitespace-nowrap px-1 font-display text-lg font-semibold text-ink capitalize leading-tight">
          {periodLabel}
        </p>

        <input
          type="date"
          value={date}
          onChange={(e) => {
            setFollowingToday(false);
            setDate(e.target.value);
          }}
          className="h-10 shrink-0 rounded-lg bg-surface-soft px-2.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-blue/20 cursor-pointer"
        />

        {/* Alternador Dia / Semana */}
        <div className="flex h-10 shrink-0 items-center gap-1 bg-surface-soft rounded-lg p-1">
          {(["day", "week"] as View[]).map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={`px-3 h-8 text-xs font-medium rounded-md transition-colors ${
                view === v ? "bg-blue text-white shadow-sm" : "text-ink-muted hover:bg-surface"
              }`}
            >
              {v === "day" ? "Dia" : "Semana"}
            </button>
          ))}
        </div>

        {/* Confirmar amanhã (WhatsApp) e bloquear horário */}
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto xl:flex-nowrap">
          <button
            onClick={() => setShowConfirm(true)}
            className="inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-success-soft px-3 text-sm font-semibold text-success hover:brightness-95"
          >
            <CalendarCheck2 size={16} /> Confirmar amanhã
            {toConfirmCount > 0 && (
              <span className="rounded-full bg-success px-2 text-[12px] font-bold leading-5 text-white">{toConfirmCount}</span>
            )}
          </button>
          <button
            onClick={() => setShowBlockForm(true)}
            className="inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-surface-soft px-3 text-sm font-medium text-ink-muted hover:bg-surface hover:text-ink"
            title="Bloquear horário"
            aria-label="Bloquear horário"
          >
            <Ban size={16} /> <span className="xl:hidden 2xl:inline">Bloquear horário</span>
          </button>
        </div>

        {/* No celular ocupa a linha toda: filtro estica, botão ao lado. */}
        <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
          <select
            value={dentistFilter}
            onChange={(e) => setDentistFilter(e.target.value)}
            className="h-10 min-w-0 flex-1 rounded-lg bg-surface-soft px-3 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-blue/20 sm:flex-none sm:max-w-[200px]"
          >
            <option value="">Todos os dentistas</option>
            {dentists.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>

          <button onClick={() => openNewAppointment()} className="btn-primary h-10 shrink-0 whitespace-nowrap shadow-sm shadow-blue/20">
            <Plus size={16} /> <span className="sm:hidden">Agendar</span>
            <span className="hidden sm:inline">Novo agendamento</span>
          </button>
        </div>
      </div>

      {/* Legenda dos tipos de consulta — mesma cor usada na borda dos
          blocos, pra quem olha a agenda entender o código de cores sem
          precisar abrir uma consulta pra descobrir o que cada uma significa. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-1">
        {TYPE_OPTIONS.map((t) => (
          <span
            key={t.value}
            className="inline-flex items-center gap-1.5 rounded-full bg-surface-soft px-2 py-1 text-[12px] font-medium text-ink-muted"
          >
            <span className={`w-2 h-2 rounded-full shrink-0 ${TYPE_DOT_COLORS[t.value]}`} />
            {t.label}
          </span>
        ))}
      </div>

      {/* Grade de horários */}
      <div className="bg-surface rounded-xl shadow-sm shadow-ink/[0.02] overflow-hidden">
        {dentists.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-ink-muted">
            Nenhum dentista cadastrado ainda. Cadastre um em{" "}
            <span className="font-medium text-ink">Equipe</span> para usar a agenda.
          </p>
        ) : loading ? (
          <div className="p-4 space-y-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="skeleton h-10" style={{ width: `${85 - i * 6}%` }} />
            ))}
          </div>
        ) : (
          <div className="flex overflow-x-auto">
            {/* Coluna de horários */}
            <div className="w-14 shrink-0 sticky left-0 bg-surface z-10">
              <div className="h-11 border-b border-line" />
              <div className="relative" style={{ height: GRID_HEIGHT }}>
                {hours.map((h, i) => (
                  <span
                    key={h}
                    className="absolute right-2 -translate-y-1/2 text-[12px] text-ink-faint tabular"
                    style={{ top: i * HOUR_PX }}
                  >
                    {String(h).padStart(2, "0")}:00
                  </span>
                ))}
                {todayVisibleInRange && <NowTimeLabel top={nowTop} now={now} />}
              </div>
            </div>

            {view === "day" ? (
              <div className="flex flex-1 divide-x divide-line-soft min-w-0">
                {dayColumns.map((dentist) => {
                  const dentistAppointments = appointments.filter(
                    (a) => a.dentist?._id === dentist.id
                  );
                  return (
                    <div key={dentist.id} className="flex-1 min-w-[200px]">
                      <button
                        onClick={() => goToDentistNextAppointment(dentist.id)}
                        title="Ir para a próxima consulta desse dentista"
                        className="w-full h-11 border-b border-line flex items-center gap-2 px-3 sticky top-0 bg-surface z-10 hover:bg-surface-soft transition-colors"
                      >
                        <div className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-soft text-blue-strong text-[12px] font-semibold">
                          {dentist.name
                            .split(" ")
                            .map((part) => part[0])
                            .slice(0, 2)
                            .join("")
                            .toUpperCase()}
                        </div>
                        <span className="text-sm font-medium text-ink truncate">{dentist.name}</span>
                      </button>
                      <div
                        className="relative cursor-pointer"
                        style={{ height: GRID_HEIGHT }}
                        onClick={(e) =>
                          openNewAppointment({ time: clickPositionToTime(e), dentistId: dentist.id })
                        }
                      >
                        <HourLines hours={hours} />
                        <ClosedOverlay
                          segments={segmentsFor(parseISO(activeDate)).filter((g) => !g.dentistId || g.dentistId === dentist.id)}
                          startHour={startHour}
                        />
                        {viewingToday && <NowLine top={nowTop} />}
                        {dentistAppointments.map((appt) => (
                          <AppointmentBlock key={appt._id} appt={appt} onClick={() => setSelected(appt)} startHour={startHour} />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-1 divide-x divide-line-soft min-w-0">
                {visibleWeekDays.map((day) => {
                  const dayISO = format(day, "yyyy-MM-dd");
                  const dayAppointments = appointments.filter((a) =>
                    isSameDay(new Date(a.start), day)
                  );
                  const lanes = assignLanes(dayAppointments);
                  const isTodayCol = isToday(day);
                  const isWeekend = day.getDay() === 0 || day.getDay() === 6;
                  return (
                    <div
                      key={dayISO}
                      className={`flex-1 min-w-[150px] ${
                        isTodayCol ? "bg-blue-soft/30" : isWeekend ? "bg-surface-soft/60" : ""
                      }`}
                    >
                      <button
                        onClick={() => openNewAppointment({ dayISO })}
                        className={`w-full h-11 border-b border-line flex flex-col items-center justify-center gap-0.5 sticky top-0 z-10 transition-colors ${
                          isTodayCol ? "bg-blue-soft text-blue-strong" : "bg-surface hover:bg-surface-soft text-ink"
                        }`}
                      >
                        <span className="text-[12px] uppercase leading-none opacity-80">
                          {format(day, "EEE", { locale: ptBR }).replace(".", "")}
                        </span>
                        {isTodayCol ? (
                          <span className="w-5 h-5 rounded-full bg-blue text-white text-[12px] font-semibold flex items-center justify-center tabular leading-none">
                            {format(day, "d")}
                          </span>
                        ) : (
                          <span className="text-sm font-medium leading-tight tabular">
                            {format(day, "d")}
                          </span>
                        )}
                      </button>
                      <div
                        className="relative cursor-pointer"
                        style={{ height: GRID_HEIGHT }}
                        onClick={(e) => openNewAppointment({ dayISO, time: clickPositionToTime(e) })}
                      >
                        <HourLines hours={hours} />
                        <ClosedOverlay
                          segments={segmentsFor(day).filter((g) => !g.dentistId || !dentistFilter || g.dentistId === dentistFilter)}
                          startHour={startHour}
                        />
                        {isTodayCol && <NowLine top={nowTop} />}
                        {lanes.map(({ appt, lane, laneCount }) => (
                          <AppointmentBlock
                            key={appt._id}
                            appt={appt}
                            onClick={() => setSelected(appt)}
                            lane={lane}
                            laneCount={laneCount}
                            startHour={startHour}
                            compact
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {showBlockForm && (
        <Modal onClose={() => setShowBlockForm(false)} title="Bloquear horário">
          <ScheduleBlockForm
            dentists={dentists}
            onSaved={() => {
              setShowBlockForm(false);
              loadAppointments();
            }}
          />
          <p className="mt-4 text-[13px] text-ink-faint">
            Pra ver ou remover bloqueios e mudar o horário de funcionamento: Configurações → Agenda.
          </p>
        </Modal>
      )}

      {/* "Confirmar amanhã" fica montado (escondido) pra manter o contador do botão atualizado. */}
      <ConfirmTomorrow
        open={showConfirm}
        onClose={() => {
          setShowConfirm(false);
          loadAppointments();
        }}
        onCount={setToConfirmCount}
      />

      {/* Modal: novo agendamento */}
      {showForm && (
        <Modal onClose={() => setShowForm(false)} title="Novo agendamento">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="rounded-xl bg-surface-soft/40 p-3">
              <PatientField patients={patients} />
            </div>
            <Field label="Dentista">
              <select
                name="dentist"
                required
                defaultValue={formDentist || dentistFilter}
                className="input w-full rounded-lg bg-surface-soft px-3 py-2.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-blue/20"
              >
                <option value="">Selecione...</option>
                {dentists.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Data">
                <input
                  name="date"
                  type="date"
                  required
                  defaultValue={formDate}
                  className="input w-full rounded-lg bg-surface-soft px-3 py-2.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-blue/20"
                />
              </Field>
              <Field label="Horário">
                <input
                  name="time"
                  type="time"
                  required
                  defaultValue={formTime}
                  className="input w-full rounded-lg bg-surface-soft px-3 py-2.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-blue/20"
                />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Tipo de consulta">
                <select
                  name="type"
                  required
                  defaultValue="avaliacao"
                  className="input w-full rounded-lg bg-surface-soft px-3 py-2.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-blue/20"
                >
                  {TYPE_OPTIONS.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Duração (min)">
                <input
                  name="duration"
                  type="number"
                  min={10}
                  step={5}
                  defaultValue={30}
                  className="input w-full rounded-lg bg-surface-soft px-3 py-2.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-blue/20"
                />
              </Field>
            </div>
            <Field label="Procedimento">
              <textarea
                name="procedure"
                rows={3}
                className="input w-full rounded-lg bg-surface-soft px-3 py-2.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-blue/20 resize-none"
                placeholder="Detalhe o que será feito nessa consulta..."
              />
            </Field>

            {error && <p className="text-sm text-danger">{error}</p>}

            <button type="submit" className="w-full btn-primary shadow-sm shadow-blue/20">
              Agendar
            </button>
          </form>
        </Modal>
      )}

      {/* Painel lateral: detalhe/status de uma consulta selecionada */}
      {selected && (
        <SidePanel onClose={() => setSelected(null)}>
          <div className="mb-4 rounded-2xl bg-surface-soft/50 p-3">
            <p className="text-[12px] uppercase tracking-[0.16em] text-ink-faint mb-2">Consulta</p>
            <div className="flex items-center gap-3">
              <PatientAvatar name={selected.patient?.name ?? selected.patientName ?? "?"} size={40} />
              <h3 className="font-display text-xl font-semibold text-ink flex-1">
                {selected.patient?.name ?? selected.patientName ?? "Paciente"}
              </h3>
              <WhatsAppLink phone={selected.patient?.phone} size={17} />
            </div>
          </div>
          <div className="mb-4">
            {!selected.patient && (
              <p className="text-xs text-warning bg-warning-soft border border-warning/20 rounded-md px-2.5 py-1.5 flex items-center justify-between gap-2">
                Paciente ainda não cadastrado
                <Link
                  href={`/pacientes/novo?nome=${encodeURIComponent(selected.patientName ?? "")}`}
                  className="font-medium underline underline-offset-2 shrink-0"
                >
                  Cadastrar
                </Link>
              </p>
            )}
          </div>

          {editingSchedule ? (
            <form onSubmit={handleEditSubmit} className="space-y-3 mb-6">
              <PatientField
                patients={patients}
                defaultPatientId={selected.patient?._id}
                defaultPatientName={selected.patientName}
              />
              <Field label="Dentista">
                <select
                  name="dentist"
                  required
                  defaultValue={selected.dentist?._id ?? ""}
                  className="input w-full rounded-lg bg-surface-soft px-3 py-2.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-blue/20"
                >
                  <option value="">Selecione...</option>
                  {dentists.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Data">
                  <input
                    name="date"
                    type="date"
                    required
                    defaultValue={format(new Date(selected.start), "yyyy-MM-dd")}
                    className="input w-full rounded-lg bg-surface-soft px-3 py-2.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-blue/20"
                  />
                </Field>
                <Field label="Horário">
                  <input
                    name="time"
                    type="time"
                    required
                    defaultValue={format(new Date(selected.start), "HH:mm")}
                    className="input w-full rounded-lg bg-surface-soft px-3 py-2.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-blue/20"
                  />
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Tipo de consulta">
                  <select
                    name="type"
                    required
                    defaultValue={selected.type || "avaliacao"}
                    className="input w-full rounded-lg bg-surface-soft px-3 py-2.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-blue/20"
                  >
                    {TYPE_OPTIONS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Duração (min)">
                  <input
                    name="duration"
                    type="number"
                    min={10}
                    step={5}
                    defaultValue={Math.round(
                      (new Date(selected.end).getTime() - new Date(selected.start).getTime()) / 60000
                    )}
                    className="input w-full rounded-lg bg-surface-soft px-3 py-2.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-blue/20"
                  />
                </Field>
              </div>
              <Field label="Procedimento">
                <textarea
                  name="procedure"
                  rows={3}
                  defaultValue={selected.procedure}
                  className="input w-full rounded-lg bg-surface-soft px-3 py-2.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-blue/20 resize-none"
                />
              </Field>

              {editError && <p className="text-sm text-danger">{editError}</p>}

              <div className="flex gap-2">
                <button type="button" onClick={() => setEditingSchedule(false)} className="btn-secondary flex-1">
                  Cancelar
                </button>
                <button type="submit" className="btn-primary flex-1">
                  Salvar
                </button>
              </div>
            </form>
          ) : (
            <dl className="space-y-3 text-sm mb-6 rounded-2xl bg-surface-soft/40 p-3">
              {selected.patient?.phone && (
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-muted">Telefone</dt>
                  <dd className="text-ink font-medium tabular">{selected.patient.phone}</dd>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <dt className="text-ink-muted">Dentista</dt>
                <dd className="text-ink font-medium">{selected.dentist?.name ?? "—"}</dd>
              </div>
              {selected.type && (
                <div className="flex justify-between items-center gap-3">
                  <dt className="text-ink-muted">Tipo</dt>
                  <dd className="text-ink font-medium inline-flex items-center gap-1.5">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${TYPE_DOT_COLORS[selected.type] ?? "bg-ink-faint"}`} />
                    {TYPE_LABELS[selected.type] ?? selected.type}
                  </dd>
                </div>
              )}
              <div className="flex justify-between items-start">
                <dt className="text-ink-muted pt-0.5">Horário</dt>
                <dd className="text-ink font-medium tabular text-right">
                  <span className="inline-flex items-center gap-2">
                    {new Date(selected.start).toLocaleDateString("pt-BR")}{" "}
                    {new Date(selected.start).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
                    {" – "}
                    {new Date(selected.end).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
                    <button
                      onClick={() => setEditingSchedule(true)}
                      className="text-ink-faint hover:text-blue transition-colors"
                      aria-label="Reagendar consulta"
                      title="Mudar dia/horário/dentista"
                    >
                      <Pencil size={13} />
                    </button>
                  </span>
                </dd>
              </div>
              {selected.procedure && (
                // Texto livre pode ter várias linhas agora — empilha o
                // rótulo em cima do valor em vez de lado a lado (o layout
                // "flex justify-between" das outras linhas só funciona
                // bem pra valores curtos de uma linha só).
                <div className="pt-3 border-t border-line">
                  <dt className="text-ink-muted mb-1 text-[12px] uppercase tracking-[0.12em]">Procedimento</dt>
                  <dd className="text-ink font-medium whitespace-pre-wrap leading-relaxed">{selected.procedure}</dd>
                </div>
              )}
              <div className="flex justify-between items-center gap-3">
                <dt className="text-ink-muted">Status</dt>
                <dd>
                  <StatusBadge status={selected.status} overdue={isAppointmentOverdue(selected)} />
                </dd>
              </div>
            </dl>
          )}

          {!editingSchedule && isAppointmentOverdue(selected) && (
            <div className="mb-4 flex gap-2 rounded-lg border border-warning/20 bg-warning-soft px-3 py-2 text-xs text-warning">
              <AlertTriangle size={14} className="mt-px shrink-0" />
              <span>
                Essa consulta já passou do horário e continua sem baixa. Marque como{" "}
                <strong>Concluída</strong> ou <strong>Faltou</strong>.
              </span>
            </div>
          )}

          {!editingSchedule && selected.patient?.phone && (
            <WhatsAppLink
              phone={selected.patient.phone}
              message={buildReminderMessage(selected)}
              label="Enviar lembrete por WhatsApp"
              className="w-full justify-center mb-6"
            />
          )}

          {!editingSchedule && (
            <>
              <p className="text-xs font-medium text-ink-muted uppercase tracking-wide mb-2">
                Alterar status
              </p>
              <div className="flex flex-wrap gap-2">
                {STATUS_FLOW.map((s) => (
                  <button
                    key={s.value}
                    onClick={() => updateStatus(selected._id, s.value)}
                    className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${
                      selected.status === s.value
                        ? "bg-blue text-white border-blue"
                        : "bg-surface text-ink-muted border-line hover:shadow-[0_0_0_1px_var(--blue)]/40"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              <button
                onClick={() => handleDeleteAppointment(selected._id)}
                className="mt-6 w-full flex items-center justify-center gap-1.5 text-sm text-danger border border-danger/20 bg-danger-soft rounded-lg py-2 hover:opacity-80 transition-opacity"
              >
                <Trash2 size={14} /> Excluir consulta
              </button>
            </>
          )}
        </SidePanel>
      )}
    </div>
  );
}

// Linhas horizontais de cada hora, dentro de uma coluna da grade.
function HourLines({ hours }: { hours: number[] }) {
  return (
    <>
      {hours.map((h, i) => (
        <div key={h} className="absolute left-0 right-0 border-t border-line-soft" style={{ top: i * HOUR_PX }} />
      ))}
    </>
  );
}

// Faixas LISTRADAS em cinza: fora do horário da clínica, almoço e
// bloqueios (férias, folga, feriado). Não bloqueia o clique — clicar ainda
// abre o formulário, e o sistema avisa antes de marcar ali.
function ClosedOverlay({ segments, startHour }: { segments: ClosedSegment[]; startHour: number }) {
  return (
    <>
      {segments.map((g, i) => {
        const top = ((g.from - startHour * 60) / 60) * HOUR_PX;
        const height = ((g.to - g.from) / 60) * HOUR_PX;
        return (
          <div
            key={i}
            aria-hidden
            className="pointer-events-none absolute left-0 right-0 flex justify-center bg-[repeating-linear-gradient(135deg,color-mix(in_srgb,var(--ink)_7%,transparent)_0_6px,transparent_6px_12px)]"
            style={{ top, height }}
          >
            {height >= 22 && (
              <span className="mt-1 h-fit max-w-[95%] truncate rounded-md bg-surface/90 px-2 py-0.5 text-[12px] font-medium text-ink-muted">
                {g.label}
              </span>
            )}
          </div>
        );
      })}
    </>
  );
}

// Linha vermelha marcando o horário atual, só aparece no dia de hoje.
// A etiqueta com a hora exata fica só na coluna de horários (ver
// NowTimeLabel) — repetir "17:04" em cada coluna de dentista/dia
// deixava a tela poluída quando tinha vários lado a lado.
function NowLine({ top }: { top: number }) {
  return (
    <div className="absolute left-0 right-0 flex items-center gap-1 z-20 pointer-events-none" style={{ top }}>
      <span className="w-1.5 h-1.5 rounded-full bg-danger -ml-0.5" />
      <span className="flex-1 border-t border-danger" />
    </div>
  );
}

// Etiqueta com a hora atual, mostrada uma vez só na coluna de horários
// (sticky à esquerda) — do jeito que Google Agenda e afins fazem, em
// vez de uma linha vermelha sem contexto nenhum de que horas são agora.
function NowTimeLabel({ top, now }: { top: number; now: Date }) {
  return (
    <span
      className="absolute right-1 -translate-y-1/2 text-[12px] font-semibold text-white bg-danger rounded px-1 py-px tabular z-20 pointer-events-none"
      style={{ top }}
    >
      {now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
    </span>
  );
}

function AppointmentBlock({
  appt,
  onClick,
  lane,
  laneCount,
  compact,
  startHour,
}: {
  appt: Appointment;
  onClick: () => void;
  lane?: number;
  laneCount?: number;
  compact?: boolean;
  startHour: number;
}) {
  const start = new Date(appt.start);
  const end = new Date(appt.end);
  const top = minutesToTop(start, startHour);
  const baseHeight = ((end.getTime() - start.getTime()) / 60000 / 60) * HOUR_PX;
  // Altura real do horário (com 2px de folga entre cartões colados).
  // Cartão curto mostra só "hora · nome"; o procedimento aparece quando cabe.
  // Sempre mostra todas as informações; consultas coladas que não cabem
  // na mesma altura vão pra raias lado a lado (ver assignLanes).
  const height = Math.max(baseHeight - 2, appt.procedure ? MIN_BLOCK_PROCEDURE_PX - 2 : MIN_BLOCK_PX - 2);
  // Cartão de 30 min: 1 linha pra cada informação; maiores: até 2 linhas.
  const clamp = height < 90 ? "line-clamp-1" : "line-clamp-2";

  // Cor de fundo/texto vem do STATUS (como sempre foi); a cor da BORDA
  // esquerda vem do TIPO quando definido (mais chamativo que a bolinha
  // sozinha), caindo de volta pra cor do status quando não tem tipo —
  // separado em bg/border/text pra evitar que duas classes de Tailwind
  // disputando a mesma propriedade (border-color) entrem em conflito.
  const STATUS_STYLES: Record<string, { bg: string; border: string; text: string }> = {
    agendado: { bg: "bg-neutral-soft", border: "border-ink-faint/30", text: "text-ink-muted" },
    confirmado: { bg: "bg-blue-soft", border: "border-blue/40", text: "text-blue-strong" },
    em_atendimento: { bg: "bg-brass-soft", border: "border-brass/40", text: "text-brass" },
    concluido: { bg: "bg-success-soft", border: "border-success/40", text: "text-success" },
    cancelado: { bg: "bg-danger-soft", border: "border-danger/30", text: "text-ink-faint line-through" },
    falta: { bg: "bg-danger-soft", border: "border-danger/40", text: "text-danger" },
  };
  // Consulta cujo horário já passou e ninguém deu baixa (segue Agendado/
  // Confirmado): fica na cor de alerta e ganha um ícone, pra não passar
  // batido que está pendente de resolução. É derivado da hora atual, não
  // um status salvo — o bloco já re-renderiza a cada minuto (tick do `now`
  // no componente pai).
  const overdue = isAppointmentOverdue(appt);
  const statusStyle = overdue
    ? { bg: "bg-warning-soft", border: "border-warning/80", text: "text-warning" }
    : STATUS_STYLES[appt.status] ?? STATUS_STYLES.agendado;
  // Atrasada: a borda esquerda também vai pra cor de alerta (ignora a cor
  // do tipo de consulta), reforçando o aviso.
  const borderColor = overdue
    ? "border-warning/90"
    : (appt.type && TYPE_BORDER_COLORS[appt.type]) || statusStyle.border;

  // Quando há mais de uma consulta no mesmo horário (visão semanal com
  // vários dentistas), cada uma ocupa uma "raia" lado a lado.
  const usesLanes = laneCount !== undefined && laneCount > 1;
  const style: React.CSSProperties = usesLanes
    ? {
        top,
        height,
        left: `${((lane ?? 0) / laneCount!) * 100}%`,
        width: `${100 / laneCount!}%`,
      }
    : { top, height };

  return (
    <button
      onClick={(e) => {
        // Sem isso, clicar numa consulta existente também "vazaria" o
        // clique pra grade por trás, que abriria o formulário de nova
        // consulta ao mesmo tempo que o painel de detalhe.
        e.stopPropagation();
        onClick();
      }}
      style={style}
      title={[
        `${start.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · ${appt.patient?.name ?? appt.patientName ?? "Paciente"}`,
        appt.procedure,
        appt.type ? TYPE_LABELS[appt.type] ?? appt.type : null,
        overdue ? "Atrasada — passou do horário e continua sem baixa" : null,
      ]
        .filter(Boolean)
        .join("\n")}
      className={`absolute z-10 hover:z-20 ${usesLanes ? "px-1" : "left-1 right-1 px-2"} rounded-lg border-l-4 text-left overflow-hidden shadow-sm shadow-ink/[0.04] hover:brightness-95 hover:shadow-md transition-[filter,box-shadow,transform] ${compact ? "py-1" : "py-1.5"} ${borderColor} ${statusStyle.bg} ${statusStyle.text}`}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        {/* Linha 1: hora + etiqueta PROCEDIMENTO ao lado (economiza uma linha) */}
        <div className="flex min-w-0 items-center gap-1.5 text-[12px] font-semibold leading-tight">
          {overdue && <Clock3 size={11} className="shrink-0 text-warning" />}
          {appt.type && <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${TYPE_DOT_COLORS[appt.type] ?? "bg-ink-faint"}`} />}
          <span className="shrink-0">{start.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>
          {appt.procedure && (
            <span className="ml-auto min-w-0 truncate rounded-full border border-current/10 bg-current/10 px-1.5 py-px text-[8.5px] font-semibold uppercase tracking-[0.08em] opacity-90">
              Procedimento
            </span>
          )}
        </div>
        {/* Linha 2: paciente */}
        <p className={`text-[12px] leading-tight break-words font-medium opacity-95 ${clamp}`}>
          {appt.patient?.name ?? appt.patientName ?? "Paciente"}
        </p>
        {appt.procedure && (
          <p className={`leading-tight whitespace-normal break-words opacity-90 font-medium text-[11px] ${clamp}`}>
            {appt.procedure}
          </p>
        )}
      </div>
    </button>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="block text-[12px] font-semibold uppercase tracking-[0.12em] text-ink-muted">{label}</label>
      {children}
    </div>
  );
}

// Monta o texto do lembrete de consulta — quem manda ainda vê e pode
// editar antes de enviar (é um link "wa.me", não a API automática do
// WhatsApp, que ainda não está pronta), então serve bem como lembrete
// manual: a recepção abre a consulta, clica e confirma o envio.
function buildReminderMessage(appt: Appointment) {
  const firstName = (appt.patient?.name ?? appt.patientName ?? "").split(" ")[0];
  const dateLabel = format(new Date(appt.start), "EEEE, d 'de' MMMM", { locale: ptBR });
  const timeLabel = format(new Date(appt.start), "HH:mm");
  const dentistPart = appt.dentist?.name ? ` com ${appt.dentist.name}` : "";
  return `Olá${firstName ? ", " + firstName : ""}! Passando para lembrar da sua consulta na ${dateLabel}, às ${timeLabel}${dentistPart}. Qualquer dúvida, estamos à disposição! 😊`;
}

// Campo de paciente do formulário de agendar/reagendar: por padrão é um
// select com os pacientes já cadastrados (fluxo normal), mas dá pra
// marcar "ainda não cadastrado" e digitar só o nome — útil pra não travar
// uma marcação por telefone esperando o cadastro completo ser feito. Uma
// vez cadastrado de verdade, dá pra reatribuir no reagendar (escolhendo
// o paciente no select) e essa consulta passa a contar no histórico dele.
function PatientField({
  patients,
  defaultPatientId,
  defaultPatientName,
}: {
  patients: { id: string; name: string }[];
  defaultPatientId?: string;
  defaultPatientName?: string;
}) {
  const [mode, setMode] = useState<"existing" | "new">(
    defaultPatientId ? "existing" : "new"
  );

  return (
    <div>
      <div className="flex items-center justify-between mb-1.5 gap-2">
        <label className="block text-[12px] font-semibold uppercase tracking-[0.12em] text-ink-muted">Paciente</label>
        <div className="inline-flex rounded-lg bg-surface p-0.5">
          <button
            type="button"
            onClick={() => setMode("existing")}
            className={`rounded-md px-2 py-1 text-[12px] font-medium transition-colors ${
              mode === "existing" ? "bg-blue text-white" : "text-ink-muted"
            }`}
          >
            Cadastrado
          </button>
          <button
            type="button"
            onClick={() => setMode("new")}
            className={`rounded-md px-2 py-1 text-[12px] font-medium transition-colors ${
              mode === "new" ? "bg-blue text-white" : "text-ink-muted"
            }`}
          >
            Novo
          </button>
        </div>
      </div>
      {mode === "new" ? (
        <input
          name="patientName"
          defaultValue={defaultPatientName}
          placeholder="Nome do paciente"
          className="input w-full rounded-lg bg-surface-soft px-3 py-2.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-blue/20"
        />
      ) : (
        <select
          name="patient"
          required
          defaultValue={defaultPatientId ?? ""}
          className="input w-full rounded-lg bg-surface-soft px-3 py-2.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-blue/20"
        >
          <option value="">Selecione...</option>
          {patients.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

function SidePanel({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-ink/30" onClick={onClose} />
      <div className="anim-slide-in-right relative w-full max-w-sm h-full bg-surface border-l border-line shadow-xl p-6 overflow-y-auto">
        <button
          onClick={onClose}
          className="absolute top-5 right-5 w-7 h-7 flex items-center justify-center rounded-md text-ink-muted hover:bg-surface-soft transition-colors"
          aria-label="Fechar"
        >
          <X size={16} />
        </button>
        {children}
      </div>
    </div>
  );
}

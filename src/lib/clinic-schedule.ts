// HORÁRIO DE FUNCIONAMENTO da clínica e BLOQUEIOS de agenda — regras
// compartilhadas pela tela (agenda, configurações) e pela API (que avisa
// ao marcar consulta fora do horário ou num horário bloqueado).
// Sem código de servidor aqui: pode ir pro navegador.
//
// Horários são "HH:MM" no fuso da clínica (Brasília, sem horário de verão
// desde 2019 → sempre UTC-3).

export type DaySchedule = { open: boolean; from: string; to: string };
export type ClinicSchedule = {
  days: DaySchedule[]; // 0 = domingo … 6 = sábado
  lunchFrom?: string;
  lunchTo?: string;
};

export const WEEKDAY_NAMES = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

// Padrão enquanto a clínica não configura: segunda a sábado das 7h às
// 20h (a mesma grade que a agenda sempre mostrou) e domingo fechado.
export const DEFAULT_SCHEDULE: ClinicSchedule = {
  days: [
    { open: false, from: "08:00", to: "12:00" },
    { open: true, from: "07:00", to: "20:00" },
    { open: true, from: "07:00", to: "20:00" },
    { open: true, from: "07:00", to: "20:00" },
    { open: true, from: "07:00", to: "20:00" },
    { open: true, from: "07:00", to: "20:00" },
    { open: true, from: "07:00", to: "20:00" },
  ],
};

export const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + (m || 0);
};

export function normalizeSchedule(s: Partial<ClinicSchedule> | null | undefined): ClinicSchedule {
  const days = Array.isArray(s?.days) && s!.days.length === 7 ? s!.days : DEFAULT_SCHEDULE.days;
  return { days, lunchFrom: s?.lunchFrom || undefined, lunchTo: s?.lunchTo || undefined };
}

// Faixa de horas que a grade da agenda mostra: do horário que abre mais
// cedo ao que fecha mais tarde entre os dias abertos.
export function gridHours(s: ClinicSchedule) {
  const open = s.days.filter((d) => d.open);
  if (open.length === 0) return { startHour: 7, endHour: 20 };
  const startHour = Math.floor(Math.min(...open.map((d) => toMinutes(d.from))) / 60);
  const endHour = Math.ceil(Math.max(...open.map((d) => toMinutes(d.to))) / 60);
  return { startHour, endHour: Math.max(endHour, startHour + 1) };
}

// ---- Bloqueios ----
export type ScheduleBlockDTO = {
  _id: string;
  title: string;
  dentist?: { _id: string; name: string } | null;
  kind: "once" | "weekly";
  start?: string; // once
  end?: string; // once
  weekday?: number; // weekly
  fromTime?: string; // weekly
  toTime?: string; // weekly
};

// Trechos "fechados" de um dia, em minutos desde 00:00 (fora do horário,
// almoço e bloqueios). Usado pra pintar a grade de cinza.
export type ClosedSegment = { from: number; to: number; label: string; dentistId?: string };

export function closedSegmentsForDay(
  day: Date,
  schedule: ClinicSchedule,
  blocks: ScheduleBlockDTO[],
  gridStartMin: number,
  gridEndMin: number
): ClosedSegment[] {
  const segs: ClosedSegment[] = [];
  const conf = schedule.days[day.getDay()];
  if (!conf.open) {
    segs.push({ from: gridStartMin, to: gridEndMin, label: "Fechado" });
  } else {
    const from = toMinutes(conf.from);
    const to = toMinutes(conf.to);
    if (from > gridStartMin) segs.push({ from: gridStartMin, to: from, label: "Fechado" });
    if (to < gridEndMin) segs.push({ from: to, to: gridEndMin, label: "Fechado" });
    if (schedule.lunchFrom && schedule.lunchTo) {
      segs.push({ from: toMinutes(schedule.lunchFrom), to: toMinutes(schedule.lunchTo), label: "Almoço" });
    }
  }

  const dayStart = new Date(day);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);

  for (const b of blocks) {
    const who = b.dentist?.name ? ` — ${b.dentist.name}` : "";
    const dentistId = b.dentist?._id;
    if (b.kind === "weekly") {
      if (b.weekday === day.getDay() && b.fromTime && b.toTime) {
        segs.push({ from: toMinutes(b.fromTime), to: toMinutes(b.toTime), label: `${b.title}${who}`, dentistId });
      }
    } else if (b.start && b.end) {
      const s = new Date(b.start);
      const e = new Date(b.end);
      if (s < dayEnd && e > dayStart) {
        const from = s <= dayStart ? 0 : s.getHours() * 60 + s.getMinutes();
        const to = e >= dayEnd ? 24 * 60 : e.getHours() * 60 + e.getMinutes();
        segs.push({ from, to, label: `${b.title}${who}`, dentistId });
      }
    }
  }

  return segs
    .map((s) => ({ ...s, from: Math.max(s.from, gridStartMin), to: Math.min(s.to, gridEndMin) }))
    .filter((s) => s.to > s.from);
}

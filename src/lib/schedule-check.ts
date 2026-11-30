// Confere (no SERVIDOR) se um horário de consulta cai fora do
// funcionamento da clínica, no almoço ou num bloqueio. Devolve a frase
// do motivo, ou null se está livre. A rota de agendamento usa isso pra
// AVISAR (não proibir): a recepção pode confirmar e marcar mesmo assim
// (encaixe, urgência).
import { getClinicSettings } from "@/models/ClinicSettings";
import { ScheduleBlock } from "@/models/ScheduleBlock";
import { normalizeSchedule, toMinutes, WEEKDAY_NAMES } from "@/lib/clinic-schedule";

const TZ = "America/Sao_Paulo";

// Dia da semana, data e minutos do dia no fuso da clínica (o servidor
// roda em UTC).
function localParts(d: Date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      weekday: "short",
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value])
  );
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  return { weekday, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

const overlaps = (aFrom: number, aTo: number, bFrom: number, bTo: number) => aFrom < bTo && aTo > bFrom;

export async function scheduleConflict(dentistId: string, start: Date, end: Date): Promise<string | null> {
  const settings = await getClinicSettings();
  const schedule = normalizeSchedule(settings.schedule);
  const s = localParts(start);
  const e = localParts(end);
  const endMin = e.weekday === s.weekday ? e.minutes : 24 * 60;

  const day = schedule.days[s.weekday];
  if (!day.open) return `A clínica não abre ${WEEKDAY_NAMES[s.weekday].toLowerCase()}.`;
  if (s.minutes < toMinutes(day.from) || endMin > toMinutes(day.to)) {
    return `Fora do horário de funcionamento (${day.from}–${day.to}).`;
  }
  if (schedule.lunchFrom && schedule.lunchTo && overlaps(s.minutes, endMin, toMinutes(schedule.lunchFrom), toMinutes(schedule.lunchTo))) {
    return `Horário de almoço (${schedule.lunchFrom}–${schedule.lunchTo}).`;
  }

  const blocks = await ScheduleBlock.find({
    $and: [
      { $or: [{ dentist: { $exists: false } }, { dentist: null }, { dentist: dentistId }] },
      { $or: [{ kind: "weekly", weekday: s.weekday }, { kind: "once", start: { $lt: end }, end: { $gt: start } }] },
    ],
  }).lean();

  for (const b of blocks) {
    if (b.kind === "once") return `Horário bloqueado: ${b.title}.`;
    if (b.fromTime && b.toTime && overlaps(s.minutes, endMin, toMinutes(b.fromTime), toMinutes(b.toTime))) {
      return `Horário bloqueado: ${b.title}.`;
    }
  }
  return null;
}

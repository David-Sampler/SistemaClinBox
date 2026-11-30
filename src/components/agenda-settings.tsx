// Configurações → AGENDA: horário de funcionamento por dia da semana +
// almoço (define a grade da agenda e o aviso ao marcar fora do horário)
// e a lista de BLOQUEIOS (férias, folga, feriado) com o formulário de novo.
"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarClock, Check, Trash2 } from "lucide-react";
import { DEFAULT_SCHEDULE, WEEKDAY_NAMES, type ClinicSchedule, type ScheduleBlockDTO } from "@/lib/clinic-schedule";
import { ScheduleBlockForm } from "@/components/schedule-block-form";

// Ordem de exibição: segunda primeiro, domingo por último.
const ORDER = [1, 2, 3, 4, 5, 6, 0];

export function AgendaSettings() {
  const [schedule, setSchedule] = useState<ClinicSchedule>(DEFAULT_SCHEDULE);
  const [blocks, setBlocks] = useState<ScheduleBlockDTO[]>([]);
  const [dentists, setDentists] = useState<{ id: string; name: string }[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadBlocks = useCallback(async () => {
    const res = await fetch(`/api/schedule-blocks?from=${encodeURIComponent(new Date().toISOString())}`);
    const data = await res.json().catch(() => ({}));
    setBlocks(data.blocks ?? []);
  }, []);

  useEffect(() => {
    fetch("/api/clinic-settings/schedule")
      .then((r) => r.json())
      .then((d) => d.schedule && setSchedule(d.schedule))
      .catch(() => {});
    fetch("/api/users")
      .then((r) => r.json())
      .then((d) =>
        setDentists(
          (d.users ?? [])
            .filter((u: { role: string }) => u.role === "dentist")
            .map((u: { _id: string; name: string }) => ({ id: u._id, name: u.name }))
        )
      )
      .catch(() => {});
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadBlocks();
  }, [loadBlocks]);

  function setDay(i: number, patch: Partial<ClinicSchedule["days"][number]>) {
    setSchedule((s) => ({ ...s, days: s.days.map((d, idx) => (idx === i ? { ...d, ...patch } : d)) }));
  }

  async function save() {
    setSaving(true);
    setError(null);
    const res = await fetch("/api/clinic-settings/schedule", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...schedule, lunchFrom: schedule.lunchFrom ?? "", lunchTo: schedule.lunchTo ?? "" }),
    });
    setSaving(false);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return setError(typeof data.error === "string" ? data.error : "Não foi possível salvar.");
    setSchedule(data.schedule);
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  }

  async function removeBlock(id: string) {
    if (!confirm("Remover este bloqueio?")) return;
    await fetch(`/api/schedule-blocks/${id}`, { method: "DELETE" });
    loadBlocks();
  }

  const blockWhen = (b: ScheduleBlockDTO) => {
    if (b.kind === "weekly") return `Toda ${WEEKDAY_NAMES[b.weekday ?? 0].toLowerCase()} · ${b.fromTime}–${b.toTime}`;
    const s = new Date(b.start!);
    const e = new Date(b.end!);
    const d = (x: Date) => x.toLocaleDateString("pt-BR");
    const t = (x: Date) => x.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    const fullDays = t(s) === "00:00" && t(e) === "23:59";
    if (fullDays) return d(s) === d(e) ? `${d(s)} · dia inteiro` : `${d(s)} a ${d(e)}`;
    return `${d(s)} ${t(s)} até ${d(e)} ${t(e)}`;
  };

  return (
    <section className="space-y-4">
      <div>
        <h2 className="flex items-center gap-2 font-display text-xl font-semibold text-ink">
          <CalendarClock size={20} className="text-ink-faint" /> Agenda
        </h2>
        <p className="text-ink-muted">Horário de funcionamento e bloqueios (férias, folgas, feriados).</p>
      </div>

      <div className="space-y-1 rounded-xl bg-surface p-5 sm:p-6">
        <h3 className="font-semibold text-ink">Horário de funcionamento</h3>
        <p className="pb-2 text-sm text-ink-muted">A agenda mostra só esses dias e horas. Fora deles fica listrado e o sistema avisa ao marcar.</p>
        {ORDER.map((i) => {
          const d = schedule.days[i];
          return (
            <div key={i} className="flex flex-wrap items-center gap-3 border-t border-line-soft py-2.5">
              <label className="flex w-36 items-center gap-2.5 text-[15px] text-ink">
                <input type="checkbox" checked={d.open} onChange={(e) => setDay(i, { open: e.target.checked })} className="h-5 w-5 accent-[var(--blue)]" />
                {WEEKDAY_NAMES[i]}
              </label>
              {d.open ? (
                <span className="flex items-center gap-2 text-sm text-ink-muted">
                  <input type="time" value={d.from} onChange={(e) => setDay(i, { from: e.target.value })} className="input !w-32" aria-label={`${WEEKDAY_NAMES[i]}: abre`} />
                  até
                  <input type="time" value={d.to} onChange={(e) => setDay(i, { to: e.target.value })} className="input !w-32" aria-label={`${WEEKDAY_NAMES[i]}: fecha`} />
                </span>
              ) : (
                <span className="text-sm text-ink-faint">Fechado · não aparece na agenda</span>
              )}
            </div>
          );
        })}
        <div className="flex flex-wrap items-center gap-2 border-t border-line-soft pt-3 text-sm text-ink-muted">
          Almoço (opcional)
          <input
            type="time"
            value={schedule.lunchFrom ?? ""}
            onChange={(e) => setSchedule((s) => ({ ...s, lunchFrom: e.target.value || undefined }))}
            className="input !w-32"
            aria-label="Almoço: início"
          />
          até
          <input
            type="time"
            value={schedule.lunchTo ?? ""}
            onChange={(e) => setSchedule((s) => ({ ...s, lunchTo: e.target.value || undefined }))}
            className="input !w-32"
            aria-label="Almoço: fim"
          />
        </div>
        {error && <p className="pt-2 text-sm text-danger">{error}</p>}
        <div className="pt-3">
          <button onClick={save} disabled={saving} className="btn-primary">
            {saved ? (
              <>
                <Check size={15} /> Salvo
              </>
            ) : saving ? (
              "Salvando..."
            ) : (
              "Salvar horário"
            )}
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl bg-surface">
        <h3 className="border-b border-line px-5 py-4 font-semibold text-ink sm:px-6">Bloqueios</h3>
        {blocks.length === 0 ? (
          <p className="px-5 py-6 text-sm text-ink-muted sm:px-6">Nenhum bloqueio ativo.</p>
        ) : (
          <ul className="divide-y divide-line-soft">
            {blocks.map((b) => (
              <li key={b._id} className="flex flex-wrap items-center gap-3 px-5 py-3.5 sm:px-6">
                <div className="min-w-[200px] flex-1">
                  <p className="text-[15px] font-medium text-ink">{b.title}</p>
                  <p className="text-sm text-ink-muted">{blockWhen(b)}</p>
                </div>
                <span className="rounded-full bg-surface-soft px-2.5 py-1 text-[13px] text-ink-muted">{b.dentist?.name ?? "Clínica toda"}</span>
                <button
                  onClick={() => removeBlock(b._id)}
                  aria-label="Remover bloqueio"
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-faint hover:bg-danger-soft hover:text-danger"
                >
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="border-t border-line p-5 sm:p-6">
          <h4 className="mb-3 font-semibold text-ink">Novo bloqueio</h4>
          <ScheduleBlockForm dentists={dentists} onSaved={loadBlocks} />
        </div>
      </div>
    </section>
  );
}

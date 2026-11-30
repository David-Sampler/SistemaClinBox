// Formulário de NOVO BLOQUEIO de agenda (férias, folga, feriado) — usado
// no botão "Bloquear horário" da agenda e em Configurações. Dois jeitos:
// um período (de data/hora até data/hora) ou toda semana (dia + horário).
"use client";

import { FormEvent, useState } from "react";
import { WEEKDAY_NAMES } from "@/lib/clinic-schedule";

const pad = (n: number) => String(n).padStart(2, "0");
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export function ScheduleBlockForm({
  dentists,
  onSaved,
}: {
  dentists: { id: string; name: string }[];
  onSaved: () => void;
}) {
  const [kind, setKind] = useState<"once" | "weekly">("once");
  const [allDay, setAllDay] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(payload: Record<string, unknown>) {
    setSaving(true);
    const res = await fetch("/api/schedule-blocks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    setSaving(false);
    const data = await res.json().catch(() => ({}));
    if (res.status === 409 && data.code === "HAS_APPOINTMENTS") {
      if (confirm(data.error)) return send({ ...payload, force: true });
      return false;
    }
    if (!res.ok) {
      setError(typeof data.error === "string" ? data.error : "Não foi possível salvar o bloqueio.");
      return false;
    }
    return true;
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const f = new FormData(e.currentTarget);
    const base = { title: String(f.get("title") ?? ""), dentist: String(f.get("dentist") ?? "") || undefined };
    let ok: boolean | undefined;
    if (kind === "once") {
      const startDate = String(f.get("startDate"));
      const endDate = String(f.get("endDate") || startDate);
      const startTime = allDay ? "00:00" : String(f.get("startTime") || "00:00");
      const endTime = allDay ? "23:59" : String(f.get("endTime") || "23:59");
      // Montado no navegador = fuso da clínica.
      ok = await send({
        ...base,
        kind,
        start: new Date(`${startDate}T${startTime}:00`).toISOString(),
        end: new Date(`${endDate}T${endTime}:00`).toISOString(),
      });
    } else {
      ok = await send({
        ...base,
        kind,
        weekday: Number(f.get("weekday")),
        fromTime: String(f.get("fromTime")),
        toTime: String(f.get("toTime")),
      });
    }
    if (ok) {
      (e.target as HTMLFormElement).reset();
      onSaved();
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div role="group" aria-label="Tipo de bloqueio" className="inline-flex gap-1 rounded-xl bg-surface-soft p-1">
        {(["once", "weekly"] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setKind(k)}
            aria-pressed={kind === k}
            className={`h-10 rounded-lg px-4 text-sm font-medium ${kind === k ? "bg-surface text-ink shadow-sm" : "text-ink-muted"}`}
          >
            {k === "once" ? "Um período" : "Toda semana"}
          </button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium text-ink-muted">
          Motivo
          <input name="title" required minLength={2} maxLength={80} placeholder={kind === "once" ? "Ex: Férias, Feriado" : "Ex: Folga"} className="input mt-1" />
        </label>
        <label className="block text-sm font-medium text-ink-muted">
          Quem
          <select name="dentist" className="input mt-1" defaultValue="">
            <option value="">Clínica toda</option>
            {dentists.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {kind === "once" ? (
        <>
          <label className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} className="h-5 w-5 accent-[var(--blue)]" />
            Dia(s) inteiro(s)
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm font-medium text-ink-muted">
              De
              <input name="startDate" type="date" required defaultValue={today()} className="input mt-1" />
            </label>
            <label className="block text-sm font-medium text-ink-muted">
              Até
              <input name="endDate" type="date" defaultValue={today()} className="input mt-1" />
            </label>
            {!allDay && (
              <>
                <label className="block text-sm font-medium text-ink-muted">
                  Hora inicial
                  <input name="startTime" type="time" required defaultValue="12:00" className="input mt-1" />
                </label>
                <label className="block text-sm font-medium text-ink-muted">
                  Hora final
                  <input name="endTime" type="time" required defaultValue="18:00" className="input mt-1" />
                </label>
              </>
            )}
          </div>
        </>
      ) : (
        <div className="grid grid-cols-3 gap-3">
          <label className="block text-sm font-medium text-ink-muted">
            Dia
            <select name="weekday" defaultValue="4" className="input mt-1">
              {WEEKDAY_NAMES.map((n, i) => (
                <option key={i} value={i}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-medium text-ink-muted">
            Das
            <input name="fromTime" type="time" required defaultValue="14:00" className="input mt-1" />
          </label>
          <label className="block text-sm font-medium text-ink-muted">
            Às
            <input name="toTime" type="time" required defaultValue="18:00" className="input mt-1" />
          </label>
        </div>
      )}

      {error && <p className="text-sm text-danger">{error}</p>}
      <button type="submit" disabled={saving} className="btn-primary !h-11">
        {saving ? "Salvando..." : "Adicionar bloqueio"}
      </button>
    </form>
  );
}

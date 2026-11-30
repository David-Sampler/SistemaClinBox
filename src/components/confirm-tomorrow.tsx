// CONFIRMAR CONSULTAS DE AMANHÃ: gaveta lateral da agenda com as
// consultas do dia seguinte, uma por linha, em 3 passos:
//   Enviar WhatsApp → "Enviado · aguardando" → Confirmado ✓
// O WhatsApp abre com a mensagem pronta (a recepção confere e envia,
// pelo WhatsApp da própria clínica — sem custo). Ao enviar, a consulta
// guarda reminderSentAt; "Marcar confirmado" muda o status pra Confirmado.
"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarCheck2, Check, X } from "lucide-react";
import { toWhatsAppNumber } from "@/lib/phone";

type Appt = {
  _id: string;
  start: string;
  status: string;
  procedure?: string;
  reminderSentAt?: string;
  patient?: { _id: string; name: string; phone?: string };
  patientName?: string;
  dentist?: { _id: string; name: string };
};

const pad = (n: number) => String(n).padStart(2, "0");
const hm = (iso: string) => {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export function ConfirmTomorrow({
  open,
  onClose,
  onCount,
}: {
  open: boolean;
  onClose: () => void;
  onCount: (n: number) => void;
}) {
  const [list, setList] = useState<Appt[]>([]);
  const [clinicName, setClinicName] = useState("clínica");

  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const dayLabel = tomorrow.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });

  const load = useCallback(async () => {
    const t = new Date();
    t.setDate(t.getDate() + 1);
    const from = new Date(t.getFullYear(), t.getMonth(), t.getDate(), 0, 0, 0).toISOString();
    const to = new Date(t.getFullYear(), t.getMonth(), t.getDate(), 23, 59, 59).toISOString();
    const res = await fetch(`/api/appointments?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`).catch(() => null);
    if (!res?.ok) return;
    const data = await res.json();
    const items: Appt[] = (data.appointments ?? []).filter((a: Appt) => a.status === "agendado" || a.status === "confirmado");
    setList(items);
    onCount(items.filter((a) => a.status !== "confirmado").length);
  }, [onCount]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load, open]);

  useEffect(() => {
    fetch("/api/clinic-settings")
      .then((r) => r.json())
      .then((d) => {
        const n = d.settings?.name;
        if (n && n !== "Minha Clínica") setClinicName(n);
      })
      .catch(() => {});
  }, []);

  function message(a: Appt) {
    const first = (a.patient?.name ?? a.patientName ?? "").split(" ")[0];
    const dentist = a.dentist?.name ? `, com ${a.dentist.name}` : "";
    return `Olá${first ? `, ${first}` : ""}! Passando pra lembrar da sua consulta amanhã (${dayLabel}), às ${hm(a.start)}${dentist}, na ${clinicName}. Pode confirmar sua presença? 😊`;
  }

  async function send(a: Appt) {
    const phone = toWhatsAppNumber(a.patient?.phone);
    if (!phone) return;
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message(a))}`, "_blank", "noopener,noreferrer");
    setList((prev) => prev.map((x) => (x._id === a._id ? { ...x, reminderSentAt: new Date().toISOString() } : x)));
    await fetch(`/api/appointments/${a._id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reminderSent: true }),
    });
  }

  async function confirmAppt(a: Appt) {
    setList((prev) => prev.map((x) => (x._id === a._id ? { ...x, status: "confirmado" } : x)));
    await fetch(`/api/appointments/${a._id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "confirmado" }),
    });
    load();
  }

  if (!open) return null;
  const confirmed = list.filter((a) => a.status === "confirmado").length;
  const waiting = list.filter((a) => a.status !== "confirmado" && a.reminderSentAt).length;

  return (
    <div className="fixed inset-0 z-50">
      <button aria-label="Fechar" onClick={onClose} className="absolute inset-0 bg-ink/40 backdrop-blur-[2px]" />
      <aside
        role="dialog"
        aria-label="Confirmar consultas de amanhã"
        className="absolute inset-y-0 right-0 flex w-full max-w-[540px] flex-col gap-4 overflow-y-auto bg-surface p-5 shadow-2xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-xl font-semibold text-ink">
              <CalendarCheck2 size={20} className="text-success" /> Confirmar consultas de amanhã
            </h2>
            <p className="mt-1 text-[15px] capitalize text-ink-muted">
              {dayLabel} · {list.length} consulta{list.length !== 1 ? "s" : ""}
            </p>
          </div>
          <button onClick={onClose} aria-label="Fechar" className="flex h-10 w-10 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-soft">
            <X size={18} />
          </button>
        </div>

        {list.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex justify-between text-sm text-ink-muted">
              <span>
                {confirmed} de {list.length} confirmada{confirmed !== 1 ? "s" : ""}
              </span>
              {waiting > 0 && <span>{waiting} aguardando resposta</span>}
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-surface-soft">
              <div className="h-full rounded-full bg-success" style={{ width: `${(confirmed / list.length) * 100}%` }} />
            </div>
          </div>
        )}

        {list.length === 0 ? (
          <p className="rounded-xl bg-surface-soft px-4 py-10 text-center text-[15px] text-ink-muted">Nenhuma consulta marcada pra amanhã.</p>
        ) : (
          <ul className="space-y-2">
            {list.map((a) => {
              const name = a.patient?.name ?? a.patientName ?? "Paciente";
              const isConfirmed = a.status === "confirmado";
              const hasPhone = !!toWhatsAppNumber(a.patient?.phone);
              return (
                <li key={a._id} className="flex flex-wrap items-center gap-3 rounded-xl bg-surface-soft p-3">
                  <span className="w-14 text-lg font-bold text-ink tabular">{hm(a.start)}</span>
                  <div className="min-w-[150px] flex-1">
                    <p className="text-[15px] font-medium text-ink">{name}</p>
                    <p className="text-[13px] text-ink-muted">
                      {[a.procedure, a.dentist?.name].filter(Boolean).join(" · ") || "Consulta"}
                    </p>
                  </div>
                  {isConfirmed ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-3 py-1 text-[13px] font-medium text-success">
                      <Check size={14} /> Confirmado
                    </span>
                  ) : a.reminderSentAt ? (
                    <>
                      <span className="rounded-full bg-warning-soft px-3 py-1 text-[13px] text-warning">Enviado · aguardando</span>
                      <button onClick={() => confirmAppt(a)} className="btn-secondary !h-10 !px-3 !text-[13px]">
                        Marcar confirmado
                      </button>
                    </>
                  ) : hasPhone ? (
                    <button
                      onClick={() => send(a)}
                      className="inline-flex h-10 items-center rounded-lg bg-success px-3 text-[13px] font-semibold text-white hover:brightness-105"
                    >
                      Enviar WhatsApp
                    </button>
                  ) : (
                    <>
                      <span className="text-[13px] text-ink-faint">Sem telefone</span>
                      <button onClick={() => confirmAppt(a)} className="btn-secondary !h-10 !px-3 !text-[13px]">
                        Marcar confirmado
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        <p className="mt-auto text-[13px] text-ink-faint">
          &quot;Enviar WhatsApp&quot; abre o WhatsApp da clínica com a mensagem pronta — você confere e envia. Quando o paciente
          responder, clique em &quot;Marcar confirmado&quot;.
        </p>
      </aside>
    </div>
  );
}

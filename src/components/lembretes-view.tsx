// Tela de LEMBRETES: lista separada em Atrasados / Hoje / Próximos dias
// (filtros Pendentes · Meus · Concluídos) e o formulário "Novo lembrete"
// ao lado. Marcar como feito um lembrete que repete já cria o próximo.
"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { BellRing, Check, RotateCcw, Trash2 } from "lucide-react";
import { useReminders } from "@/components/reminders";

type Reminder = {
  _id: string;
  title: string;
  kind?: "task" | "payment";
  dueAt: string;
  notifyBefore: number;
  audience: "me" | "all" | "user";
  assignee?: { _id: string; name: string };
  createdBy?: { _id: string; name: string };
  repeat: "none" | "daily" | "weekly" | "monthly";
  done: boolean;
  doneAt?: string;
};

type View = "pending" | "mine" | "done";

const NOTIFY_OPTIONS = [
  { value: 0, label: "Na hora" },
  { value: 15, label: "15 min antes" },
  { value: 60, label: "1 h antes" },
  { value: 1440, label: "1 dia antes" },
];
const REPEAT_LABELS: Record<Reminder["repeat"], string> = {
  none: "Não repete",
  daily: "Todo dia",
  weekly: "Toda semana",
  monthly: "Todo mês",
};

const pad = (n: number) => String(n).padStart(2, "0");
function localDateISO(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function whenLabel(r: Reminder) {
  const d = new Date(r.dueAt);
  const time = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const today = new Date();
  const tomorrow = new Date();
  tomorrow.setDate(today.getDate() + 1);
  const day =
    d.toDateString() === today.toDateString()
      ? "Hoje"
      : d.toDateString() === tomorrow.toDateString()
        ? "Amanhã"
        : d.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" });
  const notify = NOTIFY_OPTIONS.find((o) => o.value === r.notifyBefore)?.label.toLowerCase() ?? `${r.notifyBefore} min antes`;
  return `${day} às ${time} · aviso ${notify === "na hora" ? "na hora" : notify}`;
}

export function LembretesView({ userId, isAdmin, team }: { userId: string; isAdmin: boolean; team: { id: string; name: string }[] }) {
  const { refresh: refreshBell } = useReminders();
  const [view, setView] = useState<View>("pending");
  const [list, setList] = useState<Reminder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notifyBefore, setNotifyBefore] = useState(0);
  const [audience, setAudience] = useState<string>("me");
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">("default");
  // Veio do "+ Novo → Lembrete" (?novo=1): já posiciona no formulário.
  const wantsNew = useSearchParams().get("novo") === "1";
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!wantsNew) return;
    titleRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    titleRef.current?.focus();
  }, [wantsNew]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPerm(typeof Notification === "undefined" ? "unsupported" : Notification.permission);
  }, []);

  const load = useCallback(async (v: View) => {
    setLoading(true);
    const res = await fetch(`/api/reminders?view=${v}`);
    const data = await res.json().catch(() => ({}));
    setList(data.reminders ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(view);
  }, [view, load]);

  async function act(id: string, action: "done" | "reopen") {
    setList((prev) => prev.filter((r) => r._id !== id));
    await fetch(`/api/reminders/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    load(view);
    refreshBell();
  }

  async function remove(id: string) {
    if (!confirm("Excluir este lembrete?")) return;
    const res = await fetch(`/api/reminders/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(typeof data.error === "string" ? data.error : "Não foi possível excluir.");
      return;
    }
    load(view);
    refreshBell();
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const f = new FormData(e.currentTarget);
    const date = String(f.get("date") ?? "");
    const time = String(f.get("time") ?? "");
    if (!date || !time) return setError("Informe o dia e a hora.");
    const payload = {
      title: String(f.get("title") ?? ""),
      // Montado no navegador (horário de quem está usando = horário da clínica).
      dueAt: new Date(`${date}T${time}:00`).toISOString(),
      notifyBefore,
      audience,
      assignee: audience === "user" ? String(f.get("assignee") ?? "") : undefined,
      repeat: String(f.get("repeat") ?? "none"),
    };
    setSaving(true);
    const res = await fetch("/api/reminders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    setSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return setError(typeof data.error === "string" ? data.error : "Não foi possível salvar.");
    }
    (e.target as HTMLFormElement).reset();
    setNotifyBefore(0);
    setAudience("me");
    if (view !== "done") load(view);
    refreshBell();
  }

  // Agrupa os pendentes por urgência.
  const now = new Date();
  const endToday = new Date();
  endToday.setHours(23, 59, 59, 999);
  const sections =
    view === "done"
      ? [{ key: "done", title: "Concluídos", tone: "text-ink-muted", items: list }]
      : [
          // Avisos automáticos de pagamento recebido (Asaas) ficam no topo.
          { key: "paid", title: "💰 Pagamentos recebidos", tone: "text-success", items: list.filter((r) => r.kind === "payment") },
          ...(() => {
            const tasks = list.filter((r) => r.kind !== "payment");
            return [
              { key: "late", title: "Atrasados", tone: "text-danger", items: tasks.filter((r) => new Date(r.dueAt) < now) },
              {
                key: "today",
                title: "Hoje",
                tone: "text-warning",
                items: tasks.filter((r) => new Date(r.dueAt) >= now && new Date(r.dueAt) <= endToday),
              },
              { key: "next", title: "Próximos dias", tone: "text-ink-muted", items: tasks.filter((r) => new Date(r.dueAt) > endToday) },
            ];
          })(),
        ].filter((s) => s.items.length > 0);

  const audienceLabel = (r: Reminder) =>
    r.audience === "all" ? "Toda a equipe" : r.audience === "user" ? r.assignee?.name ?? "Pessoa da equipe" : "Só pra mim";

  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(320px,1fr)]">
      <section className="min-w-0 space-y-4">
        <div role="group" aria-label="Filtro" className="inline-flex gap-1 rounded-xl bg-surface p-1">
          {(["pending", "mine", "done"] as View[]).map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              aria-pressed={view === v}
              className={`h-10 rounded-lg px-4 text-sm font-medium ${view === v ? "bg-blue text-white" : "text-ink-muted hover:bg-surface-soft"}`}
            >
              {v === "pending" ? "Pendentes" : v === "mine" ? "Meus" : "Concluídos"}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="skeleton h-16 rounded-xl" />
            ))}
          </div>
        ) : sections.length === 0 ? (
          <p className="rounded-xl bg-surface px-5 py-12 text-center text-[15px] text-ink-muted">
            {view === "done" ? "Nenhum lembrete concluído ainda." : "Nenhum lembrete pendente. Crie um ao lado."}
          </p>
        ) : (
          sections.map((s) => (
            <div key={s.key} className="overflow-hidden rounded-2xl bg-surface shadow-sm shadow-ink/[0.02]">
              <p className={`border-b border-line px-5 py-3 text-[13px] font-semibold uppercase tracking-[0.1em] ${s.tone}`}>
                {s.title} · {s.items.length}
              </p>
              <ul className="divide-y divide-line-soft">
                {s.items.map((r) => {
                  const canDelete = isAdmin || r.createdBy?._id === userId;
                  return (
                    <li key={r._id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
                      <button
                        onClick={() => act(r._id, r.done ? "reopen" : "done")}
                        aria-label={r.done ? "Reabrir lembrete" : "Marcar como feito"}
                        title={r.done ? "Reabrir" : "Marcar como feito"}
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border-2 ${
                          r.done ? "border-success bg-success-soft text-success" : "border-line text-transparent hover:border-success hover:text-success"
                        }`}
                      >
                        {r.done ? <RotateCcw size={14} /> : <Check size={16} />}
                      </button>
                      <div className="min-w-[200px] flex-1">
                        <p className={`text-[15px] font-medium ${r.done ? "text-ink-muted line-through" : "text-ink"}`}>{r.title}</p>
                        <p className="mt-0.5 text-sm text-ink-muted">
                          {r.done && r.doneAt
                            ? `${r.kind === "payment" ? "Visto" : "Feito"} em ${new Date(r.doneAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}`
                            : r.kind === "payment"
                              ? `Recebido em ${new Date(r.dueAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}`
                              : whenLabel(r)}
                        </p>
                      </div>
                      {r.kind !== "payment" && (
                        <span className="rounded-full bg-surface-soft px-2.5 py-1 text-[13px] text-ink-muted">{audienceLabel(r)}</span>
                      )}
                      {r.repeat !== "none" && <span className="text-[13px] text-ink-faint">{REPEAT_LABELS[r.repeat]}</span>}
                      {canDelete && (
                        <button
                          onClick={() => remove(r._id)}
                          aria-label="Excluir lembrete"
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-faint hover:bg-danger-soft hover:text-danger"
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </section>

      <aside className="space-y-4 lg:sticky lg:top-4">
        {perm === "default" && (
          <button
            onClick={async () => setPerm(await Notification.requestPermission())}
            className="flex w-full items-center gap-2 rounded-2xl bg-blue-soft px-4 py-3 text-left text-[15px] font-medium text-blue-strong"
          >
            <BellRing size={18} /> Ativar notificações neste aparelho
          </button>
        )}
        {perm === "denied" && (
          <p className="rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning">
            As notificações estão bloqueadas neste navegador. Libere nas configurações do site pra receber os avisos.
          </p>
        )}

        <form onSubmit={submit} className="space-y-4 rounded-2xl bg-surface p-5 shadow-sm shadow-ink/[0.02]">
          <h2 className="text-lg font-semibold text-ink">Novo lembrete</h2>
          <label className="block text-sm font-medium text-ink-muted">
            O que fazer
            <input ref={titleRef} name="title" required minLength={2} maxLength={200} placeholder="Ex: Pagar conta de luz da clínica" className="input mt-1" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm font-medium text-ink-muted">
              Dia
              <input name="date" type="date" required defaultValue={localDateISO()} className="input mt-1" />
            </label>
            <label className="block text-sm font-medium text-ink-muted">
              Hora
              <input name="time" type="time" required defaultValue="09:00" className="input mt-1" />
            </label>
          </div>
          <div>
            <p className="mb-1.5 text-sm font-medium text-ink-muted">Avisar</p>
            <div className="flex flex-wrap gap-2">
              {NOTIFY_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => setNotifyBefore(o.value)}
                  aria-pressed={notifyBefore === o.value}
                  className={`h-10 rounded-full border px-3.5 text-sm font-medium ${
                    notifyBefore === o.value ? "border-blue bg-blue-soft text-blue-strong" : "border-line text-ink-muted hover:bg-surface-soft"
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm font-medium text-ink-muted">
              Para quem
              <select value={audience} onChange={(e) => setAudience(e.target.value)} className="input mt-1">
                <option value="me">Só pra mim</option>
                <option value="all">Toda a equipe</option>
                <option value="user">Uma pessoa…</option>
              </select>
            </label>
            <label className="block text-sm font-medium text-ink-muted">
              Repetir
              <select name="repeat" defaultValue="none" className="input mt-1">
                {Object.entries(REPEAT_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {audience === "user" && (
            <label className="block text-sm font-medium text-ink-muted">
              Pessoa da equipe
              <select name="assignee" required className="input mt-1">
                <option value="">Selecione…</option>
                {team.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {error && <p className="text-sm text-danger">{error}</p>}
          <button type="submit" disabled={saving} className="btn-primary !h-12 w-full">
            {saving ? "Salvando..." : "Salvar lembrete"}
          </button>
          <p className="text-[13px] text-ink-faint">
            O aviso aparece no sininho e como notificação deste aparelho enquanto o sistema estiver aberto (pode estar minimizado).
          </p>
        </form>
      </aside>
    </div>
  );
}

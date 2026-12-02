// LEMBRETES no painel: um "provider" que, a cada minuto, busca o que já
// chegou na hora do aviso (/api/reminders?view=bell), acende o sininho e
// dispara a NOTIFICAÇÃO DO NAVEGADOR (aquele aviso no canto da tela /
// central de notificações do celular) — funciona enquanto o sistema
// estiver aberto em alguma aba, mesmo minimizado.
// Um provider só (em src/app/(dashboard)/layout.tsx) pra não buscar nem
// avisar em dobro quando o sininho aparece em dois lugares (menu lateral
// no computador e topo no celular).
"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Bell, BellRing, Check, Clock3, X } from "lucide-react";

export type DueReminder = {
  _id: string;
  title: string;
  kind?: "task" | "payment"; // "payment" = aviso automático de pagamento recebido (Asaas)
  dueAt: string;
  notifyAt: string;
  audience: string;
  repeat: string;
};

type Ctx = {
  items: DueReminder[];
  refresh: () => void;
  markDone: (id: string) => Promise<void>;
  snooze: (id: string, minutes: number) => Promise<void>;
};

const RemindersContext = createContext<Ctx>({ items: [], refresh: () => {}, markDone: async () => {}, snooze: async () => {} });

// Guarda quais avisos já viraram notificação (id + hora do aviso), pra
// não repetir a cada minuto nem em cada aba aberta.
const FIRED_KEY = "clinbox:reminders-notified";
function firedSet(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(FIRED_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}
function saveFired(set: Set<string>) {
  try {
    localStorage.setItem(FIRED_KEY, JSON.stringify([...set].slice(-200)));
  } catch {
    /* navegador sem armazenamento: só deixa de lembrar o que já avisou */
  }
}

export function RemindersProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<DueReminder[]>([]);
  // Pagamentos que acabaram de chegar — mostrados num aviso verde no
  // canto da tela (funciona mesmo sem permissão de notificação).
  const [toasts, setToasts] = useState<DueReminder[]>([]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const router = useRouter();

  const refresh = useCallback(async () => {
    const res = await fetch("/api/reminders?view=bell").catch(() => null);
    if (!res?.ok) return;
    const data = await res.json();
    const list: DueReminder[] = data.reminders ?? [];
    setItems(list);

    // Avisos novos: notificação do navegador (se a pessoa permitiu) e,
    // pra pagamento recebido, também o aviso verde dentro do sistema.
    const fired = firedSet();
    const canNotify = typeof Notification !== "undefined" && Notification.permission === "granted";
    const fresh: DueReminder[] = [];
    for (const r of list) {
      const key = `${r._id}:${r.notifyAt}`;
      if (fired.has(key)) continue;
      // Lembrete comum só conta como "avisado" se deu pra notificar —
      // senão avisa quando a pessoa ligar as notificações.
      if (r.kind !== "payment" && !canNotify) continue;
      fired.add(key);
      if (r.kind === "payment") fresh.push(r);
      if (!canNotify) continue;
      const payment = r.kind === "payment";
      const when = new Date(r.dueAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
      try {
        const n = new Notification(payment ? "💰 Pagamento recebido" : r.title, {
          body: payment ? r.title : `Lembrete · ${when}`,
          icon: "/icons/192",
          tag: key,
        });
        n.onclick = () => {
          window.focus();
          router.push(payment ? "/financeiro?tab=lancamentos" : "/lembretes");
        };
      } catch {
        /* alguns celulares só notificam via service worker — o sininho continua avisando */
      }
    }
    saveFired(fired);
    if (fresh.length) setToasts((prev) => [...prev, ...fresh]);
  }, [router]);

  useEffect(() => {
    // A busca é assíncrona (o estado só muda quando a resposta chega).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh();
    timer.current = setInterval(refresh, 60_000);
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      if (timer.current) clearInterval(timer.current);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  const markDone = useCallback(
    async (id: string) => {
      setItems((prev) => prev.filter((r) => r._id !== id));
      await fetch(`/api/reminders/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "done" }),
      });
      refresh();
    },
    [refresh]
  );

  const snooze = useCallback(
    async (id: string, minutes: number) => {
      setItems((prev) => prev.filter((r) => r._id !== id));
      await fetch(`/api/reminders/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "snooze", minutes }),
      });
      refresh();
    },
    [refresh]
  );

  return (
    <RemindersContext.Provider value={{ items, refresh, markDone, snooze }}>
      {children}
      {toasts.length > 0 && (
        <div className="fixed bottom-24 right-4 z-[60] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2 lg:bottom-6" role="status" aria-live="polite">
          {toasts.map((t) => (
            <div key={t._id} className="flex items-start gap-3 rounded-2xl border border-success/30 bg-surface p-4 shadow-2xl">
              <span className="text-2xl leading-none">💰</span>
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold text-success">Pagamento recebido</p>
                <p className="mt-0.5 text-[15px] text-ink">{t.title}</p>
                <Link
                  href="/financeiro?tab=lancamentos"
                  onClick={() => setToasts((prev) => prev.filter((x) => x._id !== t._id))}
                  className="mt-1.5 inline-block text-sm text-blue hover:underline"
                >
                  Ver no Financeiro →
                </Link>
              </div>
              <button
                onClick={() => setToasts((prev) => prev.filter((x) => x._id !== t._id))}
                aria-label="Fechar aviso"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-faint hover:bg-surface-soft"
              >
                <X size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
    </RemindersContext.Provider>
  );
}

export function useReminders() {
  return useContext(RemindersContext);
}

const fmt = (iso: string) => {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay
    ? `Hoje às ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`
    : d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
};

// Painel que abre ao clicar no sininho: o que já está na hora, com
// "Feito" e "Adiar 1h" — e o botão pra ligar as notificações do navegador.
export function ReminderPanel({ onClose, className = "" }: { onClose: () => void; className?: string }) {
  const { items, markDone, snooze } = useReminders();
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">(
    typeof Notification === "undefined" ? "unsupported" : Notification.permission
  );

  return (
    <div className={`z-50 rounded-2xl border border-line bg-surface p-4 shadow-2xl ${className}`}>
      <div className="mb-3 flex items-center justify-between">
        <p className="font-semibold text-ink">Avisos</p>
        <Link href="/lembretes" onClick={onClose} className="text-sm text-blue hover:underline">
          Ver todos →
        </Link>
      </div>

      {perm === "default" && (
        <button
          onClick={async () => setPerm(await Notification.requestPermission())}
          className="mb-3 w-full rounded-xl bg-blue-soft px-3 py-2.5 text-left text-sm text-blue-strong"
        >
          <BellRing size={15} className="mr-1.5 inline" /> Ativar notificações neste aparelho
        </button>
      )}
      {perm === "denied" && (
        <p className="mb-3 rounded-xl bg-warning-soft px-3 py-2 text-[13px] text-warning">
          Notificações bloqueadas no navegador — libere nas configurações do site pra receber os avisos.
        </p>
      )}

      <Link href="/lembretes?novo=1" onClick={onClose} className="btn-primary mb-3 !h-10 w-full">
        + Novo lembrete
      </Link>

      {items.length === 0 ? (
        <p className="py-6 text-center text-sm text-ink-muted">Nada pendente agora. 👍</p>
      ) : (
        <ul className="max-h-[60vh] space-y-2 overflow-y-auto">
          {items.map((r) => {
            if (r.kind === "payment") {
              return (
                <li key={r._id} className="rounded-xl bg-success-soft p-3">
                  <p className="text-[13px] font-semibold text-success">💰 Pagamento recebido · {fmt(r.dueAt)}</p>
                  <p className="mt-0.5 text-[15px] font-medium text-ink">{r.title}</p>
                  <div className="mt-2.5 flex gap-2">
                    <button onClick={() => markDone(r._id)} className="btn-primary !h-9 !px-3 !text-[13px]">
                      <Check size={14} /> Ok, visto
                    </button>
                    <Link href="/financeiro?tab=lancamentos" onClick={onClose} className="btn-secondary !h-9 !px-3 !text-[13px]">
                      Ver no Financeiro
                    </Link>
                  </div>
                </li>
              );
            }
            const late = new Date(r.dueAt) < new Date();
            return (
              <li key={r._id} className={`rounded-xl bg-surface-soft p-3 ${late ? "ring-1 ring-danger/30" : ""}`}>
                <p className="text-[15px] font-medium text-ink">{r.title}</p>
                <p className={`mt-0.5 text-[13px] ${late ? "text-danger" : "text-ink-muted"}`}>
                  {late ? "Atrasado · " : ""}
                  {fmt(r.dueAt)}
                </p>
                <div className="mt-2.5 flex gap-2">
                  <button onClick={() => markDone(r._id)} className="btn-primary !h-9 !px-3 !text-[13px]">
                    <Check size={14} /> Feito
                  </button>
                  <button onClick={() => snooze(r._id, 60)} className="btn-secondary !h-9 !px-3 !text-[13px]">
                    <Clock3 size={14} /> Adiar 1h
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// Sininho com contador — usado no topo (celular). No computador o
// contador aparece no item "Lembretes" do menu lateral.
export function ReminderBell({ className = "" }: { className?: string }) {
  const { items } = useReminders();
  const [open, setOpen] = useState(false);
  return (
    <div className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Lembretes${items.length ? `: ${items.length} pendente(s)` : ""}`}
        aria-expanded={open}
        className={`relative flex h-10 w-10 items-center justify-center rounded-xl transition-colors ${
          items.length ? "bg-warning-soft text-warning" : "text-ink-muted hover:bg-surface-soft"
        }`}
      >
        <Bell size={19} />
        {items.length > 0 && (
          <span className="absolute -right-1 -top-1 min-w-[20px] rounded-full bg-warning px-1.5 text-center text-[12px] font-bold leading-5 text-white">
            {items.length}
          </span>
        )}
      </button>
      {open && (
        <>
          <button aria-label="Fechar lembretes" className="fixed inset-0 z-40 cursor-default" onClick={() => setOpen(false)} />
          <ReminderPanel
            onClose={() => setOpen(false)}
            className="fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96"
          />
        </>
      )}
    </div>
  );
}

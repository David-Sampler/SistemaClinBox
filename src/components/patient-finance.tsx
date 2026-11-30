// FINANCEIRO do paciente: orçamentos (propostas de tratamento) e
// pagamentos/parcelas ligados a esse paciente específico.
"use client";

import { FormEvent, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { CreditCard, FileSpreadsheet, FileText, Pencil, Plus, Printer, StickyNote, Trash2, X } from "lucide-react";
import { Modal } from "@/components/modal";
import { BoletoActions } from "@/components/boleto-actions";
import { boletoWhatsAppMessage, todayISO, toISODateBR } from "@/lib/boleto";
import { WhatsAppLink } from "@/components/whatsapp-link";

type BudgetItem = { description: string; tooth?: string; value: number };
type Budget = {
  _id: string;
  dentist: string;
  items: BudgetItem[];
  total: number;
  status: "pendente" | "aprovado" | "rejeitado";
  notes?: string;
  createdAt: string;
};
type Payment = {
  _id: string;
  amount: number;
  method: string;
  dueDate: string;
  paidDate?: string;
  status: "pendente" | "pago" | "atrasado" | "cancelado";
  budget?: { _id: string; items: BudgetItem[]; status: string } | string;
  notes?: string;
  installment?: { number: number; total: number };
  boleto?: { asaasId: string; url: string; barcode?: string; paidAt?: string; netValue?: number };
  asaasInstallment?: string; // parcelas do mesmo carnê têm o mesmo ID
};

const isOpen = (p: Payment) => p.status === "pendente" || p.status === "atrasado";
// Atrasado = em aberto e o vencimento já passou (o próprio dia ainda vale).
const isLate = (p: Payment) => isOpen(p) && toISODateBR(p.dueDate) < todayISO();

// Divide o total em N parcelas do mesmo jeito que o Asaas: valor cheio
// em centavos e o que sobrar vai pra ÚLTIMA parcela.
function splitInstallments(total: number, count: number) {
  const cents = Math.round(total * 100);
  const base = Math.floor(cents / count);
  return Array.from({ length: count }, (_, i) => (i === count - 1 ? cents - base * (count - 1) : base) / 100);
}

// Soma N meses a uma data "AAAA-MM-DD" sem pular mês (31/01 + 1 mês =
// 28/02, não 03/03) — só pra prévia; as datas reais vêm do Asaas.
function addMonths(iso: string, n: number) {
  const [y, m, d] = iso.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + n, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

const fmtDate = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString("pt-BR");

// Resumo dos itens de um orçamento numa linha só, pra usar como
// "descrição do serviço" em pagamentos vinculados a ele — sem isso, um
// pagamento vinculado a orçamento aparecia sem dizer a que serviço
// se refere (só cobrança avulsa tinha "notes" preenchido).
function itemsSummary(items: BudgetItem[]) {
  return items.map((i) => (i.tooth ? `${i.description} (dente ${i.tooth})` : i.description)).join(", ");
}

const currency = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Editor de itens do orçamento — compartilhado entre o formulário de
// "novo orçamento" e o modal de edição, pra não duplicar essa lista de
// campos (descrição + dente + valor) em dois lugares diferentes.
function BudgetItemsEditor({ items, onChange }: { items: BudgetItem[]; onChange: (items: BudgetItem[]) => void }) {
  return (
    <div className="space-y-2">
      <div className="hidden sm:grid grid-cols-[1fr_88px_128px_28px] gap-2 px-0.5">
        <label className="text-xs font-medium text-ink-muted">Procedimento</label>
        <label className="text-xs font-medium text-ink-muted">Dente</label>
        <label className="text-xs font-medium text-ink-muted">Valor</label>
        <span />
      </div>
      {items.map((item, idx) => (
        <div key={idx} className="grid grid-cols-[1fr_88px_1fr_28px] sm:grid-cols-[1fr_88px_128px_28px] gap-2">
          <input
            placeholder="Ex: Canal"
            value={item.description}
            onChange={(e) => {
              const next = [...items];
              next[idx] = { ...next[idx], description: e.target.value };
              onChange(next);
            }}
            className="input"
          />
          <input
            placeholder="26"
            value={item.tooth ?? ""}
            onChange={(e) => {
              const next = [...items];
              next[idx] = { ...next[idx], tooth: e.target.value };
              onChange(next);
            }}
            className="input"
          />
          <input
            type="number"
            min={0}
            step="0.01"
            placeholder="Valor"
            value={item.value || ""}
            onChange={(e) => {
              const next = [...items];
              next[idx] = { ...next[idx], value: Number(e.target.value) };
              onChange(next);
            }}
            className="input tabular"
          />
          <button
            type="button"
            onClick={() => onChange(items.filter((_, i) => i !== idx))}
            disabled={items.length === 1}
            className="w-7 h-9 flex items-center justify-center rounded-md text-ink-faint hover:bg-danger-soft hover:text-danger disabled:opacity-30 transition-colors"
            aria-label="Remover item"
          >
            <Trash2 size={15} />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...items, { description: "", value: 0 }])}
        className="flex items-center gap-1 text-sm text-blue hover:underline"
      >
        <Plus size={14} /> Adicionar item
      </button>
    </div>
  );
}

const methodLabels: Record<string, string> = {
  dinheiro: "Dinheiro",
  cartao_credito: "Cartão de crédito",
  cartao_debito: "Cartão de débito",
  pix: "Pix",
  boleto: "Boleto",
  convenio: "Convênio",
};

export function PatientFinance({
  patientId,
  dentists,
  patientName,
  patientPhone,
}: {
  patientId: string;
  dentists: { id: string; name: string }[];
  patientName: string;
  patientPhone?: string;
}) {
  // Excluir orçamento/pagamento apaga de vez (sem volta) — só admin, ver
  // a mesma trava em src/app/api/budgets/[id]/route.ts e
  // src/app/api/payments/[id]/route.ts.
  const isAdmin = useSession().data?.user?.role === "admin";
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<BudgetItem[]>([{ description: "", value: 0 }]);
  const [showBudgetForm, setShowBudgetForm] = useState(false);
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [editingBudget, setEditingBudget] = useState<Budget | null>(null);
  const [editingPayment, setEditingPayment] = useState<Payment | null>(null);
  const [financeError, setFinanceError] = useState<string | null>(null);
  const [showBoletoForm, setShowBoletoForm] = useState(false);

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);

  async function loadAll() {
    setLoading(true);
    const [bRes, pRes] = await Promise.all([
      fetch(`/api/patients/${patientId}/budgets`),
      fetch(`/api/patients/${patientId}/payments`),
    ]);
    const bData = await bRes.json();
    const pData = await pRes.json();
    setBudgets(bData.budgets ?? []);
    setPayments(pData.payments ?? []);
    setLoading(false);
  }

  async function handleBudgetSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const payload = {
      dentist: form.get("dentist"),
      items: items.filter((i) => i.description && i.value > 0),
      notes: form.get("notes") || undefined,
    };

    const res = await fetch(`/api/patients/${patientId}/budgets`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (res.ok) {
      setItems([{ description: "", value: 0 }]);
      setShowBudgetForm(false);
      loadAll();
    }
  }

  async function handleBudgetStatus(id: string, status: Budget["status"]) {
    await fetch(`/api/budgets/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    loadAll();
  }

  async function handlePaymentSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const payload = {
      amount: Number(form.get("amount")),
      method: form.get("method"),
      dueDate: form.get("dueDate"),
      budget: form.get("budget") || undefined,
      notes: form.get("notes") || undefined,
    };

    const res = await fetch(`/api/patients/${patientId}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (res.ok) {
      (e.target as HTMLFormElement).reset();
      setShowPaymentForm(false);
      loadAll();
    }
  }

  async function markAsPaid(p: Payment) {
    // Parcela com boleto paga NA CLÍNICA: o boleto é baixado no Asaas
    // (senão o paciente ainda conseguiria pagar de novo pelo banco).
    if (p.boleto && !confirm("Marcar como pago aqui na clínica? O boleto desta parcela será baixado no Asaas e não poderá mais ser pago pelo banco.")) {
      return;
    }
    setFinanceError(null);
    const res = await fetch(`/api/payments/${p._id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "pago", paidDate: new Date().toISOString() }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setFinanceError(typeof data.error === "string" ? data.error : "Não foi possível marcar como pago.");
    }
    loadAll();
  }

  async function handleCancelCarne(installmentId: string) {
    if (
      !confirm(
        "Cancelar todas as parcelas EM ABERTO deste carnê? Os boletos delas são cancelados no Asaas. As parcelas já pagas continuam como estão."
      )
    ) {
      return;
    }
    setFinanceError(null);
    const res = await fetch(`/api/boleto-installments/${installmentId}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setFinanceError(typeof data.error === "string" ? data.error : "Não foi possível cancelar o carnê.");
    } else if (data.failed?.length) {
      setFinanceError(`Não deu pra cancelar a(s) parcela(s) ${data.failed.join(", ")} — confira se já foram pagas.`);
    }
    loadAll();
  }

  async function handleDeletePayment(id: string) {
    const p = payments.find((x) => x._id === id);
    const msg =
      p?.boleto && p && isOpen(p)
        ? "Excluir esta parcela? O boleto dela é cancelado no Asaas. Essa ação não pode ser desfeita."
        : "Excluir este pagamento? Essa ação não pode ser desfeita.";
    if (!confirm(msg)) return;
    setFinanceError(null);
    const res = await fetch(`/api/payments/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setFinanceError(typeof data.error === "string" ? data.error : "Não foi possível excluir o pagamento.");
      return;
    }
    loadAll();
  }

  async function handleDeleteBudget(id: string) {
    if (!confirm("Excluir este orçamento? Essa ação não pode ser desfeita.")) return;
    setFinanceError(null);
    const res = await fetch(`/api/budgets/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setFinanceError(typeof data.error === "string" ? data.error : "Não foi possível excluir o orçamento.");
      return;
    }
    loadAll();
  }

  if (loading) return <p className="text-sm text-ink-muted py-4">Carregando...</p>;

  return (
    <div className="space-y-8">
      {financeError && (
        <p className="text-sm text-danger bg-danger-soft border border-danger/20 rounded-lg px-3 py-2">
          {financeError}
        </p>
      )}
      {/* ORÇAMENTOS */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h3 className="flex items-center gap-2 font-semibold text-ink">
            <FileSpreadsheet size={17} className="text-ink-faint" />
            Orçamentos
          </h3>
          <button
            onClick={() => setShowBudgetForm((v) => !v)}
            className="flex items-center gap-1 text-sm text-blue hover:underline"
          >
            {showBudgetForm ? <X size={14} /> : <Plus size={14} />}
            {showBudgetForm ? "Cancelar" : "Novo orçamento"}
          </button>
        </div>

        {showBudgetForm && (
          <form onSubmit={handleBudgetSubmit} className="bg-surface-soft rounded-xl p-5 sm:p-6 space-y-5">
            <div className="max-w-sm">
              <label className="block text-xs font-medium text-ink-muted mb-1">Dentista responsável</label>
              <select name="dentist" required className="input">
                <option value="">Selecione...</option>
                {dentists.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <BudgetItemsEditor items={items} onChange={setItems} />

            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1">Observações (opcional)</label>
              <input name="notes" className="input" placeholder="Ex: tratamento em duas sessões, orçamento válido por 30 dias" />
            </div>

            <div className="flex items-center justify-between border-t border-line pt-4">
              <p className="text-ink-muted">
                Total{" "}
                <span className="font-display text-xl font-semibold text-ink tabular ml-1.5">
                  {currency(items.reduce((s, i) => s + (i.value || 0), 0))}
                </span>
              </p>
              <button type="submit" className="btn-primary">
                Salvar orçamento
              </button>
            </div>
          </form>
        )}

        {budgets.length === 0 ? (
          <p className="text-sm text-ink-muted">Nenhum orçamento cadastrado.</p>
        ) : (
          <ul className="space-y-4">
            {budgets.map((b) => {
              const s = {
                pendente: { bar: "bg-ink-faint", ring: "ring-line" },
                aprovado: { bar: "bg-success", ring: "ring-success/30" },
                rejeitado: { bar: "bg-danger", ring: "ring-danger/30" },
              }[b.status];
              const created = new Date(b.createdAt).toLocaleDateString("pt-BR", {
                day: "2-digit",
                month: "short",
                year: "numeric",
              });
              const dentistName = dentists.find((d) => d.id === b.dentist)?.name;
              return (
                <li
                  key={b._id}
                  className={`card-hover group relative overflow-hidden rounded-2xl bg-surface ring-1 ${s.ring}`}
                >
                  {/* barra de status na lateral */}
                  <span className={`absolute inset-y-0 left-0 w-1 ${s.bar}`} aria-hidden />

                  {/* cabeçalho */}
                  <div className="flex items-start justify-between gap-3 border-b border-line-soft bg-surface-soft px-5 pt-4 pb-4">
                    <div className="min-w-0">
                      <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
                        Valor total
                      </p>
                      <p className="font-display text-[1.7rem] font-semibold tracking-tight text-ink tabular leading-none mt-1">
                        {currency(b.total)}
                      </p>
                      <p className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-ink-faint">
                        {dentistName && (
                          <>
                            <span className="text-ink-muted">{dentistName}</span>
                            <span aria-hidden>·</span>
                          </>
                        )}
                        <span>{created}</span>
                        <span aria-hidden>·</span>
                        <span>
                          {b.items.length} {b.items.length === 1 ? "procedimento" : "procedimentos"}
                        </span>
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <BudgetStatusSelect status={b.status} onChange={(st) => handleBudgetStatus(b._id, st)} />
                      <a
                        href={`/orcamentos/${b._id}/imprimir`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-8 h-8 flex items-center justify-center rounded-lg text-ink-faint hover:bg-surface-soft hover:text-blue transition-colors"
                        aria-label="Imprimir ou baixar PDF do orçamento"
                        title="Imprimir / baixar PDF"
                      >
                        <Printer size={15} />
                      </a>
                      <button
                        onClick={() => setEditingBudget(b)}
                        className="w-8 h-8 flex items-center justify-center rounded-lg text-ink-faint hover:bg-surface-soft hover:text-blue transition-colors"
                        aria-label="Editar orçamento"
                      >
                        <Pencil size={15} />
                      </button>
                      {isAdmin && (
                        <button
                          onClick={() => handleDeleteBudget(b._id)}
                          className="w-8 h-8 flex items-center justify-center rounded-lg text-ink-faint hover:bg-danger-soft hover:text-danger transition-colors"
                          aria-label="Excluir orçamento (somente admin)"
                          title="Excluir — somente admin"
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* itens */}
                  <ul className="px-2.5 py-2">
                    {b.items.map((i, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-3 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-surface-soft"
                      >
                        <span className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-soft text-[12px] font-bold text-ink-faint tabular ring-1 ring-line-soft">
                          {idx + 1}
                        </span>
                        <span className="min-w-0 flex-1 text-ink-muted">
                          {i.description}
                          {i.tooth && (
                            <span className="ml-1.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-blue-soft px-1 text-[12px] font-bold text-blue-strong align-middle">
                              {i.tooth}
                            </span>
                          )}
                        </span>
                        <span className="shrink-0 pt-px text-ink tabular font-semibold">{currency(i.value)}</span>
                      </li>
                    ))}
                  </ul>

                  {b.notes && (
                    <div className="mx-5 mb-5 mt-1 rounded-xl bg-surface-soft px-4 py-3">
                      <p className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-faint">
                        <StickyNote size={13} className="shrink-0" />
                        Observações
                      </p>
                      <p className="text-sm text-ink-muted leading-relaxed">{b.notes}</p>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* PAGAMENTOS */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h3 className="flex items-center gap-2 font-semibold text-ink">
            <CreditCard size={17} className="text-ink-faint" />
            Pagamentos
          </h3>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <button
              onClick={() => setShowBoletoForm(true)}
              className="flex items-center gap-1 text-sm text-blue hover:underline"
            >
              <FileText size={14} /> Gerar boletos
            </button>
            <button
              onClick={() => setShowPaymentForm((v) => !v)}
              className="flex items-center gap-1 text-sm text-blue hover:underline"
            >
              {showPaymentForm ? <X size={14} /> : <Plus size={14} />}
              {showPaymentForm ? "Cancelar" : "Novo pagamento"}
            </button>
          </div>
        </div>

        <CarneSummaries
          payments={payments}
          isAdmin={isAdmin}
          onCancel={handleCancelCarne}
          patientName={patientName}
          patientPhone={patientPhone}
        />

        {showPaymentForm && (
          <form onSubmit={handlePaymentSubmit} className="bg-surface-soft rounded-xl p-5 sm:p-6 space-y-4">
            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1">Orçamento vinculado</label>
              <select name="budget" className="input" defaultValue="">
                <option value="">Nenhum — cobrança avulsa (fora do orçamento)</option>
                {budgets.map((b) => (
                  <option key={b._id} value={b._id}>
                    {currency(b.total)} · {b.status === "aprovado" ? "aprovado" : b.status}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1">
                Descrição do serviço {" "}
                <span className="text-ink-faint font-normal">(obrigatório se for cobrança avulsa)</span>
              </label>
              <input
                name="notes"
                className="input"
                placeholder="Ex: Restauração de urgência realizada na consulta"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1">Valor</label>
                <input name="amount" type="number" min={0} step="0.01" required className="input" />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1">Forma de pagamento</label>
                <select name="method" required className="input">
                  {Object.entries(methodLabels).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1">Vencimento</label>
                <input name="dueDate" type="date" required className="input" />
              </div>
            </div>
            <button
              type="submit"
              className="btn-primary"
            >
              Salvar pagamento
            </button>
          </form>
        )}

        {payments.length === 0 ? (
          <p className="text-sm text-ink-muted">Nenhum pagamento cadastrado.</p>
        ) : (
          <ul className="divide-y divide-line-soft rounded-xl overflow-hidden bg-surface">
            {payments.map((p) => {
              const budgetRef = typeof p.budget === "object" ? p.budget : undefined;
              const serviceLabel = budgetRef ? itemsSummary(budgetRef.items) : p.notes;
              return (
              <li key={p._id} className="flex items-center justify-between px-5 py-4 text-sm gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="font-medium text-ink">{currency(p.amount)}</p>
                    {p.installment && p.installment.total > 1 && (
                      <span className="text-[12px] font-medium px-1.5 py-0.5 rounded bg-blue-soft text-blue-strong tabular">
                        Parcela {p.installment.number}/{p.installment.total}
                      </span>
                    )}
                    {!budgetRef && (
                      <span className="text-[12px] font-medium px-1.5 py-0.5 rounded bg-brass-soft text-brass">
                        Avulso
                      </span>
                    )}
                  </div>
                  {serviceLabel && <p className="text-ink-muted">{serviceLabel}</p>}
                  <p className="text-ink-faint text-xs">
                    {methodLabels[p.method] ?? p.method} · vence {fmtDate(p.dueDate)}
                    {p.status === "pago" && p.boleto?.paidAt && <> · pago em {fmtDate(p.boleto.paidAt)}</>}
                  </p>
                  {p.boleto && isOpen(p) && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <BoletoActions url={p.boleto.url} barcode={p.boleto.barcode} compact />
                      <WhatsAppLink
                        phone={patientPhone}
                        label="Enviar no WhatsApp"
                        className="!px-2 !py-1 !text-[12px] !rounded-md"
                        message={boletoWhatsAppMessage(patientName, [
                          {
                            number: p.installment?.number,
                            total: p.installment?.total,
                            amount: p.amount,
                            dueDate: p.dueDate,
                            url: p.boleto.url,
                            barcode: p.boleto.barcode,
                          },
                        ])}
                      />
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {p.status === "pago" ? (
                    <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-success-soft text-success">
                      Pago
                    </span>
                  ) : p.status === "cancelado" ? (
                    <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-neutral-soft text-ink-faint">
                      Cancelado
                    </span>
                  ) : (
                    <>
                      {isLate(p) && (
                        <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-danger-soft text-danger">
                          Atrasado
                        </span>
                      )}
                      <button
                        onClick={() => markAsPaid(p)}
                        className="text-xs font-medium px-2 py-1 rounded-full bg-warning-soft text-warning hover:opacity-80"
                      >
                        Marcar como pago
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => setEditingPayment(p)}
                    className="w-7 h-7 flex items-center justify-center rounded-md text-ink-faint hover:bg-surface-soft hover:text-blue transition-colors"
                    aria-label="Editar pagamento"
                  >
                    <Pencil size={14} />
                  </button>
                  {isAdmin && (
                    <button
                      onClick={() => handleDeletePayment(p._id)}
                      className="w-7 h-7 flex items-center justify-center rounded-md text-ink-faint hover:bg-danger-soft hover:text-danger transition-colors"
                      aria-label="Excluir pagamento (somente admin)"
                      title="Excluir — somente admin"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </li>
              );
            })}
          </ul>
        )}
      </section>

      {editingBudget && (
        <EditBudgetModal
          budget={editingBudget}
          dentists={dentists}
          onClose={() => setEditingBudget(null)}
          onSaved={() => {
            setEditingBudget(null);
            loadAll();
          }}
        />
      )}

      {showBoletoForm && (
        <GenerateBoletosModal
          patientId={patientId}
          budgets={budgets}
          onClose={() => setShowBoletoForm(false)}
          onDone={() => {
            setShowBoletoForm(false);
            loadAll();
          }}
        />
      )}

      {editingPayment && (
        <EditPaymentModal
          payment={editingPayment}
          onClose={() => setEditingPayment(null)}
          onSaved={() => {
            setEditingPayment(null);
            loadAll();
          }}
        />
      )}
    </div>
  );
}

function BudgetStatusSelect({
  status,
  onChange,
}: {
  status: Budget["status"];
  onChange: (s: Budget["status"]) => void;
}) {
  const cfg: Record<Budget["status"], { wrap: string; dot: string }> = {
    pendente: { wrap: "bg-neutral-soft text-ink-muted ring-line", dot: "bg-ink-faint" },
    aprovado: { wrap: "bg-success-soft text-success ring-success/30", dot: "bg-success" },
    rejeitado: { wrap: "bg-danger-soft text-danger ring-danger/30", dot: "bg-danger" },
  };
  const chevron =
    "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23808a99' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E\")";
  return (
    <span className={`relative inline-flex items-center rounded-full ring-1 ${cfg[status].wrap}`}>
      <span
        className={`pointer-events-none absolute left-2.5 h-1.5 w-1.5 rounded-full ${cfg[status].dot}`}
        aria-hidden
      />
      <select
        value={status}
        onChange={(e) => onChange(e.target.value as Budget["status"])}
        className="appearance-none bg-transparent bg-no-repeat text-xs font-semibold rounded-full pl-6 pr-6 py-1 border-0 cursor-pointer focus:outline-none"
        style={{ backgroundImage: chevron, backgroundPosition: "right 0.5rem center" }}
      >
        <option value="pendente">Pendente</option>
        <option value="aprovado">Aprovado</option>
        <option value="rejeitado">Rejeitado</option>
      </select>
    </span>
  );
}

// Edição de um orçamento já lançado — mesmo editor de itens do formulário
// de "novo orçamento", só que com estado próprio (não pode reaproveitar o
// "items" da tela principal, que é só pro formulário de criação) e já
// preenchido com os dados atuais.
function EditBudgetModal({
  budget,
  dentists,
  onClose,
  onSaved,
}: {
  budget: Budget;
  dentists: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [items, setItems] = useState<BudgetItem[]>(budget.items);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSaving(true);

    const form = new FormData(e.currentTarget);
    const payload = {
      dentist: form.get("dentist"),
      items: items.filter((i) => i.description && i.value > 0),
      notes: form.get("notes") || undefined,
    };

    const res = await fetch(`/api/budgets/${budget._id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    setSaving(false);

    if (!res.ok) {
      setError("Não foi possível salvar as alterações.");
      return;
    }

    onSaved();
  }

  return (
    <Modal title="Editar orçamento" onClose={onClose} wide>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="max-w-sm">
          <label className="block text-xs font-medium text-ink-muted mb-1">Dentista responsável</label>
          <select name="dentist" required defaultValue={budget.dentist} className="input">
            {dentists.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>

        <BudgetItemsEditor items={items} onChange={setItems} />

        <div>
          <label className="block text-xs font-medium text-ink-muted mb-1">Observações</label>
          <input name="notes" defaultValue={budget.notes} className="input" />
        </div>

        <div className="flex items-center justify-between border-t border-line pt-4">
          <p className="text-ink-muted">
            Total{" "}
            <span className="font-display text-xl font-semibold text-ink tabular ml-1.5">
              {currency(items.reduce((s, i) => s + (i.value || 0), 0))}
            </span>
          </p>
          <button type="submit" disabled={saving} className="btn-primary">
            {saving ? "Salvando..." : "Salvar alterações"}
          </button>
        </div>

        {error && <p className="text-sm text-danger">{error}</p>}
      </form>
    </Modal>
  );
}

// Edição de um pagamento já lançado — corrige valor/forma/vencimento/
// descrição de um lançamento errado, sem mexer no status (isso continua
// sendo feito pelo botão "Marcar como pago" na lista).
function EditPaymentModal({
  payment,
  onClose,
  onSaved,
}: {
  payment: Payment;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSaving(true);

    const form = new FormData(e.currentTarget);
    const payload = {
      amount: Number(form.get("amount")),
      method: form.get("method"),
      dueDate: form.get("dueDate"),
      notes: form.get("notes") || undefined,
    };

    const res = await fetch(`/api/payments/${payment._id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    setSaving(false);

    if (!res.ok) {
      setError("Não foi possível salvar as alterações.");
      return;
    }

    onSaved();
  }

  return (
    <Modal title="Editar pagamento" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <label className="block text-xs font-medium text-ink-muted mb-1">
            Descrição do serviço{" "}
            <span className="text-ink-faint font-normal">(só aparece se não for vinculado a um orçamento)</span>
          </label>
          <input name="notes" defaultValue={payment.notes} className="input" />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-ink-muted mb-1">Valor</label>
            <input
              name="amount"
              type="number"
              min={0}
              step="0.01"
              required
              defaultValue={payment.amount}
              className="input"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-muted mb-1">Forma de pagamento</label>
            <select name="method" required defaultValue={payment.method} className="input">
              {Object.entries(methodLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-muted mb-1">Vencimento</label>
            <input
              name="dueDate"
              type="date"
              required
              defaultValue={payment.dueDate?.slice(0, 10)}
              className="input"
            />
          </div>
        </div>

        {error && <p className="text-sm text-danger">{error}</p>}

        <button type="submit" disabled={saving} className="btn-primary w-full">
          {saving ? "Salvando..." : "Salvar alterações"}
        </button>
      </form>
    </Modal>
  );
}

// Resumo de cada CARNÊ (parcelas com o mesmo ID de parcelamento do
// Asaas): quantas pagas, quanto falta, próximo vencimento e atrasos.
function CarneSummaries({
  payments,
  isAdmin,
  onCancel,
  patientName,
  patientPhone,
}: {
  payments: Payment[];
  isAdmin: boolean;
  onCancel: (installmentId: string) => void;
  patientName: string;
  patientPhone?: string;
}) {
  const groups = new Map<string, Payment[]>();
  for (const p of payments) {
    if (!p.asaasInstallment) continue;
    groups.set(p.asaasInstallment, [...(groups.get(p.asaasInstallment) ?? []), p]);
  }
  if (groups.size === 0) return null;

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {[...groups.entries()].map(([id, parcels]) => {
        const total = parcels[0].installment?.total ?? parcels.length;
        const paid = parcels.filter((p) => p.status === "pago");
        const open = parcels.filter(isOpen).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
        const late = open.filter(isLate);
        const sum = (list: Payment[]) => list.reduce((s, p) => s + p.amount, 0);
        const pct = Math.round((paid.length / total) * 100);
        return (
          <div key={id} className="rounded-xl bg-surface ring-1 ring-line p-4 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-faint">Carnê de boletos</p>
                <p className="font-semibold text-ink tabular">
                  {total}x · {currency(sum(parcels))}
                </p>
              </div>
              {late.length > 0 ? (
                <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-danger-soft text-danger">
                  {late.length} atrasada{late.length > 1 ? "s" : ""}
                </span>
              ) : open.length === 0 ? (
                <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-success-soft text-success">Quitado</span>
              ) : null}
            </div>
            <div className="h-1.5 rounded-full bg-surface-soft overflow-hidden">
              <div className="h-full bg-success rounded-full" style={{ width: `${pct}%` }} />
            </div>
            <div className="flex justify-between text-xs text-ink-muted tabular">
              <span>
                {paid.length} de {total} pagas · {currency(sum(paid))}
              </span>
              <span>Falta {currency(sum(open))}</span>
            </div>
            {open[0] && <p className="text-xs text-ink-faint">Próximo vencimento: {fmtDate(open[0].dueDate)}</p>}
            <div className="flex items-center justify-between gap-2 pt-1">
              {/* Todos os boletos em aberto numa mensagem só — o jeito
                  de mandar o carnê inteiro logo depois de emitir. */}
              {open.some((p) => p.boleto) ? (
                <WhatsAppLink
                  phone={patientPhone}
                  label={open.length > 1 ? `Enviar ${open.length} boletos no WhatsApp` : "Enviar no WhatsApp"}
                  className="!px-2.5 !py-1.5 !text-xs !rounded-lg"
                  message={boletoWhatsAppMessage(
                    patientName,
                    open
                      .filter((p) => p.boleto)
                      .map((p) => ({
                        number: p.installment?.number,
                        total: p.installment?.total,
                        amount: p.amount,
                        dueDate: p.dueDate,
                        url: p.boleto!.url,
                        barcode: p.boleto!.barcode,
                      }))
                  )}
                />
              ) : (
                <span />
              )}
              {isAdmin && open.length > 0 && (
                <button onClick={() => onCancel(id)} className="text-[12px] text-ink-faint hover:text-danger hover:underline">
                  Cancelar parcelas em aberto
                </button>
              )}
            </div>
            {!patientPhone && open.length > 0 && (
              <p className="text-[12px] text-warning">Paciente sem telefone — cadastre na aba Dados pra enviar no WhatsApp.</p>
            )}
          </div>
        );
      })}
    </div>
  );
}

// Formulário de GERAR BOLETOS: valor total, em quantas vezes e o 1º
// vencimento — os outros caem no mesmo dia dos meses seguintes. Mostra a
// prévia de todas as parcelas antes de emitir.
function GenerateBoletosModal({
  patientId,
  budgets,
  onClose,
  onDone,
}: {
  patientId: string;
  budgets: Budget[];
  onClose: () => void;
  onDone: () => void;
}) {
  const approved = budgets.filter((b) => b.status === "aprovado");
  const [budgetId, setBudgetId] = useState(approved[0]?._id ?? "");
  const [total, setTotal] = useState(approved[0] ? String(approved[0].total) : "");
  const [count, setCount] = useState(10);
  const [firstDue, setFirstDue] = useState(plusDays(7));
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const totalValue = Number(total.replace(",", ".")) || 0;
  const values = totalValue > 0 ? splitInstallments(totalValue, count) : [];
  const tooSmall = totalValue > 0 && totalValue / count < 5;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!budgetId && !notes.trim()) {
      setError("Sem orçamento vinculado, descreva o que está sendo cobrado.");
      return;
    }
    setSaving(true);
    setError(null);
    const res = await fetch(`/api/patients/${patientId}/boletos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ totalValue, count, firstDueDate: firstDue, budget: budgetId || undefined, notes: notes || undefined }),
    });
    setSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(typeof data.error === "string" ? data.error : "Não foi possível gerar os boletos.");
      return;
    }
    onDone();
  }

  return (
    <Modal title="Gerar boletos" onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-ink-muted mb-1">Orçamento</label>
          <select
            value={budgetId}
            onChange={(e) => {
              setBudgetId(e.target.value);
              const b = budgets.find((x) => x._id === e.target.value);
              if (b) setTotal(String(b.total));
            }}
            className="input"
          >
            <option value="">Nenhum — cobrança avulsa</option>
            {budgets.map((b) => (
              <option key={b._id} value={b._id}>
                {currency(b.total)} · {b.status} · {itemsSummary(b.items).slice(0, 60)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-ink-muted mb-1">
            Descrição no boleto{" "}
            <span className="text-ink-faint font-normal">{budgetId ? "(opcional — padrão: itens do orçamento)" : "(obrigatória)"}</span>
          </label>
          <input value={notes} onChange={(e) => setNotes(e.target.value)} className="input" placeholder="Ex: Tratamento ortodôntico" />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-ink-muted mb-1">Valor total</label>
            <input
              inputMode="decimal"
              value={total}
              onChange={(e) => setTotal(e.target.value.replace(/[^\d.,]/g, ""))}
              required
              className="input tabular"
              placeholder="0,00"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-muted mb-1">Parcelas</label>
            <select value={count} onChange={(e) => setCount(Number(e.target.value))} className="input">
              {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}x{totalValue > 0 ? ` de ${currency(splitInstallments(totalValue, n)[0])}` : ""}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-muted mb-1">1º vencimento</label>
            <input
              type="date"
              value={firstDue}
              min={todayISO()}
              onChange={(e) => setFirstDue(e.target.value)}
              required
              className="input"
            />
          </div>
        </div>

        {values.length > 0 && (
          <div className="rounded-lg bg-surface-soft p-3">
            <p className="text-xs font-medium text-ink-muted mb-2">
              Prévia — os demais vencem no mesmo dia dos meses seguintes
            </p>
            <ul className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1 text-xs tabular max-h-40 overflow-y-auto">
              {values.map((v, i) => (
                <li key={i} className="flex justify-between gap-2">
                  <span className="text-ink-faint">
                    {i + 1}/{count} · {fmtDate(addMonths(firstDue, i))}
                  </span>
                  <span className="text-ink">{currency(v)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {tooSmall && <p className="text-sm text-warning">Cada parcela precisa ser de pelo menos R$ 5,00.</p>}
        {error && <p className="text-sm text-danger">{error}</p>}

        <div className="flex items-center justify-between gap-3 border-t border-line pt-4">
          <p className="text-xs text-ink-faint">
            Os {count > 1 ? `${count} boletos são emitidos` : "boleto é emitido"} agora no Asaas, com Pix junto. Cada
            parcela vira &quot;Pago&quot; sozinha quando o paciente paga.
          </p>
          <button type="submit" disabled={saving || tooSmall || totalValue <= 0} className="btn-primary shrink-0">
            {saving ? "Emitindo..." : `Emitir ${count > 1 ? `${count} boletos` : "boleto"}`}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function plusDays(n: number) {
  return new Date(Date.now() + n * 864e5).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
}

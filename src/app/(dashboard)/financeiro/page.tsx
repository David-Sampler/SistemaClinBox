// Página de visão GERAL do financeiro: pagamentos e orçamentos de todos
// os pacientes, mais uma central de avisos com o que precisa de atenção
// (orçamento esperando aprovação, orçamento aprovado sem cobrança
// lançada, pagamento atrasado ou vencendo em breve) — sem isso, essas
// pendências só apareciam escondidas dentro da ficha de cada paciente.
"use client";

import { useEffect, useState } from "react";
import { boletoWhatsAppMessage, todayISO, toISODateBR } from "@/lib/boleto";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { AlertTriangle, ArrowRight, Clock, Eye, EyeOff, FileDown, FileWarning, Plus, Search, Trash2, Wallet } from "lucide-react";
import { BoletoActions } from "@/components/boleto-actions";
import { WhatsAppLink } from "@/components/whatsapp-link";
import { useAllPermissions, usePermission } from "@/components/permissions-provider";
// Tipo só (sem código de servidor no bundle) — mesma forma que /api/sales/combined devolve.
import type { RevenueEntry } from "@/lib/revenue";
import { Modal } from "@/components/modal";
import { PatientAvatar } from "@/components/patient-avatar";

type Payment = {
  _id: string;
  amount: number;
  method: string;
  dueDate: string;
  status: "pendente" | "pago" | "atrasado" | "cancelado";
  flow?: "entrada" | "saida";
  patient?: { _id: string; name: string; phone?: string };
  budget?: { _id: string; items: { description: string; tooth?: string; value: number }[]; status: string } | string;
  notes?: string;
  installment?: { number: number; total: number };
  boleto?: { url: string; barcode?: string; paidAt?: string };
};

type FinanceTab = "geral" | "lancamentos" | "orcamentos" | "despesas" | "boletos";
const TAB_LABELS: Record<FinanceTab, string> = {
  geral: "Visão geral",
  lancamentos: "Lançamentos",
  orcamentos: "Orçamentos",
  despesas: "Despesas",
  boletos: "Boletos e carnês",
};

const methodNames: Record<string, string> = {
  dinheiro: "Dinheiro",
  cartao_credito: "Cartão de crédito",
  cartao_debito: "Cartão de débito",
  pix: "Pix",
  boleto: "Boleto",
  convenio: "Convênio",
};

type Budget = {
  _id: string;
  items: { description: string; tooth?: string; value: number }[];
  total: number;
  status: "pendente" | "aprovado" | "rejeitado";
  createdAt: string;
  patient?: { _id: string; name: string };
  dentist?: { _id: string; name: string };
};

type ExpenseEntry = {
  _id: string;
  description: string;
  total: number;
  flow: "entrada" | "saida";
  createdAt: string;
};

const currency = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const formatDate = (value: string | Date) => new Date(value).toLocaleDateString("pt-BR");
const displayAmount = (value: number, visible: boolean) => (visible ? currency(value) : "R$ ••••");

const startOfWeek = (date = new Date()) => {
  const copy = new Date(date);
  const day = copy.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  copy.setHours(0, 0, 0, 0);
  return copy;
};

const endOfWeek = (date = new Date()) => {
  const start = startOfWeek(date);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  end.setHours(23, 59, 59, 999);
  return end;
};

const toISODate = (date: Date) => {
  const offset = date.getTimezoneOffset();
  const local = new Date(date.getTime() - offset * 60 * 1000);
  return local.toISOString().slice(0, 10);
};

const statusStyles: Record<string, string> = {
  pendente: "bg-neutral-soft text-ink-muted",
  pago: "bg-success-soft text-success",
  atrasado: "bg-danger-soft text-danger",
  cancelado: "bg-danger text-white",
};

const statusLabels: Record<string, string> = {
  pendente: "Pendente",
  pago: "Pago",
  atrasado: "Atrasado",
  cancelado: "Cancelado",
};

const budgetStatusStyles: Record<Budget["status"], string> = {
  pendente: "bg-neutral-soft text-ink-muted",
  aprovado: "bg-success-soft text-success",
  rejeitado: "bg-danger-soft text-danger",
};

const budgetStatusLabels: Record<Budget["status"], string> = {
  pendente: "Aguardando aprovação",
  aprovado: "Aprovado",
  rejeitado: "Rejeitado",
};

function matchesPeriod(date: string | Date, option: "dia" | "semana" | "mes" | "todos") {
  if (option === "todos") return true;

  const target = new Date(date);
  const now = new Date();

  if (option === "dia") {
    return target.toDateString() === now.toDateString();
  }

  if (option === "semana") {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    start.setDate(now.getDate() - 6);
    return target >= start && target <= now;
  }

  const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
  return target >= start && target <= now;
}

// Resumo dos itens de um orçamento numa linha só, pra usar como
// "descrição do serviço" em pagamentos vinculados a ele.
function itemsSummary(items: { description: string; tooth?: string }[]) {
  return items.map((i) => (i.tooth ? `${i.description} (dente ${i.tooth})` : i.description)).join(", ");
}

export default function FinanceiroPage() {
  // Excluir orçamento apaga de vez — só admin (mesma trava do backend,
  // ver DELETE em src/app/api/budgets/[id]/route.ts). Útil aqui
  // especialmente pra registro órfão (paciente/dentista que não existe
  // mais), que não tem como ser excluído pela ficha do paciente porque
  // essa ficha nem existe mais.
  const isAdmin = useSession().data?.user?.role === "admin";
  // Aba atual pode vir na URL (?tab=lancamentos) — ex.: o link "Histórico
  // de vendas no Financeiro" da tela Nova venda abre direto nos lançamentos.
  const requestedTab = useSearchParams().get("tab") as FinanceTab | null;
  const [tab, setTab] = useState<FinanceTab>(requestedTab && requestedTab in TAB_LABELS ? requestedTab : "geral");
  const canFinance = usePermission("finance");
  const { loading: permissionsLoading } = useAllPermissions();
  // Receita combinada (vendas + cobranças) — base dos indicadores da
  // Visão geral e dos boletos de venda.
  const [revenue, setRevenue] = useState<RevenueEntry[]>([]);
  // Filtros extras da aba Lançamentos.
  const [listQuery, setListQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<"" | "venda" | "cobranca">("");
  const [boletoFilter, setBoletoFilter] = useState<"abertos" | "pagos" | "todos">("abertos");
  const [payments, setPayments] = useState<Payment[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [expenses, setExpenses] = useState<ExpenseEntry[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [periodFilter, setPeriodFilter] = useState<"dia" | "semana" | "mes" | "todos">("semana");
  const [detailEntry, setDetailEntry] = useState<null | {
    id: string;
    patientName: string;
    description: string;
    amount: number;
    dueDate: string;
    status: Payment["status"] | "pago" | "pendente" | "cancelado";
    flow?: "entrada" | "saida";
    method?: string;
    isSale?: boolean;
  }>(null);
  const [exportStart, setExportStart] = useState(toISODate(startOfWeek()));
  const [exportEnd, setExportEnd] = useState(toISODate(endOfWeek()));
  const [currentPage, setCurrentPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [showValues, setShowValues] = useState(true);

  async function loadAll() {
    setLoading(true);
    const paymentsUrl = statusFilter ? `/api/payments?status=${statusFilter}` : "/api/payments";
    const [pRes, bRes, sRes] = await Promise.all([
      fetch(paymentsUrl),
      fetch("/api/budgets"),
      fetch("/api/sales/combined?limit=1000"),
    ]);
    const pData = await pRes.json();
    const bData = await bRes.json();
    const sData = await sRes.json();
    // Descarta pagamento/orçamento cujo paciente não existe mais (o
    // populate do back-end devolve "patient: null" nesse caso) — sem
    // isso, o link virava "/pacientes/undefined" e caía numa página
    // fora do ar. Normalmente não acontece (excluir paciente só
    // desativa, nunca apaga — ver DELETE em /api/patients/[id]), mas
    // dado antigo lançado direto no banco pode ficar órfão assim.
    const incomingSales = ((sData.entries ?? []) as Array<{
      _id?: string;
      kind?: string;
      flow?: "entrada" | "saida";
      description?: string;
      total?: number;
      createdAt?: string;
      patientName?: string;
      status?: "pago" | "pendente" | "cancelada";
      boleto?: { dueDate: string };
    }>)
      .filter((entry) => entry.kind === "sale" && entry.flow !== "saida")
      .map((entry) => ({
        // ID real da venda (não um valor sintético) — é o que deixa dar
        // um link de volta pra ela em Vendas (ver FinanceDetailModal).
        _id: entry._id ?? `sale:${String(entry.createdAt ?? Math.random())}`,
        amount: Number(entry.total ?? 0),
        method: "entrada",
        flow: "entrada",
        // Venda com boleto usa o vencimento DO BOLETO (fim do dia, horário
        // de Brasília) — é o que faz ela aparecer como "Atrasado" aqui só
        // depois que o boleto vence, e não logo no dia da venda.
        dueDate: entry.boleto
          ? `${toISODateBR(entry.boleto.dueDate)}T23:59:59-03:00`
          : entry.createdAt ?? new Date().toISOString(),
        status: entry.status === "pendente" ? "pendente" : entry.status === "cancelada" ? "cancelado" : "pago",
        patient: { _id: "sale-avulsa", name: entry.patientName ?? "Venda avulsa" },
        notes: entry.description ?? "Venda avulsa",
      } satisfies Payment));

    setPayments([
      ...(pData.payments ?? []).filter((p: Payment) => p.patient),
      ...incomingSales,
    ]);
    setBudgets((bData.budgets ?? []).filter((b: Budget) => b.patient));
    const expenseRows = ((sData.entries ?? []) as Array<{ kind?: string; flow?: "entrada" | "saida"; description?: string; total?: number; createdAt?: string }>)
      .filter((entry) => entry.kind === "sale" && entry.flow === "saida")
      .map((entry) => ({
        _id: String(entry.createdAt ?? Math.random()),
        description: entry.description ?? "Saída da clínica",
        total: Number(entry.total ?? 0),
        flow: entry.flow ?? "saida",
        createdAt: entry.createdAt ?? new Date().toISOString(),
      } satisfies ExpenseEntry)) as ExpenseEntry[];
    setExpenses(expenseRows);
    setRevenue((sData.entries ?? []) as RevenueEntry[]);
    setLoading(false);
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps
    void loadAll();
  }, [statusFilter]);

  async function handleDeleteBudget(id: string) {
    if (!confirm("Excluir este orçamento? Essa ação não pode ser desfeita.")) return;
    const res = await fetch(`/api/budgets/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(typeof data.error === "string" ? data.error : "Não foi possível excluir o orçamento.");
      return;
    }
    setBudgets((prev) => prev.filter((b) => b._id !== id));
  }

  // "atrasado" é calculado aqui: pagamento pendente cujo vencimento já passou.
  const enriched = payments.map((p) => {
    const overdue = p.status === "pendente" && new Date(p.dueDate) < new Date();
    return { ...p, displayStatus: overdue ? "atrasado" : p.status };
  });

  const filteredByPeriod = enriched.filter((p) => matchesPeriod(p.dueDate, periodFilter));
  // Aba Lançamentos: tipo (venda x cobrança), busca por paciente/descrição,
  // e o status também nas VENDAS (a API de cobranças já filtra as dela;
  // as vendas vêm de outra rota e passavam sem filtro).
  const q = listQuery.trim().toLowerCase();
  const filteredList = filteredByPeriod.filter((p) => {
    const isSale = Boolean(p.flow);
    if (kindFilter === "venda" && !isSale) return false;
    if (kindFilter === "cobranca" && isSale) return false;
    if (statusFilter && isSale && p.status !== statusFilter) return false;
    if (q && !`${p.patient?.name ?? ""} ${p.notes ?? ""}`.toLowerCase().includes(q)) return false;
    return true;
  });
  const sortedPayments = [...filteredList].sort(
    (a, b) => new Date(b.dueDate).getTime() - new Date(a.dueDate).getTime()
  );
  const filteredExpenses = expenses.filter((entry) => matchesPeriod(entry.createdAt, periodFilter));
  const sortedExpenses = [...filteredExpenses].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  const pageSize = 10;
  const totalPages = Math.max(1, Math.ceil(sortedPayments.length / pageSize));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const paginatedPayments = sortedPayments.slice(
    (safeCurrentPage - 1) * pageSize,
    safeCurrentPage * pageSize
  );

  const exportRows = sortedPayments.filter((p) => {
    const d = new Date(p.dueDate);
    const from = exportStart ? new Date(`${exportStart}T00:00:00`) : null;
    const to = exportEnd ? new Date(`${exportEnd}T23:59:59`) : null;
    return (!from || d >= from) && (!to || d <= to);
  });

  const totalDespesas = sortedExpenses.reduce((sum, entry) => sum + entry.total, 0);

  // Central de avisos: tudo que precisa de uma ação da recepção/dentista,
  // reunido num só lugar em vez de escondido em cada ficha de paciente.
  const now = new Date();
  const in7Days = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const budgetIdsWithPayment = new Set(
    payments.map((p) => (typeof p.budget === "string" ? p.budget : p.budget?._id)).filter(Boolean)
  );

  const awaitingApproval = budgets.filter((b) => b.status === "pendente");
  const approvedNoCharge = budgets.filter((b) => b.status === "aprovado" && !budgetIdsWithPayment.has(b._id));
  const overduePayments = enriched.filter((p) => p.displayStatus === "atrasado");
  const dueSoonPayments = enriched.filter(
    (p) => p.status === "pendente" && new Date(p.dueDate) >= now && new Date(p.dueDate) <= in7Days
  );

  const alertCount = awaitingApproval.length + overduePayments.length + dueSoonPayments.length + awaitingApproval.length + approvedNoCharge.length;

  // ---- VISÃO GERAL: indicadores do período (mesma base da antiga tela de
  // Vendas: vendas de balcão + cobranças de paciente, sem as saídas). ----
  const revenueInPeriod = revenue.filter((e) => e.flow !== "saida" && matchesPeriod(e.createdAt, periodFilter));
  const sumOf = (list: { total: number }[]) => list.reduce((acc, e) => acc + e.total, 0);
  const paidEntries = revenueInPeriod.filter((e) => e.status === "pago");
  const pendingEntries = revenueInPeriod.filter((e) => e.status === "pendente");
  const activeEntries = revenueInPeriod.filter((e) => e.status !== "cancelada");
  const receivedSum = sumOf(paidEntries);
  const pendingSum = sumOf(pendingEntries);
  const ticket = activeEntries.length > 0 ? (receivedSum + pendingSum) / activeEntries.length : 0;
  const overdueSum = overduePayments.reduce((acc, p) => acc + p.amount, 0);

  // "Como recebemos": soma do que foi PAGO no período por forma de
  // pagamento — venda dividida (dinheiro + pix) conta cada parte na sua.
  const byMethod = new Map<string, number>();
  for (const e of paidEntries) {
    if (e.payments && e.payments.length > 1) {
      for (const part of e.payments) byMethod.set(part.method, (byMethod.get(part.method) ?? 0) + part.amount);
    } else {
      byMethod.set(e.method, (byMethod.get(e.method) ?? 0) + e.total);
    }
  }
  const methodRows = [...byMethod.entries()].sort((a, b) => b[1] - a[1]);
  const methodMax = methodRows[0]?.[1] || 1;

  // ---- BOLETOS E CARNÊS: parcelas da ficha + vendas com boleto ----
  const today = todayISO();
  const boletoRows = [
    ...payments
      .filter((p) => p.boleto && p.patient)
      .map((p) => ({
        key: `p:${p._id}`,
        name: p.patient!.name,
        phone: p.patient!.phone,
        description:
          p.installment && p.installment.total > 1
            ? `Parcela ${p.installment.number}/${p.installment.total}${p.notes ? ` · ${p.notes}` : ""}`
            : p.notes ?? "Cobrança",
        installment: p.installment,
        amount: p.amount,
        dueDate: p.dueDate,
        status: p.status,
        url: p.boleto!.url,
        barcode: p.boleto!.barcode,
        href: `/pacientes/${p.patient!._id}?tab=financeiro`,
      })),
    ...revenue
      .filter((e) => e.kind === "sale" && e.boleto)
      .map((e) => ({
        key: `s:${e._id}`,
        name: e.patientName ?? "Venda avulsa",
        phone: undefined as string | undefined,
        description: e.description,
        installment: undefined as Payment["installment"],
        amount: e.total,
        dueDate: e.boleto!.dueDate,
        status: (e.status === "cancelada" ? "cancelado" : e.status) as Payment["status"],
        url: e.boleto!.url,
        barcode: e.boleto!.barcode,
        href: `/vendas?sale=${e._id}`,
      })),
  ]
    .map((b) => ({
      ...b,
      displayStatus: (b.status === "pendente" || b.status === "atrasado") && toISODateBR(b.dueDate) < today ? "atrasado" : b.status,
    }))
    .filter((b) =>
      boletoFilter === "todos"
        ? true
        : boletoFilter === "pagos"
          ? b.displayStatus === "pago"
          : b.displayStatus === "pendente" || b.displayStatus === "atrasado"
    )
    .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());

  function handleExportPdf() {
    const rows = exportRows.length > 0 ? exportRows : sortedPayments;
    const printWindow = window.open("", "_blank", "width=900,height=700");

    if (!printWindow) {
      alert("O navegador bloqueou a abertura da janela de impressão. Permita pop-ups e tente novamente.");
      return;
    }

    const rowsHtml = rows
      .map(
        (p) => `
          <tr>
            <td>${p.patient?.name ?? "Paciente"}</td>
            <td>${p.notes ?? "—"}</td>
            <td>${formatDate(p.dueDate)}</td>
            <td>${statusLabels[p.displayStatus] ?? statusLabels[p.status]}</td>
            <td>${currency(p.amount)}</td>
          </tr>
        `
      )
      .join("");

    printWindow.document.write(`
      <html>
        <head>
          <title>Relatório financeiro</title>
          <style>
            body { font-family: Arial, sans-serif; color: #1a2532; margin: 32px; }
            h1 { font-size: 24px; margin: 0 0 12px; }
            .meta { font-size: 12px; color: #5f6f80; margin-bottom: 20px; }
            table { width: 100%; border-collapse: collapse; margin-top: 10px; }
            th, td { border: 1px solid #e0e6ee; padding: 10px 8px; text-align: left; font-size: 12px; }
            th { background: #f0f4f9; }
            .total { margin-top: 18px; font-weight: 700; font-size: 14px; }
            @media print { body { margin: 0; } }
          </style>
        </head>
        <body>
          <h1>Relatório financeiro</h1>
          <div class="meta">Período: ${formatDate(exportStart)} até ${formatDate(exportEnd)} </div>
          <table>
            <thead>
              <tr>
                <th>Paciente</th>
                <th>Descrição</th>
                <th>Vencimento</th>
                <th>Status</th>
                <th>Valor</th>
              </tr>
            </thead>
            <tbody>${rowsHtml || "<tr><td colspan='5'>Nenhum registro no período.</td></tr>"}</tbody>
          </table>
          <div class="total">Total: ${currency(rows.reduce((sum, p) => sum + p.amount, 0))}</div>
        </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => printWindow.print(), 250);
  }

  // Sem acesso ao Financeiro (Equipe → Permissões): mostra o aviso em vez
  // da tela (a API também recusa os dados). Espera a configuração carregar
  // pra não "piscar" o aviso pra quem tem acesso.
  if (!permissionsLoading && !canFinance) {
    return (
      <div className="rounded-[24px] bg-surface p-10 text-center space-y-3">
        <Wallet size={30} className="mx-auto text-ink-faint" />
        <p className="text-ink font-medium">Você não tem acesso ao Financeiro.</p>
        <p className="text-sm text-ink-muted">Pra registrar uma venda, use a tela Nova venda.</p>
        <Link href="/vendas" className="btn-primary inline-flex">
          Ir pra Nova venda
        </Link>
      </div>
    );
  }

  const periodButtons = (
    <div className="inline-flex flex-wrap items-center gap-1 rounded-[12px] bg-surface p-1">
      {(["dia", "semana", "mes", "todos"] as const).map((period) => (
        <button
          key={period}
          onClick={() => {
            setPeriodFilter(period);
            setCurrentPage(1);
          }}
          className={`h-9 rounded-[9px] px-3.5 text-sm font-medium transition-colors ${
            periodFilter === period ? "bg-blue text-white" : "text-ink-muted hover:bg-surface-soft"
          }`}
        >
          {period === "dia" ? "Hoje" : period === "semana" ? "Semana" : period === "mes" ? "Mês" : "Todos"}
        </button>
      ))}
    </div>
  );

  return (
    <div className="space-y-4 rounded-[24px] bg-surface-soft p-3 md:p-4">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line pb-3">
        <div>
          <p className="text-[12px] font-semibold uppercase tracking-[0.22em] text-ink-faint">Resumo</p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-ink">Financeiro</h1>
          <p className="text-sm text-ink-muted">Vendas, cobranças de pacientes e despesas — num lugar só</p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label={showValues ? "Ocultar valores" : "Exibir valores"}
            title={showValues ? "Ocultar valores" : "Exibir valores"}
            onClick={() => setShowValues((prev) => !prev)}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-surface text-ink-muted transition-colors hover:shadow-[0_0_0_1px_var(--blue)] hover:text-blue"
          >
            {showValues ? <Eye size={16} /> : <EyeOff size={16} />}
          </button>
          <Link href="/vendas" className="btn-primary inline-flex items-center gap-1.5">
            <Plus size={16} /> Nova venda
          </Link>
        </div>
      </div>

      {/* Uma linha só, arrastável pro lado no celular (antes as 5 abas
          quebravam em duas linhas desalinhadas). */}
      <div role="tablist" aria-label="Seções do financeiro" className="-mx-1 flex items-center gap-1 overflow-x-auto border-b border-line px-1">
        {(Object.keys(TAB_LABELS) as FinanceTab[]).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`-mb-px h-11 shrink-0 whitespace-nowrap border-b-2 px-4 text-[0.95rem] font-medium transition-colors ${
              tab === t ? "border-blue text-ink" : "border-transparent text-ink-muted hover:text-ink"
            }`}
          >
            {TAB_LABELS[t]}
          </button>
        ))}
      </div>

      {tab === "geral" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-ink-muted">Vendas de balcão + cobranças de pacientes do período</p>
            {periodButtons}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <OverviewCard label="Recebido" value={displayAmount(receivedSum, showValues)} detail={`${paidEntries.length} lançamento${paidEntries.length !== 1 ? "s" : ""}`} tone="success" />
            <OverviewCard label="A receber" value={displayAmount(pendingSum, showValues)} detail={`${pendingEntries.length} lançamento${pendingEntries.length !== 1 ? "s" : ""}`} tone="warning" />
            <OverviewCard label="Atrasado" value={displayAmount(overdueSum, showValues)} detail={`${overduePayments.length} em atraso (todos os períodos)`} tone={overduePayments.length > 0 ? "danger" : "default"} />
            <OverviewCard label="Ticket médio" value={displayAmount(ticket, showValues)} detail={`${activeEntries.length} lançamento${activeEntries.length !== 1 ? "s" : ""}`} />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] xl:items-start">
            <div className="space-y-4 min-w-0">
              {!loading && alertCount > 0 ? (
                <FinanceAlerts
                  awaitingApproval={awaitingApproval}
                  approvedNoCharge={approvedNoCharge}
                  overduePayments={overduePayments}
                  dueSoonPayments={dueSoonPayments}
                  showValues={showValues}
                />
              ) : (
                <div className="rounded-[18px] bg-surface px-5 py-8 text-center text-sm text-ink-muted">
                  {loading ? "Carregando..." : "Nada pendente: nenhum atraso, vencimento próximo ou orçamento parado."}
                </div>
              )}
              <div className="rounded-[18px] bg-surface p-4">
                <p className="text-[12px] font-semibold uppercase tracking-[0.2em] text-ink-faint">Orçamentos em espera</p>
                <p className="mt-2 text-2xl font-semibold text-ink tabular">
                  {displayAmount(awaitingApproval.reduce((acc, b) => acc + b.total, 0), showValues)}
                </p>
                <p className="text-sm text-ink-muted">{awaitingApproval.length} aguardando aprovação</p>
              </div>
            </div>

            <div className="rounded-[18px] bg-surface p-5 space-y-3">
              <h2 className="font-semibold text-ink">Como recebemos no período</h2>
              {methodRows.length === 0 ? (
                <p className="text-sm text-ink-muted">Nenhum recebimento no período.</p>
              ) : (
                methodRows.map(([method, value]) => (
                  <div key={method} className="space-y-1.5">
                    <div className="flex justify-between text-sm">
                      <span className="text-ink">{methodNames[method] ?? method}</span>
                      <span className="text-ink-muted tabular">{displayAmount(value, showValues)}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-surface-soft">
                      <div className="h-full rounded-full bg-blue" style={{ width: `${Math.max(4, (value / methodMax) * 100)}%` }} />
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {tab === "boletos" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-ink-muted">Boletos emitidos — parcelas dos pacientes e vendas</p>
            <div className="inline-flex items-center gap-1 rounded-[12px] bg-surface p-1">
              {(["abertos", "pagos", "todos"] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => setBoletoFilter(f)}
                  className={`h-9 rounded-[9px] px-3.5 text-sm font-medium ${boletoFilter === f ? "bg-blue text-white" : "text-ink-muted hover:bg-surface-soft"}`}
                >
                  {f === "abertos" ? "Em aberto" : f === "pagos" ? "Pagos" : "Todos"}
                </button>
              ))}
            </div>
          </div>
          <div className="overflow-hidden rounded-[18px] bg-surface">
            {loading ? (
              <div className="p-4 space-y-3">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div key={i} className="skeleton h-14" />
                ))}
              </div>
            ) : boletoRows.length === 0 ? (
              <p className="px-5 py-12 text-center text-sm text-ink-muted">
                Nenhum boleto {boletoFilter === "abertos" ? "em aberto" : boletoFilter === "pagos" ? "pago" : "emitido"}. Gere boletos na ficha do
                paciente (Financeiro → Gerar boletos) ou na Nova venda.
              </p>
            ) : (
              <ul className="divide-y divide-line-soft">
                {boletoRows.map((b) => (
                  <li key={b.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
                    <div className="min-w-[200px] flex-1">
                      <Link href={b.href} className="font-medium text-ink hover:underline">
                        {b.name}
                      </Link>
                      <p className="text-sm text-ink-muted truncate">{b.description}</p>
                      <p className="text-xs text-ink-faint">Vence {new Date(b.dueDate).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}</p>
                    </div>
                    <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${statusStyles[b.displayStatus] ?? "bg-neutral-soft text-ink-muted"}`}>
                      {statusLabels[b.displayStatus] ?? b.displayStatus}
                    </span>
                    <span className="w-28 text-right font-semibold text-ink tabular">{displayAmount(b.amount, showValues)}</span>
                    {(b.displayStatus === "pendente" || b.displayStatus === "atrasado") && (
                      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                        <BoletoActions url={b.url} barcode={b.barcode} compact />
                        <WhatsAppLink
                          phone={b.phone}
                          label="WhatsApp"
                          className="!px-2 !py-1 !text-[12px] !rounded-md"
                          message={boletoWhatsAppMessage(b.name, [
                            {
                              number: b.installment?.number,
                              total: b.installment?.total,
                              amount: b.amount,
                              dueDate: b.dueDate,
                              url: b.url,
                              barcode: b.barcode,
                            },
                          ])}
                        />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {detailEntry && (
        <FinanceDetailModal entry={detailEntry} onClose={() => setDetailEntry(null)} showValues={showValues} />
      )}

      {tab === "despesas" ? (
        <div className="rounded-[18px] bg-surface shadow-[0_8px_16px_rgba(0,0,0,0.06)]">
          <div className="flex items-center justify-between border-b border-line bg-surface-soft/50 px-5 py-3 text-[12px] text-ink-faint">
            <span>Despesas da clínica</span>
            <span>{displayAmount(totalDespesas, showValues)}</span>
          </div>

          {loading ? (
            <div className="p-4 space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="skeleton h-12" />
              ))}
            </div>
          ) : sortedExpenses.length === 0 ? (
            <div className="px-5 py-12 text-center">
              <Wallet size={28} className="mx-auto text-ink-faint mb-2" />
              <p className="text-sm text-ink-muted">Nenhuma despesa encontrada.</p>
            </div>
          ) : (
            <ul className="divide-y divide-line-soft">
              {sortedExpenses.map((expense, i) => (
                <li
                  key={`${expense._id}-${i}`}
                  className="fade-up flex items-center justify-between gap-3 px-5 py-3.5 text-sm transition-all hover:bg-surface-soft/60"
                  style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate font-medium text-ink">{expense.description}</p>
                      <span className={`inline-flex shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] ${expense.flow === "saida" ? "bg-warning-soft text-warning" : "bg-success-soft text-success"}`}>
                        {expense.flow === "saida" ? "Saída" : "Entrada"}
                      </span>
                    </div>
                    <p className="text-[12px] text-ink-faint">{new Date(expense.createdAt).toLocaleDateString("pt-BR")}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-base font-semibold text-danger tabular">- {displayAmount(expense.total, showValues)}</p>
                    <span className="mt-1 inline-flex rounded-full bg-warning-soft px-2 py-0.5 text-[12px] font-medium text-warning">Despesa</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : tab === "lancamentos" ? (
        <>
          <div className="rounded-[18px] bg-surface p-3 shadow-[0_4px_10px_rgba(0,0,0,0.04)]">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <label className="relative min-w-[220px] flex-1">
                <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" />
                <input
                  value={listQuery}
                  onChange={(e) => {
                    setListQuery(e.target.value);
                    setCurrentPage(1);
                  }}
                  placeholder="Buscar paciente ou descrição..."
                  aria-label="Buscar lançamento"
                  className="input !pl-9"
                />
              </label>
              <div className="inline-flex items-center gap-1 rounded-[10px] bg-surface-soft p-1">
                {([
                  ["", "Todos"],
                  ["venda", "Vendas"],
                  ["cobranca", "Cobranças"],
                ] as const).map(([value, label]) => (
                  <button
                    key={value}
                    onClick={() => {
                      setKindFilter(value);
                      setCurrentPage(1);
                    }}
                    className={`h-9 rounded-[8px] px-3 text-sm font-medium ${kindFilter === value ? "bg-surface text-blue shadow-sm" : "text-ink-muted"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-[12px] font-semibold uppercase tracking-[0.18em] text-ink-faint">Período</span>
              <span className="text-[12px] font-semibold uppercase tracking-[0.18em] text-ink-faint">Status</span>
            </div>

            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              {(["dia", "semana", "mes", "todos"] as const).map((period) => (
                <button
                  key={period}
                  onClick={() => {
                    setPeriodFilter(period);
                    setCurrentPage(1);
                  }}
                  className={`rounded-[10px] border px-3 py-2 text-sm font-medium transition-all ${
                    periodFilter === period ? "border-blue bg-blue-soft text-blue" : "border-line bg-surface-soft text-ink-muted hover:bg-line-soft"
                  }`}
                >
                  {period === "dia" ? "Hoje" : period === "semana" ? "Semana" : period === "mes" ? "Mês" : "Todos"}
                </button>
              ))}
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">
              {["", "pendente", "pago", "cancelado"].map((s) => (
                <button
                  key={s}
                  onClick={() => {
                    setStatusFilter(s);
                    setCurrentPage(1);
                  }}
                  className={`rounded-[10px] border px-3 py-2 text-sm font-medium transition-all ${
                    statusFilter === s ? "border-blue bg-blue-soft text-blue" : "border-line bg-surface-soft text-ink-muted hover:bg-line-soft"
                  }`}
                >
                  {s === "" ? "Todos" : statusLabels[s]}
                </button>
              ))}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
              <div className="flex flex-wrap items-center justify-end gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-faint">Data</span>

                <div className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-[0.14em] text-ink-faint">
                  <span>De</span>
                  <input
                    type="date"
                    value={exportStart}
                    onChange={(e) => setExportStart(e.target.value)}
                    className="h-8 w-[128px] rounded-[9px] bg-surface px-2 text-[0.72rem] font-medium text-ink outline-none transition-colors focus:border-blue focus:ring-2 focus:ring-blue-soft"
                  />
                </div>

                <div className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-[0.14em] text-ink-faint">
                  <span>Até</span>
                  <input
                    type="date"
                    value={exportEnd}
                    onChange={(e) => setExportEnd(e.target.value)}
                    className="h-8 w-[128px] rounded-[9px] bg-surface px-2 text-[0.72rem] font-medium text-ink outline-none transition-colors focus:border-blue focus:ring-2 focus:ring-blue-soft"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleExportPdf}
                  aria-label="Exportar relatório em PDF"
                  title="Exportar relatório em PDF"
                  className="flex h-8 w-8 items-center justify-center rounded-[9px] bg-surface text-blue transition-all hover:bg-blue-soft"
                >
                  <FileDown size={13} />
                </button>
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-[18px] bg-surface">
            {loading ? (
              <div className="p-4 space-y-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="skeleton h-12" />
                ))}
              </div>
            ) : sortedPayments.length === 0 ? (
              <div className="px-5 py-12 text-center">
                <Wallet size={28} className="mx-auto text-ink-faint mb-2" />
                <p className="text-sm text-ink-muted">Nenhum pagamento encontrado.</p>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between border-b border-line bg-surface-soft px-5 py-3 text-[12px] text-ink-faint">
                  <span>
                    Mostrando {Math.min((safeCurrentPage - 1) * pageSize + 1, sortedPayments.length)}–
                    {Math.min(safeCurrentPage * pageSize, sortedPayments.length)} de {sortedPayments.length}
                  </span>
                  <span>Ordenado por mais recente</span>
                </div>

                <ul className="space-y-2.5 p-3">
                  {paginatedPayments.map((p, i) => {
                    const budgetRef = typeof p.budget === "object" ? p.budget : undefined;
                    const serviceLabel = budgetRef ? itemsSummary(budgetRef.items) : p.notes;
                    return (
                      <li
                        key={p._id}
                        onClick={() =>
                          setDetailEntry({
                            id: p._id,
                            patientName: p.patient?.name ?? "Paciente",
                            description: serviceLabel ?? p.notes ?? "Movimento financeiro",
                            amount: p.amount,
                            dueDate: p.dueDate,
                            status: p.displayStatus,
                            flow: p.flow,
                            method: p.method,
                            isSale: Boolean(p.flow),
                          })
                        }
                        className="fade-up cursor-pointer rounded-[14px] bg-surface p-3 transition-all hover:shadow-[0_0_0_1px_var(--blue)] hover:bg-surface-soft/60"
                        style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }}
                      >
                        <div className="flex items-center gap-3">
                          <PatientAvatar name={p.patient?.name ?? "?"} size={32} />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Link
                                href={`/pacientes/${p.patient?._id}`}
                                onClick={(e) => e.stopPropagation()}
                                className="truncate text-[0.98rem] font-semibold tracking-[-0.02em] text-ink hover:underline"
                              >
                                {p.patient?.name ?? "Paciente"}
                              </Link>
                              {!budgetRef && (
                                <span className="shrink-0 rounded-full bg-warning-soft px-1.5 py-0.5 text-[11px] font-medium text-warning">
                                  Avulso
                                </span>
                              )}
                              {p.flow && (
                                <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] ${p.flow === "saida" ? "bg-warning-soft text-warning" : "bg-success-soft text-success"}`}>
                                  {p.flow === "saida" ? "Saída" : "Entrada"}
                                </span>
                              )}
                            </div>
                            {serviceLabel && <p className="mt-0.5 truncate text-xs text-ink-muted">{serviceLabel}</p>}
                            <p className="mt-0.5 text-[12px] text-ink-faint">Vencimento: {new Date(p.dueDate).toLocaleDateString("pt-BR")}</p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className={`text-[1.35rem] font-semibold leading-none tracking-[-0.04em] tabular ${p.displayStatus === "cancelado" ? "line-through text-ink-faint" : "text-ink"}`}>{displayAmount(p.amount, showValues)}</p>
                            <span className={`mt-1.5 inline-flex rounded-full px-1.5 py-0.5 text-[11px] font-medium ${statusStyles[p.displayStatus]}`}>
                              {statusLabels[p.displayStatus]}
                            </span>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>

                {totalPages > 1 && (
                  <div className="flex items-center justify-end gap-2 border-t border-line bg-surface-soft/30 px-5 py-3">
                    <button
                      onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
                      disabled={safeCurrentPage === 1}
                      className="rounded-md bg-surface px-2.5 py-1.5 text-xs text-ink-muted disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Anterior
                    </button>
                    <span className="text-xs text-ink-muted tabular">
                      {safeCurrentPage}/{totalPages}
                    </span>
                    <button
                      onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))}
                      disabled={safeCurrentPage === totalPages}
                      className="rounded-md bg-surface px-2.5 py-1.5 text-xs text-ink-muted disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Próxima
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      ) : tab === "orcamentos" ? (
        <div className="rounded-[18px] bg-surface shadow-[0_8px_16px_rgba(0,0,0,0.06)]">
          {loading ? (
            <div className="p-4 space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="skeleton h-16" />
              ))}
            </div>
          ) : budgets.length === 0 ? (
            <div className="px-5 py-12 text-center">
              <FileWarning size={28} className="mx-auto text-ink-faint mb-2" />
              <p className="text-sm text-ink-muted">Nenhum orçamento cadastrado.</p>
            </div>
          ) : (
            <ul className="divide-y divide-line-soft">
              {budgets.map((b, i) => (
                <li
                  key={b._id}
                  className="fade-up px-5 py-3.5 flex items-center gap-3 text-sm hover:bg-surface-soft transition-colors"
                  style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }}
                >
                  <PatientAvatar name={b.patient?.name ?? "?"} size={32} />
                  <div className="flex-1 min-w-0">
                    <Link href={`/pacientes/${b.patient?._id}?tab=financeiro`} className="font-medium text-ink hover:underline truncate">
                      {b.patient?.name ?? "Paciente"}
                    </Link>
                    <p className="text-ink-muted truncate">{itemsSummary(b.items)}</p>
                    <p className="text-ink-faint text-xs">
                      {b.dentist?.name ?? "—"} · {new Date(b.createdAt).toLocaleDateString("pt-BR")}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-medium text-ink tabular">{displayAmount(b.total, showValues)}</p>
                    <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${budgetStatusStyles[b.status]}`}>
                      {budgetStatusLabels[b.status]}
                    </span>
                  </div>
                  {isAdmin && (
                    <button
                      onClick={() => handleDeleteBudget(b._id)}
                      className="w-7 h-7 shrink-0 flex items-center justify-center rounded-md text-ink-faint hover:bg-danger-soft hover:text-danger transition-colors"
                      aria-label="Excluir orçamento (somente admin)"
                      title="Excluir — somente admin"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

function OverviewCard({
  label,
  value,
  detail,
  tone = "default",
}: {
  label: string;
  value: string;
  detail: string;
  tone?: "default" | "success" | "warning" | "danger";
}) {
  const toneClass =
    tone === "success" ? "text-success" : tone === "warning" ? "text-warning" : tone === "danger" ? "text-danger" : "text-ink";
  return (
    <div className="rounded-[18px] bg-surface p-4 shadow-[0_6px_14px_rgba(0,0,0,0.05)]">
      <p className="text-[12px] font-semibold uppercase tracking-[0.2em] text-ink-faint">{label}</p>
      <p className={`mt-2 text-2xl font-semibold tabular ${toneClass}`}>{value}</p>
      <p className="mt-0.5 text-sm text-ink-muted">{detail}</p>
    </div>
  );
}

function FinanceDetailModal({
  entry,
  onClose,
  showValues,
}: {
  entry: {
    id: string;
    patientName: string;
    description: string;
    amount: number;
    dueDate: string;
    status: Payment["status"] | "pago" | "pendente" | "cancelado";
    flow?: "entrada" | "saida";
    method?: string;
    isSale?: boolean;
  };
  onClose: () => void;
  showValues: boolean;
}) {
  return (
    <Modal title={entry.patientName} onClose={onClose}>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <span className={`inline-flex items-center rounded-full px-2 py-1 text-[12px] font-semibold uppercase tracking-[0.08em] ${entry.flow === "saida" ? "bg-warning-soft text-warning" : "bg-success-soft text-success"}`}>
            {entry.flow === "saida" ? "Saída" : "Entrada"}
          </span>
          <span className={`inline-flex rounded-full px-2 py-1 text-[12px] font-medium ${statusStyles[entry.status] ?? "bg-neutral-soft text-ink-muted"}`}>
            {statusLabels[entry.status] ?? entry.status}
          </span>
        </div>

        <div className="space-y-3 text-sm">
          <div>
            <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-faint">Descrição</p>
            <p className="mt-1 text-ink">{entry.description}</p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-faint">Valor</p>
              <p className={`mt-1 text-lg font-semibold tabular ${entry.status === "cancelado" ? "line-through text-ink-faint" : "text-ink"}`}>{displayAmount(entry.amount, showValues)}</p>
            </div>
            <div>
              <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-faint">Vencimento</p>
              <p className="mt-1 text-ink">{new Date(entry.dueDate).toLocaleDateString("pt-BR")}</p>
            </div>
          </div>

          {entry.method && (
            <div>
              <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-faint">Forma</p>
              <p className="mt-1 text-ink">{entry.method}</p>
            </div>
          )}
        </div>

        {entry.isSale && (
          <Link
            href={`/vendas?sale=${entry.id}`}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue text-white px-3 py-2 text-sm font-medium transition-colors hover:brightness-95"
          >
            Ver venda (cancelar, excluir, boleto) <ArrowRight size={14} />
          </Link>
        )}
      </div>
    </Modal>
  );
}

function FinanceAlerts({
  awaitingApproval,
  approvedNoCharge,
  overduePayments,
  dueSoonPayments,
  showValues,
}: {
  awaitingApproval: Budget[];
  approvedNoCharge: Budget[];
  overduePayments: (Payment & { displayStatus: string })[];
  dueSoonPayments: (Payment & { displayStatus: string })[];
  showValues: boolean;
}) {
  const rows: {
    key: string;
    tone: "danger" | "warning" | "info";
    icon: React.ElementType;
    text: string;
    href: string;
  }[] = [
    ...overduePayments.map((p) => ({
      key: `overdue-${p._id}`,
      tone: "danger" as const,
      icon: AlertTriangle,
      text: `Pagamento de ${displayAmount(p.amount, showValues)} de ${p.patient?.name ?? "paciente"} está atrasado`,
      href: p.flow ? `/vendas?sale=${p._id}` : `/pacientes/${p.patient?._id}?tab=financeiro`,
    })),
    ...awaitingApproval.map((b) => ({
      key: `awaiting-${b._id}`,
      tone: "warning" as const,
      icon: FileWarning,
      text: `Orçamento de ${displayAmount(b.total, showValues)} de ${b.patient?.name ?? "paciente"} aguardando envio/aprovação`,
      href: `/pacientes/${b.patient?._id}?tab=financeiro`,
    })),
    ...approvedNoCharge.map((b) => ({
      key: `approved-${b._id}`,
      tone: "warning" as const,
      icon: Wallet,
      text: `Orçamento aprovado de ${b.patient?.name ?? "paciente"} ainda sem cobrança lançada`,
      href: `/pacientes/${b.patient?._id}?tab=financeiro`,
    })),
    ...dueSoonPayments.map((p) => ({
      key: `soon-${p._id}`,
      tone: "info" as const,
      icon: Clock,
      text: `Pagamento de ${displayAmount(p.amount, showValues)} de ${p.patient?.name ?? "paciente"} vence em breve`,
      href: p.flow ? `/vendas?sale=${p._id}` : `/pacientes/${p.patient?._id}?tab=financeiro`,
    })),
  ];

  const toneStyles: Record<string, string> = {
    danger: "bg-danger-soft text-danger",
    warning: "bg-warning-soft text-warning",
    info: "bg-blue-soft text-blue-strong",
  };

  return (
    <div className="overflow-hidden rounded-[18px] border border-warning/25 bg-surface shadow-[0_7px_14px_color-mix(in_srgb,var(--warning)_12%,transparent)]">
      <div className="flex items-center gap-2 border-b border-line bg-surface-soft/40 px-5 py-3">
        <AlertTriangle size={15} className="text-warning" />
        <h2 className="text-sm font-semibold text-ink">Central de avisos</h2>
        <span className="rounded-full bg-warning-soft px-1.5 py-0.5 text-[12px] font-medium text-warning">{rows.length}</span>
      </div>
      <ul className="max-h-72 divide-y divide-line-soft overflow-y-auto">
        {rows.map((row) => (
          <li key={row.key}>
            <Link href={row.href} className="flex items-center gap-3 px-5 py-2.5 text-sm transition-colors hover:bg-surface-soft/50">
              <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${toneStyles[row.tone]}`}>
                <row.icon size={14} />
              </span>
              <span className="min-w-0 flex-1 truncate text-ink">{row.text}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Tela de VENDAS no formato "CAIXA" (Modelo A): à esquerda o paciente e
// a lista de itens — digita o serviço/produto e ele entra direto (↑↓ +
// Enter), ou usa os "mais usados", ou o VALOR AVULSO (descrição + valor,
// sem cadastro). À direita, fixo, o caixa: botões grandes de pagamento,
// desconto, total e Finalizar.
"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Ban, Banknote, CalendarClock, CreditCard, ExternalLink, FileText, QrCode, ShieldCheck, Split, UserRound, X, Minus, Plus, PencilLine, Search, ShoppingBag, Trash2, Stethoscope, Undo2, Package, Wallet } from "lucide-react";
import { PatientAvatar } from "@/components/patient-avatar";
import { Modal } from "@/components/modal";
// Tipo só — não importa nada em tempo de execução (o arquivo de origem usa
// Mongoose, que não pode ir pro bundle do cliente), então é seguro puxar
// daqui em vez de duplicar a forma dos dados.
import type { RevenueEntry } from "@/lib/revenue";
import { boletoWhatsAppMessage, isBoletoOverdue, todayISO } from "@/lib/boleto";
import { BoletoActions } from "@/components/boleto-actions";
import { WhatsAppLink } from "@/components/whatsapp-link";

type CatalogItem = {
  key: string; // "service:ID" ou "product:ID" — identifica de forma única no catálogo
  type: "service" | "product";
  ref: string;
  name: string;
  category?: string;
  // Sem preço fixo = undefined: alguns serviços (cirurgias mais
  // complexas, por exemplo) variam de valor a cada caso — o preço é
  // digitado na hora da venda em vez de vir pronto do catálogo.
  price?: number;
  stock?: number; // só produtos têm estoque
};

type CartLine = {
  key: string;
  type: "service" | "product";
  ref: string;
  name: string;
  unitPrice: number;
  quantity: number;
  maxStock?: number;
  needsPrice?: boolean; // true = veio do catálogo sem preço, precisa ser preenchido antes de finalizar
  custom?: boolean; // true = VALOR AVULSO (digitado na hora, sem cadastro no catálogo)
};


const currency = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const methodLabels: Record<string, string> = {
  dinheiro: "Dinheiro",
  cartao_credito: "Cartão de crédito",
  cartao_debito: "Cartão de débito",
  pix: "Pix",
  boleto: "Boleto",
  convenio: "Convênio",
};

// Formas que aparecem como botão no carrinho. "Convênio" saiu da tela de
// Vendas (continua em methodLabels só pra exibir vendas antigas).
const CHECKOUT_METHODS = ["dinheiro", "cartao_credito", "cartao_debito", "pix", "boleto"] as const;
// Boleto não entra em pagamento dividido (é emitido pelo valor total).
const SPLIT_METHODS = ["dinheiro", "cartao_credito", "cartao_debito", "pix"] as const;

type SplitRow = { method: (typeof SPLIT_METHODS)[number]; amount: string };

// Aceita "1.250,50" (padrão BR) e também "100.50" (ponto como decimal,
// quando não tem vírgula nenhuma).
const parseMoney = (v: string) =>
  Number(v.includes(",") ? v.replace(/\./g, "").replace(",", ".") : v) || 0;
const sameMoney = (a: number, b: number) => Math.abs(a - b) < 0.009;

// Rótulos curtos pros botões de forma de pagamento.
const methodShortLabels: Record<string, string> = {
  cartao_credito: "Crédito",
  cartao_debito: "Débito",
};
const methodIcons: Record<string, typeof Wallet> = {
  dinheiro: Banknote,
  cartao_credito: CreditCard,
  cartao_debito: CreditCard,
  pix: QrCode,
  boleto: FileText,
  convenio: ShieldCheck,
};

// Busca sem acento e sem maiúscula ("joao" acha "João").
const normalize = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const saleStatusStyles: Record<RevenueEntry["status"], string> = {
  pago: "bg-success-soft text-success",
  pendente: "bg-warning-soft text-warning",
  cancelada: "bg-neutral-soft text-ink-faint",
};
const saleStatusLabels: Record<RevenueEntry["status"], string> = {
  pago: "Pago",
  pendente: "Pendente",
  cancelada: "Cancelada",
};

// "kind" de cada linha: venda de balcão/checkout vs. cobrança lançada na
// ficha do paciente (parcela de orçamento ou avulsa) — só pra dar um
// selo discreto de origem, já que os dois aparecem juntos agora.
const kindLabels: Record<RevenueEntry["kind"], string> = { sale: "Venda", payment: "Cobrança" };
const kindIcons = { sale: ShoppingBag, payment: Wallet };

type PatientOption = { id: string; name: string; hasCpf: boolean; phone?: string };

export function VendaView({ patients }: { patients: PatientOption[] }) {
  // Cancelar venda mexe em estoque e nos totais do financeiro — só admin,
  // mesmo que a pessoa logada tenha permissão pra registrar vendas (ver o
  // mesmo tipo de trava em src/app/api/sales/[id]/route.ts).
  const isAdmin = useSession().data?.user?.role === "admin";
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [search, setSearch] = useState("");
  // Lista de resultados da busca da comanda: aberta/fechada e o item
  // destacado pelas setas do teclado.
  const [searchOpen, setSearchOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [showDiscount, setShowDiscount] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [sales, setSales] = useState<RevenueEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Venda aberta pelo link "Ver venda" do Financeiro (?sale=ID) — o
  // modal de detalhe (cancelar, excluir, alterar vencimento do boleto).
  const [detailEntry, setDetailEntry] = useState<RevenueEntry | null>(null);
  // Forma de pagamento escolhida — controlada porque "boleto" muda o
  // formulário (pede vencimento e a venda nasce sempre "pendente").
  const [method, setMethod] = useState("dinheiro");
  // null = uma forma só (o normal). Com linhas = pagamento dividido.
  const [splits, setSplits] = useState<SplitRow[] | null>(null);
  // Boleto que acabou de ser emitido — mostrado num aviso no carrinho
  // com o link e a linha digitável, pra já mandar pro paciente.
  const [lastBoleto, setLastBoleto] = useState<{
    url: string;
    barcode?: string;
    amount: number;
    dueDate: string;
    patientName: string;
    phone?: string;
  } | null>(null);
  // Campos do carrinho — controlados (e não lidos do <form>) porque o
  // total, o troco e os avisos de boleto mudam na hora conforme digita.
  const [patientId, setPatientId] = useState("");
  const [flow, setFlow] = useState<"entrada" | "saida">("entrada");
  const [discountMode, setDiscountMode] = useState<"valor" | "percent">("valor");
  const [discountInput, setDiscountInput] = useState("");
  const [cashReceived, setCashReceived] = useState("");
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  // VALOR AVULSO: faixa pra cobrar algo sem cadastro (descrição + valor).
  const [showAvulso, setShowAvulso] = useState(false);
  const [avulsoName, setAvulsoName] = useState("");
  const [avulsoValue, setAvulsoValue] = useState("");

  useEffect(() => {
    loadCatalog();
  }, []);

  useEffect(() => {
    loadSales();
  }, []);

  // Chegou aqui com "?sale=ID" (link "Ver em Vendas" do Financeiro, pra
  // uma venda avulsa) — abre o modal de detalhe direto nessa venda, sem
  // depender do filtro de período atual (ela pode ser de fora do mês).
  const saleIdFromUrl = useSearchParams().get("sale");
  useEffect(() => {
    if (!saleIdFromUrl) return;
    (async () => {
      const res = await fetch("/api/sales/combined?limit=1000");
      const data = await res.json();
      const found = ((data.entries ?? []) as RevenueEntry[]).find(
        (e) => e.kind === "sale" && e._id === saleIdFromUrl
      );
      if (found) setDetailEntry(found);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saleIdFromUrl]);

  async function loadCatalog() {
    setLoading(true);
    const [sRes, pRes] = await Promise.all([fetch("/api/services"), fetch("/api/products")]);
    const sData = await sRes.json();
    const pData = await pRes.json();

    const services: CatalogItem[] = (sData.services ?? []).map((s: { _id: string; name: string; category?: string; defaultPrice?: number }) => ({
      key: `service:${s._id}`,
      type: "service" as const,
      ref: s._id,
      name: s.name,
      category: s.category,
      price: s.defaultPrice,
    }));
    const products: CatalogItem[] = (pData.products ?? []).map((p: { _id: string; name: string; category?: string; price: number; stock: number }) => ({
      key: `product:${p._id}`,
      type: "product" as const,
      ref: p._id,
      name: p.name,
      category: p.category,
      price: p.price,
      stock: p.stock,
    }));

    setCatalog([...services, ...products]);
    setLoading(false);
  }

  // Vendas do mês — só pra calcular os "mais usados" da comanda (o
  // histórico em si fica no Financeiro). Quem não tem acesso ao
  // Financeiro recebe 403 aqui: aí os "mais usados" caem no padrão.
  async function loadSales() {
    const now = new Date();
    const from = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    const res = await fetch(`/api/sales/combined?from=${from}&limit=300`);
    const data = await res.json().catch(() => ({}));
    setSales(data.entries ?? []);
  }

  // Cancela (estorna) uma venda já registrada — fica no histórico, mas
  // sai dos totais de "Recebido"/"A receber", e se tinha produto, a
  // rota devolve a quantidade pro estoque sozinha. Só se aplica a
  // "venda" (kind: "sale") — cobrança de paciente é gerenciada na
  // própria ficha (aba Financeiro), não por aqui.
  async function handleCancelSale(id: string) {
    if (!confirm("Cancelar esta venda? O estoque de produtos vendidos nela é devolvido. Essa ação não pode ser desfeita.")) {
      return;
    }
    const res = await fetch(`/api/sales/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "cancelada" }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(typeof data.error === "string" ? data.error : "Não foi possível cancelar a venda.");
      return;
    }
    setDetailEntry(null);
    loadSales();
    loadCatalog(); // reflete o estoque devolvido
  }

  // Muda o vencimento do boleto (mesma cobrança no Asaas). Devolve a
  // mensagem de erro, ou null se deu certo — o modal mostra o erro ali
  // mesmo, perto do campo de data.
  async function handleChangeDueDate(id: string, dueDate: string): Promise<string | null> {
    const res = await fetch(`/api/sales/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dueDate }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return typeof data.error === "string" ? data.error : "Não foi possível alterar o vencimento.";
    // Atualiza o modal aberto na hora, sem esperar recarregar a lista.
    setDetailEntry((prev) =>
      prev && prev.boleto
        ? {
            ...prev,
            boleto: {
              ...prev.boleto,
              dueDate: data.sale.boleto.dueDate,
              barcode: data.sale.boleto.barcode ?? prev.boleto.barcode,
            },
          }
        : prev
    );
    loadSales();
    return null;
  }

  // Exclui de vez — pra venda lançada por ENGANO. Diferente de cancelar,
  // não fica nada no histórico. Estoque e boleto são tratados na rota.
  async function handleDeleteSale(id: string) {
    if (
      !confirm(
        "EXCLUIR esta venda de vez? Ela some do histórico e dos relatórios (use \"Cancelar\" se a venda aconteceu e foi estornada). Essa ação não pode ser desfeita."
      )
    ) {
      return;
    }
    const res = await fetch(`/api/sales/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(typeof data.error === "string" ? data.error : "Não foi possível excluir a venda.");
      return;
    }
    setDetailEntry(null);
    loadSales();
    loadCatalog();
  }

  function addToCart(item: CatalogItem) {
    setCart((prev) => {
      const existing = prev.find((l) => l.key === item.key);
      if (existing) {
        // produto: não deixa passar do estoque disponível
        if (item.type === "product" && existing.quantity >= (item.stock ?? Infinity)) return prev;
        return prev.map((l) => (l.key === item.key ? { ...l, quantity: l.quantity + 1 } : l));
      }
      return [
        ...prev,
        {
          key: item.key,
          type: item.type,
          ref: item.ref,
          name: item.name,
          unitPrice: item.price ?? 0,
          quantity: 1,
          maxStock: item.stock,
          needsPrice: !item.price,
        },
      ];
    });
  }

  // Entra na comanda como "serviço" sem ref (a API e o modelo aceitam
  // item sem cadastro). Cada avulso é uma linha própria, mesmo com o
  // mesmo nome — são cobranças diferentes.
  function addAvulso() {
    const name = avulsoName.trim();
    const value = Math.round(parseMoney(avulsoValue) * 100) / 100;
    if (!name || value <= 0) return;
    setCart((prev) => [
      ...prev,
      { key: `avulso:${Date.now()}`, type: "service", ref: "", name, unitPrice: value, quantity: 1, custom: true },
    ]);
    setAvulsoName("");
    setAvulsoValue("");
    setShowAvulso(false);
  }

  function updateUnitPrice(key: string, value: number) {
    setCart((prev) => prev.map((l) => (l.key === key ? { ...l, unitPrice: Math.max(0, value) } : l)));
  }

  function changeQuantity(key: string, delta: number) {
    setCart((prev) =>
      prev
        .map((l) => {
          if (l.key !== key) return l;
          const next = l.quantity + delta;
          if (l.maxStock !== undefined && next > l.maxStock) return l;
          return { ...l, quantity: next };
        })
        .filter((l) => l.quantity > 0)
    );
  }

  function removeLine(key: string) {
    setCart((prev) => prev.filter((l) => l.key !== key));
  }

  const subtotal = cart.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);
  // Desconto sempre vira R$ (é o que vai pra API), mesmo digitado em %.
  const discountRaw = Number(discountInput.replace(",", ".")) || 0;
  const discount = Math.min(
    subtotal,
    Math.max(0, Math.round((discountMode === "percent" ? (subtotal * discountRaw) / 100 : discountRaw) * 100) / 100)
  );
  const total = Math.max(0, subtotal - discount);
  const received = parseMoney(cashReceived);

  // Pagamento dividido: quanto já foi distribuído e quanto falta.
  const splitSum = splits ? splits.reduce((sum, r) => sum + parseMoney(r.amount), 0) : 0;
  const splitRemaining = Math.round((total - splitSum) * 100) / 100;
  const splitOk = !splits || (sameMoney(splitSum, total) && splits.every((r) => parseMoney(r.amount) > 0));
  // Parte em dinheiro — é sobre ela que se calcula o troco.
  const cashPart = splits
    ? splits.filter((r) => r.method === "dinheiro").reduce((sum, r) => sum + parseMoney(r.amount), 0)
    : method === "dinheiro"
      ? total
      : 0;

  function startSplit() {
    const first = (SPLIT_METHODS as readonly string[]).includes(method) ? (method as SplitRow["method"]) : "dinheiro";
    const second = first === "pix" ? "dinheiro" : "pix";
    setSplits([
      { method: first, amount: "" },
      { method: second, amount: "" },
    ]);
  }

  function updateSplit(idx: number, patch: Partial<SplitRow>) {
    setSplits((prev) => prev && prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  }

  // Boleto só é emitido em ENTRADA, e precisa de paciente com CPF —
  // avisa já no carrinho, em vez de deixar a pessoa descobrir no erro.
  const selectedPatient = patients.find((p) => p.id === patientId);
  const isBoletoEmission = !splits && method === "boleto" && flow === "entrada";
  const boletoProblem = !selectedPatient
    ? "Pra boleto, escolha um paciente cadastrado."
    : !selectedPatient.hasCpf
      ? `${selectedPatient.name} não tem CPF cadastrado — cadastre na ficha antes de emitir o boleto.`
      : null;
  const hasZeroPrice = cart.some((l) => l.unitPrice <= 0);


  // Busca da comanda: sem acento/maiúscula, por nome ou categoria. Quem
  // COMEÇA com o texto digitado vem primeiro ("res" → "Restauração"
  // antes de "Cirurgia de ...res..."). Mostra até 8.
  const searchResults = useMemo(() => {
    const q = normalize(search.trim());
    if (!q) return [];
    return catalog
      .filter((c) => normalize(`${c.name} ${c.category ?? ""}`).includes(q))
      .sort((a, b) => Number(normalize(b.name).startsWith(q)) - Number(normalize(a.name).startsWith(q)))
      .slice(0, 8);
  }, [catalog, search]);

  // "Mais usados": os itens que mais aparecem nas vendas do período
  // carregado (casados com o catálogo pelo nome). Sem histórico ainda,
  // usa os primeiros serviços com preço fixo.
  const topItems = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of sales) {
      if (s.kind !== "sale" || s.status === "cancelada") continue;
      for (const i of s.items ?? []) counts.set(i.name, (counts.get(i.name) ?? 0) + i.quantity);
    }
    const ranked = catalog
      .filter((c) => counts.has(c.name))
      .sort((a, b) => (counts.get(b.name) ?? 0) - (counts.get(a.name) ?? 0));
    const list = ranked.length > 0 ? ranked : catalog.filter((c) => c.type === "service" && c.price);
    return list.slice(0, 4);
  }, [catalog, sales]);

  const isOutOfStock = (item: CatalogItem) => item.type === "product" && (item.stock ?? 0) <= 0;

  function pickItem(item: CatalogItem) {
    addToCart(item);
    setSearch("");
    setHighlight(0);
  }

  async function handleCheckout(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setLastBoleto(null);
    setSuccessMsg(null);

    if (cart.length === 0) {
      setError("Adicione ao menos um item ao carrinho.");
      return;
    }

    // Confere TODO item com valor zerado, não só os que vieram sem preço
    // do catálogo (l.needsPrice) — um serviço com "defaultPrice: 0"
    // salvo no cadastro (em vez de deixado em branco) passava batido
    // aqui antes, porque tecnicamente já "tinha" um preço definido (zero).
    // Vender por R$ 0,00 sempre exige confirmação explícita, nunca
    // acontece sozinho.
    const zeroPrice = cart.filter((l) => l.unitPrice <= 0);
    if (zeroPrice.length > 0) {
      setError(`Defina o valor de: ${zeroPrice.map((l) => l.name).join(", ")}.`);
      return;
    }

    if (splits && !splitOk) {
      setError(
        splitRemaining > 0
          ? `Falta distribuir ${currency(splitRemaining)} entre as formas de pagamento.`
          : `As formas de pagamento passam do total em ${currency(-splitRemaining)}.`
      );
      return;
    }
    if (isBoletoEmission && boletoProblem) {
      setError(boletoProblem);
      return;
    }
    if (discount >= subtotal) {
      setError("O desconto não pode ser igual ou maior que o valor da venda.");
      return;
    }

    const form = new FormData(e.currentTarget);
    const payload = {
      patient: patientId || undefined,
      flow,
      method: splits ? splits[0].method : method,
      payments: splits?.map((r) => ({ method: r.method, amount: parseMoney(r.amount) })),
      discount: discount > 0 ? discount : undefined,
      status: form.get("status") || undefined,
      dueDate: form.get("dueDate") || undefined,
      items: cart.map((l) => ({
        type: l.type,
        ref: l.ref || undefined,
        name: l.name,
        unitPrice: l.unitPrice,
        quantity: l.quantity,
      })),
    };

    setSubmitting(true);
    const res = await fetch("/api/sales", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    setSubmitting(false);

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(typeof data.error === "string" ? data.error : "Não foi possível registrar a venda.");
      return;
    }

    const data = await res.json().catch(() => ({}));
    if (data.sale?.boleto?.url) {
      setLastBoleto({
        url: data.sale.boleto.url,
        barcode: data.sale.boleto.barcode,
        amount: data.sale.total,
        dueDate: data.sale.boleto.dueDate,
        patientName: selectedPatient?.name ?? "",
        phone: selectedPatient?.phone,
      });
    }

    setSuccessMsg(data.sale?.boleto?.url ? null : `Venda de ${currency(total)} registrada.`);
    setCart([]);
    setMethod("dinheiro");
    setSplits(null);
    setPatientId("");
    setFlow("entrada");
    setDiscountInput("");
    setShowDiscount(false);
    setCashReceived("");
    (e.target as HTMLFormElement).reset();
    loadCatalog(); // recarrega pra refletir o novo estoque
    loadSales();
  }

  const stepLabel = "text-[12px] font-semibold uppercase tracking-[0.12em] text-ink-faint";

  return (
    <div className="space-y-6">
      {/* MODELO A ("Caixa"), escolhido em 01/12/2026: à esquerda o paciente
          e a lista de itens (com VALOR AVULSO pra cobrar algo sem cadastro);
          à direita o caixa — botões grandes de pagamento, total e Finalizar. */}
      <form onSubmit={handleCheckout} className="space-y-4">
        {/* Saída (despesa) é exceção: um botão discreto, e um aviso bem
            visível enquanto estiver ligada. */}
        {flow === "saida" ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning/40 bg-warning-soft px-5 py-3">
            <p className="text-[15px] font-medium text-warning">Registrando uma SAÍDA (despesa da clínica), não uma venda.</p>
            <button type="button" onClick={() => setFlow("entrada")} className="btn-secondary !h-10 !px-4 !text-sm">
              Voltar pra venda normal
            </button>
          </div>
        ) : (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setFlow("saida")}
              className="inline-flex h-10 items-center gap-2 rounded-full border border-line px-4 text-sm text-ink-muted hover:bg-surface-soft hover:text-ink"
            >
              <Undo2 size={15} /> Registrar saída
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
          <div className="min-w-0 space-y-4">
            {/* PACIENTE */}
            <section className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
              <PatientPicker patients={patients} value={patientId} onChange={setPatientId} warnNoCpf={isBoletoEmission} />
            </section>

            {/* ITENS */}
            <section className="overflow-visible rounded-2xl border border-line bg-surface">
              <div className="space-y-3 p-4 sm:p-5">
                <div className="relative">
                  <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink-faint" />
                  <input
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setHighlight(0);
                      setSearchOpen(true);
                    }}
                    onFocus={() => setSearchOpen(true)}
                    onBlur={() => setSearchOpen(false)}
                    onKeyDown={(e) => {
                      // Teclado de caixa: ↑↓ escolhe, Enter adiciona, Esc limpa.
                      // Enter NUNCA finaliza a venda daqui (o campo está dentro do form).
                      if (e.key === "ArrowDown") {
                        e.preventDefault();
                        setHighlight((h) => Math.min(h + 1, searchResults.length - 1));
                      } else if (e.key === "ArrowUp") {
                        e.preventDefault();
                        setHighlight((h) => Math.max(h - 1, 0));
                      } else if (e.key === "Enter") {
                        e.preventDefault();
                        const item = searchResults[highlight];
                        if (item && !isOutOfStock(item)) pickItem(item);
                      } else if (e.key === "Escape") {
                        setSearch("");
                      }
                    }}
                    placeholder={loading ? "Carregando serviços..." : "Digite o serviço ou produto pra adicionar…"}
                    aria-label="Adicionar serviço ou produto"
                    className="input !h-14 !pl-11 !pr-24 !text-[16px]"
                  />
                  <span className="absolute right-3 top-1/2 hidden -translate-y-1/2 rounded-md border border-line px-2 py-0.5 text-[12px] text-ink-faint sm:block">
                    ↑↓ Enter
                  </span>
                  {searchOpen && search.trim() && (
                    <ul className="absolute z-20 mt-1.5 max-h-80 w-full overflow-y-auto rounded-xl border border-line bg-surface p-1.5 shadow-lg">
                      {searchResults.length === 0 ? (
                        <li className="px-3 py-2.5 text-sm text-ink-muted">
                          Nada encontrado. Use o <span className="font-medium text-ink">Valor avulso</span> ou cadastre em{" "}
                          <span className="font-medium text-ink">Serviços</span>.
                        </li>
                      ) : (
                        searchResults.map((item, idx) => {
                          const out = isOutOfStock(item);
                          const Icon = item.type === "service" ? Stethoscope : Package;
                          return (
                            <li key={item.key}>
                              <button
                                type="button"
                                disabled={out}
                                // onMouseDown roda antes do blur do campo fechar a lista.
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  if (!out) pickItem(item);
                                }}
                                onMouseEnter={() => setHighlight(idx)}
                                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[15px] disabled:opacity-40 ${
                                  idx === highlight ? "bg-blue-soft" : ""
                                }`}
                              >
                                <Icon size={16} className="shrink-0 text-ink-faint" />
                                <span className="min-w-0 flex-1">
                                  <span className="text-ink">{item.name}</span>
                                  <span className="text-[13px] text-ink-faint">
                                    {item.category ? ` · ${item.category}` : ""}
                                    {item.type === "product" ? ` · ${out ? "sem estoque" : `${item.stock} em estoque`}` : ""}
                                  </span>
                                </span>
                                {item.price ? (
                                  <span className="tabular text-ink">{currency(item.price)}</span>
                                ) : (
                                  <span className="text-[13px] text-warning">valor na hora</span>
                                )}
                              </button>
                            </li>
                          );
                        })
                      )}
                    </ul>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {topItems.length > 0 && <span className="mr-1 text-sm text-ink-faint">Mais usados</span>}
                  {topItems.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => addToCart(item)}
                      disabled={isOutOfStock(item)}
                      className="h-9 rounded-full border border-line px-3.5 text-sm text-ink hover:bg-surface-soft disabled:opacity-40"
                    >
                      + {item.name}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setShowAvulso((v) => !v)}
                    aria-expanded={showAvulso}
                    className={`ml-auto inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold ${
                      showAvulso ? "border-blue bg-blue-soft text-blue-strong" : "border-blue text-blue hover:bg-blue-soft"
                    }`}
                  >
                    <PencilLine size={15} /> Valor avulso
                  </button>
                </div>

                {/* VALOR AVULSO — cobra algo que não está cadastrado
                    (descrição + valor), sem precisar criar o serviço antes. */}
                {showAvulso && (
                  <div className="flex flex-col gap-2 rounded-xl border-2 border-dashed border-blue bg-blue-soft/40 p-3 sm:flex-row sm:items-center">
                    <span className="shrink-0 px-1 text-[15px] font-bold text-blue-strong">Valor avulso</span>
                    <input
                      value={avulsoName}
                      onChange={(e) => setAvulsoName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addAvulso();
                        }
                      }}
                      autoFocus
                      maxLength={120}
                      placeholder="O que foi feito (ex: manutenção do aparelho)"
                      aria-label="Descrição do valor avulso"
                      className="input !h-12 min-w-0 flex-1 !text-[15px]"
                    />
                    <div className="relative sm:w-40">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[15px] text-ink-faint">R$</span>
                      <input
                        value={avulsoValue}
                        onChange={(e) => setAvulsoValue(e.target.value.replace(/[^\d.,]/g, ""))}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addAvulso();
                          }
                        }}
                        inputMode="decimal"
                        placeholder="0,00"
                        aria-label="Valor avulso em reais"
                        className="input !h-12 !pl-10 !text-[16px] font-semibold tabular"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={addAvulso}
                      disabled={!avulsoName.trim() || parseMoney(avulsoValue) <= 0}
                      className="btn-primary !h-12 !px-5"
                    >
                      <Plus size={16} /> Adicionar
                    </button>
                  </div>
                )}
              </div>

              {cart.length === 0 ? (
                <p className="mx-4 mb-5 rounded-xl border border-dashed border-line px-4 py-10 text-center text-[15px] text-ink-faint sm:mx-5">
                  Nenhum item ainda — digite acima, use os mais usados ou o valor avulso.
                </p>
              ) : (
                <div>
                  <div className="hidden grid-cols-[minmax(0,1fr)_120px_130px_40px] items-center gap-3 border-t border-line px-5 py-2.5 text-[12px] font-semibold uppercase tracking-[0.1em] text-ink-faint sm:grid">
                    <span>Item</span>
                    <span>Qtd</span>
                    <span className="text-right">Valor</span>
                    <span />
                  </div>
                  <ul>
                    {cart.map((l) => (
                      <li
                        key={l.key}
                        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-t border-line px-4 py-4 sm:grid-cols-[minmax(0,1fr)_120px_130px_40px] sm:px-5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-[16px] font-semibold text-ink">{l.name}</p>
                          <p className="mt-0.5 text-[13px] text-ink-muted">
                            {l.custom ? (
                              <span className="font-medium text-blue">✎ Avulso</span>
                            ) : l.type === "product" ? (
                              `Produto${l.maxStock !== undefined ? ` · ${l.maxStock} no estoque` : ""}`
                            ) : (
                              "Serviço"
                            )}
                            {l.quantity > 1 && l.unitPrice > 0 ? ` · ${currency(l.unitPrice)} cada` : ""}
                          </p>
                        </div>
                        <div className="flex w-fit items-center gap-1 rounded-lg border border-line bg-surface-soft px-1 max-sm:col-start-1 max-sm:row-start-2">
                          <button
                            type="button"
                            onClick={() => changeQuantity(l.key, -1)}
                            className="flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:bg-surface"
                            aria-label={`Diminuir quantidade de ${l.name}`}
                          >
                            <Minus size={14} />
                          </button>
                          <span className="w-6 text-center text-[15px] font-semibold tabular">{l.quantity}</span>
                          <button
                            type="button"
                            onClick={() => changeQuantity(l.key, 1)}
                            disabled={l.maxStock !== undefined && l.quantity >= l.maxStock}
                            className="flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:bg-surface disabled:opacity-40"
                            aria-label={`Aumentar quantidade de ${l.name}`}
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                        <div className="text-right max-sm:col-start-2 max-sm:row-start-1">
                          {l.needsPrice || l.unitPrice <= 0 ? (
                            <label className="inline-flex items-center gap-1 text-[13px] text-ink-faint">
                              R$
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={l.unitPrice || ""}
                                onChange={(e) => updateUnitPrice(l.key, Number(e.target.value))}
                                placeholder="0,00"
                                aria-label={`Valor de ${l.name}`}
                                className={`h-9 w-24 rounded-md border px-2 text-[15px] text-ink tabular ${
                                  l.unitPrice > 0 ? "border-line" : "border-warning bg-warning-soft"
                                }`}
                              />
                            </label>
                          ) : (
                            <span className="text-[16px] font-bold text-ink tabular">{currency(l.unitPrice * l.quantity)}</span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => removeLine(l.key)}
                          className="flex h-9 w-9 items-center justify-center justify-self-end rounded-md text-ink-faint hover:bg-danger-soft hover:text-danger max-sm:col-start-2 max-sm:row-start-2"
                          aria-label={`Remover ${l.name}`}
                        >
                          <X size={17} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          </div>

          {/* CAIXA — fixo ao lado no computador */}
          <aside className="space-y-5 rounded-2xl border border-line bg-surface p-5 lg:sticky lg:top-4">
            <div className="flex items-center justify-between">
              <p className={stepLabel}>{flow === "saida" ? "Como foi pago?" : "Como vai pagar?"}</p>
              {splits && (
                <button type="button" onClick={() => setSplits(null)} className="text-sm text-blue hover:underline">
                  Usar uma forma só
                </button>
              )}
            </div>

            {splits ? (
              <div className="space-y-2">
                {splits.map((row, idx) => {
                  const Icon = methodIcons[row.method] ?? Wallet;
                  return (
                    <div key={idx} className="flex items-center gap-1.5">
                      <div className="relative flex-1">
                        <Icon size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
                        <select
                          value={row.method}
                          onChange={(e) => updateSplit(idx, { method: e.target.value as SplitRow["method"] })}
                          className="input !pl-8"
                        >
                          {SPLIT_METHODS.map((m) => (
                            <option key={m} value={m}>
                              {methodLabels[m]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <input
                        inputMode="decimal"
                        value={row.amount}
                        onChange={(e) => updateSplit(idx, { amount: e.target.value.replace(/[^\d.,]/g, "") })}
                        placeholder={splitRemaining > 0 ? splitRemaining.toFixed(2).replace(".", ",") : "0,00"}
                        className="input w-24 tabular"
                        aria-label={`Valor em ${methodLabels[row.method]}`}
                      />
                      {!row.amount && splitRemaining > 0 ? (
                        <button
                          type="button"
                          onClick={() => updateSplit(idx, { amount: splitRemaining.toFixed(2).replace(".", ",") })}
                          className="w-16 shrink-0 text-[13px] text-blue hover:underline"
                          title="Preencher com o que falta"
                        >
                          Restante
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setSplits((prev) => (prev && prev.length > 2 ? prev.filter((_, i) => i !== idx) : prev))}
                          disabled={splits.length <= 2}
                          className="flex w-16 shrink-0 justify-center text-ink-faint hover:text-danger disabled:opacity-30"
                          aria-label="Remover forma"
                        >
                          <X size={15} />
                        </button>
                      )}
                    </div>
                  );
                })}
                <div className="flex items-center justify-between text-[13px]">
                  {splits.length < 4 ? (
                    <button
                      type="button"
                      onClick={() => setSplits((prev) => prev && [...prev, { method: "cartao_credito", amount: "" }])}
                      className="text-blue hover:underline"
                    >
                      + Adicionar forma
                    </button>
                  ) : (
                    <span />
                  )}
                  {cart.length > 0 && (
                    <span
                      className={`font-medium ${
                        sameMoney(splitSum, total) ? "text-success" : splitRemaining > 0 ? "text-warning" : "text-danger"
                      }`}
                    >
                      {sameMoney(splitSum, total)
                        ? "✓ Valores conferem"
                        : splitRemaining > 0
                          ? `Falta ${currency(splitRemaining)}`
                          : `Passou ${currency(-splitRemaining)}`}
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2.5">
                {CHECKOUT_METHODS.map((value) => {
                  const Icon = methodIcons[value] ?? Wallet;
                  const active = method === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setMethod(value)}
                      aria-pressed={active}
                      className={`flex h-[76px] flex-col items-center justify-center gap-1.5 rounded-xl border text-[15px] transition-colors ${
                        active
                          ? "border-2 border-blue bg-blue-soft font-bold text-blue-strong"
                          : "border-line bg-surface-soft font-medium text-ink-muted hover:text-ink"
                      }`}
                    >
                      <Icon size={20} />
                      {methodShortLabels[value] ?? methodLabels[value]}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={startSplit}
                  className="flex h-[76px] flex-col items-center justify-center gap-1.5 rounded-xl border border-line bg-surface-soft text-[15px] font-medium text-ink-muted hover:text-ink"
                >
                  <Split size={20} />
                  Dividir
                </button>
              </div>
            )}

            {!splits && method === "boleto" ? (
              <label className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface-soft px-4 py-2">
                <span className="text-[15px] text-ink-muted">Vencimento do boleto</span>
                <input type="date" name="dueDate" className="input !h-10 !w-auto font-semibold" defaultValue={defaultDueDate()} min={todayISO()} />
              </label>
            ) : (
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-surface-soft p-1 text-[15px] font-medium">
                {(["pago", "pendente"] as const).map((st) => (
                  <label
                    key={st}
                    className="flex h-10 cursor-pointer items-center justify-center rounded-lg text-ink-muted has-[:checked]:bg-surface has-[:checked]:text-ink has-[:checked]:shadow-sm"
                  >
                    <input type="radio" name="status" value={st} defaultChecked={st === "pago"} className="sr-only" />
                    {st === "pago" ? "Já pago" : "Pagar depois"}
                  </label>
                ))}
              </div>
            )}

            {cashPart > 0 && flow === "entrada" && (
              <label className="flex items-center justify-between gap-3 text-[15px] text-ink-muted">
                <span>
                  Dinheiro recebido{splits ? ` (dos ${currency(cashPart)})` : ""}
                  <span className="block text-[13px] text-ink-faint">pra calcular o troco</span>
                </span>
                <input
                  inputMode="decimal"
                  value={cashReceived}
                  onChange={(e) => setCashReceived(e.target.value.replace(/[^\d.,]/g, ""))}
                  placeholder="0,00"
                  className="input !h-10 !w-32 text-right tabular"
                />
              </label>
            )}

            <div className="space-y-2 border-t border-line pt-4 text-[15px]">
              <div className="flex justify-between text-ink-muted">
                <span>Subtotal</span>
                <span className="font-medium text-ink tabular">{currency(subtotal)}</span>
              </div>
              {showDiscount || discountInput ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-ink-muted">Desconto</span>
                    <div className="flex items-center gap-1">
                      <input
                        inputMode="decimal"
                        value={discountInput}
                        onChange={(e) => setDiscountInput(e.target.value.replace(/[^\d.,]/g, ""))}
                        placeholder="0"
                        autoFocus={showDiscount && !discountInput}
                        aria-label="Desconto"
                        className="input !h-9 !w-20 text-right tabular"
                      />
                      <div className="flex items-center rounded-md bg-surface-soft p-0.5 text-[13px] font-medium">
                        {(["valor", "percent"] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setDiscountMode(m)}
                            className={`h-8 w-9 rounded ${discountMode === m ? "bg-surface text-ink shadow-sm" : "text-ink-muted"}`}
                          >
                            {m === "valor" ? "R$" : "%"}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                  {discount > 0 && (
                    <div className="flex justify-end text-success">
                      <span className="tabular">− {currency(discount)}</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex justify-between text-ink-muted">
                  <span>Desconto</span>
                  <button type="button" onClick={() => setShowDiscount(true)} className="text-blue hover:underline">
                    + adicionar
                  </button>
                </div>
              )}
            </div>

            <div>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[16px] text-ink-muted">Total</span>
                <span className="font-display text-[38px] font-bold leading-none text-ink tabular">{currency(total)}</span>
              </div>
              {cashPart > 0 && flow === "entrada" && received > 0 && cart.length > 0 && (
                <div className={`mt-2 flex justify-between text-[15px] font-semibold ${received >= cashPart ? "text-blue-strong" : "text-danger"}`}>
                  <span>{received >= cashPart ? "Troco" : "Falta em dinheiro"}</span>
                  <span className="tabular">{currency(Math.abs(received - cashPart))}</span>
                </div>
              )}
            </div>

            {isBoletoEmission && cart.length > 0 && (
              <p className={`text-[13px] ${boletoProblem ? "text-warning" : "text-ink-muted"}`}>
                {boletoProblem ?? (
                  <>
                    O boleto sai na hora, com Pix junto. A venda vira <b className="text-success">Pago</b> sozinha quando o paciente pagar.
                  </>
                )}
              </p>
            )}
            {hasZeroPrice && cart.length > 0 && (
              <p className="text-[13px] text-warning">
                Defina o valor de: {cart.filter((l) => l.unitPrice <= 0).map((l) => l.name).join(", ")}.
              </p>
            )}

            {error && <p className="text-sm text-danger">{error}</p>}
            {successMsg && <p className="text-[15px] font-medium text-success">{successMsg}</p>}

            {lastBoleto && (
              <div className="space-y-2 rounded-xl bg-success-soft p-3 text-sm">
                <p className="font-medium text-success">Venda registrada e boleto emitido.</p>
                <div className="flex flex-wrap items-center gap-2">
                  <BoletoActions url={lastBoleto.url} barcode={lastBoleto.barcode} />
                  <WhatsAppLink
                    phone={lastBoleto.phone}
                    label="Enviar no WhatsApp"
                    className="!px-2.5 !py-1.5 !text-xs !rounded-md"
                    message={boletoWhatsAppMessage(lastBoleto.patientName, [lastBoleto])}
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || cart.length === 0 || hasZeroPrice || (isBoletoEmission && !!boletoProblem) || !splitOk}
              className="btn-primary !h-16 w-full !text-[18px] !font-bold"
            >
              {submitting
                ? "Finalizando..."
                : `${flow === "saida" ? "Registrar saída" : "Finalizar venda"}${cart.length > 0 ? ` · ${currency(total)}` : ""}`}
            </button>
          </aside>
        </div>
      </form>

      {detailEntry && (
        <RevenueDetailModal
          entry={detailEntry}
          onClose={() => setDetailEntry(null)}
          onCancelSale={detailEntry.kind === "sale" && isAdmin ? () => handleCancelSale(detailEntry._id) : undefined}
          onDeleteSale={detailEntry.kind === "sale" && isAdmin ? () => handleDeleteSale(detailEntry._id) : undefined}
          onChangeDueDate={(dueDate) => handleChangeDueDate(detailEntry._id, dueDate)}
          patientPhone={patients.find((p) => p.id === detailEntry.patientId)?.phone}
        />
      )}
    </div>
  );
}

// Detalhe de uma linha do histórico (venda OU cobrança de paciente) —
// abre ao clicar na linha da tabela. Pra "venda" mostra item a item e
// permite cancelar direto daqui; pra "cobrança" mostra a descrição e
// manda pra ficha do paciente (é lá que ela é editada/cancelada).
function RevenueDetailModal({
  entry,
  onClose,
  onCancelSale,
  onDeleteSale,
  onChangeDueDate,
  patientPhone,
}: {
  entry: RevenueEntry;
  onClose: () => void;
  onCancelSale?: () => void;
  onDeleteSale?: () => void;
  onChangeDueDate: (dueDate: string) => Promise<string | null>;
  patientPhone?: string;
}) {
  const KindIcon = kindIcons[entry.kind];
  const cancelled = entry.status === "cancelada";

  return (
    <Modal title={entry.patientName ?? "Venda avulsa"} onClose={onClose}>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium px-2 py-1 rounded-full bg-surface-soft text-ink-muted">
            <KindIcon size={12} />
            {kindLabels[entry.kind]}
          </span>
          <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${saleStatusStyles[entry.status]}`}>
            {saleStatusLabels[entry.status]}
          </span>
        </div>

        {entry.patientId && (
          <Link
            href={`/pacientes/${entry.patientId}`}
            className="inline-flex items-center gap-1 text-sm text-blue hover:underline"
          >
            Ver ficha do paciente <ExternalLink size={13} />
          </Link>
        )}

        <div>
          <p className="text-xs font-medium text-ink-muted mb-1.5">
            {entry.kind === "sale" ? "Itens" : "Descrição"}
          </p>
          {entry.items && entry.items.length > 0 ? (
            <ul className="text-sm divide-y divide-line-soft rounded-lg overflow-hidden">
              {entry.items.map((i, idx) => (
                <li key={idx} className="flex items-center justify-between px-3 py-2 bg-surface-soft">
                  <span className="text-ink-muted">
                    {i.quantity}× {i.name}
                  </span>
                  <span className="text-ink tabular">{currency(i.subtotal)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink">{entry.description}</p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <p className="text-xs text-ink-faint">Forma de pagamento</p>
            {entry.payments && entry.payments.length > 1 ? (
              <ul className="text-ink font-medium space-y-0.5">
                {entry.payments.map((p, i) => (
                  <li key={i} className="flex justify-between gap-2">
                    <span>{methodLabels[p.method] ?? p.method}</span>
                    <span className="tabular">{currency(p.amount)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-ink font-medium">{methodLabels[entry.method] ?? entry.method}</p>
            )}
          </div>
          <div>
            <p className="text-xs text-ink-faint">Data</p>
            <p className="text-ink font-medium">
              {new Date(entry.createdAt).toLocaleDateString("pt-BR", {
                day: "2-digit",
                month: "long",
                year: "numeric",
              })}{" "}
              às {new Date(entry.createdAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
            </p>
          </div>
        </div>

        {entry.boleto && !cancelled && <BoletoPanel entry={entry} onChangeDueDate={onChangeDueDate} patientPhone={patientPhone} />}

        {entry.discount ? (
          <div className="border-t border-line pt-3 space-y-1 text-sm">
            <div className="flex justify-between text-ink-muted">
              <span>Subtotal</span>
              <span className="tabular">{currency(entry.total + entry.discount)}</span>
            </div>
            <div className="flex justify-between text-success">
              <span>Desconto</span>
              <span className="tabular">− {currency(entry.discount)}</span>
            </div>
          </div>
        ) : null}

        <div className="flex items-center justify-between border-t border-line pt-4">
          <p className="text-ink-muted">Total</p>
          <p className="font-display text-xl font-semibold text-ink tabular">{currency(entry.total)}</p>
        </div>

        {onCancelSale && !cancelled && (
          <button
            onClick={onCancelSale}
            className="w-full inline-flex items-center justify-center gap-1.5 text-sm font-medium px-3 py-2 rounded-lg border border-danger/30 text-danger hover:bg-danger-soft transition-colors"
          >
            <Ban size={14} /> Cancelar venda
          </button>
        )}

        {onDeleteSale && (
          <button
            onClick={onDeleteSale}
            className="w-full inline-flex items-center justify-center gap-1.5 text-sm font-medium px-3 py-2 rounded-lg text-ink-faint hover:bg-danger-soft hover:text-danger transition-colors"
          >
            <Trash2 size={14} /> Excluir venda (lançada por engano)
          </button>
        )}
      </div>
    </Modal>
  );
}

// Bloco do boleto no detalhe da venda:
// - pago: mostra quando o paciente pagou e quanto caiu (já sem a tarifa);
// - pendente: link + linha digitável, aviso se venceu e "Alterar vencimento".
function BoletoPanel({
  entry,
  onChangeDueDate,
  patientPhone,
}: {
  entry: RevenueEntry;
  onChangeDueDate: (dueDate: string) => Promise<string | null>;
  patientPhone?: string;
}) {
  const boleto = entry.boleto!;
  const overdue = isBoletoOverdue(entry);
  const [editing, setEditing] = useState(false);
  const [newDate, setNewDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fmt = (d: string) => new Date(d).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

  if (entry.status === "pago") {
    return (
      <div className="rounded-lg bg-success-soft p-3 text-sm space-y-0.5">
        <p className="font-medium text-success">Boleto pago{boleto.paidAt ? ` em ${fmt(boleto.paidAt)}` : ""}</p>
        {typeof boleto.netValue === "number" && (
          <p className="text-xs text-ink-muted">
            Caiu no Asaas: <span className="tabular font-medium text-ink">{currency(boleto.netValue)}</span> (tarifa de{" "}
            {currency(Math.max(0, entry.total - boleto.netValue))})
          </p>
        )}
      </div>
    );
  }

  async function save() {
    if (!newDate) return;
    setSaving(true);
    setError(null);
    const err = await onChangeDueDate(newDate);
    setSaving(false);
    if (err) setError(err);
    else setEditing(false);
  }

  return (
    <div className={`rounded-lg p-3 space-y-2 text-sm ${overdue ? "bg-danger-soft" : "bg-surface-soft"}`}>
      <p className={`text-xs flex items-center gap-1 ${overdue ? "text-danger font-medium" : "text-ink-faint"}`}>
        {overdue && <AlertTriangle size={12} />}
        Boleto · {overdue ? "venceu" : "vence"} em {fmt(boleto.dueDate)}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <BoletoActions url={boleto.url} barcode={boleto.barcode} />
        <WhatsAppLink
          phone={patientPhone}
          label="Enviar no WhatsApp"
          className="!px-2.5 !py-1.5 !text-xs !rounded-md"
          message={boletoWhatsAppMessage(entry.patientName ?? "", [
            { amount: entry.total, dueDate: boleto.dueDate, url: boleto.url, barcode: boleto.barcode },
          ])}
        />
      </div>

      {editing ? (
        <div className="space-y-1.5 pt-1">
          <div className="flex items-center gap-2">
            <input
              type="date"
              className="input flex-1"
              min={todayISO()}
              value={newDate}
              onChange={(e) => setNewDate(e.target.value)}
            />
            <button type="button" onClick={save} disabled={!newDate || saving} className="btn-primary !w-auto px-3">
              {saving ? "Salvando..." : "Salvar"}
            </button>
            <button type="button" onClick={() => setEditing(false)} className="text-xs text-ink-faint hover:text-ink">
              Voltar
            </button>
          </div>
          <p className="text-[12px] text-ink-faint">
            O link do boleto continua o mesmo — a linha digitável muda, então copie de novo antes de reenviar.
          </p>
          {error && <p className="text-xs text-danger">{error}</p>}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-blue hover:underline"
        >
          <CalendarClock size={13} /> Alterar vencimento
        </button>
      )}
    </div>
  );
}

function defaultDueDate() {
  return new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
}

// Escolha de paciente digitando o nome (em vez de rolar um <select> com
// todos). Vazio = venda avulsa. Com boleto, marca quem não tem CPF.
// Marca no nome o trecho que bate com a busca (ignorando acento/maiúscula).
function highlight(name: string, query: string) {
  const q = normalize(query.trim());
  if (!q) return name;
  const idx = normalize(name).indexOf(q);
  if (idx < 0) return name;
  return (
    <>
      {name.slice(0, idx)}
      <mark className="rounded bg-blue/25 text-ink">{name.slice(idx, idx + q.length)}</mark>
      {name.slice(idx + q.length)}
    </>
  );
}

function PatientPicker({
  patients,
  value,
  onChange,
  warnNoCpf,
}: {
  patients: PatientOption[];
  value: string;
  onChange: (id: string) => void;
  warnNoCpf: boolean;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  // Item destacado na lista (setas ↑ ↓ do teclado + Enter escolhe).
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const selected = patients.find((p) => p.id === value);

  // Busca por NOME (sem ligar pra acento/maiúscula, qualquer parte do nome)
  // ou por TELEFONE (só os números). Sem nada digitado, mostra os primeiros
  // da lista pra pessoa já poder escolher clicando.
  const { results, total } = useMemo(() => {
    const raw = query.trim();
    const q = normalize(raw);
    const digits = raw.replace(/\D/g, "");
    const words = q.split(/\s+/).filter(Boolean);
    const list = !raw
      ? patients
      : patients.filter((p) => {
          const name = normalize(p.name);
          const byName = words.length > 0 && words.every((w) => name.includes(w));
          const byPhone = digits.length >= 3 && (p.phone ?? "").replace(/\D/g, "").includes(digits);
          return byName || byPhone;
        });
    return { results: list.slice(0, 30), total: list.length };
  }, [patients, query]);

  function pick(id: string) {
    onChange(id);
    setQuery("");
    setOpen(false);
    setActive(0);
  }

  if (selected) {
    return (
      <div className="flex items-center gap-3.5">
        <PatientAvatar name={selected.name} size={46} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[18px] font-semibold text-ink">{selected.name}</p>
          <p className="mt-0.5 text-[14px] text-ink-muted">
            {selected.phone && <span>{selected.phone} · </span>}
            {selected.hasCpf ? (
              <span className="text-success">✓ CPF cadastrado</span>
            ) : (
              <span className={warnNoCpf ? "font-medium text-warning" : "text-ink-faint"}>sem CPF{warnNoCpf ? " — precisa pra boleto" : ""}</span>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onChange("")}
          className="h-10 shrink-0 rounded-full border border-line px-4 text-sm font-medium text-ink hover:bg-surface-soft"
        >
          Trocar paciente
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <UserRound size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint pointer-events-none" />
      <input
        ref={inputRef}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((a) => Math.min(a + 1, results.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Escape") {
            setOpen(false);
          } else if (e.key === "Enter") {
            e.preventDefault(); // não finaliza a venda sem querer
            if (open && results[active]) pick(results[active].id);
          }
        }}
        placeholder="Nome ou telefone do paciente (ou venda avulsa)"
        className="input !pl-9 !pr-36"
        aria-label="Buscar paciente"
      />
      {/* Direita: limpar (quando tem texto) + botão LUPA que abre a busca */}
      <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-1">
        {query && (
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              setQuery("");
              setActive(0);
            }}
            className="rounded-md p-1.5 text-ink-faint hover:text-ink"
            aria-label="Limpar busca"
          >
            <X size={15} />
          </button>
        )}
        <button
          type="button"
          onMouseDown={(e) => {
            e.preventDefault();
            inputRef.current?.focus();
            setOpen(true);
          }}
          className="btn-primary !h-9 !rounded-lg !px-3 !text-[14px]"
          aria-label="Procurar paciente"
          title="Procurar paciente"
        >
          <Search size={16} strokeWidth={2.4} /> Procurar
        </button>
      </div>

      {open && (
        <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-xl border border-line bg-surface shadow-xl">
          <p className="border-b border-line px-3 py-2 text-[12px] text-ink-muted">
            {query.trim()
              ? total === 0
                ? "Nenhum paciente encontrado"
                : `${total} paciente${total > 1 ? "s" : ""} encontrado${total > 1 ? "s" : ""}${total > results.length ? ` — mostrando ${results.length}` : ""}`
              : `${patients.length} pacientes — digite pra filtrar`}
          </p>
          <ul className="max-h-72 overflow-y-auto py-1" role="listbox">
            {total === 0 ? (
              <li className="px-3 py-3 text-sm text-ink-faint">
                Confira a grafia ou busque pelo telefone. Sem paciente, a venda fica como <b>avulsa</b>.
              </li>
            ) : (
              results.map((p, idx) => (
                <li key={p.id} role="option" aria-selected={idx === active}>
                  <button
                    type="button"
                    // onMouseDown (e não onClick) roda ANTES do blur do input
                    // fechar a lista — senão o clique se perde.
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pick(p.id);
                    }}
                    onMouseEnter={() => setActive(idx)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm text-left ${idx === active ? "bg-surface-soft" : ""}`}
                  >
                    <PatientAvatar name={p.name} size={26} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] text-ink">{highlight(p.name, query)}</span>
                      {p.phone && <span className="block text-[12px] text-ink-faint">{p.phone}</span>}
                    </span>
                    {warnNoCpf && !p.hasCpf && <span className="text-[12px] text-warning">sem CPF</span>}
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

// Integração com o ASAAS (asaas.com) — serviço que emite BOLETO
// registrado (com Pix junto, no mesmo boleto) e avisa o ClinBox sozinho
// quando o paciente paga (ver src/app/api/asaas/webhook/route.ts).
//
// Configuração (.env.local e nas variáveis de ambiente da Vercel):
//   ASAAS_API_KEY        chave da API (Asaas → Integrações → Chave de API)
//   ASAAS_ENV            "sandbox" (teste, padrão) ou "production"
//   ASAAS_WEBHOOK_TOKEN  senha que você inventa e cola também no painel
//                        do Asaas ao cadastrar o webhook
//
// Em "sandbox" nada é cobrado de verdade: dá pra gerar boletos e simular
// o pagamento pelo próprio painel do Asaas de teste (sandbox.asaas.com).
// Pra ir pra produção é só trocar a chave e colocar ASAAS_ENV=production.

const BASE_URL =
  process.env.ASAAS_ENV === "production" ? "https://api.asaas.com/v3" : "https://api-sandbox.asaas.com/v3";

// A chave do Asaas começa com "$" — no .env.local ela precisa ir como
// "\$aact_..." (senão o Next tenta ler "$aact..." como variável). Aqui
// aceita as duas formas; na Vercel cola-se a chave normal, sem barra.
function apiKey() {
  return (process.env.ASAAS_API_KEY ?? "").trim().replace(/^\\\$/, "$");
}

export function asaasEnabled() {
  return Boolean(apiKey());
}

async function asaasFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      // O Asaas exige User-Agent em contas novas — sem ele, recusa a chamada.
      "User-Agent": "ClinBox",
      access_token: apiKey(),
      ...init.headers,
    },
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // O Asaas devolve { errors: [{ description }] } — repassa a mensagem
    // dele, que costuma ser clara ("CPF inválido", etc.).
    const msg = data?.errors?.[0]?.description ?? `Erro ${res.status} no Asaas`;
    throw new Error(msg);
  }
  return data as T;
}

// Cada paciente vira um "cliente" no Asaas (identificado pelo CPF).
// Procura primeiro pra não duplicar o cadastro a cada boleto.
async function findOrCreateCustomer(p: { id: string; name: string; cpf: string; email?: string; phone?: string }) {
  const cpf = p.cpf.replace(/\D/g, "");
  const found = await asaasFetch<{ data: { id: string }[] }>(`/customers?cpfCnpj=${cpf}`);
  if (found.data?.[0]) return found.data[0].id;

  const created = await asaasFetch<{ id: string }>("/customers", {
    method: "POST",
    body: JSON.stringify({
      name: p.name,
      cpfCnpj: cpf,
      email: p.email || undefined,
      mobilePhone: p.phone?.replace(/\D/g, "") || undefined,
      externalReference: p.id,
      // Quem manda o boleto pro paciente é a clínica (WhatsApp/impresso) —
      // não deixa o Asaas mandar e-mail/SMS por conta própria.
      notificationDisabled: true,
    }),
  });
  return created.id;
}

export type BoletoInfo = {
  asaasId: string;
  url: string; // página do Asaas com o boleto em PDF + QR code Pix
  barcode?: string; // linha digitável
  dueDate: Date;
};

export async function createBoleto(opts: {
  patient: { id: string; name: string; cpf: string; email?: string; phone?: string };
  value: number;
  dueDate: string; // "AAAA-MM-DD"
  description: string;
  externalReference: string; // ID da venda no ClinBox
}): Promise<BoletoInfo> {
  const customer = await findOrCreateCustomer(opts.patient);
  const payment = await asaasFetch<{ id: string; bankSlipUrl?: string; invoiceUrl: string }>("/payments", {
    method: "POST",
    body: JSON.stringify({
      customer,
      billingType: "BOLETO",
      value: Number(opts.value.toFixed(2)),
      dueDate: opts.dueDate,
      description: opts.description.slice(0, 500),
      externalReference: opts.externalReference,
    }),
  });

  return {
    asaasId: payment.id,
    url: payment.invoiceUrl ?? payment.bankSlipUrl,
    barcode: await fetchBarcode(payment.id),
    dueDate: new Date(`${opts.dueDate}T12:00:00`),
  };
}

// A linha digitável vem numa chamada separada. Se falhar (às vezes o
// banco ainda não registrou), o boleto continua válido pelo link.
async function fetchBarcode(asaasId: string) {
  try {
    const id = await asaasFetch<{ identificationField?: string }>(`/payments/${asaasId}/identificationField`);
    return id.identificationField;
  } catch {
    return undefined;
  }
}

// CARNÊ: N boletos mensais de uma vez. Um único pedido ao Asaas cria
// todas as parcelas (cada uma com seu boleto e vencimento, mês a mês a
// partir do 1º vencimento); ele divide o total e joga o centavo que
// sobrar na última parcela. Devolve as parcelas em ordem.
export async function createBoletoInstallments(opts: {
  patient: { id: string; name: string; cpf: string; email?: string; phone?: string };
  totalValue: number;
  count: number; // 2 a 12
  firstDueDate: string; // "AAAA-MM-DD"
  description: string;
  externalReference: string;
}): Promise<{ installmentId: string; parcels: (BoletoInfo & { number: number; value: number })[] }> {
  const customer = await findOrCreateCustomer(opts.patient);
  const first = await asaasFetch<{ installment: string }>("/payments", {
    method: "POST",
    body: JSON.stringify({
      customer,
      billingType: "BOLETO",
      installmentCount: opts.count,
      totalValue: Number(opts.totalValue.toFixed(2)),
      dueDate: opts.firstDueDate,
      description: opts.description.slice(0, 500),
      externalReference: opts.externalReference,
    }),
  });

  type AsaasPayment = {
    id: string;
    value: number;
    dueDate: string;
    installmentNumber?: number;
    invoiceUrl: string;
    bankSlipUrl?: string;
  };
  const list = await asaasFetch<{ data: AsaasPayment[] }>(`/payments?installment=${first.installment}&limit=100`);
  const sorted = [...list.data].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const barcodes = await Promise.all(sorted.map((p) => fetchBarcode(p.id)));

  return {
    installmentId: first.installment,
    parcels: sorted.map((p, i) => ({
      number: p.installmentNumber ?? i + 1,
      value: p.value,
      asaasId: p.id,
      url: p.invoiceUrl ?? p.bankSlipUrl ?? "",
      barcode: barcodes[i],
      dueDate: new Date(`${p.dueDate}T12:00:00`),
    })),
  };
}

// Paciente pagou na clínica (dinheiro, cartão...) uma parcela que tinha
// boleto: avisa o Asaas, senão o boleto continua "em aberto" e o
// paciente ainda conseguiria pagar de novo.
export async function markBoletoReceivedInCash(asaasId: string, value: number, paymentDate: string) {
  await asaasFetch(`/payments/${asaasId}/receiveInCash`, {
    method: "POST",
    body: JSON.stringify({ paymentDate, value: Number(value.toFixed(2)), notifyCustomer: false }),
  });
}

// Muda o vencimento da MESMA cobrança (o link continua o mesmo, mas a
// linha digitável muda — por isso devolve a nova). O Asaas só deixa
// alterar cobrança ainda não paga.
export async function updateBoletoDueDate(asaasId: string, dueDate: string, value: number) {
  await asaasFetch(`/payments/${asaasId}`, {
    method: "PUT",
    body: JSON.stringify({ billingType: "BOLETO", value: Number(value.toFixed(2)), dueDate }),
  });
  return fetchBarcode(asaasId);
}

// Cancela (remove) o boleto no Asaas — chamado ao cancelar ou excluir a
// venda, pra o paciente não conseguir mais pagar um boleto que não vale.
// O Asaas recusa se o boleto já foi pago — aí o erro sobe pra quem chamou.
export async function cancelBoleto(asaasId: string) {
  await asaasFetch(`/payments/${asaasId}`, { method: "DELETE" });
}

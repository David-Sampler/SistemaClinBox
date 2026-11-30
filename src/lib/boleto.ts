// Funções de boleto que rodam na TELA (client) — ficam fora de
// src/lib/revenue.ts e src/lib/asaas.ts porque aqueles usam Mongoose /
// chave secreta do Asaas, que não podem ir pro navegador.

// Data de hoje no fuso de Brasília, no formato "AAAA-MM-DD".
export function todayISO() {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
}

export function toISODateBR(date: string | Date) {
  return new Date(date).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
}

// Vencido = ainda pendente e a data de vencimento já passou (o próprio
// dia do vencimento ainda conta como "no prazo").
export function isBoletoOverdue(entry: { status?: string; boleto?: { dueDate: string } }): boolean {
  if (entry.status !== "pendente" || !entry.boleto) return false;
  return toISODateBR(entry.boleto.dueDate) < todayISO();
}

// Mensagem de WhatsApp com o(s) boleto(s), pro botão "Enviar no WhatsApp"
// (a clínica manda pelo próprio WhatsApp — sem custo de envio do Asaas).
// Com 1 boleto: valor, vencimento, link e linha digitável. Com vários
// (carnê): uma linha por parcela, cada uma com o seu link.
export function boletoWhatsAppMessage(
  patientName: string,
  boletos: { number?: number; total?: number; amount: number; dueDate: string | Date; url: string; barcode?: string }[]
) {
  const first = patientName.trim().split(/\s+/)[0];
  const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const date = (d: string | Date) => new Date(d).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

  if (boletos.length === 1) {
    const b = boletos[0];
    const parcela = b.total && b.total > 1 ? ` da parcela ${b.number}/${b.total}` : "";
    return [
      `Olá, ${first}! Segue o boleto${parcela} no valor de ${money(b.amount)}, com vencimento em ${date(b.dueDate)}:`,
      b.url,
      ...(b.barcode ? ["", `Linha digitável: ${b.barcode}`] : []),
      "",
      "Pelo mesmo link também dá pra pagar com Pix. Qualquer dúvida, é só chamar!",
    ].join("\n");
  }

  return [
    `Olá, ${first}! Seguem os boletos do seu tratamento (${boletos.length}x):`,
    "",
    ...boletos.map((b) => `${b.number}/${b.total} · ${money(b.amount)} · vence ${date(b.dueDate)}\n${b.url}`),
    "",
    "Em cada link também dá pra pagar com Pix. Qualquer dúvida, é só chamar!",
  ].join("\n");
}

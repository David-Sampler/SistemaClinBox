// Teste rápido da conexão com o Asaas — NÃO mexe no banco do ClinBox.
// Uso: npx tsx scripts/asaas-check.ts
//      npx tsx scripts/asaas-check.ts --boleto   (emite 1 boleto de teste de R$ 10)
//
// --boleto só roda em sandbox (dinheiro fictício). Usa um CPF de teste
// válido; o boleto aparece no painel de sandbox.asaas.com → Cobranças.
import { config } from "dotenv";
config({ path: ".env.local" });

async function main() {
  const key = (process.env.ASAAS_API_KEY ?? "").trim().replace(/^\\\$/, "$");
  const env = process.env.ASAAS_ENV === "production" ? "production" : "sandbox";
  if (!key) {
    console.error("✗ ASAAS_API_KEY está vazia no .env.local");
    process.exit(1);
  }
  console.log(`Ambiente: ${env}`);

  // Importa depois do dotenv, porque asaas.ts lê o ambiente ao carregar.
  const { createBoleto, cancelBoleto, createBoletoInstallments } = await import("../src/lib/asaas");
  const base = env === "production" ? "https://api.asaas.com/v3" : "https://api-sandbox.asaas.com/v3";

  const res = await fetch(`${base}/myAccount`, { headers: { access_token: key, "User-Agent": "ClinBox" } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`✗ Chave recusada (${res.status}):`, data?.errors?.[0]?.description ?? data);
    process.exit(1);
  }
  console.log(`✓ Conectado à conta: ${data.name ?? data.email ?? "(sem nome)"}`);

  // --carne: emite um carnê de 3x R$ 100 (sandbox) e cancela em seguida.
  if (process.argv.includes("--carne")) {
    if (env !== "sandbox") throw new Error("--carne só roda em sandbox");
    const first = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    const r = await createBoletoInstallments({
      patient: { id: "teste-clinbox", name: "Paciente Teste ClinBox", cpf: "24971563792" },
      totalValue: 300,
      count: 3,
      firstDueDate: first,
      description: "Carnê de teste do ClinBox",
      externalReference: "teste-clinbox",
    });
    console.log(`✓ Carnê emitido (parcelamento ${r.installmentId}):`);
    for (const p of r.parcels) {
      console.log(`  ${p.number}/3  vence ${p.dueDate.toISOString().slice(0, 10)}  R$ ${p.value}  linha: ${p.barcode ? "ok" : "—"}  ${p.url}`);
    }
    for (const p of r.parcels) await cancelBoleto(p.asaasId);
    console.log("✓ As 3 parcelas de teste foram canceladas de novo");
    return;
  }

  if (!process.argv.includes("--boleto")) return;
  if (env !== "sandbox") {
    console.error("✗ --boleto só roda em sandbox, pra não gerar cobrança real.");
    process.exit(1);
  }

  const due = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
  const boleto = await createBoleto({
    patient: { id: "teste-clinbox", name: "Paciente Teste ClinBox", cpf: "24971563792" },
    value: 10,
    dueDate: due,
    description: "Boleto de teste do ClinBox",
    externalReference: "teste-clinbox",
  });
  console.log("✓ Boleto emitido:");
  console.log("  id:     ", boleto.asaasId);
  console.log("  link:   ", boleto.url);
  console.log("  linha:  ", boleto.barcode ?? "(ainda não disponível)");
  console.log("  vence:  ", due);

  if (process.argv.includes("--cancelar")) {
    await cancelBoleto(boleto.asaasId);
    console.log("✓ Boleto cancelado de novo (teste de cancelamento ok)");
  }
}

main().catch((err) => {
  console.error("✗", err instanceof Error ? err.message : err);
  process.exit(1);
});

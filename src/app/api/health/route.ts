// Rota de "ping": só confirma que o sistema está no ar, sem consultar o
// banco nem fazer nenhum trabalho de verdade. Existe pra um serviço
// externo de cron (ex: cron-job.org) bater aqui a cada poucos minutos e
// manter essa função "quente" na Vercel — assim quem usa o ClinBox de
// verdade não sente o atraso do primeiro pedido depois de um tempo
// parado (o "cold start" do modelo serverless).
export async function GET() {
  return Response.json({ status: "ok" });
}

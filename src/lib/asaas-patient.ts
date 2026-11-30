// Busca o paciente no banco e confere se dá pra emitir boleto pra ele
// (o Asaas exige nome + CPF válido). Usado por Vendas e pelo carnê da
// ficha do paciente — devolve uma mensagem pronta pra tela se faltar algo.
import { Patient } from "@/models/Patient";

export type BoletoPatient = { id: string; name: string; cpf: string; email?: string; phone?: string };

export async function loadBoletoPatient(
  patientId: string | undefined
): Promise<{ patient: BoletoPatient; error?: never } | { patient?: never; error: string }> {
  if (!patientId) return { error: "Boleto precisa de um paciente cadastrado (com CPF)." };
  const p = await Patient.findById(patientId).select("name cpf email phone").lean();
  if (!p) return { error: "Paciente não encontrado" };
  if (!p.cpf || p.cpf.replace(/\D/g, "").length !== 11) {
    return { error: `Cadastre o CPF de ${p.name} na ficha do paciente antes de emitir o boleto.` };
  }
  return { patient: { id: String(p._id), name: p.name, cpf: p.cpf, email: p.email, phone: p.phone } };
}

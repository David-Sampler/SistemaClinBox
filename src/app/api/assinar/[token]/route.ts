// ASSINATURA DO TERMO PELO PACIENTE (POST, rota PÚBLICA — quem chama é o
// paciente, sem login). A segurança vem do código do link: só quem
// recebeu o link consegue assinar, ele expira, vale uma vez só, e pede
// os 3 últimos dígitos do CPF (com limite de tentativas).
//
// Recebe { signature: "data:image/png;base64,...", cpfLast3, accepted }.
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { ClinicDocument } from "@/models/ClinicDocument";
import { Patient } from "@/models/Patient";
import { uploadBlob } from "@/lib/blob";
import { hashContent, hashSignToken, MAX_CPF_ATTEMPTS } from "@/lib/sign-token";

type Params = { params: Promise<{ token: string }> };

const MAX_SIGNATURE_BYTES = 600 * 1024; // uma assinatura em PNG fica bem abaixo disso

export async function POST(req: NextRequest, { params }: Params) {
  const { token } = await params;
  const body = await req.json().catch(() => ({}));

  await connectDB();
  const doc = await ClinicDocument.findOne({ signTokenHash: hashSignToken(token), type: "termo" });
  if (!doc || doc.signature || !doc.signTokenExpiresAt || doc.signTokenExpiresAt < new Date()) {
    return NextResponse.json({ error: "Este link não é mais válido. Peça um novo à clínica." }, { status: 410 });
  }
  if ((doc.signAttempts ?? 0) >= MAX_CPF_ATTEMPTS) {
    return NextResponse.json({ error: "Muitas tentativas. Peça um novo link à clínica." }, { status: 429 });
  }
  if (body.accepted !== true) {
    return NextResponse.json({ error: "Marque que leu e concorda com o termo." }, { status: 400 });
  }

  // Confirmação de identidade pelos 3 últimos dígitos do CPF (quando o
  // paciente tem CPF cadastrado).
  const patient = await Patient.findById(doc.patient).select("cpf").lean();
  const cpfDigits = (patient?.cpf ?? "").replace(/\D/g, "");
  const cpfRequired = cpfDigits.length === 11;
  if (cpfRequired && String(body.cpfLast3 ?? "").replace(/\D/g, "") !== cpfDigits.slice(-3)) {
    doc.signAttempts = (doc.signAttempts ?? 0) + 1;
    await doc.save();
    const left = MAX_CPF_ATTEMPTS - doc.signAttempts;
    return NextResponse.json(
      { error: left > 0 ? `Os dígitos do CPF não conferem. Restam ${left} tentativa(s).` : "Muitas tentativas. Peça um novo link à clínica." },
      { status: 400 }
    );
  }

  const match = typeof body.signature === "string" && body.signature.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return NextResponse.json({ error: "Faça a assinatura no quadro." }, { status: 400 });
  const png = Buffer.from(match[1], "base64");
  if (png.length < 200 || png.length > MAX_SIGNATURE_BYTES) {
    return NextResponse.json({ error: "Assinatura inválida. Tente de novo." }, { status: 400 });
  }

  const blob = await uploadBlob(`signatures/${doc._id}`, png, "image/png");
  const forwarded = req.headers.get("x-forwarded-for");

  doc.signature = {
    blobUrl: blob.url,
    signedAt: new Date(),
    ip: forwarded?.split(",")[0].trim() || req.headers.get("x-real-ip") || undefined,
    userAgent: req.headers.get("user-agent")?.slice(0, 300) || undefined,
    method: doc.signMethod ?? "link",
    cpfConfirmed: cpfRequired,
    contentHash: hashContent(doc.content ?? ""),
  };
  // Link usado: não vale mais.
  doc.signTokenHash = undefined;
  doc.signTokenExpiresAt = undefined;
  await doc.save();

  return NextResponse.json({ ok: true });
}

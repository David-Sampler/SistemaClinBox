// GERAR LINK DE ASSINATURA de um termo (POST { method: "tablet" | "link" }).
// Usado pelos dois botões da ficha: "Assinar no tablet" (abre o link
// aqui mesmo, em tela cheia) e "Enviar no WhatsApp" (manda o link pro
// paciente). Cada chamada gera um código NOVO e invalida o anterior —
// reenviar o link é só chamar de novo.
import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/db";
import { ClinicDocument } from "@/models/ClinicDocument";
import { requireSession } from "@/lib/api-auth";
import { newSignToken, SIGN_LINK_DAYS } from "@/lib/sign-token";

type Params = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, { params }: Params) {
  const { error } = await requireSession();
  if (error) return error;

  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const method = body.method === "tablet" ? "tablet" : "link";

  await connectDB();
  const doc = await ClinicDocument.findById(id);
  if (!doc || doc.type !== "termo") return NextResponse.json({ error: "Termo não encontrado" }, { status: 404 });
  if (doc.signature) return NextResponse.json({ error: "Este termo já foi assinado" }, { status: 409 });

  const { token, hash, expiresAt } = newSignToken();
  doc.signTokenHash = hash;
  doc.signTokenExpiresAt = expiresAt;
  doc.signMethod = method;
  doc.signAttempts = 0;
  await doc.save();

  return NextResponse.json({ path: `/assinar/${token}`, expiresAt, days: SIGN_LINK_DAYS });
}

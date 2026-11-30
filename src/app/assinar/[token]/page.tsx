// Página PÚBLICA onde o PACIENTE lê e assina um termo — a mesma página
// serve pros dois jeitos: aberta no tablet da clínica ("modo paciente",
// sem o menu do sistema) ou pelo link que a clínica manda no WhatsApp.
// Fica fora do grupo "(dashboard)" (sem barra lateral) e liberada no
// src/proxy.ts; quem garante o acesso é o código do link.
import { connectDB } from "@/lib/db";
import { ClinicDocument } from "@/models/ClinicDocument";
import { Patient } from "@/models/Patient";
import { getClinicBranding } from "@/lib/clinic-branding";
import { hashSignToken } from "@/lib/sign-token";
import { SignTermForm } from "@/components/sign-term-form";

type Props = { params: Promise<{ token: string }> };

export const metadata = { title: "Assinatura de termo", robots: { index: false, follow: false } };

export default async function SignTermPage({ params }: Props) {
  const { token } = await params;
  await connectDB();
  const [branding, doc] = await Promise.all([
    getClinicBranding(),
    ClinicDocument.findOne({ signTokenHash: hashSignToken(token), type: "termo" }).lean(),
  ]);

  const valid = doc && !doc.signature && doc.signTokenExpiresAt && new Date(doc.signTokenExpiresAt) > new Date();
  const patient = valid ? await Patient.findById(doc.patient).select("name cpf").lean() : null;
  const firstName = patient?.name?.split(" ")[0] ?? "";
  const cpfRequired = (patient?.cpf ?? "").replace(/\D/g, "").length === 11;
  const clinicName = branding.name && branding.name !== "Minha Clínica" ? branding.name : "Clínica";

  return (
    <div className="min-h-screen bg-[#f3f7fa] text-[#1b2a35]">
      <header className="flex flex-col items-center gap-1 border-b-[3px] border-[#3699cc] bg-white px-4 py-4">
        {branding.logoDataUri ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={branding.logoDataUri} alt={clinicName} className="h-14 w-auto max-w-[260px] object-contain" />
        ) : (
          <p className="text-lg font-semibold">{clinicName}</p>
        )}
        <p className="text-sm text-[#55687a]">Termo para assinatura</p>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6">
        {!valid ? (
          <div className="mx-auto max-w-md rounded-2xl bg-white p-8 text-center shadow-sm">
            <p className="text-lg font-semibold">Este link não é mais válido</p>
            <p className="mt-2 text-[15px] text-[#55687a]">
              Ele pode ter expirado ou o termo já foi assinado. Se precisar, peça um novo link à clínica.
            </p>
          </div>
        ) : (
          <SignTermForm
            token={token}
            title={doc.title ?? "Termo"}
            content={doc.content ?? ""}
            firstName={firstName}
            cpfRequired={cpfRequired}
            tablet={doc.signMethod === "tablet"}
            logoDataUri={branding.logoDataUri}
          />
        )}
      </main>
    </div>
  );
}

// Middleware = código que roda ANTES de toda requisição chegar às páginas,
// dentro do Edge Runtime (um ambiente mais restrito que o Node.js normal).
// Aqui usamos para "trancar a porta": se o usuário não estiver logado,
// ele é redirecionado para /login antes de conseguir ver qualquer página do sistema.
//
// Importamos de "@/auth.config" (não de "@/auth") porque esse arquivo é
// livre de bibliotecas Node-only como bcrypt/mongoose, que quebrariam no Edge Runtime.
import NextAuth from "next-auth";
import { authConfig } from "@/auth.config";
import { NextResponse } from "next/server";

const { auth } = NextAuth(authConfig);

// Páginas que qualquer pessoa (mesmo sem login) pode acessar
const PUBLIC_PATHS = ["/login", "/esqueci-senha", "/redefinir-senha"];

export default auth((req) => {
  const isPublic = PUBLIC_PATHS.some((path) => req.nextUrl.pathname.startsWith(path));
  const isApiAuth = req.nextUrl.pathname.startsWith("/api/auth");
  // Webhook do WhatsApp: quem chama é o Meta, não um usuário logado no
  // ClinBox — a segurança dele vem da verificação de token/assinatura
  // feita dentro da própria rota (src/app/api/whatsapp/webhook/route.ts).
  const isWhatsAppWebhook = req.nextUrl.pathname.startsWith("/api/whatsapp/webhook");
  // Ping de monitoramento (ver src/app/api/health/route.ts): quem chama é
  // um serviço de cron externo, não uma pessoa logada — e ele não expõe
  // nenhum dado, só confirma que o sistema está no ar.
  const isHealthCheck = req.nextUrl.pathname.startsWith("/api/health");
  // Webhook do Asaas (boleto pago): quem chama é o Asaas — a segurança vem
  // do token conferido em src/app/api/asaas/webhook/route.ts.
  const isAsaasWebhook = req.nextUrl.pathname.startsWith("/api/asaas/webhook");
  // Assinatura de termo pelo PACIENTE (tablet da clínica ou link no
  // WhatsApp): sem login — o acesso é pelo código secreto do link,
  // conferido em src/app/assinar/[token] e src/app/api/assinar/[token].
  const isTermSigning =
    req.nextUrl.pathname.startsWith("/assinar/") || req.nextUrl.pathname.startsWith("/api/assinar/");

  if (isPublic || isApiAuth || isWhatsAppWebhook || isHealthCheck || isAsaasWebhook || isTermSigning) return NextResponse.next();

  // Se não há sessão (usuário não logado), manda para o login,
  // guardando a página que ele tentou acessar para voltar depois do login.
  if (!req.auth) {
    const loginUrl = new URL("/login", req.nextUrl.origin);
    loginUrl.searchParams.set("callbackUrl", req.nextUrl.pathname);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
});

export const config = {
  // manifest.webmanifest/icon/apple-icon precisam ficar de fora do login
  // obrigatório: são os arquivos que o navegador/celular busca pra saber
  // se pode oferecer "Instalar app" (ver src/app/manifest.ts) — teriam
  // que funcionar mesmo pra quem ainda não fez login, senão o Chrome/iOS
  // recebe a página de login no lugar do manifesto e a instalação falha.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|icon|apple-icon).*)"],
};

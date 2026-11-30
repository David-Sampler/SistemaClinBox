// Código do LINK DE ASSINATURA de termo (/assinar/<código>). Só o hash
// sha256 do código vai pro banco: quem tiver acesso ao banco não
// consegue montar um link válido, e o código em si só existe no link
// enviado ao paciente (ou aberto no tablet da clínica).
import crypto from "crypto";

export const SIGN_LINK_DAYS = 7;
export const MAX_CPF_ATTEMPTS = 5;

export function newSignToken() {
  const token = crypto.randomBytes(24).toString("base64url");
  return { token, hash: hashSignToken(token), expiresAt: new Date(Date.now() + SIGN_LINK_DAYS * 864e5) };
}

export function hashSignToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function hashContent(text: string) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

// MODELOS DE TERMO (consentimento, uso de imagem, LGPD...) — o texto
// inicial que aparece ao criar um termo na ficha do paciente (aba
// "Atestados, receitas e termos"). A pessoa pode editar o texto antes de
// mandar assinar; o que o paciente assina é exatamente o texto salvo.
//
// ATENÇÃO: são modelos GENÉRICOS de ponto de partida. A clínica deve
// revisar com um advogado / conforme orientações do CRO e trocar pelo
// texto oficial dela antes de usar com pacientes.
//
// Sem CPF no texto de propósito: o termo também abre por um link
// enviado no WhatsApp, e se esse link vazar o CPF não fica exposto —
// o CPF sai só na versão impressa, na caixa de dados do paciente.
// Arquivo sem código de servidor: usado na tela e na API.

export type TermTemplateKey = "tratamento" | "cirurgia" | "imagem" | "lgpd";

export const TERM_TEMPLATES: Record<TermTemplateKey, { title: string; body: string; needsProcedure: boolean }> = {
  tratamento: {
    title: "Termo de consentimento para tratamento odontológico",
    needsProcedure: true,
    body: `Eu, {paciente}, declaro que fui informado(a) de forma clara e compreensível pelo(a) profissional {profissional} sobre o tratamento proposto: {procedimento}.

Recebi explicações sobre o diagnóstico, os objetivos do tratamento, as etapas previstas, os possíveis riscos e desconfortos, as alternativas existentes (inclusive a de não realizar o tratamento) e os cuidados que devo seguir antes e depois de cada sessão.

Estou ciente de que o resultado depende também da minha colaboração, do comparecimento às consultas e do seguimento das orientações recebidas, e de que imprevistos podem exigir mudanças no plano de tratamento, que me serão comunicadas.

Tive a oportunidade de esclarecer minhas dúvidas e, de forma livre e consciente, AUTORIZO a realização do tratamento descrito acima. Sei que posso revogar este consentimento a qualquer momento antes do procedimento.`,
  },
  cirurgia: {
    title: "Termo de consentimento para procedimento cirúrgico",
    needsProcedure: true,
    body: `Eu, {paciente}, declaro que fui informado(a) pelo(a) profissional {profissional} sobre o procedimento cirúrgico: {procedimento}.

Fui esclarecido(a) sobre a indicação do procedimento, a anestesia que será utilizada, os riscos possíveis (como dor, inchaço, sangramento, hematoma, infecção, alteração temporária de sensibilidade e outras complicações descritas pelo profissional), as alternativas de tratamento e os cuidados pós-operatórios.

Informei corretamente meu histórico de saúde, alergias e medicamentos em uso, e me comprometo a seguir as orientações e a comparecer aos retornos.

Tive a oportunidade de esclarecer minhas dúvidas e AUTORIZO a realização do procedimento descrito acima.`,
  },
  imagem: {
    title: "Termo de autorização de uso de imagem",
    needsProcedure: false,
    body: `Eu, {paciente}, AUTORIZO {clinica} a registrar fotografias e imagens (incluindo fotos intraorais, do sorriso e do rosto, antes, durante e depois do tratamento) para fins de documentação clínica no meu prontuário.

( ) Autorizo também o uso dessas imagens, sem identificação do meu nome, para fins educativos e de divulgação dos trabalhos da clínica (redes sociais, site e material informativo).

Estou ciente de que esta autorização é gratuita e de que posso revogá-la a qualquer momento, por escrito, sem que isso afete meu atendimento. Imagens já publicadas antes da revogação poderão permanecer onde foram divulgadas.`,
  },
  lgpd: {
    title: "Termo de consentimento para tratamento de dados pessoais (LGPD)",
    needsProcedure: false,
    body: `Eu, {paciente}, autorizo {clinica} a coletar, armazenar e utilizar meus dados pessoais e dados de saúde (como identificação, contato, anamnese, exames, imagens e registros do prontuário) para a prestação dos serviços odontológicos, o agendamento e o contato sobre consultas, a emissão de documentos e cobranças, e o cumprimento de obrigações legais e regulatórias.

Fui informado(a) de que meus dados são tratados com sigilo, acessados apenas pela equipe autorizada, guardados pelo prazo exigido para prontuários e não serão vendidos ou compartilhados para fins de marketing de terceiros.

Sei que posso, a qualquer momento, solicitar acesso, correção ou informações sobre o uso dos meus dados, nos termos da Lei nº 13.709/2018 (LGPD), e revogar este consentimento naquilo que não for obrigatório por lei.`,
  },
};

// Troca os {campos} do modelo pelos dados do paciente/atendimento.
export function fillTermTemplate(
  key: TermTemplateKey,
  data: { paciente: string; profissional: string; procedimento?: string; clinica: string }
) {
  return TERM_TEMPLATES[key].body
    .replaceAll("{paciente}", data.paciente)
    .replaceAll("{profissional}", data.profissional || "[profissional responsável]")
    .replaceAll("{procedimento}", data.procedimento?.trim() || "[descreva o procedimento]")
    .replaceAll("{clinica}", data.clinica);
}

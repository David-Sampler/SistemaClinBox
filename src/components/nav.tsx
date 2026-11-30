// Barra de navegação, visível em todas as páginas depois do login.
// COMPUTADOR: barra lateral estreita só com ícones (abaixo).
// CELULAR: barra fixa EMBAIXO, como num aplicativo — 4 atalhos + "Mais"
// (ver MobileTabBar no fim do arquivo). Antes, no celular, os 10 ícones
// ficavam numa faixa no topo que precisava ser arrastada pro lado.
// Estreita e só com ícones (como softwares clínicos de consultório) — o
// nome de cada seção aparece como dica ao passar o mouse, para não gastar
// espaço horizontal que a tela de trabalho (odontograma, tabelas) precisa.
// Sua cor é fixa por tema (não muda com claro/escuro do sistema
// operacional) — no tema "Azul-saúde" ela é escura, no tema "Clínica
// moderna" ela é clara; ver ThemeToggle e src/app/globals.css.
"use client";

import Link from "next/link";
import { useState } from "react";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { LayoutDashboard, Users, CalendarDays, Wallet, ShoppingCart, Stethoscope, UserCog, Settings, LogOut, Menu, X } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { usePermission } from "@/components/permissions-provider";

const links = [
  { href: "/", label: "Início", icon: LayoutDashboard },
  { href: "/pacientes", label: "Pacientes", icon: Users },
  { href: "/agenda", label: "Agenda", icon: CalendarDays },
  { href: "/financeiro", label: "Financeiro", icon: Wallet },
  // "Nova venda" = só a comanda (sem os totais da clínica); histórico e
  // painel de vendas ficam no Financeiro.
  { href: "/vendas", label: "Nova venda", icon: ShoppingCart },
  { href: "/servicos", label: "Serviços", icon: Stethoscope },
  { href: "/equipe", label: "Equipe", icon: UserCog },
  { href: "/configuracoes", label: "Configurações", icon: Settings },
];

// userId/userRole não são mais usados aqui (o avatar da barra lateral
// foi removido — ver comentário mais abaixo), mas continuam no tipo
// pra não precisar mudar quem chama <Nav> em src/app/(dashboard)/layout.tsx.
export function Nav({
  userName,
}: {
  userId: string;
  userName: string;
  userRole: string;
}) {
  const pathname = usePathname();
  // Sem acesso ao Financeiro (Equipe → Permissões), o item some do menu.
  const canFinance = usePermission("finance");
  const visibleLinks = links.filter((l) => l.href !== "/financeiro" || canFinance);

  return (
    <>
    <MobileTabBar links={visibleLinks} pathname={pathname} />
    {/* md:pb-16 (bem mais que o padding de cima) é de propósito: em modo
    // de desenvolvimento, o indicador do próprio Next.js fica fixo no
    // canto inferior esquerdo da tela e cobria o botão "Sair" quando ele
    // ficava colado no rodapé — esse respiro extra evita a sobreposição. */}
    <aside className="print:hidden hidden md:flex w-[76px] shrink-0 bg-sidebar flex-col items-center h-screen sticky top-0 pt-5 pb-16">
      <Link href="/" className="shrink-0">
        <span className="w-9 h-9 rounded-lg bg-blue-soft text-sidebar-active-text flex items-center justify-center font-display font-semibold">
          C
        </span>
      </Link>

      <nav className="flex-1 flex md:flex-col items-center gap-1 mx-4 md:mx-0 md:mt-8 overflow-x-auto">
        {visibleLinks.map(({ href, label, icon: Icon }) => {
          // marca o link ativo comparando com a rota atual
          const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
          return (
            <NavItem key={href} href={href} label={label} active={active}>
              <Icon size={19} strokeWidth={2} />
            </NavItem>
          );
        })}
      </nav>

      <div className="flex md:flex-col items-center gap-1 shrink-0">
        {/* A foto+nome de quem está logado já aparece sempre visível no
            topo da página (UserMenu) — repetir aqui, só no hover, era
            redundante (e a versão daqui não atualizava sozinha depois
            de trocar a foto). Removido de propósito. */}
        <ThemeToggle />

        {/* Separador antes de Sair — deixa claro que é uma ação diferente
            das outras (não é mais uma seção do sistema, é sair dele) */}
        <div className="h-6 w-px md:h-px md:w-8 bg-sidebar-line mx-1 md:mx-0 md:my-1" />

        <NavItem
          onClick={() => signOut({ callbackUrl: "/login" })}
          label="Sair"
          danger
        >
          <LogOut size={18} />
        </NavItem>
      </div>
    </aside>
    </>
  );
}

const isActive = (href: string, pathname: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

// Os 4 que ficam sempre na barra do celular — o resto vai pro "Mais".
const MOBILE_MAIN = ["/", "/pacientes", "/agenda", "/vendas"];

function MobileTabBar({ links: all, pathname }: { links: typeof links; pathname: string }) {
  const [moreOpen, setMoreOpen] = useState(false);
  const main = MOBILE_MAIN.map((h) => all.find((l) => l.href === h)).filter((l): l is (typeof links)[number] => !!l);
  const rest = all.filter((l) => !MOBILE_MAIN.includes(l.href));
  const moreActive = rest.some((l) => isActive(l.href, pathname));

  const itemClass = (active: boolean) =>
    `flex flex-col items-center justify-center gap-1 min-h-[56px] rounded-xl text-[11px] font-medium transition-colors ${
      active ? "bg-sidebar-active text-sidebar-active-text" : "text-sidebar-text-muted"
    }`;

  return (
    <div className="print:hidden md:hidden">
      {moreOpen && (
        <>
          <button
            aria-label="Fechar menu"
            onClick={() => setMoreOpen(false)}
            className="fixed inset-0 z-40 bg-ink/40 backdrop-blur-[2px]"
          />
          <div className="fixed inset-x-3 bottom-[calc(76px+env(safe-area-inset-bottom))] z-50 rounded-2xl bg-sidebar p-2 shadow-2xl">
            {rest.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                onClick={() => setMoreOpen(false)}
                className={`flex items-center gap-3 rounded-xl px-4 min-h-[52px] text-[15px] font-medium ${
                  isActive(href, pathname) ? "bg-sidebar-active text-sidebar-active-text" : "text-sidebar-text"
                }`}
              >
                <Icon size={20} /> {label}
              </Link>
            ))}
            <div className="my-1 h-px bg-sidebar-line" />
            <div className="flex items-center justify-between px-2">
              <div className="flex items-center gap-2 text-[15px] text-sidebar-text">
                <ThemeToggle /> Tema
              </div>
              <button
                onClick={() => signOut({ callbackUrl: "/login" })}
                className="flex items-center gap-2 rounded-xl px-3 min-h-[48px] text-[15px] font-medium text-danger"
              >
                <LogOut size={18} /> Sair
              </button>
            </div>
          </div>
        </>
      )}

      <nav
        aria-label="Menu principal"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 gap-1 border-t border-sidebar-line bg-sidebar px-2 pt-2 pb-[calc(8px+env(safe-area-inset-bottom))]"
      >
        {main.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} onClick={() => setMoreOpen(false)} className={itemClass(isActive(href, pathname))}>
            <Icon size={21} />
            <span className="leading-none">{label}</span>
          </Link>
        ))}
        <button onClick={() => setMoreOpen((v) => !v)} className={itemClass(moreOpen || moreActive)} aria-expanded={moreOpen}>
          {moreOpen ? <X size={21} /> : <Menu size={21} />}
          <span className="leading-none">Mais</span>
        </button>
      </nav>
    </div>
  );
}

function NavItem({
  href,
  label,
  active,
  danger,
  onClick,
  children,
}: {
  href?: string;
  label: string;
  active?: boolean;
  danger?: boolean;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  const className = `group relative w-11 h-11 shrink-0 rounded-lg flex items-center justify-center transition-colors ${
    active
      ? "bg-sidebar-active text-sidebar-active-text"
      : danger
        ? "text-sidebar-text-muted hover:bg-danger-soft hover:text-danger"
        : "text-sidebar-text-muted hover:bg-sidebar-hover hover:text-sidebar-text"
  }`;

  const content = (
    <>
      {children}
      <Tooltip>{label}</Tooltip>
    </>
  );

  if (href) {
    return (
      <Link href={href} className={className} aria-label={label}>
        {content}
      </Link>
    );
  }

  return (
    <button onClick={onClick} className={className} aria-label={label}>
      {content}
    </button>
  );
}

// Dica que aparece ao passar o mouse sobre um ícone da barra lateral,
// já que os rótulos de texto não ficam visíveis o tempo todo.
function Tooltip({ children }: { children: React.ReactNode }) {
  return (
    <span className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-3 whitespace-nowrap rounded-md bg-ink px-2.5 py-1.5 text-xs font-medium text-porcelain opacity-0 scale-95 transition-all group-hover:opacity-100 group-hover:scale-100 z-50 hidden md:block">
      {children}
    </span>
  );
}

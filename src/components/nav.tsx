// MENU do sistema, visível em todas as páginas depois do login.
//
// COMPUTADOR: barra lateral com o NOME ao lado de cada ícone, agrupada
// por assunto (Atendimento · Caixa · Clínica), logo da clínica no topo e
// "Lembretes" em primeiro, com contador. O botão « recolhe pra só ícones
// (com dica ao passar o mouse) — a escolha fica salva neste navegador.
//
// CELULAR: barra fixa EMBAIXO, como num aplicativo — Início, Agenda,
// "+ Venda" em destaque no meio, Pacientes e "Mais" (o resto do menu,
// tema e Sair). O sininho de lembretes fica no topo (ver UserMenu).
//
// Cores vêm dos tokens --sidebar-* do tema (ver ThemeToggle/globals.css).
"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import {
  Bell,
  CalendarDays,
  ChevronsLeft,
  ChevronsRight,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Settings,
  ShoppingCart,
  Stethoscope,
  UserCog,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { usePermission } from "@/components/permissions-provider";
import { ReminderPanel, useReminders } from "@/components/reminders";

type NavLink = { href: string; label: string; icon: React.ElementType };

const GROUPS: { title: string; links: NavLink[] }[] = [
  {
    title: "Atendimento",
    links: [
      { href: "/", label: "Início", icon: LayoutDashboard },
      { href: "/agenda", label: "Agenda", icon: CalendarDays },
      { href: "/pacientes", label: "Pacientes", icon: Users },
    ],
  },
  {
    title: "Caixa",
    links: [
      // "Nova venda" = só a comanda; histórico e totais ficam no Financeiro.
      { href: "/vendas", label: "Nova venda", icon: ShoppingCart },
      { href: "/financeiro", label: "Financeiro", icon: Wallet },
    ],
  },
  {
    title: "Clínica",
    links: [
      { href: "/servicos", label: "Serviços", icon: Stethoscope },
      { href: "/equipe", label: "Equipe", icon: UserCog },
      { href: "/configuracoes", label: "Configurações", icon: Settings },
    ],
  },
];

const COLLAPSE_KEY = "clinbox:menu-recolhido";
const isActive = (href: string, pathname: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

// userId/userName/userRole continuam no tipo pra não mudar quem chama
// <Nav> em src/app/(dashboard)/layout.tsx.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function Nav(_props: { userId: string; userName: string; userRole: string }) {
  const pathname = usePathname();
  // Sem acesso ao Financeiro (Equipe → Permissões), o item some do menu.
  const canFinance = usePermission("finance");
  const groups = GROUPS.map((g) => ({ ...g, links: g.links.filter((l) => l.href !== "/financeiro" || canFinance) }));
  const allLinks = groups.flatMap((g) => g.links);

  return (
    <>
      <MobileTabBar links={allLinks} pathname={pathname} />
      <DesktopSidebar groups={groups} pathname={pathname} />
    </>
  );
}

function DesktopSidebar({ groups, pathname }: { groups: { title: string; links: NavLink[] }[]; pathname: string }) {
  const [collapsed, setCollapsed] = useState(false);
  const [logoOk, setLogoOk] = useState(true);
  const [remindersOpen, setRemindersOpen] = useState(false);
  const { items } = useReminders();

  // Lê a preferência depois de montar (no servidor não existe localStorage).
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCollapsed(localStorage.getItem(COLLAPSE_KEY) === "1");
    } catch {
      /* sem armazenamento: fica aberto */
    }
  }, []);

  function toggle() {
    setCollapsed((v) => {
      try {
        localStorage.setItem(COLLAPSE_KEY, v ? "0" : "1");
      } catch {
        /* ignora */
      }
      return !v;
    });
  }

  const itemBase = `group relative flex items-center rounded-xl transition-colors ${collapsed ? "h-11 w-11 justify-center" : "h-11 gap-3 px-3"}`;

  return (
    // pb-16: em desenvolvimento, o indicador do Next.js fica no canto
    // inferior esquerdo e cobria o "Sair" — esse respiro evita isso.
    <aside
      className={`print:hidden hidden md:flex ${collapsed ? "w-[76px] items-center" : "w-[240px]"} sticky top-0 h-screen shrink-0 flex-col gap-1 overflow-y-auto bg-sidebar px-3 pt-4 pb-16 transition-[width] duration-200`}
    >
      {/* Logo da clínica (Configurações) — sem logo, a inicial "C" */}
      <div className={`mb-3 flex items-center ${collapsed ? "flex-col gap-2" : "gap-2 px-1"}`}>
        <Link href="/" className="shrink-0" aria-label="Início">
          {logoOk && !collapsed ? (
            <span className="flex h-11 items-center rounded-xl bg-white px-2.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/api/clinic-settings/logo" alt="Logo da clínica" className="h-8 w-auto max-w-[150px] object-contain" onError={() => setLogoOk(false)} />
            </span>
          ) : (
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-soft font-display text-lg font-semibold text-sidebar-active-text">
              C
            </span>
          )}
        </Link>
        <button
          onClick={toggle}
          className={`flex h-9 w-9 items-center justify-center rounded-lg text-sidebar-text-muted hover:bg-sidebar-hover hover:text-sidebar-text ${collapsed ? "" : "ml-auto"}`}
          aria-label={collapsed ? "Abrir menu" : "Recolher menu"}
          title={collapsed ? "Abrir menu" : "Recolher menu"}
        >
          {collapsed ? <ChevronsRight size={18} /> : <ChevronsLeft size={18} />}
        </button>
      </div>

      {/* Lembretes — em primeiro, com contador; abre o painel ao lado */}
      <div className="relative">
        <button
          onClick={() => setRemindersOpen((v) => !v)}
          aria-expanded={remindersOpen}
          className={`${itemBase} w-full ${items.length ? "bg-warning-soft text-warning" : "text-sidebar-text-muted hover:bg-sidebar-hover hover:text-sidebar-text"}`}
        >
          <Bell size={19} />
          {!collapsed && <span className="text-[15px] font-medium">Lembretes</span>}
          {items.length > 0 && (
            <span
              className={`rounded-full bg-warning px-1.5 text-center text-[12px] font-bold leading-5 text-white ${
                collapsed ? "absolute -right-1 -top-1 min-w-[20px]" : "ml-auto min-w-[22px]"
              }`}
            >
              {items.length}
            </span>
          )}
          {collapsed && <Tooltip>Lembretes</Tooltip>}
        </button>
        {remindersOpen && (
          <>
            <button aria-label="Fechar lembretes" className="fixed inset-0 z-40 cursor-default" onClick={() => setRemindersOpen(false)} />
            <ReminderPanel onClose={() => setRemindersOpen(false)} className="absolute left-full top-0 ml-3 w-96" />
          </>
        )}
      </div>

      <nav aria-label="Menu principal" className="flex flex-col gap-1">
        {groups.map((g) => (
          <div key={g.title} className="flex flex-col gap-1">
            {collapsed ? (
              <div className="mx-auto my-2 h-px w-8 bg-sidebar-line" />
            ) : (
              <p className="mt-4 mb-1 px-3 text-[12px] font-semibold uppercase tracking-[0.12em] text-sidebar-text-muted">{g.title}</p>
            )}
            {g.links.map(({ href, label, icon: Icon }) => {
              const active = isActive(href, pathname);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-label={label}
                  aria-current={active ? "page" : undefined}
                  className={`${itemBase} ${
                    active
                      ? "bg-sidebar-active font-semibold text-sidebar-active-text shadow-[inset_3px_0_0_var(--blue)]"
                      : "text-sidebar-text-muted hover:bg-sidebar-hover hover:text-sidebar-text"
                  }`}
                >
                  <Icon size={19} strokeWidth={2} />
                  {!collapsed && <span className="text-[15px]">{label}</span>}
                  {collapsed && <Tooltip>{label}</Tooltip>}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <div className={`mt-auto flex border-t border-sidebar-line pt-3 ${collapsed ? "flex-col items-center gap-1" : "items-center gap-1 px-1"}`}>
        <ThemeToggle />
        {!collapsed && <span className="text-sm text-sidebar-text-muted">Tema</span>}
        <button
          onClick={() => signOut({ callbackUrl: "/login" })}
          className={`group relative flex h-11 items-center gap-2 rounded-xl px-3 text-sidebar-text-muted transition-colors hover:bg-danger-soft hover:text-danger ${
            collapsed ? "w-11 justify-center px-0" : "ml-auto"
          }`}
          aria-label="Sair"
        >
          <LogOut size={18} />
          {!collapsed && <span className="text-sm font-medium">Sair</span>}
          {collapsed && <Tooltip>Sair</Tooltip>}
        </button>
      </div>
    </aside>
  );
}

// Dica do item quando o menu está recolhido (só ícones).
function Tooltip({ children }: { children: React.ReactNode }) {
  return (
    <span className="pointer-events-none absolute left-full top-1/2 z-50 ml-3 -translate-y-1/2 scale-95 whitespace-nowrap rounded-md bg-ink px-2.5 py-1.5 text-xs font-medium text-porcelain opacity-0 transition-all group-hover:scale-100 group-hover:opacity-100">
      {children}
    </span>
  );
}

// ---------- CELULAR ----------
const MOBILE_MAIN = ["/", "/agenda", "/vendas", "/pacientes"];

function MobileTabBar({ links: all, pathname }: { links: NavLink[]; pathname: string }) {
  const [moreOpen, setMoreOpen] = useState(false);
  const { items } = useReminders();
  const byHref = (h: string) => all.find((l) => l.href === h);
  const rest = all.filter((l) => !MOBILE_MAIN.includes(l.href));
  const moreActive = rest.some((l) => isActive(l.href, pathname)) || pathname.startsWith("/lembretes");

  const itemClass = (active: boolean) =>
    `flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-2xl text-[12px] font-medium transition-colors ${
      active ? "bg-sidebar-active text-sidebar-active-text" : "text-sidebar-text-muted"
    }`;

  const slot = (href: string, shortLabel?: string) => {
    const l = byHref(href);
    if (!l) return <span />;
    const Icon = l.icon;
    return (
      <Link key={href} href={href} onClick={() => setMoreOpen(false)} className={itemClass(isActive(href, pathname))}>
        <Icon size={21} />
        <span className="leading-none">{shortLabel ?? l.label}</span>
      </Link>
    );
  };

  return (
    <div className="print:hidden md:hidden">
      {moreOpen && (
        <>
          <button aria-label="Fechar menu" onClick={() => setMoreOpen(false)} className="fixed inset-0 z-40 bg-ink/40 backdrop-blur-[2px]" />
          <div className="fixed inset-x-3 bottom-[calc(80px+env(safe-area-inset-bottom))] z-50 rounded-2xl bg-sidebar p-2 shadow-2xl">
            <Link
              href="/lembretes"
              onClick={() => setMoreOpen(false)}
              className={`flex min-h-[52px] items-center gap-3 rounded-xl px-4 text-[15px] font-medium ${
                pathname.startsWith("/lembretes") ? "bg-sidebar-active text-sidebar-active-text" : "text-sidebar-text"
              }`}
            >
              <Bell size={20} /> Lembretes
              {items.length > 0 && (
                <span className="ml-auto rounded-full bg-warning px-2 text-[12px] font-bold leading-5 text-white">{items.length}</span>
              )}
            </Link>
            {rest.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                onClick={() => setMoreOpen(false)}
                className={`flex min-h-[52px] items-center gap-3 rounded-xl px-4 text-[15px] font-medium ${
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
                className="flex min-h-[48px] items-center gap-2 rounded-xl px-3 text-[15px] font-medium text-danger"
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
        {slot("/")}
        {slot("/agenda")}
        {/* "+ Venda" em destaque no meio — a ação mais usada no balcão */}
        <Link
          href="/vendas"
          onClick={() => setMoreOpen(false)}
          className="flex min-h-[56px] flex-col items-center justify-center gap-1 rounded-2xl bg-blue text-[12px] font-semibold text-white shadow-lg shadow-blue/30"
        >
          <Plus size={22} />
          <span className="leading-none">Venda</span>
        </Link>
        {slot("/pacientes")}
        <button onClick={() => setMoreOpen((v) => !v)} className={`relative ${itemClass(moreOpen || moreActive)}`} aria-expanded={moreOpen}>
          {moreOpen ? <X size={21} /> : <Menu size={21} />}
          <span className="leading-none">Mais</span>
          {items.length > 0 && !moreOpen && <span className="absolute right-3 top-2 h-2.5 w-2.5 rounded-full bg-warning" aria-hidden />}
        </button>
      </nav>
    </div>
  );
}

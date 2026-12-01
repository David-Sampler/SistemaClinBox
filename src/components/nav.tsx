// MENU do sistema, visível em todas as páginas depois do login.
//
// COMPUTADOR: barra lateral com o NOME ao lado de cada ícone, agrupada
// por assunto (Atendimento · Caixa · Clínica). No topo, a inicial e o
// nome da clínica (texto, sem logo) e o botão "+ Novo" — atalho pra criar
// lembrete, agendamento, paciente ou venda. "Lembretes" tem contador.
// Embaixo, quem está logado + tema + sair. O botão « recolhe pra só
// ícones (com dica ao passar o mouse) — a escolha fica salva no navegador.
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
  ChevronDown,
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
import { useReminders } from "@/components/reminders";
import { UserAvatar } from "@/components/user-avatar";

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
const ROLE_LABELS: Record<string, string> = { admin: "Administrador", dentist: "Dentista", staff: "Recepção" };

export function Nav({ userId, userName, userRole }: { userId: string; userName: string; userRole: string }) {
  const pathname = usePathname();
  // Sem acesso ao Financeiro (Equipe → Permissões), o item some do menu.
  const canFinance = usePermission("finance");
  const groups = GROUPS.map((g) => ({ ...g, links: g.links.filter((l) => l.href !== "/financeiro" || canFinance) }));
  const allLinks = groups.flatMap((g) => g.links);

  return (
    <>
      <MobileTabBar links={allLinks} pathname={pathname} />
      <DesktopSidebar groups={groups} pathname={pathname} userId={userId} userName={userName} userRole={userRole} />
    </>
  );
}

function DesktopSidebar({
  groups,
  pathname,
  userId,
  userName,
  userRole,
}: {
  groups: { title: string; links: NavLink[] }[];
  pathname: string;
  userId: string;
  userName: string;
  userRole: string;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [clinicName, setClinicName] = useState("Clínica");
  const { items } = useReminders();

  // Lê a preferência de recolhido depois de montar (no servidor não existe localStorage).
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setCollapsed(localStorage.getItem(COLLAPSE_KEY) === "1");
    } catch {
      /* sem armazenamento: fica aberto */
    }
    fetch("/api/clinic-settings")
      .then((r) => r.json())
      .then((d) => {
        const n = d.settings?.name;
        if (n && n !== "Minha Clínica") setClinicName(n);
      })
      .catch(() => {});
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

  // Item do menu: ícone num quadradinho próprio + nome; o ativo ganha
  // fundo, ícone em destaque e uma faixa fina à esquerda.
  const item = (href: string, label: string, Icon: React.ElementType, badge?: number) => {
    const active = isActive(href, pathname);
    return (
      <Link
        key={href}
        href={href}
        aria-label={label}
        aria-current={active ? "page" : undefined}
        className={`group relative flex items-center rounded-xl transition-all ${
          collapsed ? "mx-auto h-11 w-11 justify-center" : "h-10 gap-3 pl-2 pr-2.5"
        } ${active ? "bg-sidebar-active text-sidebar-active-text" : "text-sidebar-text-muted hover:bg-sidebar-hover hover:text-sidebar-text"}`}
      >
        {active && !collapsed && <span aria-hidden className="absolute -left-3 top-2 bottom-2 w-[3px] rounded-r-full bg-blue" />}
        <span
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors ${
            active ? "bg-blue text-white shadow-sm shadow-blue/30" : "bg-sidebar-hover group-hover:text-sidebar-text"
          }`}
        >
          <Icon size={16} strokeWidth={2.1} />
        </span>
        {!collapsed && <span className={`truncate text-[15px] ${active ? "font-semibold" : "font-medium"}`}>{label}</span>}
        {!!badge && (
          <span
            className={`rounded-full bg-warning text-center text-[11px] font-bold leading-[18px] text-white ${
              collapsed ? "absolute -right-1 -top-1 min-w-[18px] px-1" : "ml-auto min-w-[20px] px-1.5"
            }`}
          >
            {badge}
          </span>
        )}
        {collapsed && <Tooltip>{label}</Tooltip>}
      </Link>
    );
  };

  const NEW_ACTIONS = [
    { href: "/lembretes?novo=1", label: "Lembrete", hint: "Compromisso da clínica com aviso", icon: Bell },
    { href: "/agenda?novo=1", label: "Agendamento", hint: "Marcar consulta", icon: CalendarDays },
    { href: "/pacientes/novo", label: "Paciente", hint: "Novo cadastro", icon: Users },
    { href: "/vendas", label: "Venda", hint: "Abrir a comanda", icon: ShoppingCart },
  ];

  return (
    // pb-6 + o cartão do usuário no rodapé; overflow só no meio (lista).
    <aside
      className={`print:hidden hidden md:flex ${collapsed ? "w-[76px]" : "w-[248px]"} sticky top-0 z-30 h-screen shrink-0 flex-col border-r border-sidebar-line bg-sidebar transition-[width] duration-200`}
    >
      {/* Cabeçalho: inicial + nome da clínica (texto, sem logo) */}
      <div className={`flex items-center px-3 pt-5 pb-4 ${collapsed ? "flex-col gap-3" : "gap-2.5"}`}>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue to-blue-strong font-display text-[15px] font-semibold text-white shadow-md shadow-blue/25">
          {clinicName.charAt(0).toUpperCase()}
        </span>
        {!collapsed && (
          <div className="min-w-0 leading-tight">
            <p className="truncate font-display text-[15px] font-semibold text-sidebar-heading">{clinicName}</p>
            <p className="text-[12px] text-sidebar-text-muted">Gestão da clínica</p>
          </div>
        )}
        <button
          onClick={toggle}
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sidebar-text-muted hover:bg-sidebar-hover hover:text-sidebar-text ${collapsed ? "" : "ml-auto"}`}
          aria-label={collapsed ? "Abrir menu" : "Recolher menu"}
          title={collapsed ? "Abrir menu" : "Recolher menu"}
        >
          {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
        </button>
      </div>

      {/* "+ Novo": atalho pra criar qualquer coisa — inclusive LEMBRETE */}
      <div className="relative px-3 pb-3">
        <button
          onClick={() => setNewOpen((v) => !v)}
          aria-expanded={newOpen}
          aria-label="Criar novo"
          className={`group relative flex items-center rounded-xl bg-blue font-semibold text-white shadow-md shadow-blue/25 transition hover:brightness-110 ${
            collapsed ? "mx-auto h-11 w-11 justify-center" : "h-12 w-full gap-3 pl-1.5 pr-2"
          }`}
        >
          {collapsed ? (
            <>
              <Plus size={18} strokeWidth={2.4} className="shrink-0" />
              <Tooltip>Novo</Tooltip>
            </>
          ) : (
            <>
              {/* Modelo B: ícone num quadrado escuro + dica do que cria + seta de menu */}
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#0d0d0f] text-blue">
                <Plus size={18} strokeWidth={2.6} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col text-left leading-none">
                <span className="text-[15px] font-bold">Novo</span>
                <span className="mt-1 truncate text-[11px] font-medium opacity-75">Consulta, paciente, venda</span>
              </span>
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-black/10">
                <ChevronDown size={16} strokeWidth={2.4} className={`transition-transform ${newOpen ? "rotate-180" : ""}`} />
              </span>
            </>
          )}
        </button>
        {newOpen && (
          <>
            <button aria-label="Fechar" className="fixed inset-0 z-40 cursor-default" onClick={() => setNewOpen(false)} />
            <div className={`absolute z-50 w-64 rounded-2xl border border-line bg-surface p-1.5 shadow-2xl ${collapsed ? "left-full top-0 ml-2" : "left-3 right-3 top-full mt-1 w-auto"}`}>
              {NEW_ACTIONS.map(({ href, label, hint, icon: Icon }) => (
                <Link
                  key={href}
                  href={href}
                  onClick={() => setNewOpen(false)}
                  className="flex items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-surface-soft"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-soft text-blue-strong">
                    <Icon size={17} />
                  </span>
                  <span className="leading-tight">
                    <span className="block text-[15px] font-medium text-ink">{label}</span>
                    <span className="block text-[12px] text-ink-muted">{hint}</span>
                  </span>
                </Link>
              ))}
            </div>
          </>
        )}
      </div>

      <nav aria-label="Menu principal" className="flex-1 space-y-1 overflow-y-auto px-3 pb-4">
        {item("/", "Início", LayoutDashboard)}
        {item("/lembretes", "Lembretes", Bell, items.length)}
        {groups.map((g) => {
          const links = g.links.filter((l) => l.href !== "/");
          if (links.length === 0) return null;
          return (
            <div key={g.title} className="space-y-1 pt-3">
              {collapsed ? (
                <div className="mx-auto mb-2 h-px w-7 bg-sidebar-line" />
              ) : (
                <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-sidebar-text-muted/80">{g.title}</p>
              )}
              {links.map((l) => item(l.href, l.label, l.icon))}
            </div>
          );
        })}
      </nav>

      {/* Rodapé: quem está logado + tema + sair */}
      <div className={`border-t border-sidebar-line p-3 ${collapsed ? "flex flex-col items-center gap-2" : "flex items-center gap-2.5"}`}>
        <UserAvatar userId={userId} name={userName} size={36} tone="sidebar" version={userId || "guest"} />
        {!collapsed && (
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-[14px] font-semibold text-sidebar-text">{userName}</p>
            <p className="text-[12px] text-sidebar-text-muted">{ROLE_LABELS[userRole] ?? userRole}</p>
          </div>
        )}
        <ThemeToggle />
        <button
          onClick={() => signOut({ callbackUrl: "/login" })}
          className="group relative flex h-9 w-9 items-center justify-center rounded-lg text-sidebar-text-muted transition-colors hover:bg-danger-soft hover:text-danger"
          aria-label="Sair"
          title="Sair"
        >
          <LogOut size={17} />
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
            {/* Lembretes + atalho "+ Novo" lado a lado (dois links separados) */}
            <div className="flex items-center gap-2">
              <Link
                href="/lembretes"
                onClick={() => setMoreOpen(false)}
                className={`flex min-h-[52px] flex-1 items-center gap-3 rounded-xl px-4 text-[15px] font-medium ${
                  pathname.startsWith("/lembretes") ? "bg-sidebar-active text-sidebar-active-text" : "text-sidebar-text"
                }`}
              >
                <Bell size={20} /> Lembretes
                {items.length > 0 && (
                  <span className="ml-auto rounded-full bg-warning px-2 text-[12px] font-bold leading-5 text-white">{items.length}</span>
                )}
              </Link>
              <Link
                href="/lembretes?novo=1"
                onClick={() => setMoreOpen(false)}
                className="mr-1 flex h-10 items-center rounded-xl bg-blue px-3 text-[14px] font-semibold text-white"
              >
                + Novo
              </Link>
            </div>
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

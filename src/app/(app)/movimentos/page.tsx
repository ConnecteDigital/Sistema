"use client";

import {
  ArrowDown,
  ArrowDownLeft,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { DropdownMenu } from "radix-ui";
import * as React from "react";
import { ContactAvatar } from "@/components/avatars";
import { PeriodPicker } from "@/components/filters";
import { useFinanceActions } from "@/components/finance-actions";
import { useFinance } from "@/components/finance-provider";
import { HeroCard, KpiCard } from "@/components/kpi";
import { LoadingState } from "@/components/loading-state";
import { useMovementDialog } from "@/components/movement-dialog";
import { MultiSelect } from "@/components/multi-select";
import { PageHeader } from "@/components/page-header";
import { TransfersPanel } from "@/components/transfers-panel";
import { Button } from "@/components/ui/button";
import { Badge, Card, Checkbox, Popover, PopoverContent, PopoverTrigger, Segmented } from "@/components/ui/primitives";
import { inRange } from "@/lib/dates";
import { categoryLabel, hasCategory, transfersIn } from "@/lib/finance";
import { formatBRL, formatDate, weekday } from "@/lib/format";
import type { Movement } from "@/lib/types";
import { cn, groupColor } from "@/lib/utils";

const PAGE_SIZE = 20;

type SortKey = "date" | "description" | "amount";
type TypeFilter = "all" | "inflow" | "outflow";
type Status = "all" | "paid" | "open" | "overdue";

/** Contas, grupos, categorias e clientes aceitam vários de uma vez (vazio = todos). */
interface Filters {
  accountIds: string[];
  status: Status;
  regime: "cash" | "competence";
  groupIds: string[];
  categoryIds: string[];
  contactIds: string[];
  min: string;
  max: string;
}
const EMPTY_FILTERS: Filters = { accountIds: [], status: "all", regime: "cash", groupIds: [], categoryIds: [], contactIds: [], min: "", max: "" };
const isActive = (f: Filters, k: keyof Filters) => (Array.isArray(f[k]) ? (f[k] as string[]).length > 0 : f[k] !== EMPTY_FILTERS[k]);
const fromParam = (v: string | null) => (v ? v.split(",").filter(Boolean) : []);

const selectClass = "h-8 w-full rounded-md border border-input bg-card px-2 text-[13px] outline-none focus:ring-2 focus:ring-ring/40";

function statusOf(m: Movement, today: string) {
  if (m.paid) return { tone: "success" as const, label: m.type === "inflow" ? "Recebido" : "Pago" };
  if (m.date < today) return { tone: "danger" as const, label: "Vencido" };
  return { tone: "warning" as const, label: m.type === "inflow" ? "A receber" : "A pagar" };
}

function toCSV(rows: Movement[], names: { account: (id: string) => string; category: (id: string | null) => string; contact: (id: string | null) => string }) {
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const header = ["Data", "Tipo", "Descrição", "Cliente/Fornecedor", "Categoria", "Conta", "Valor", "Situação"];
  const lines = rows.map((m) =>
    [
      m.date.split("-").reverse().join("/"),
      m.type === "inflow" ? "Entrada" : "Saída",
      esc(m.description),
      esc(names.contact(m.contactId)),
      esc(categoryLabel(m, (id) => names.category(id)) ?? ""),
      esc(names.account(m.bankAccountId)),
      (m.type === "inflow" ? m.amount : -m.amount).toFixed(2).replace(".", ","),
      m.paid ? "Efetuado" : "Em aberto",
    ].join(";"),
  );
  return "﻿" + [header.join(";"), ...lines].join("\n");
}

export default function MovimentosPage() {
  const { data, error, today, range, setRange } = useFinance();
  const { open } = useMovementDialog();
  const { setPaid, remove, duplicate } = useFinanceActions();

  const [query, setQuery] = React.useState("");
  const [type, setType] = React.useState<TypeFilter>("all");
  const params = useSearchParams();
  // Links de outras telas: /movimentos?categoria=…&grupo=…&contato=…
  const [filters, setFilters] = React.useState<Filters>(() => ({
    ...EMPTY_FILTERS,
    categoryIds: fromParam(params.get("categoria")),
    groupIds: fromParam(params.get("grupo")),
    contactIds: fromParam(params.get("contato")),
  }));
  const [sort, setSort] = React.useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "date", dir: "asc" });
  const [page, setPage] = React.useState(0);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [showTransfers, setShowTransfers] = React.useState(false);
  const searchRef = React.useRef<HTMLInputElement>(null);

  // Atalhos: "/" busca, "n" novo lançamento.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "n") {
        e.preventDefault();
        open({ kind: "inflow" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const lookups = React.useMemo(() => {
    if (!data) return null;
    const cat = new Map(data.categories.map((c) => [c.id, c]));
    const grp = new Map(data.groups.map((g) => [g.id, g]));
    const contact = new Map(data.contacts.map((c) => [c.id, c]));
    const account = new Map(data.accounts.map((a) => [a.id, a]));
    return { cat, grp, contact, account };
  }, [data]);

  // Lançamentos do período (base dos cards).
  const inPeriod = React.useMemo(() => {
    if (!data) return [];
    const dateOf = (m: Movement) => (filters.regime === "competence" ? m.competenceDate ?? m.date : m.date);
    return data.movements.filter((m) => inRange(dateOf(m), range));
  }, [data, range, filters.regime]);

  // Passa nos filtros da tela? (ignoreType: vale tudo menos Todos/Entradas/Saídas, para os cards de cada lado)
  const { filtered, sides: filteredSides } = React.useMemo(() => {
    if (!lookups) return { filtered: [] as Movement[], sides: [] as Movement[] };
    const q = query.trim().toLowerCase();
    const min = filters.min ? Number(filters.min.replace(",", ".")) : null;
    const max = filters.max ? Number(filters.max.replace(",", ".")) : null;
    const passes = (m: Movement, ignoreType = false) => {
      if (!ignoreType && type !== "all" && m.type !== type) return false;
      if (filters.accountIds.length && !filters.accountIds.includes(m.bankAccountId)) return false;
      if (filters.status === "paid" && !m.paid) return false;
      if (filters.status === "open" && m.paid) return false;
      if (filters.status === "overdue" && (m.paid || m.date >= today)) return false;
      if (filters.categoryIds.length && !hasCategory(m, (id) => filters.categoryIds.includes(id))) return false;
      if (filters.groupIds.length && !hasCategory(m, (id) => filters.groupIds.includes(lookups.cat.get(id)?.groupId ?? ""))) return false;
      if (filters.contactIds.length && !filters.contactIds.includes(m.contactId ?? "")) return false;
      if (min !== null && m.amount < min) return false;
      if (max !== null && m.amount > max) return false;
      if (q) {
        const hay = [m.description, lookups.contact.get(m.contactId ?? "")?.name, categoryLabel(m, (id) => lookups.cat.get(id)?.name), m.documentNumber, m.notes]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    };
    const rows = inPeriod.filter((m) => passes(m));
    const dir = sort.dir === "asc" ? 1 : -1;
    rows.sort((a, b) => {
      if (sort.key === "amount") return (a.amount - b.amount) * dir;
      if (sort.key === "description") return a.description.localeCompare(b.description, "pt-BR") * dir;
      return (a.date.localeCompare(b.date) || a.description.localeCompare(b.description, "pt-BR")) * dir;
    });
    return { filtered: rows, sides: inPeriod.filter((m) => passes(m, true)) };
  }, [inPeriod, lookups, query, type, filters, sort, today]);

  if (!data || !lookups) return <LoadingState error={error} />;

  const sum = (ms: { amount: number }[]) => ms.reduce((s, m) => s + m.amount, 0);
  // Sem filtro, os cards mostram o período inteiro; com filtro, só o que passa nele.
  const filtering = query.trim() !== "" || type !== "all" || (Object.keys(EMPTY_FILTERS) as (keyof Filters)[]).some((k) => k !== "regime" && isActive(filters, k));
  const sides = filtering ? filteredSides : inPeriod;
  const ins = sides.filter((m) => m.type === "inflow");
  const outs = sides.filter((m) => m.type === "outflow");
  const overdue = (filtering ? filtered : inPeriod).filter((m) => !m.paid && m.date < today);
  // Transferência não tem cliente, categoria nem situação: com esses filtros o card não se aplica.
  const transfersApply = !query.trim() && type === "all" && (Object.keys(EMPTY_FILTERS) as (keyof Filters)[]).every((k) => k === "regime" || k === "accountIds" || !isActive(filters, k));
  const transfers = transfersIn(data, { accountIds: filters.accountIds }, range);
  const count = filtering ? filtered.length : inPeriod.length;
  const balance = filtering ? filtered.reduce((s, m) => s + (m.type === "inflow" ? m.amount : -m.amount), 0) : sum(ins) - sum(outs);
  const tag = filtering ? " · com filtros" : "";

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pages - 1);
  const rows = filtered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);
  const total = filtered.reduce((s, m) => s + (m.type === "inflow" ? m.amount : -m.amount), 0);

  const activeFilters = (Object.keys(EMPTY_FILTERS) as (keyof Filters)[]).filter((k) => isActive(filters, k)).length;
  const selectedRows = filtered.filter((m) => selected.has(m.id));
  const allOnPage = rows.length > 0 && rows.every((m) => selected.has(m.id));

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "amount" ? "desc" : "asc" }));

  const exportCSV = () => {
    const csv = toCSV(filtered, {
      account: (id) => lookups.account.get(id)?.name ?? "",
      category: (id) => lookups.cat.get(id ?? "")?.name ?? "",
      contact: (id) => lookups.contact.get(id ?? "")?.name ?? "",
    });
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `movimentos_${range.start}_${range.end}.csv` });
    a.click();
    URL.revokeObjectURL(url);
  };

  // PDF com o que está na tela: período, busca, tipo e filtros aplicados (todas as páginas da lista).
  const exportPDF = async () => {
    const list = (label: string, ids: string[], name: (id: string) => string | undefined) => (ids.length ? [`${label}: ${ids.map((id) => name(id) ?? "—").join(", ")}`] : []);
    const filterLines = [
      ...(type !== "all" ? [`Tipo: ${type === "inflow" ? "Entradas" : "Saídas"}`] : []),
      ...(query.trim() ? [`Busca: "${query.trim()}"`] : []),
      ...(filters.status !== "all" ? [`Situação: ${{ paid: "Efetuados", open: "Em aberto", overdue: "Vencidos" }[filters.status]}`] : []),
      ...list("Contas", filters.accountIds, (id) => lookups.account.get(id)?.name),
      ...list("Grupos", filters.groupIds, (id) => lookups.grp.get(id)?.name),
      ...list("Categorias", filters.categoryIds, (id) => lookups.cat.get(id)?.name),
      ...list("Clientes/Fornecedores", filters.contactIds, (id) => lookups.contact.get(id)?.name),
      ...(filters.min || filters.max ? [`Valor: ${filters.min ? `a partir de R$ ${filters.min}` : ""} ${filters.max ? `até R$ ${filters.max}` : ""}`.trim()] : []),
      ...(filters.regime === "competence" ? ["Regime de competência"] : []),
    ];
    const { downloadMovementsPdf } = await import("@/lib/pdf-movements");
    await downloadMovementsPdf({
      company: data.companyName,
      period: range,
      filters: filterLines.length ? [`Filtros: ${filterLines.join(" · ")}`] : [],
      rows: filtered,
      names: {
        account: (id) => lookups.account.get(id)?.name ?? "",
        category: (id) => lookups.cat.get(id ?? "")?.name ?? "",
        contact: (id) => lookups.contact.get(id ?? "")?.name ?? "",
      },
      today,
    });
  };

  // Card selecionado no topo (atalho para os filtros de tipo e situação).
  const cardFocus: null | "inflow" | "outflow" | "transfer" | "overdue" = showTransfers
    ? "transfer"
    : filters.status === "overdue" && type === "all"
      ? "overdue"
      : filters.status === "all" && type !== "all"
        ? type
        : null;
  function focusCard(f: typeof cardFocus) {
    const next = f === cardFocus ? null : f;
    setShowTransfers(next === "transfer");
    setType(next === "inflow" || next === "outflow" ? next : "all");
    setFilters((cur) => ({ ...cur, status: next === "overdue" ? "overdue" : "all" }));
    setPage(0);
    setSelected(new Set());
  }

  const resetPage = () => {
    setPage(0);
    setSelected(new Set());
  };
  const groups = [...data.groups].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")).map((g) => ({ id: g.id, name: g.name, color: groupColor(g.color) }));
  const groupById = new Map(data.groups.map((g) => [g.id, g]));
  const categories = [...data.categories]
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
    .map((c) => ({ id: c.id, name: c.name, groupId: c.groupId, hint: groupById.get(c.groupId)?.name, color: groupColor(groupById.get(c.groupId)?.color) }));
  const contacts = data.contacts.filter((c) => !c.deleted).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  return (
    <>
      <PageHeader
        title="Entradas e"
        accent="saídas"
        description="Histórico completo de tudo que entrou e saiu das suas contas."
        actions={
          <Button variant="primary" size="md" onClick={() => open({ kind: "inflow" })} title="Atalho: N">
            <Plus /> Novo lançamento
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-5">
        <HeroCard
          label="Total de lançamentos"
          count={count}
          sub={`Saldo · ${formatBRL(balance)}${tag}`}
          dimmed={cardFocus !== null}
          onClick={cardFocus ? () => focusCard(null) : undefined}
        />
        <KpiCard
          label="Entradas"
          tone="success"
          amount={sum(ins)}
          sub={`${ins.length} lançamentos${tag}`}
          active={cardFocus === "inflow"}
          dimmed={cardFocus !== null && cardFocus !== "inflow"}
          onClick={() => focusCard("inflow")}
        />
        <KpiCard
          label="Saídas"
          tone="danger"
          amount={sum(outs)}
          sub={`${outs.length} lançamentos${tag}`}
          active={cardFocus === "outflow"}
          dimmed={cardFocus !== null && cardFocus !== "outflow"}
          onClick={() => focusCard("outflow")}
        />
        <KpiCard
          label="Transferências"
          tone="info"
          {...(transfersApply ? { amount: sum(transfers) } : { value: "—" })}
          sub={transfersApply ? `${transfers.length} entre contas${filters.accountIds.length ? tag : ""}` : "Não se aplica a este filtro"}
          active={cardFocus === "transfer"}
          dimmed={cardFocus !== null && cardFocus !== "transfer"}
          onClick={() => focusCard("transfer")}
        />
        <KpiCard
          label="Atrasados"
          tone="warning"
          amount={sum(overdue)}
          sub={`${overdue.length} vencidos até hoje${tag}`}
          active={cardFocus === "overdue"}
          dimmed={cardFocus !== null && cardFocus !== "overdue"}
          onClick={() => focusCard("overdue")}
        />
      </div>

      {showTransfers ? (
        <div className="mt-3 grid">
          <TransfersPanel transfers={[...transfers].sort((a, b) => a.date.localeCompare(b.date))} accountName={(id) => lookups.account.get(id)?.name ?? "—"} />
        </div>
      ) : (
      <Card key={cardFocus ?? "all"} className="mt-3 overflow-hidden animate-pop-in">
        <div className="flex flex-wrap items-center gap-2 p-4">
          <PeriodPicker
            value={range}
            onChange={(r) => {
              setRange(r);
              resetPage();
            }}
          />
          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-2 size-3.5 text-muted-foreground" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                resetPage();
              }}
              placeholder="Buscar descrição, cliente…"
              className="h-7 w-full rounded-[7px] border bg-card pl-8 pr-7 text-[12.5px] outline-none transition-shadow focus:ring-2 focus:ring-ring/40"
            />
            {query ? (
              <button onClick={() => setQuery("")} className="absolute right-2 top-1.5 text-muted-foreground hover:text-foreground" aria-label="Limpar busca">
                <X className="size-3.5" />
              </button>
            ) : (
              <kbd className="absolute right-2 top-1.5 rounded border px-1 text-[10px] text-muted-foreground">/</kbd>
            )}
          </div>
          <FiltersPopover
            value={filters}
            count={activeFilters}
            onApply={(f) => {
              setFilters(f);
              resetPage();
            }}
            accounts={data.accounts}
            groups={groups}
            categories={categories}
            contacts={contacts}
          />
          <Segmented
            value={type}
            onChange={(t) => {
              setType(t);
              resetPage();
            }}
            options={[
              { value: "all", label: "Todos" },
              { value: "inflow", label: "Entradas" },
              { value: "outflow", label: "Saídas" },
            ]}
          />
          <div className="flex-1" />
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <Button title="Baixar relatório" aria-label="Baixar relatório">
                <Download /> <span className="hidden sm:inline">Exportar</span>
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" sideOffset={4} className="z-50 min-w-48 rounded-xl border bg-popover p-1 shadow-xl animate-pop-in">
                <DropdownMenu.Item onSelect={() => void exportPDF()} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[13px] outline-none data-[highlighted]:bg-accent">
                  <FileText className="size-3.5 text-muted-foreground" /> Baixar PDF
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={exportCSV} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[13px] outline-none data-[highlighted]:bg-accent">
                  <FileSpreadsheet className="size-3.5 text-muted-foreground" /> Baixar planilha (Excel/CSV)
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>

        {activeFilters > 0 && (
          // Filtros aplicados, cada um com um "x" para tirar só ele.
          <div className="flex flex-wrap items-center gap-1.5 px-4 pb-3 text-[12px] animate-fade-in">
            {(
              [
                ["accountIds", data.accounts],
                ["groupIds", groups],
                ["categoryIds", categories],
                ["contactIds", contacts],
              ] as const
            ).flatMap(([key, list]) =>
              filters[key].map((id) => (
                <FilterChip
                  key={key + id}
                  label={list.find((o) => o.id === id)?.name ?? "—"}
                  onRemove={() => {
                    setFilters((f) => ({ ...f, [key]: f[key].filter((v) => v !== id) }));
                    resetPage();
                  }}
                />
              )),
            )}
            {filters.status !== "all" && (
              <FilterChip label={{ paid: "Efetuados", open: "Em aberto", overdue: "Vencidos" }[filters.status]} onRemove={() => setFilters((f) => ({ ...f, status: "all" }))} />
            )}
            {filters.regime === "competence" && <FilterChip label="Regime de competência" onRemove={() => setFilters((f) => ({ ...f, regime: "cash" }))} />}
            {(filters.min || filters.max) && (
              <FilterChip label={`Valor ${filters.min ? `≥ R$ ${filters.min}` : ""}${filters.min && filters.max ? " e " : ""}${filters.max ? `≤ R$ ${filters.max}` : ""}`} onRemove={() => setFilters((f) => ({ ...f, min: "", max: "" }))} />
            )}
            <button className="ml-1 text-muted-foreground hover:text-foreground hover:underline" onClick={() => setFilters(EMPTY_FILTERS)}>
              Limpar filtros
            </button>
          </div>
        )}

        {selectedRows.length > 0 && (
          <div className="flex items-center gap-2 border-y bg-brand-soft px-4 py-2 text-[12.5px] animate-pop-in">
            <span className="font-medium">
              {selectedRows.length} selecionado{selectedRows.length > 1 ? "s" : ""} · {formatBRL(selectedRows.reduce((s, m) => s + (m.type === "inflow" ? m.amount : -m.amount), 0))}
            </span>
            <div className="flex-1" />
            <Button
              onClick={() => {
                void setPaid(selectedRows.filter((m) => !m.paid).map((m) => m.id), true);
                setSelected(new Set());
              }}
            >
              <Check /> Marcar como efetuado
            </Button>
            <Button
              className="text-destructive-foreground"
              onClick={() => {
                void remove(selectedRows);
                setSelected(new Set());
              }}
            >
              <Trash2 /> Excluir
            </Button>
            <Button variant="ghost" size="icon" onClick={() => setSelected(new Set())} aria-label="Limpar seleção">
              <X />
            </Button>
          </div>
        )}

        {/* Celular: lista em cartões (a tabela larga fica só no computador). */}
        <ul className="border-t md:hidden">
          {rows.map((m) => {
            const contact = lookups.contact.get(m.contactId ?? "");
            const st = statusOf(m, today);
            const isIn = m.type === "inflow";
            return (
              <li key={m.id} className={cn("flex items-start gap-3 border-b px-4 py-3 active:bg-accent/60", selected.has(m.id) && "bg-brand-soft/60")} onClick={() => open({ kind: m.type, movement: m })}>
                <span onClick={(e) => e.stopPropagation()} className="pt-0.5">
                  <Checkbox
                    checked={selected.has(m.id)}
                    onCheckedChange={() =>
                      setSelected((s) => {
                        const n = new Set(s);
                        if (n.has(m.id)) n.delete(m.id);
                        else n.add(m.id);
                        return n;
                      })
                    }
                    aria-label={`Selecionar ${m.description}`}
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 text-[13.5px] font-medium leading-snug">{contact?.name ?? m.description ?? "—"}</span>
                    <span className={cn("shrink-0 text-[13.5px] font-semibold tabular", isIn ? "text-foreground" : "text-destructive-foreground")}>
                      {isIn ? "" : "− "}
                      {formatBRL(m.amount)}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[12px] text-muted-foreground">
                    {contact ? `${m.description} · ` : ""}
                    {categoryLabel(m, (id) => lookups.cat.get(id)?.name) ?? "Sem categoria"}
                    {m.totalInstallments > 0 ? ` · ${m.installment}/${m.totalInstallments}` : ""}
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11.5px] text-muted-foreground">
                    <span className="tabular">
                      {formatDate(m.date)} · {weekday(m.date).replace("-feira", "")}
                    </span>
                    <Badge tone={st.tone} dot>
                      {st.label}
                    </Badge>
                  </div>
                </div>
              </li>
            );
          })}
          {rows.length === 0 && <li className="px-4 py-12 text-center text-[13px] text-muted-foreground">Nenhum lançamento encontrado. Mude o período, a busca ou os filtros.</li>}
          {rows.length > 0 && (
            <li className="flex items-center justify-between bg-muted/50 px-4 py-3 text-[13px] font-semibold">
              <span>Total geral</span>
              <span className={cn("tabular", total < 0 && "text-destructive-foreground")}>
                {total >= 0 ? "+ " : ""}
                {formatBRL(total)}
              </span>
            </li>
          )}
        </ul>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full min-w-[860px] text-[13px]">
            <thead>
              <tr className="border-y bg-muted/40 text-left text-[12px] text-muted-foreground">
                <th className="w-10 py-2.5 pl-4">
                  <Checkbox
                    checked={allOnPage}
                    onCheckedChange={() =>
                      setSelected((s) => {
                        const n = new Set(s);
                        rows.forEach((m) => (allOnPage ? n.delete(m.id) : n.add(m.id)));
                        return n;
                      })
                    }
                    aria-label="Selecionar página"
                  />
                </th>
                <th className="w-32 py-2.5 font-medium">
                  <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => toggleSort("date")}>
                    Data <SortIcon active={sort.key === "date"} dir={sort.dir} />
                  </button>
                </th>
                <th className="py-2.5 font-medium">
                  <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => toggleSort("description")}>
                    Descrição <SortIcon active={sort.key === "description"} dir={sort.dir} />
                  </button>
                </th>
                <th className="py-2.5 font-medium">Cliente / Fornecedor</th>
                <th className="py-2.5 font-medium">Categoria</th>
                <th className="py-2.5 text-right font-medium">
                  <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => toggleSort("amount")}>
                    Valor <SortIcon active={sort.key === "amount"} dir={sort.dir} />
                  </button>
                </th>
                <th className="w-28 py-2.5 pl-4 font-medium">Status</th>
                <th className="w-12" />
              </tr>
            </thead>
            <tbody>
              {rows.map((m, i) => {
                const contact = lookups.contact.get(m.contactId ?? "");
                const cat = lookups.cat.get(m.categoryId ?? "");
                const grp = cat && lookups.grp.get(cat.groupId);
                const st = statusOf(m, today);
                const isIn = m.type === "inflow";
                return (
                  <tr
                    key={m.id}
                    onClick={() => open({ kind: m.type, movement: m })}
                    style={{ animationDelay: `${Math.min(i, 14) * 18}ms` }}
                    className={cn(
                      "group cursor-pointer border-b transition-colors animate-row-in hover:bg-accent/60",
                      selected.has(m.id) && "bg-brand-soft/60 hover:bg-brand-soft",
                    )}
                  >
                    <td className="py-2.5 pl-4" onClick={(e) => e.stopPropagation()}>
                      <Checkbox
                        checked={selected.has(m.id)}
                        onCheckedChange={() =>
                          setSelected((s) => {
                            const n = new Set(s);
                            if (n.has(m.id)) n.delete(m.id);
                            else n.add(m.id);
                            return n;
                          })
                        }
                        aria-label={`Selecionar ${m.description}`}
                      />
                    </td>
                    <td className="py-2.5">
                      <div className="tabular">{formatDate(m.date)}</div>
                      <div className="text-[11px] text-muted-foreground">{weekday(m.date)}</div>
                    </td>
                    <td className="max-w-[280px] py-2.5 pr-3">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            "grid size-6 shrink-0 place-items-center rounded-md transition-transform group-hover:scale-110",
                            isIn ? "bg-success-soft text-success-foreground" : "bg-destructive-soft text-destructive-foreground",
                          )}
                        >
                          {isIn ? <ArrowDownLeft className="size-3.5" /> : <ArrowUpRight className="size-3.5" />}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate font-medium">{m.description || "—"}</div>
                          {m.totalInstallments > 0 && (
                            <div className="text-[11px] text-muted-foreground">
                              Parcela {m.installment}/{m.totalInstallments}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="max-w-[240px] py-2.5 pr-3">
                      {contact ? (
                        <div className="flex items-center gap-2">
                          <ContactAvatar name={contact.name} />
                          <span className="truncate">{contact.name}</span>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">
                      {cat ? (
                        <span className="inline-flex items-center gap-2">
                          <span className="size-2 rounded-full" style={{ background: groupColor(grp?.color) }} />
                          <span className="truncate" title={categoryLabel(m, (id) => lookups.cat.get(id)?.name)}>
                            {categoryLabel(m, (id) => lookups.cat.get(id)?.name)}
                          </span>
                        </span>
                      ) : (
                        <span className="text-muted-foreground">Sem categoria</span>
                      )}
                    </td>
                    <td className={cn("py-2.5 text-right font-semibold tabular", isIn ? "text-foreground" : "text-destructive-foreground")}>
                      {formatBRL(m.amount)}
                    </td>
                    <td className="py-2.5 pl-4">
                      <Badge tone={st.tone} dot>
                        {st.label}
                      </Badge>
                    </td>
                    <td className="py-2.5 pr-3 text-right" onClick={(e) => e.stopPropagation()}>
                      <RowMenu
                        movement={m}
                        onEdit={() => open({ kind: m.type, movement: m })}
                        onTogglePaid={() => void setPaid([m.id], !m.paid)}
                        onDuplicate={() => void duplicate(m)}
                        onDelete={() => void remove([m])}
                      />
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-16 text-center">
                    <div className="mx-auto grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
                      <Search className="size-4" />
                    </div>
                    <div className="mt-3 text-[14px] font-medium">Nenhum lançamento encontrado</div>
                    <div className="text-[12.5px] text-muted-foreground">Mude o período, a busca ou os filtros.</div>
                    {(query || activeFilters > 0 || type !== "all") && (
                      <Button
                        className="mt-3"
                        onClick={() => {
                          setQuery("");
                          setFilters(EMPTY_FILTERS);
                          setType("all");
                        }}
                      >
                        <RotateCcw /> Limpar filtros
                      </Button>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr className="bg-muted/50">
                  <td colSpan={5} className="py-3 pl-4 text-[13px] font-semibold">
                    Total geral
                  </td>
                  <td className={cn("py-3 text-right font-semibold tabular", total < 0 && "text-destructive-foreground")}>
                    {total >= 0 ? "+ " : ""}
                    {formatBRL(total)}
                  </td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        <div className="flex items-center justify-between px-4 py-3 text-[12.5px] text-muted-foreground">
          <span>
            {filtered.length} lançamento{filtered.length === 1 ? "" : "s"}
          </span>
          {pages > 1 && (
            <div className="flex items-center gap-2">
              <Button disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
                <ChevronLeft /> Anterior
              </Button>
              <span className="tabular">
                {safePage + 1} de {pages}
              </span>
              <Button disabled={safePage >= pages - 1} onClick={() => setPage(safePage + 1)}>
                Próxima <ChevronRight />
              </Button>
            </div>
          )}
        </div>
      </Card>
      )}
    </>
  );
}

function SortIcon({ active, dir }: { active: boolean; dir: "asc" | "desc" }) {
  if (!active) return <ArrowUpDown className="size-3 opacity-40" />;
  return dir === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />;
}

function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-brand-soft py-0.5 pl-2.5 pr-1 text-brand-foreground">
      {label}
      <button onClick={onRemove} className="rounded-full p-0.5 hover:bg-brand/15" aria-label={`Remover filtro ${label}`}>
        <X className="size-3" />
      </button>
    </span>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return <span className="mb-1 block text-[12px] font-medium">{children}</span>;
}

function RowMenu({
  movement,
  onEdit,
  onTogglePaid,
  onDuplicate,
  onDelete,
}: {
  movement: Movement;
  onEdit: () => void;
  onTogglePaid: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const item =
    "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[13px] outline-none data-[highlighted]:bg-accent [&_svg]:size-3.5 [&_svg]:text-muted-foreground";
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button className="rounded-md p-1 text-muted-foreground opacity-60 transition hover:bg-accent hover:text-foreground group-hover:opacity-100" aria-label="Ações">
          <MoreHorizontal className="size-4" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className="z-50 min-w-48 rounded-xl border bg-popover p-1 shadow-xl animate-pop-in">
          <DropdownMenu.Item className={item} onSelect={onEdit}>
            <Pencil /> Editar
          </DropdownMenu.Item>
          <DropdownMenu.Item className={item} onSelect={onTogglePaid}>
            {movement.paid ? <RotateCcw /> : <Check />}
            {movement.paid ? "Desfazer baixa" : movement.type === "inflow" ? "Marcar como recebido" : "Marcar como pago"}
          </DropdownMenu.Item>
          <DropdownMenu.Item className={item} onSelect={onDuplicate}>
            <Copy /> Duplicar
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item className={cn(item, "text-destructive-foreground [&_svg]:text-destructive-foreground")} onSelect={onDelete}>
            <Trash2 /> Excluir
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function FiltersPopover({
  value,
  count,
  onApply,
  accounts,
  groups,
  categories,
  contacts,
}: {
  value: Filters;
  count: number;
  onApply: (f: Filters) => void;
  accounts: { id: string; name: string }[];
  groups: { id: string; name: string; color?: string }[];
  categories: { id: string; name: string; groupId: string; hint?: string; color?: string }[];
  contacts: { id: string; name: string }[];
}) {
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState(value);
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setDraft((d) => ({ ...d, [k]: v }));
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setDraft(value);
      }}
    >
      <PopoverTrigger asChild>
        <Button className={cn(count > 0 && "border-brand/50 bg-brand-soft text-brand-foreground")}>
          <Filter /> Filtros
          {count > 0 && <span className="grid size-4 place-items-center rounded-full bg-primary text-[10px] text-primary-foreground">{count}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[420px] p-0">
        <div className="space-y-4 p-4">
          <div className="text-eyebrow uppercase text-muted-foreground">Conta e situação</div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Contas</FieldLabel>
              <MultiSelect options={accounts} value={draft.accountIds} onChange={(v) => set("accountIds", v)} all="Todas as contas" noun="contas" />
            </div>
            <label>
              <FieldLabel>Status</FieldLabel>
              <select className={selectClass} value={draft.status} onChange={(e) => set("status", e.target.value as Status)}>
                <option value="all">Todos</option>
                <option value="paid">Efetuados</option>
                <option value="open">Em aberto</option>
                <option value="overdue">Vencidos</option>
              </select>
            </label>
            <label className="col-span-2">
              <FieldLabel>Regime do período</FieldLabel>
              <select className={selectClass} value={draft.regime} onChange={(e) => set("regime", e.target.value as Filters["regime"])}>
                <option value="cash">Caixa (data do lançamento)</option>
                <option value="competence">Competência (mês de referência)</option>
              </select>
            </label>
          </div>
          <div className="text-eyebrow uppercase text-muted-foreground">Classificação</div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel>Grupos de categoria</FieldLabel>
              <MultiSelect
                options={groups}
                value={draft.groupIds}
                onChange={(v) => setDraft((d) => ({ ...d, groupIds: v, categoryIds: v.length ? d.categoryIds.filter((id) => v.includes(categories.find((c) => c.id === id)?.groupId ?? "")) : d.categoryIds }))}
                all="Todos os grupos"
                noun="grupos"
              />
            </div>
            <div>
              <FieldLabel>Categorias</FieldLabel>
              <MultiSelect
                options={categories.filter((c) => !draft.groupIds.length || draft.groupIds.includes(c.groupId))}
                value={draft.categoryIds}
                onChange={(v) => set("categoryIds", v)}
                all="Todas as categorias"
                noun="categorias"
              />
            </div>
            <div className="col-span-2">
              <FieldLabel>Clientes / Fornecedores</FieldLabel>
              <MultiSelect options={contacts} value={draft.contactIds} onChange={(v) => set("contactIds", v)} all="Todos" noun="clientes" searchable />
            </div>
          </div>
          <div className="text-eyebrow uppercase text-muted-foreground">Valor do lançamento</div>
          <div className="grid grid-cols-2 gap-3">
            {(["min", "max"] as const).map((k) => (
              <label key={k}>
                <FieldLabel>{k === "min" ? "Mínimo" : "Máximo"}</FieldLabel>
                <div className="relative">
                  <span className="pointer-events-none absolute left-2.5 top-1.5 text-[12px] text-muted-foreground">R$</span>
                  <input inputMode="decimal" className={cn(selectClass, "pl-8")} value={draft[k]} onChange={(e) => set(k, e.target.value.replace(/[^\d,]/g, ""))} />
                </div>
              </label>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2 sticky bottom-0 z-10 rounded-b-xl border-t bg-card bg-[linear-gradient(var(--muted),var(--muted))] px-4 py-3">
          <button className="text-[12.5px] text-muted-foreground hover:text-foreground" onClick={() => setDraft(EMPTY_FILTERS)}>
            Limpar tudo
          </button>
          <div className="flex-1" />
          <Button onClick={() => setOpen(false)}>Cancelar</Button>
          <Button
            variant="primary"
            onClick={() => {
              onApply(draft);
              setOpen(false);
            }}
          >
            Aplicar filtros
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

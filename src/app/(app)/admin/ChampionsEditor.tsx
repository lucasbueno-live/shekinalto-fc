"use client";

import { useMemo, useState, useTransition } from "react";
import { addTitle, setTitles, type FormState } from "@/app/actions";
import { Icon } from "@/components/Icon";
import { TitlesPatch } from "@/components/TitlesPatch";
import { FormMessage, inputCls } from "@/components/ui";

type Row = { id: string; name: string; photoUrl: string | null; titles: number };

const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * Campeões da Copa Shekinalto. Dois jeitos de mexer:
 * tocar nos jogadores do time campeão e somar 1 título de uma vez, ou corrigir
 * o número de alguém com − e +. Tudo responde na hora; o servidor confirma depois.
 */
export function ChampionsEditor({ players }: { players: Row[] }) {
  const [titles, setLocal] = useState<Record<string, number>>(() => Object.fromEntries(players.map((p) => [p.id, p.titles])));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [state, setState] = useState<FormState>();
  const [pending, start] = useTransition();

  // Campeões primeiro (mais títulos no topo); a ordem só muda ao recarregar, para a lista não pular enquanto você mexe.
  const ordered = useMemo(
    () => [...players].sort((a, b) => b.titles - a.titles || a.name.localeCompare(b.name, "pt-BR")),
    [players],
  );
  const shown = query ? ordered.filter((p) => norm(p.name).includes(norm(query))) : ordered;
  const champions = Object.values(titles).filter((n) => n > 0).length;

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function step(id: string, delta: number) {
    const value = Math.max(0, Math.min(99, (titles[id] ?? 0) + delta));
    if (value === titles[id]) return;
    setLocal((t) => ({ ...t, [id]: value }));
    start(async () => {
      const res = await setTitles(id, value);
      if (res?.error) setState(res);
    });
  }

  function crown() {
    const ids = [...selected];
    setLocal((t) => {
      const next = { ...t };
      for (const id of ids) next[id] = Math.min(99, (next[id] ?? 0) + 1);
      return next;
    });
    setSelected(new Set());
    start(async () => setState(await addTitle(ids)));
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-chalk-dim">
        Acabou uma Copa? Toque em cada jogador do time campeão e some 1 título para todos de uma vez. Para corrigir alguém, use − e +.
      </p>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Buscar jogador"
        aria-label="Buscar jogador"
        className={inputCls}
      />
      <p className="text-sm text-chalk-dim" aria-live="polite">
        {champions === 0 ? "Ninguém tem título ainda." : champions === 1 ? "1 jogador já foi campeão." : `${champions} jogadores já foram campeões.`}
      </p>

      <ul className="flex flex-col divide-y divide-chalk/10 overflow-hidden rounded-lg bg-turf-950/55 ring-1 ring-chalk/10">
        {shown.map((p) => {
          const n = titles[p.id] ?? 0;
          const on = selected.has(p.id);
          return (
            <li key={p.id} className={`flex min-h-14 items-center gap-2 pr-2 transition-colors duration-100 ${on ? "bg-bib/15" : ""}`}>
              <button
                type="button"
                onClick={() => toggle(p.id)}
                aria-pressed={on}
                className="flex min-h-14 min-w-0 flex-1 items-center gap-3 pl-4 text-left transition-transform duration-100 ease-out active:scale-[0.98]"
              >
                <span
                  aria-hidden
                  className={`grid size-6 shrink-0 place-items-center rounded-full ring-2 transition-colors duration-100 ${on ? "bg-bib text-turf-950 ring-bib" : "ring-chalk/30"}`}
                >
                  {on && <Icon name="check" className="size-4" />}
                </span>
                <span className="truncate font-semibold">{p.name}</span>
              </button>
              {n > 0 && <TitlesPatch titles={n} className="w-6 shrink-0" />}
              <div className="flex shrink-0 items-center rounded-md ring-1 ring-chalk/20">
                <button
                  type="button"
                  onClick={() => step(p.id, -1)}
                  disabled={n === 0}
                  aria-label={`Tirar um título de ${p.name}`}
                  className="grid size-10 place-items-center font-display text-xl font-black transition-transform duration-100 ease-out active:scale-90 disabled:text-chalk/25"
                >
                  −
                </button>
                <span className="w-7 text-center font-display text-lg font-black tabular-nums" aria-label={`${n} títulos`}>
                  {n}
                </span>
                <button
                  type="button"
                  onClick={() => step(p.id, 1)}
                  aria-label={`Somar um título para ${p.name}`}
                  className="grid size-10 place-items-center font-display text-xl font-black transition-transform duration-100 ease-out active:scale-90"
                >
                  +
                </button>
              </div>
            </li>
          );
        })}
        {shown.length === 0 && <li className="px-4 py-4 text-chalk-dim">Ninguém com esse nome.</li>}
      </ul>
      <FormMessage state={state} />

      {/* Barra que aparece ao escolher jogadores; fica acima da navegação, como uma camada de vidro. */}
      {selected.size > 0 && (
        <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 flex items-center gap-2 rounded-xl bg-turf-950/80 p-2 shadow-[0_10px_30px_rgb(0_0_0/0.45)] ring-1 ring-chalk/15 backdrop-blur-xl backdrop-saturate-150 motion-safe:animate-[bar-in_200ms_cubic-bezier(0.2,0.8,0.2,1)]">
          <button
            type="button"
            onClick={crown}
            disabled={pending}
            className="min-h-12 flex-1 rounded-md bg-bib px-3 font-display text-xl font-extrabold text-turf-950 transition-transform duration-100 ease-out active:scale-[0.97] active:bg-bib-deep"
          >
            Somar 1 título para {selected.size === 1 ? "1 jogador" : `${selected.size} jogadores`}
          </button>
          <button
            type="button"
            onClick={() => setSelected(new Set())}
            className="min-h-12 rounded-md px-3 font-semibold text-chalk-dim transition-transform duration-100 ease-out active:scale-[0.97]"
          >
            Limpar
          </button>
        </div>
      )}
    </div>
  );
}

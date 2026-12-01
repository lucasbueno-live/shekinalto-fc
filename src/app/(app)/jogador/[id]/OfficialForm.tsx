"use client";

import { useActionState, useState, useTransition } from "react";
import { clearOfficialAttrs, setOfficialAttrs, type FormState } from "@/app/actions";
import { Button, FormMessage } from "@/components/ui";
import { ATTR_LABEL, FIELD_ATTRS, type Attr, type GkRole, type Position } from "@/lib/domain";
import { CARD_MAX, CARD_MIN, cardFromBase, OFFICIAL_WEIGHT, type VoteBase } from "@/lib/rating";

type Props = {
  playerId: string;
  primaryPosition: Position;
  gkRole: GkRole;
  attrs: Attr[];
  /** Ajuste salvo, ou os valores atuais da carta quando ainda não há ajuste. */
  initial: Partial<Record<Attr, number>>;
  /** Votos da galera já aparados e somados, para a prévia da média. */
  base: VoteBase;
  isOfficial: boolean;
};

const clamp = (v: number) => Math.min(CARD_MAX, Math.max(CARD_MIN, Math.round(v)));

/**
 * Ajuste fino do organizador: cada atributo na escala da carta (40 a 99), contando
 * como OFFICIAL_WEIGHT votos na média. A prévia mostra como a carta fica.
 */
export function OfficialForm({ playerId, primaryPosition, gkRole, attrs, initial, base, isOfficial }: Props) {
  const [values, setValues] = useState<Partial<Record<Attr, number>>>(() =>
    Object.fromEntries(attrs.map((a) => [a, clamp(initial[a] ?? 60)])),
  );
  const [state, action, pending] = useActionState(setOfficialAttrs, undefined);
  const [clearState, setClearState] = useState<FormState>();
  const [clearing, startClear] = useTransition();

  const voteCount = Math.max(0, ...attrs.map((a) => base[a]?.n ?? 0));
  const preview = cardFromBase({ primaryPosition, gkRole, base, official: values, provisional: false, voteCount, source: "organizador" });
  const set = (a: Attr, v: number) => setValues((s) => ({ ...s, [a]: clamp(v) }));
  const field = attrs.filter((a) => (FIELD_ATTRS as readonly string[]).includes(a));
  const gk = attrs.filter((a) => !(FIELD_ATTRS as readonly string[]).includes(a));

  const group = (list: Attr[], label?: string) => (
    <fieldset className="flex flex-col gap-4">
      {label && <legend className="mb-1 font-display text-xl font-extrabold">{label}</legend>}
      {list.map((a) => (
        <div key={a} className="flex flex-col gap-1">
          <label htmlFor={`o-${a}`} className="flex items-baseline justify-between font-semibold">
            {ATTR_LABEL[a]}
            <span className="font-display text-2xl font-black tabular-nums">{values[a]}</span>
          </label>
          <p className="-mt-1 text-sm text-chalk-dim">Na carta: {preview.attrs[a]}</p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => set(a, (values[a] ?? 60) - 1)}
              aria-label={`Diminuir ${ATTR_LABEL[a]}`}
              className="grid size-10 shrink-0 place-items-center rounded-md font-display text-xl font-black ring-1 ring-chalk/20 active:bg-chalk/10"
            >
              −
            </button>
            <input
              id={`o-${a}`}
              type="range"
              name={`o_${a}`}
              min={CARD_MIN}
              max={CARD_MAX}
              step={1}
              value={values[a]}
              onChange={(e) => set(a, Number(e.target.value))}
              className="h-10 flex-1 accent-bib"
            />
            <button
              type="button"
              onClick={() => set(a, (values[a] ?? 60) + 1)}
              aria-label={`Aumentar ${ATTR_LABEL[a]}`}
              className="grid size-10 shrink-0 place-items-center rounded-md font-display text-xl font-black ring-1 ring-chalk/20 active:bg-chalk/10"
            >
              +
            </button>
          </div>
        </div>
      ))}
    </fieldset>
  );

  return (
    <form action={action} className="flex flex-col gap-6">
      <input type="hidden" name="playerId" value={playerId} />
      <div className="flex items-center justify-between rounded-md bg-turf-950/55 px-4 py-3 ring-1 ring-chalk/10">
        <span className="text-chalk-dim">Nota geral da carta</span>
        <span className="font-display text-4xl font-black tabular-nums">{preview.overall}</span>
      </div>
      {field.length > 0 && group(field, gk.length ? "Na linha" : undefined)}
      {gk.length > 0 && group(gk, field.length ? "No gol" : undefined)}
      {gk.length > 0 && field.length > 0 && (
        <p className="-mt-3 text-sm text-chalk-dim">Nota no gol: {preview.gkOverall}</p>
      )}
      <FormMessage state={state} />
      <Button disabled={pending}>{pending ? "Salvando…" : isOfficial ? "Atualizar ajuste" : `Salvar ajuste (vale ${OFFICIAL_WEIGHT} votos)`}</Button>
      {isOfficial && (
        <div className="flex flex-col gap-1">
          <Button
            type="button"
            variant="ghost"
            disabled={clearing}
            onClick={() => startClear(async () => setClearState(await clearOfficialAttrs(playerId)))}
          >
            Tirar meu ajuste
          </Button>
          <FormMessage state={clearState} />
        </div>
      )}
    </form>
  );
}

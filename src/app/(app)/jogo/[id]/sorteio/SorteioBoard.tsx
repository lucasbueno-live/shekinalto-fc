"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition, type FormEvent } from "react";
import { publishDraw, type GuestInput } from "@/app/actions";
import { Icon } from "@/components/Icon";
import { TeamColumn } from "@/components/TeamsView";
import { Button, FormMessage, inputCls } from "@/components/ui";
import { POSITION_LABEL, POSITIONS, type Position } from "@/lib/domain";
import {
  drawTeams,
  evaluate,
  fmt1,
  GUEST_MAX,
  GUEST_MIN,
  GUEST_PREFIX,
  makeGuest,
  suggestTeamCount,
  type DrawPlayer,
  type DrawResult,
} from "@/lib/draw";
import { CopyButton } from "../../../client-bits";
import { teamsText } from "@/lib/whatsapp";

type Props = { matchId: string; players: DrawPlayer[]; dateLabel: string; positions: Record<string, string> };

const MIN_TO_DRAW = 4;

/** Avulsos ficam só neste aparelho (sessionStorage), para não sumirem ao recarregar a tela. */
const storageKey = (matchId: string) => `sorteio-avulsos-${matchId}`;

function loadGuests(matchId: string): GuestInput[] {
  try {
    const raw = JSON.parse(sessionStorage.getItem(storageKey(matchId)) ?? "[]");
    return Array.isArray(raw) ? raw.filter((g) => makeGuest(g)) : [];
  } catch {
    return [];
  }
}

export function SorteioBoard({ matchId, players: members, dateLabel, positions }: Props) {
  const router = useRouter();
  const [guestInputs, setGuestInputs] = useState<GuestInput[]>([]);
  const guests = useMemo(() => guestInputs.map((g) => makeGuest(g)!).filter(Boolean), [guestInputs]);
  const players = useMemo(() => [...members, ...guests], [members, guests]);
  const maxTeams = Math.min(4, Math.floor(players.length / 2));
  const [teamCount, setTeamCount] = useState(() => Math.max(2, Math.min(maxTeams, suggestTeamCount(players.length))));
  const [result, setResult] = useState<DrawResult | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [publishing, startPublish] = useTransition();
  const [message, setMessage] = useState<{ error?: string; ok?: string }>();
  const canDraw = players.length >= MIN_TO_DRAW;

  function run(n = teamCount, list = players) {
    if (list.length < MIN_TO_DRAW) return setResult(null);
    setDrawing(true);
    setSelected(null);
    setMessage(undefined);
    // deixa o botão mostrar "Sorteando…" antes do cálculo ocupar a tela
    setTimeout(() => {
      setResult(drawTeams(list, n, { runs: 120 }));
      setDrawing(false);
    }, 20);
  }

  // Primeiro sorteio só no navegador (cada sorteio usa uma semente diferente), já com os avulsos guardados.
  useEffect(() => {
    const t = setTimeout(() => {
      const saved = loadGuests(matchId);
      const list = [...members, ...saved.map((g) => makeGuest(g)!)];
      const n = Math.max(2, Math.min(Math.min(4, Math.floor(list.length / 2)), suggestTeamCount(list.length)));
      setGuestInputs(saved);
      setTeamCount(n);
      if (list.length >= MIN_TO_DRAW) setResult(drawTeams(list, n, { runs: 120 }));
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Muda a lista de avulsos, guarda no aparelho e sorteia de novo com a lista nova. */
  function changeGuests(next: GuestInput[]) {
    setGuestInputs(next);
    try {
      sessionStorage.setItem(storageKey(matchId), JSON.stringify(next));
    } catch {}
    const list = [...members, ...next.map((g) => makeGuest(g)!)];
    const max = Math.min(4, Math.floor(list.length / 2));
    const n = Math.max(2, Math.min(teamCount, max));
    setTeamCount(n);
    run(n, list);
  }

  const fixedGks = useMemo(() => players.filter((p) => p.gkRole === "fixo").length, [players]);

  function pick(id: string) {
    if (!result) return;
    if (!selected) return setSelected(id);
    if (selected === id) return setSelected(null);
    const teams = result.teams.map((t) => t.players);
    const ta = teams.findIndex((t) => t.some((p) => p.id === selected));
    const tb = teams.findIndex((t) => t.some((p) => p.id === id));
    if (ta === tb) return setSelected(id);
    const pa = teams[ta].find((p) => p.id === selected)!;
    const pb = teams[tb].find((p) => p.id === id)!;
    const next = teams.map((t, i) => (i === ta ? t.map((p) => (p.id === pa.id ? pb : p)) : i === tb ? t.map((p) => (p.id === pb.id ? pa : p)) : t));
    setResult(evaluate(next));
    setSelected(null);
  }

  function publish() {
    if (!result) return;
    startPublish(async () => {
      const res = await publishDraw(
        matchId,
        result.teams.map((t) => t.players.map((p) => p.id)),
        guestInputs,
      );
      setMessage(res);
      if (res?.ok) {
        try {
          sessionStorage.removeItem(storageKey(matchId));
        } catch {}
        router.push("/");
      }
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <GuestsPanel
        guests={guestInputs}
        members={members}
        onChange={changeGuests}
        startOpen={!canDraw}
      />

      {!canDraw && (
        <p className="text-chalk-dim">
          Precisa de pelo menos {MIN_TO_DRAW} pessoas para sortear. Agora {players.length === 1 ? "tem 1" : `são ${players.length}`}
          {guests.length > 0 ? `, contando ${guests.length === 1 ? "o avulso" : "os avulsos"}` : ""}.
        </p>
      )}

      {canDraw && (
      <>
      <fieldset>
        <legend className="mb-2 font-semibold">Quantos times?</legend>
        <div className="grid grid-cols-3 gap-2">
          {[2, 3, 4].map((n) => (
            <button
              key={n}
              type="button"
              disabled={n > maxTeams}
              aria-pressed={teamCount === n}
              onClick={() => {
                setTeamCount(n);
                run(n);
              }}
              className={`min-h-12 rounded-md font-display text-xl font-extrabold ring-1 disabled:opacity-30 ${
                teamCount === n ? "bg-chalk text-turf-950 ring-chalk" : "ring-chalk/25"
              }`}
            >
              {n} times
            </button>
          ))}
        </div>
        <p className="mt-2 text-sm text-chalk-dim">
          {members.length} confirmados
          {guests.length > 0 && ` + ${guests.length} ${guests.length === 1 ? "avulso" : "avulsos"}`}, {fixedGks}{" "}
          {fixedGks === 1 ? "goleiro fixo" : "goleiros fixos"}. Sugestão: {suggestTeamCount(players.length)} times.
        </p>
      </fieldset>

      <div className="grid grid-cols-2 gap-3">
        <Button type="button" variant="ghost" onClick={() => run()} disabled={drawing}>
          {drawing ? "Sorteando…" : "Sortear de novo"}
        </Button>
        <Button type="button" onClick={publish} disabled={!result || drawing || publishing}>
          {publishing ? "Publicando…" : "Publicar times"}
        </Button>
      </div>
      <FormMessage state={message} />

      {result && (
        <>
          <div className="flex items-baseline justify-between rounded-lg bg-turf-950/60 px-4 py-3 ring-1 ring-chalk/10">
            <span>Diferença de força</span>
            <strong className={`font-display text-3xl font-black tabular-nums ${result.spread > 2 ? "text-danger" : "text-chalk"}`}>
              {fmt1(result.spread)}
            </strong>
          </div>

          <p className="text-sm text-chalk-dim" aria-live="polite">
            {selected ? "Agora toque em alguém do outro time para trocar." : "Para trocar dois jogadores, toque em um e depois no outro."}
          </p>

          <div className="flex flex-col gap-3">
            {result.teams.map((t, i) => (
              <TeamColumn key={t.name} team={t} index={i} selected={selected} onPick={pick} />
            ))}
          </div>
        </>
      )}

      {result && <CopyButton text={teamsText(result, dateLabel, positions)} label="Copiar times" />}
      </>
      )}
    </div>
  );
}

/** Formulário rápido de avulsos: nome, posição e uma nota de 40 a 99 que só vale para este sorteio. */
function GuestsPanel({
  guests,
  members,
  onChange,
  startOpen,
}: {
  guests: GuestInput[];
  members: DrawPlayer[];
  onChange: (next: GuestInput[]) => void;
  startOpen: boolean;
}) {
  // Sugestão de nota: a média de quem já está confirmado na linha, para o avulso entrar "no meio".
  const suggested = useMemo(() => {
    const field = members.filter((p) => p.gkRole !== "fixo");
    if (!field.length) return 70;
    return Math.round(field.reduce((s, p) => s + p.overall, 0) / field.length);
  }, [members]);
  const [name, setName] = useState("");
  const [position, setPosition] = useState<Position>("MEI");
  const [overall, setOverall] = useState<string>("");
  const [error, setError] = useState<string>();
  const value = overall === "" ? suggested : Number(overall);

  function add(e: FormEvent) {
    e.preventDefault();
    const input: GuestInput = { id: `${GUEST_PREFIX}${crypto.randomUUID()}`, name, overall: value, position };
    if (!makeGuest(input)) {
      setError(!name.trim() ? "Coloque um nome." : `A nota vai de ${GUEST_MIN} a ${GUEST_MAX}.`);
      return;
    }
    setError(undefined);
    setName("");
    setOverall("");
    onChange([...guests, input]);
  }

  const bump = (d: number) => setOverall(String(Math.min(GUEST_MAX, Math.max(GUEST_MIN, Math.round(value) + d))));

  return (
    <details className="rounded-lg bg-turf-950/60 ring-1 ring-chalk/10" open={startOpen || guests.length > 0}>
      <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-2 px-4 font-semibold">
        <span>Avulsos (gente de fora do app)</span>
        <span className="text-sm text-chalk-dim">{guests.length ? guests.length : "nenhum"}</span>
      </summary>
      <div className="flex flex-col gap-3 px-4 pb-4">
        <p className="text-sm text-chalk-dim">
          Entram só neste sorteio. A nota serve para equilibrar os times e não fica salva em lugar nenhum.
        </p>

        {guests.length > 0 && (
          <ul className="flex flex-col">
            {guests.map((g) => (
              <li key={g.id} className="flex min-h-11 items-center justify-between gap-2 border-b border-chalk/10 last:border-0">
                <span className="truncate">{g.name}</span>
                <span className="flex shrink-0 items-center gap-2 font-display font-extrabold tabular-nums">
                  <span className="text-xs font-semibold text-chalk-dim">{g.position}</span>
                  {g.overall}
                  <button
                    type="button"
                    onClick={() => onChange(guests.filter((x) => x.id !== g.id))}
                    className="grid size-10 place-items-center rounded text-chalk-dim active:bg-chalk/10"
                  >
                    <Icon name="close" className="size-5" label={`Tirar ${g.name}`} />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={add} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-semibold">Nome</span>
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={30} placeholder="Ex.: Primo do João" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold">Posição</span>
              <select className={inputCls} value={position} onChange={(e) => setPosition(e.target.value as Position)}>
                {POSITIONS.map((p) => (
                  <option key={p} value={p}>
                    {POSITION_LABEL[p]}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="guest-overall" className="text-sm font-semibold">
                Nota ({GUEST_MIN} a {GUEST_MAX})
              </label>
              <div className="flex items-stretch gap-1">
                <button type="button" onClick={() => bump(-5)} className="w-11 rounded-md font-display text-xl font-extrabold ring-1 ring-chalk/25 active:bg-chalk/10" aria-label="Diminuir 5">
                  −
                </button>
                <input
                  id="guest-overall"
                  className={`${inputCls} text-center font-display text-xl font-extrabold tabular-nums`}
                  inputMode="numeric"
                  value={overall === "" ? String(suggested) : overall}
                  onChange={(e) => setOverall(e.target.value.replace(/\D/g, "").slice(0, 2))}
                />
                <button type="button" onClick={() => bump(5)} className="w-11 rounded-md font-display text-xl font-extrabold ring-1 ring-chalk/25 active:bg-chalk/10" aria-label="Aumentar 5">
                  +
                </button>
              </div>
            </div>
          </div>
          <p className="text-xs text-chalk-dim">A nota começa na média dos confirmados ({suggested}). Ajuste para mais ou para menos.</p>
          {error && (
            <p role="alert" className="text-sm font-medium text-danger">
              {error}
            </p>
          )}
          <Button type="submit" variant="ghost">
            Adicionar avulso
          </Button>
        </form>
      </div>
    </details>
  );
}

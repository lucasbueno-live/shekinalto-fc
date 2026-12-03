"use server";

import bcrypt from "bcryptjs";
import { and, count, eq, inArray, ne, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb, schema } from "@/db";
import { requireAdmin, requirePlayer } from "@/lib/auth";
import { attrsFor, GK_ROLES, POSITIONS, type Attr, type GkRole, type Position, type Ratings } from "@/lib/domain";
import { CARD_MAX, CARD_MIN } from "@/lib/rating";
import { evaluate, makeGuest } from "@/lib/draw";
import { isValidInvite, rotateInviteCode } from "@/lib/invite";
import { notify, notifyAll } from "@/lib/push";
import { isValidTime, matchStart, shortWhen } from "@/lib/schedule";
import { listPlayers, listSignups, toDrawPlayer } from "@/lib/queries";
import { createSession, destroySession } from "@/lib/session";

export type FormState = { error?: string; ok?: string } | undefined;

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const isPin = (s: string) => /^\d{4}$/.test(s);
const asPosition = (s: string): Position | null => ((POSITIONS as readonly string[]).includes(s) ? (s as Position) : null);
const asGkRole = (s: string): GkRole => ((GK_ROLES as readonly string[]).includes(s) ? (s as GkRole) : "nao");

function readRatings(fd: FormData, gkRole: GkRole, prefix = "r_"): Ratings | null {
  const out: Ratings = {};
  for (const a of attrsFor(gkRole)) {
    const v = Number(fd.get(prefix + a));
    if (!Number.isInteger(v) || v < 1 || v > 10) return null;
    out[a] = v;
  }
  return out;
}

function readSecondary(fd: FormData, primary: Position): Position[] {
  return fd
    .getAll("secondary")
    .map((v) => asPosition(String(v)))
    .filter((p): p is Position => !!p && p !== primary && p !== "GOL");
}

// ---------- entrada ----------

export async function login(_: FormState, fd: FormData): Promise<FormState> {
  const playerId = str(fd, "playerId");
  const pin = str(fd, "pin");
  if (!playerId) return { error: "Escolha seu nome na lista." };
  if (!isPin(pin)) return { error: "O PIN tem 4 números." };

  const db = await getDb();
  const [p] = await db.select().from(schema.players).where(eq(schema.players.id, playerId));
  if (!p || !p.active) return { error: "Esse jogador não está mais no elenco. Fale com o organizador." };
  if (p.lockedUntil && p.lockedUntil > new Date()) {
    const min = Math.ceil((p.lockedUntil.getTime() - Date.now()) / 60000);
    return { error: `Muitas tentativas erradas. Tente de novo em ${min} min ou peça ao organizador para redefinir seu PIN.` };
  }
  if (!(await bcrypt.compare(pin, p.pinHash))) {
    const attempts = p.failedPinAttempts + 1;
    const locked = attempts >= MAX_ATTEMPTS;
    await db
      .update(schema.players)
      .set({
        failedPinAttempts: locked ? 0 : attempts,
        lockedUntil: locked ? new Date(Date.now() + LOCK_MINUTES * 60000) : null,
      })
      .where(eq(schema.players.id, p.id));
    return {
      error: locked
        ? `PIN errado. Entrada bloqueada por ${LOCK_MINUTES} minutos.`
        : `PIN errado. Restam ${MAX_ATTEMPTS - attempts} tentativas.`,
    };
  }
  await db.update(schema.players).set({ failedPinAttempts: 0, lockedUntil: null }).where(eq(schema.players.id, p.id));
  await createSession(p.id);
  redirect("/");
}

/** Só funciona com o banco vazio: cria o primeiro organizador. */
export async function setupOrganizer(_: FormState, fd: FormData): Promise<FormState> {
  const db = await getDb();
  const [{ n }] = await db.select({ n: count() }).from(schema.players);
  if (n > 0) return { error: "O elenco já foi criado. Entre com seu nome e PIN." };
  const name = str(fd, "name");
  const pin = str(fd, "pin");
  const primary = asPosition(str(fd, "primary"));
  if (name.length < 2) return { error: "Digite seu nome." };
  if (!isPin(pin)) return { error: "O PIN precisa ter 4 números." };
  if (!primary) return { error: "Escolha sua posição." };
  const [p] = await db
    .insert(schema.players)
    .values({
      name,
      primaryPosition: primary,
      gkRole: primary === "GOL" ? "fixo" : "nao",
      pinHash: await bcrypt.hash(pin, 10),
      role: "admin",
    })
    .returning();
  await createSession(p.id);
  redirect("/admin");
}

export async function logout() {
  await destroySession();
  redirect("/entrar");
}

// ---------- votação ----------

export async function saveVote(_: FormState, fd: FormData): Promise<FormState> {
  const me = await requirePlayer();
  const targetId = str(fd, "targetId");
  if (targetId === me.id) return { error: "Sua própria carta você ajusta no perfil." };
  const db = await getDb();
  const [target] = await db.select().from(schema.players).where(eq(schema.players.id, targetId));
  if (!target || !target.active) return { error: "Jogador não encontrado." };
  const ratings = readRatings(fd, target.gkRole);
  if (!ratings) return { error: "Dê uma nota de 1 a 10 em cada atributo." };
  await db
    .insert(schema.votes)
    .values({ voterId: me.id, targetId, ratings })
    .onConflictDoUpdate({
      target: [schema.votes.voterId, schema.votes.targetId],
      set: { ratings, updatedAt: new Date() },
    });
  revalidatePath("/", "layout");
  return { ok: "Voto salvo." };
}

// ---------- perfil ----------

export async function updateProfile(_: FormState, fd: FormData): Promise<FormState> {
  const me = await requirePlayer();
  const primary = asPosition(str(fd, "primary"));
  if (!primary) return { error: "Escolha sua posição principal." };
  const gkRole: GkRole = primary === "GOL" ? "fixo" : asGkRole(str(fd, "gkRole")) === "fixo" ? "quebra_galho" : asGkRole(str(fd, "gkRole"));
  const selfRatings = readRatings(fd, gkRole);
  if (!selfRatings) return { error: "Dê uma nota de 1 a 10 em cada atributo da autoavaliação." };
  const nickname = str(fd, "nickname").slice(0, 24) || null;
  const db = await getDb();
  await db
    .update(schema.players)
    .set({ nickname, primaryPosition: primary, secondaryPositions: readSecondary(fd, primary), gkRole, selfRatings })
    .where(eq(schema.players.id, me.id));
  revalidatePath("/", "layout");
  return { ok: "Perfil salvo." };
}

export async function changePin(_: FormState, fd: FormData): Promise<FormState> {
  const me = await requirePlayer();
  const current = str(fd, "current");
  const next = str(fd, "next");
  if (!(await bcrypt.compare(current, me.pinHash))) return { error: "O PIN atual não confere." };
  if (!isPin(next)) return { error: "O novo PIN precisa ter 4 números." };
  const db = await getDb();
  await db.update(schema.players).set({ pinHash: await bcrypt.hash(next, 10) }).where(eq(schema.players.id, me.id));
  return { ok: "PIN trocado." };
}

// ---------- avisos (web push) ----------

type SubscriptionInput = { endpoint: string; keys: { p256dh: string; auth: string } };

export async function subscribePush(sub: SubscriptionInput): Promise<FormState> {
  const me = await requirePlayer();
  const ok =
    typeof sub?.endpoint === "string" &&
    /^https:\/\//.test(sub.endpoint) &&
    sub.endpoint.length < 1000 &&
    typeof sub.keys?.p256dh === "string" &&
    typeof sub.keys?.auth === "string";
  if (!ok) return { error: "Não deu para ativar os avisos neste celular." };
  const db = await getDb();
  await db
    .insert(schema.pushSubscriptions)
    .values({ endpoint: sub.endpoint, playerId: me.id, p256dh: sub.keys.p256dh, auth: sub.keys.auth })
    .onConflictDoUpdate({
      target: schema.pushSubscriptions.endpoint,
      set: { playerId: me.id, p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    });
  return { ok: "Avisos ativados neste celular." };
}

export async function unsubscribePush(endpoint: string): Promise<FormState> {
  const me = await requirePlayer();
  const db = await getDb();
  await db
    .delete(schema.pushSubscriptions)
    .where(and(eq(schema.pushSubscriptions.endpoint, endpoint), eq(schema.pushSubscriptions.playerId, me.id)));
  return { ok: "Avisos desligados neste celular." };
}

// ---------- convite ----------

/** Cadastro feito pela própria pessoa, a partir do link de convite. */
export async function joinWithInvite(_: FormState, fd: FormData): Promise<FormState> {
  const code = str(fd, "code");
  if (!(await isValidInvite(code))) {
    return { error: "Esse link de convite não vale mais. Peça o link novo ao organizador." };
  }
  const name = str(fd, "name").slice(0, 40);
  const pin = str(fd, "pin");
  const pin2 = str(fd, "pin2");
  const primary = asPosition(str(fd, "primary"));
  if (name.length < 2) return { error: "Digite seu nome." };
  if (!primary) return { error: "Escolha sua posição principal." };
  if (!isPin(pin)) return { error: "O PIN precisa ter 4 números." };
  if (pin !== pin2) return { error: "Os dois PINs não batem. Digite de novo." };

  const db = await getDb();
  const existing = await db.select({ name: schema.players.name, nickname: schema.players.nickname }).from(schema.players);
  const norm = (s: string) => s.trim().toLocaleLowerCase("pt-BR");
  if (existing.some((p) => norm(p.name) === norm(name) || (p.nickname && norm(p.nickname) === norm(name)))) {
    return { error: "Já tem alguém no elenco com esse nome. Se for você, entre pela tela de entrada; se não, use nome e sobrenome." };
  }

  const gkRole: GkRole = primary === "GOL" ? "fixo" : asGkRole(str(fd, "gkRole")) === "fixo" ? "quebra_galho" : asGkRole(str(fd, "gkRole"));
  const [p] = await db
    .insert(schema.players)
    .values({
      name,
      primaryPosition: primary,
      secondaryPositions: readSecondary(fd, primary),
      gkRole,
      pinHash: await bcrypt.hash(pin, 10),
    })
    .returning();
  await createSession(p.id);
  revalidatePath("/", "layout");
  redirect("/perfil?novo=1");
}

export async function regenerateInvite(): Promise<FormState> {
  await requireAdmin();
  await rotateInviteCode();
  revalidatePath("/admin");
  return { ok: "Link novo gerado. O antigo não funciona mais." };
}

// ---------- foto da carta ----------

const MAX_PHOTO_BYTES = 300 * 1024;
const PHOTO_SIGNATURES: Record<string, (b: Buffer) => boolean> = {
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/png": (b) => b.subarray(0, 4).toString("hex") === "89504e47",
  "image/webp": (b) => b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP",
};

/** Cada um troca a própria foto; o organizador pode trocar a de qualquer um. */
async function canEditPhoto(playerId: string) {
  const me = await requirePlayer();
  return me.id === playerId || me.role === "admin";
}

export async function savePhoto(playerId: string, dataUrl: string): Promise<FormState> {
  if (!(await canEditPhoto(playerId))) return { error: "Você só pode trocar a sua foto." };
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return { error: "Formato de imagem não aceito. Use uma foto JPG ou PNG." };
  const [, mime, b64] = m;
  const bytes = Buffer.from(b64, "base64");
  if (bytes.length > MAX_PHOTO_BYTES) return { error: "A foto ficou grande demais. Tente outra." };
  if (!PHOTO_SIGNATURES[mime](bytes)) return { error: "O arquivo não parece ser uma imagem." };

  const db = await getDb();
  const now = new Date();
  await db
    .insert(schema.playerPhotos)
    .values({ playerId, mime, data: b64, updatedAt: now })
    .onConflictDoUpdate({ target: schema.playerPhotos.playerId, set: { mime, data: b64, updatedAt: now } });
  await db
    .update(schema.players)
    .set({ photoUrl: `/foto/${playerId}?v=${now.getTime()}` })
    .where(eq(schema.players.id, playerId));
  revalidatePath("/", "layout");
  return { ok: "Foto salva." };
}

export async function removePhoto(playerId: string): Promise<FormState> {
  if (!(await canEditPhoto(playerId))) return { error: "Você só pode tirar a sua foto." };
  const db = await getDb();
  await db.delete(schema.playerPhotos).where(eq(schema.playerPhotos.playerId, playerId));
  await db.update(schema.players).set({ photoUrl: null }).where(eq(schema.players.id, playerId));
  revalidatePath("/", "layout");
  return { ok: "Foto removida." };
}

// ---------- organizador: elenco ----------

export async function createPlayer(_: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const name = str(fd, "name");
  const pin = str(fd, "pin");
  const primary = asPosition(str(fd, "primary"));
  if (name.length < 2) return { error: "Digite o nome do jogador." };
  if (!primary) return { error: "Escolha a posição principal." };
  if (!isPin(pin)) return { error: "O PIN inicial precisa ter 4 números." };
  const gkRole: GkRole = primary === "GOL" ? "fixo" : asGkRole(str(fd, "gkRole")) === "fixo" ? "quebra_galho" : asGkRole(str(fd, "gkRole"));
  const db = await getDb();
  await db.insert(schema.players).values({
    name,
    primaryPosition: primary,
    secondaryPositions: readSecondary(fd, primary),
    gkRole,
    pinHash: await bcrypt.hash(pin, 10),
  });
  revalidatePath("/", "layout");
  return { ok: `${name} entrou no elenco. Passe o PIN no privado.` };
}

export async function resetPin(_: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const id = str(fd, "playerId");
  const pin = str(fd, "pin");
  if (!isPin(pin)) return { error: "O PIN precisa ter 4 números." };
  const db = await getDb();
  await db
    .update(schema.players)
    .set({ pinHash: await bcrypt.hash(pin, 10), failedPinAttempts: 0, lockedUntil: null })
    .where(eq(schema.players.id, id));
  return { ok: "PIN redefinido." };
}

export async function setPlayerActive(id: string, active: boolean) {
  const me = await requireAdmin();
  if (id === me.id && !active) return;
  const db = await getDb();
  await db.update(schema.players).set({ active }).where(eq(schema.players.id, id));
  revalidatePath("/", "layout");
}

export async function setPlayerRole(id: string, role: "admin" | "player") {
  const me = await requireAdmin();
  if (id === me.id) return;
  const db = await getDb();
  await db.update(schema.players).set({ role }).where(eq(schema.players.id, id));
  revalidatePath("/admin");
}

// ---------- organizador: nota oficial ----------

/**
 * O organizador define os atributos da carta (escala 40 a 99). Enquanto existirem,
 * valem no lugar dos votos. Os votos continuam guardados e voltam a valer se a nota
 * oficial for removida.
 */
export async function setOfficialAttrs(_: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const id = str(fd, "playerId");
  const db = await getDb();
  const [p] = await db.select({ gkRole: schema.players.gkRole }).from(schema.players).where(eq(schema.players.id, id));
  if (!p) return { error: "Jogador não encontrado." };
  const out: Partial<Record<Attr, number>> = {};
  for (const a of attrsFor(p.gkRole)) {
    const v = Number(fd.get("o_" + a));
    if (!Number.isInteger(v) || v < CARD_MIN || v > CARD_MAX) return { error: `Cada atributo vai de ${CARD_MIN} a ${CARD_MAX}.` };
    out[a] = v;
  }
  await db.update(schema.players).set({ officialAttrs: out }).where(eq(schema.players.id, id));
  revalidatePath("/", "layout");
  return { ok: "Nota oficial salva. A carta já mostra os novos números." };
}

export async function clearOfficialAttrs(playerId: string): Promise<FormState> {
  await requireAdmin();
  const db = await getDb();
  await db.update(schema.players).set({ officialAttrs: null }).where(eq(schema.players.id, playerId));
  revalidatePath("/", "layout");
  return { ok: "A carta voltou a usar a votação." };
}

// ---------- organizador: campeões da Copa Shekinalto ----------

const MAX_TITLES = 99;

export async function setTitles(playerId: string, titles: number): Promise<FormState> {
  await requireAdmin();
  if (!Number.isInteger(titles) || titles < 0 || titles > MAX_TITLES) return { error: "Número de títulos inválido." };
  const db = await getDb();
  await db.update(schema.players).set({ titles }).where(eq(schema.players.id, playerId));
  revalidatePath("/", "layout");
  return { ok: "Salvo." };
}

/** Soma um título para cada jogador do time campeão de uma vez. */
export async function addTitle(playerIds: string[]): Promise<FormState> {
  await requireAdmin();
  const ids = [...new Set(playerIds)].slice(0, 60);
  if (ids.length === 0) return { error: "Escolha quem foi campeão." };
  const db = await getDb();
  await db
    .update(schema.players)
    .set({ titles: sql`least(${schema.players.titles} + 1, ${MAX_TITLES})` })
    .where(inArray(schema.players.id, ids));
  revalidatePath("/", "layout");
  return { ok: ids.length === 1 ? "Título somado." : `Título somado para ${ids.length} jogadores.` };
}

// ---------- jogo da semana ----------

export async function createMatch(_: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const date = str(fd, "date");
  const time = str(fd, "time");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Escolha a data do jogo." };
  if (!isValidTime(time)) return { error: "Escolha o horário do jogo." };
  if (matchStart(date, time).getTime() < Date.now()) return { error: "Esse horário já passou. Confira a data e a hora." };
  const place = str(fd, "place").slice(0, 60) || null;
  const db = await getDb();
  await db.update(schema.matches).set({ status: "encerrada" }).where(ne(schema.matches.status, "encerrada"));
  await db.insert(schema.matches).values({ date, time, place });
  revalidatePath("/", "layout");

  const { sent } = await notifyAll({
    title: `Jogo marcado: ${shortWhen(date, time)}`,
    body: `${place ? `${place}. ` : ""}Toque para confirmar se você vai.`,
    url: "/",
    tag: `jogo-${date}`,
  });
  return {
    ok:
      sent > 0
        ? `Jogo criado. ${sent} ${sent === 1 ? "celular foi avisado" : "celulares foram avisados"}. Mande a lista no grupo para quem não ativou os avisos.`
        : "Jogo criado. Ninguém ativou os avisos ainda, então mande a lista no grupo para a galera confirmar.",
  };
}

/** Corrige horário e local do jogo aberto, sem perder a lista. Mudou o horário, o lembrete volta a valer. */
export async function updateMatch(_: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const matchId = str(fd, "matchId");
  const time = str(fd, "time");
  if (!isValidTime(time)) return { error: "Escolha o horário do jogo." };
  const place = str(fd, "place").slice(0, 60) || null;
  const db = await getDb();
  const [m] = await db.select().from(schema.matches).where(eq(schema.matches.id, matchId));
  if (!m || m.status === "encerrada") return { error: "Esse jogo já foi encerrado." };
  await db
    .update(schema.matches)
    .set({ time, place, ...(m.time !== time ? { reminderSentAt: null } : {}) })
    .where(eq(schema.matches.id, matchId));
  revalidatePath("/", "layout");
  return { ok: "Jogo atualizado." };
}

export async function closeMatch(matchId: string) {
  await requireAdmin();
  const db = await getDb();
  await db.update(schema.matches).set({ status: "encerrada" }).where(eq(schema.matches.id, matchId));
  revalidatePath("/", "layout");
}

export async function setSignup(matchId: string, status: "vou" | "nao_vou") {
  const me = await requirePlayer();
  const db = await getDb();
  const [m] = await db.select().from(schema.matches).where(eq(schema.matches.id, matchId));
  if (!m || m.status === "encerrada") return;
  const [existing] = await db
    .select()
    .from(schema.signups)
    .where(and(eq(schema.signups.matchId, matchId), eq(schema.signups.playerId, me.id)));
  if (existing) {
    // Quem volta para "vou" depois de desistir vai para o fim da fila.
    const resetOrder = existing.status !== status && status === "vou";
    await db
      .update(schema.signups)
      .set({ status, ...(resetOrder ? { createdAt: new Date() } : {}) })
      .where(and(eq(schema.signups.matchId, matchId), eq(schema.signups.playerId, me.id)));
  } else {
    await db.insert(schema.signups).values({ matchId, playerId: me.id, status });
  }
  revalidatePath("/", "layout");
}

// ---------- sorteio ----------

export type GuestInput = { id: string; name: string; overall: number; position: string };

export async function publishDraw(matchId: string, teamIds: string[][], guestInputs: GuestInput[] = []): Promise<FormState> {
  await requireAdmin();
  const db = await getDb();
  const [m] = await db.select().from(schema.matches).where(eq(schema.matches.id, matchId));
  if (!m || m.status === "encerrada") return { error: "Esse jogo já foi encerrado." };

  // Avulsos só existem neste sorteio: entram no resultado publicado, mas não viram jogador do elenco.
  if (!Array.isArray(guestInputs) || guestInputs.length > 30) return { error: "Lista de avulsos inválida." };
  const guests = guestInputs.map((g) => makeGuest(g));
  if (guests.some((g) => !g)) return { error: "Algum avulso está sem nome ou com nota fora de 40 a 99." };
  const guestById = new Map(guests.map((g) => [g!.id, g!]));

  const confirmed = new Set((await listSignups(matchId)).filter((s) => s.status === "vou").map((s) => s.playerId));
  const players = new Map((await listPlayers()).map((p) => [p.id, toDrawPlayer(p)]));
  const ids = teamIds.flat();
  const memberIds = ids.filter((id) => !guestById.has(id));
  if (new Set(ids).size !== ids.length || guestById.size !== guests.length) return { error: "Tem gente repetida no sorteio. Sorteie de novo." };
  if (ids.length - memberIds.length !== guestById.size) return { error: "Algum avulso ficou fora dos times. Sorteie de novo." };
  if (memberIds.some((id) => !confirmed.has(id) || !players.has(id))) {
    return { error: "A lista de confirmados mudou. Sorteie de novo." };
  }
  if (memberIds.length !== confirmed.size) return { error: "Alguém confirmou depois do sorteio. Sorteie de novo." };
  for (const [id, g] of guestById) players.set(id, g);

  // Recalcula no servidor a partir dos dados atuais, sem confiar no que veio do navegador.
  const result = evaluate(teamIds.map((t) => t.map((id) => players.get(id)!)));
  await db.update(schema.draws).set({ published: false }).where(eq(schema.draws.matchId, matchId));
  await db.insert(schema.draws).values({ matchId, teamCount: teamIds.length, result, published: true });
  await db.update(schema.matches).set({ status: "sorteada" }).where(eq(schema.matches.id, matchId));
  revalidatePath("/", "layout");

  // Avisa cada jogador sorteado em qual time caiu. A tag faz um novo sorteio substituir o aviso anterior.
  const teamOf = new Map<string, { name: string; gk: boolean; reserve: boolean }>();
  for (const t of result.teams) {
    for (const p of t.players) teamOf.set(p.id, { name: t.name, gk: p.id === t.goalkeeperId, reserve: t.reserves.includes(p.id) });
  }
  const label = shortWhen(m.date, m.time);
  const { sent } = await notify((playerId) => {
    const t = teamOf.get(playerId);
    if (!t) return null;
    const role = t.gk ? ", no gol" : t.reserve ? ", começando na reserva" : "";
    return {
      title: `Times sorteados: ${label}`,
      body: `Você está no ${t.name}${role}. Toque para ver os times.`,
      url: "/",
      tag: `times-${matchId}`,
    };
  });
  return { ok: sent > 0 ? `Times publicados. ${sent} ${sent === 1 ? "celular foi avisado" : "celulares foram avisados"}.` : "Times publicados." };
}

// La comunidad en la base. Solo entra una familia con su enlace personal y
// nunca ve quién más va: eso lo ve el club.
import { today } from "./billing";
import { RuleError, type Tx } from "./d1";
import { familyOf, loadSettings } from "./rules";

type Args = Record<string, unknown>;
type Post = { id: string; title: string; body: string; day: string | null; created_at: string };

/** Primero lo que viene, de la fecha más cercana a la más lejana; después los avisos. */
const POSTS = `select id, title, body, day, created_at from community_posts where day is null or day >= ?
  order by day is null, day, created_at desc limit 30`;

export async function familyView(tx: Tx, a: Args) {
  const family = await familyOf(tx, a.p_link);
  if (!family) return null;
  const day = today((await loadSettings(tx)).timezone);
  const posts = await tx.all<Post>(POSTS, day);
  const mine = await tx.all<{ post_id: string; going: number }>("select post_id, going from community_answers where representative_id = ?", family);
  const person = (await tx.first<{ full_name: string }>("select full_name from representatives where id = ?", family))!;
  return {
    name: person.full_name,
    posts: posts.map((p) => {
      const answer = mine.find((m) => m.post_id === p.id);
      return { ...p, going: answer ? Boolean(answer.going) : null };
    }),
  };
}

export async function answer(tx: Tx, a: Args) {
  const family = await familyOf(tx, a.p_link);
  if (!family) throw new RuleError("Este enlace ya no funciona. Pide uno nuevo al club.");
  const day = today((await loadSettings(tx)).timezone);
  if (!(await tx.first("select 1 from community_posts where id = ? and day >= ?", a.p_post_id, day))) throw new RuleError("Esa actividad ya pasó o se quitó.");
  if (typeof a.p_going !== "boolean") throw new RuleError("Revisa los datos");
  tx.write(`insert into community_answers (post_id, representative_id, going) values (?, ?, ?)
    on conflict (post_id, representative_id) do update set going = excluded.going`, a.p_post_id, family, a.p_going ? 1 : 0);
}

export async function adminView(tx: Tx) {
  const day = today((await loadSettings(tx)).timezone);
  const posts = await tx.all<Post>(POSTS, day);
  const going = await tx.all<{ post_id: string; full_name: string }>(
    "select a.post_id, r.full_name from community_answers a join representatives r on r.id = a.representative_id where a.going = 1 order by r.full_name");
  return posts.map((p) => ({ ...p, going: going.filter((g) => g.post_id === p.id).map((g) => g.full_name) }));
}

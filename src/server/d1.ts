// Lo que se usa de D1, para poder probar las reglas con cualquier SQLite.
export type Value = string | number | null;
export type Row = Record<string, Value>;
type Statement = { bind(...values: Value[]): Statement; all<T = Row>(): Promise<{ results: T[] }> };
export type Database = { prepare(sql: string): Statement; batch(statements: Statement[]): Promise<unknown> };

/** Una regla que no se cumple: el mensaje es para la persona. */
export class RuleError extends Error {
  constructor(message: string, readonly code = "P0001") { super(message); }
}

const bindable = (value: unknown): Value =>
  value === undefined || value === null ? null : typeof value === "boolean" ? Number(value) : typeof value === "object" ? JSON.stringify(value) : (value as Value);

/** Lee al momento y junta lo que hay que escribir, que se guarda todo o nada al final. */
export class Tx {
  readonly writes: Statement[] = [];
  /** El plan gratis de Cloudflare permite 50 consultas por visita. */
  queries = 1;
  constructor(private readonly db: Database) {}
  async all<T = Row>(sql: string, ...values: unknown[]): Promise<T[]> {
    this.queries++;
    return (await this.db.prepare(sql).bind(...values.map(bindable)).all<T>()).results;
  }
  async first<T = Row>(sql: string, ...values: unknown[]): Promise<T | undefined> {
    return (await this.all<T>(sql, ...values))[0];
  }
  write(sql: string, ...values: unknown[]) { this.queries++; this.writes.push(this.db.prepare(sql).bind(...values.map(bindable))); }
  insert(table: string, row: Record<string, unknown>) {
    const keys = Object.keys(row);
    this.write(`insert into ${table} (${keys.join(", ")}) values (${keys.map(() => "?").join(", ")})`, ...Object.values(row));
  }
  update(table: string, id: string, row: Record<string, unknown>) {
    this.write(`update ${table} set ${Object.keys(row).map((k) => `${k} = ?`).join(", ")} where id = ?`, ...Object.values(row), id);
  }
}

const TRIES = 6;

/**
 * Ejecuta un cambio. D1 no permite leer y escribir en la misma transacción: si
 * alguien escribió mientras tanto, la primera instrucción falla, no se guarda
 * nada y se repite con los datos nuevos.
 */
export async function change<T>(db: Database, actor: string | null, work: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const tx = new Tx(db);
    const { version } = (await tx.first<{ version: number }>("select version from lock"))!;
    const result = await work(tx);
    if (tx.writes.length === 0) return result;
    const guard = db.prepare("update lock set version = case when version = ? then version + 1 end, actor = ?").bind(version, actor);
    try {
      await db.batch([guard, ...tx.writes]);
      return result;
    } catch (error) {
      const message = String((error as Error).message);
      if (/lock\.version/.test(message)) {
        if (attempt < TRIES) continue;
        throw new RuleError("Hay muchos cambios a la vez. Intenta de nuevo.");
      }
      throw error;
    }
  }
}

/** El mismo código que daba Postgres, que es el que entiende el panel. */
export function errorCode(error: unknown) {
  if (error instanceof RuleError) return error.code;
  const message = String((error as Error)?.message);
  if (/UNIQUE constraint/.test(message)) return "23505";
  if (/FOREIGN KEY constraint/.test(message)) return "23503";
  if (/(CHECK|NOT NULL) constraint/.test(message)) return "23514";
  return undefined;
}

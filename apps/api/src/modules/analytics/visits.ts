import { database, Prisma } from "@smart-qr/database";

const day = 86400000;
export const dateKey = (date: Date) => date.toISOString().slice(0, 10);
export function retainedSince(now: Date) {
  return new Date(Date.parse(dateKey(now)) - 89 * day);
}

export async function expireHistory(now = new Date()) {
  const before = new Date(now.getTime() - 14 * day);
  await database.$transaction([
    database.dailyStat.deleteMany({ where: { dateUtc: { lt: retainedSince(now) } } }),
    database.auditLog.deleteMany({ where: { createdAt: { lt: before } } }),
    database.abuseReport.deleteMany({ where: { resolvedAt: { lt: before } } }),
  ]);
}

type Count = { linkId: string; date: string; visits: number };

export async function writeCounts(batch: Count[]) {
  // Skip deleted links. Order keys consistently to avoid competing flushes taking locks in reverse.
  const values = batch.map(row => Prisma.sql`(${row.linkId}::uuid, ${row.date}::date, ${row.visits}::int)`);
  await database.$executeRaw`
    INSERT INTO daily_stats (link_id, date_utc, visit_count)
    SELECT b.id, b.date, b.n FROM (VALUES ${Prisma.join(values)}) AS b(id, date, n)
    JOIN links l ON l.id = b.id
    ORDER BY b.id, b.date
    ON CONFLICT (link_id, date_utc) DO UPDATE
    SET visit_count = daily_stats.visit_count + EXCLUDED.visit_count`;
}

export class VisitBuffer {
  private counts = new Map<string, Count>();
  private pending = 0;
  private writing?: Promise<void>;
  private droppedEvents = 0;
  private failedWrites = 0;

  constructor(private write = writeCounts, private capacity = 4096) {}

  record(linkId: string, now = new Date()) {
    if (this.pending >= this.capacity) {
      this.droppedEvents++;
      return;
    }
    const date = dateKey(now);
    const key = linkId + date;
    const entry = this.counts.get(key);
    if (entry) entry.visits++;
    else this.counts.set(key, { linkId, date, visits: 1 });
    this.pending++;
  }

  metrics() {
    return { pending: this.pending, droppedEvents: this.droppedEvents, failedWrites: this.failedWrites };
  }

  flush(): Promise<void> {
    if (this.writing) return this.writing;
    if (!this.counts.size) return Promise.resolve();
    const batch = [...this.counts.values()];
    this.counts.clear();
    const size = batch.reduce((sum, row) => sum + row.visits, 0);
    this.writing = Promise.resolve().then(() => this.write(batch)).catch(() => {
      this.failedWrites++;
      this.droppedEvents += size;
    }).finally(() => {
      this.pending -= size;
      this.writing = undefined;
    });
    return this.writing;
  }

  start() {
    const timer = setInterval(() => void this.flush(), 1000).unref();
    return async () => {
      clearInterval(timer);
      await this.writing;
      await this.flush();
    };
  }
}

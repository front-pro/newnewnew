import { execFile } from "node:child_process";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const dataDirectory = process.env.KT_AGENT_DATA_DIR || path.join(process.cwd(), ".data");
const backupDirectory = path.resolve(process.env.KT_AGENT_BACKUP_DIR || path.join(dataDirectory, "backups"));
const retentionDays = Math.min(3650, Math.max(1, Number(process.env.KT_AGENT_BACKUP_RETENTION_DAYS) || 30));
const retentionCount = Math.min(1000, Math.max(1, Number(process.env.KT_AGENT_BACKUP_RETENTION_COUNT) || 30));
const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const destination = path.join(backupDirectory, `agent-${timestamp}.sqlite`);

await mkdir(backupDirectory, { recursive: true });
const script = path.join(process.cwd(), "scripts", "backup-store.mjs");
await run(process.execPath, [script, destination], { cwd: process.cwd(), env: process.env, windowsHide: true });

const cutoff = Date.now() - retentionDays * 86400000;
const backups = (await readdir(backupDirectory, { withFileTypes: true }))
  .filter(entry => entry.isFile() && /^agent-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.sqlite$/.test(entry.name))
  .map(entry => ({ name: entry.name, file: path.join(backupDirectory, entry.name) }));
const dated = await Promise.all(backups.map(async backup => ({ ...backup, info: await stat(backup.file) })));
dated.sort((a, b) => b.info.mtimeMs - a.info.mtimeMs);
const keep = new Set(dated.filter((backup, index) => index < retentionCount && backup.info.mtimeMs >= cutoff).map(backup => backup.file));
keep.add(destination);
for (const backup of dated) if (!keep.has(backup.file)) await rm(backup.file);
console.log(`Verified backup created: ${destination}`);
console.log(`Retained ${dated.filter(backup => keep.has(backup.file)).length} backup file(s)`);

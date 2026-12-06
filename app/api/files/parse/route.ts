import { NextResponse } from "next/server";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { consumeAuthRateLimit, currentUser, withStoreLock } from "../../auth/_lib";
import { extractDocumentDetailed } from "../../../lib/document-formats";
import { OcrError } from "../../../lib/ocr";
import { canAccessModule } from "../../../lib/access-control";
export async function POST(request: Request) {
  const user = await currentUser(request);
  if (!user) return NextResponse.json({ error: "Жүйеге кіріңіз" }, { status: 401 });
  if (!(canAccessModule(user, "editor") || canAccessModule(user, "documents") || canAccessModule(user, "compare"))) return NextResponse.json({ error: "Файлдарды жүктеуге рұқсат жоқ" }, { status: 403 });
  const limit = await withStoreLock(() => consumeAuthRateLimit(request, user.email, 20, 60000, "file-parse"));
  if (limit.limited) return NextResponse.json({ error: "Файл сұраулары тым көп" }, { status: 429 });
  if (Number(request.headers.get("content-length")) > 11 * 1024 * 1024) return NextResponse.json({ error: "Файл 10 МБ-тан аспауы керек" }, { status: 413 });
  try {
    const form = await request.formData(), file = form.get("file");
    if (!(file instanceof File) || !file.size || file.size > 10 * 1024 * 1024) return NextResponse.json({ error: "Файл 10 МБ-тан аспауы керек" }, { status: 400 });
    const extension = file.name.split(".").at(-1)?.toLowerCase() || "";
    const supported = new Set(["pdf", "docx", "xlsx", "ods", "pptx", "odt", "odp", "png", "jpg", "jpeg"]);
    if (!supported.has(extension)) return NextResponse.json({ error: "Бұл файл форматына қолдау жоқ" }, { status: 415 });
    const bytes = Buffer.from(await file.arrayBuffer());
    const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && ((bytes[2] === 3 && bytes[3] === 4) || (bytes[2] === 5 && bytes[3] === 6) || (bytes[2] === 7 && bytes[3] === 8));
    if (["docx", "xlsx", "ods", "pptx", "odt", "odp"].includes(extension) && !isZip) return NextResponse.json({ error: "Office файлының архив пішімі қате" }, { status: 422 });
    const scanner = process.env.KT_ANTIVIRUS_COMMAND;
    if (!scanner && process.env.NODE_ENV === "production") return NextResponse.json({ error: "Өндірісте файл сканері бапталмаған" }, { status: 503 });
    if (scanner) {
      let scannerArgs: string[] = [];
      try {
        const configuredArgs: unknown = JSON.parse(process.env.KT_ANTIVIRUS_ARGS || "[]");
        if (!Array.isArray(configuredArgs) || configuredArgs.length > 20 || configuredArgs.some(value => typeof value !== "string" || value.length > 500)) throw new Error("Invalid antivirus args");
        scannerArgs = configuredArgs;
      } catch { return NextResponse.json({ error: "Антивирус сканерінің параметрлері қате" }, { status: 503 }); }
      const temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "kt-upload-scan-"));
      const temporaryFile = path.join(temporaryDirectory, `${randomUUID()}.${extension}`);
      try {
        await writeFile(temporaryFile, bytes, { flag: "wx", mode: 0o600 });
        try { await promisify(execFile)(scanner, [...scannerArgs, "--no-summary", temporaryFile], { windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 }); }
        catch { return NextResponse.json({ error: "Файл сканерден өтпеді немесе сканер қолжетімсіз" }, { status: 422 }); }
      } finally { await rm(temporaryDirectory, { recursive: true, force: true }); }
    }
    const result = await extractDocumentDetailed(bytes, extension, request.signal);
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Файлды оқу мүмкін болмады." }, { status: error instanceof OcrError ? error.status : 422 }); }
}

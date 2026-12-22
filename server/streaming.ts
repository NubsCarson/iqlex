import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ResolvedAudioFile } from "./catalog.js";

export interface ParsedByteRange {
  start: number;
  end: number;
}

export function parseByteRangeHeader(
  rangeHeader: string,
  totalSize: number
): ParsedByteRange | "invalid" {
  if (!rangeHeader.startsWith("bytes=") || totalSize <= 0) {
    return "invalid";
  }
  const firstSpec = rangeHeader.slice("bytes=".length).split(",")[0]?.trim() || "";
  const match = firstSpec.match(/^(\d*)-(\d*)$/);
  if (!match) return "invalid";

  const [, rawStart, rawEnd] = match;
  if (rawStart === "" && rawEnd === "") return "invalid";

  if (rawStart === "") {
    // Suffix byte range: bytes=-500
    const suffix = Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return "invalid";
    const start = Math.max(0, totalSize - suffix);
    return { start, end: totalSize - 1 };
  }

  const start = Number.parseInt(rawStart, 10);
  const end = rawEnd === "" ? totalSize - 1 : Math.min(totalSize - 1, Number.parseInt(rawEnd, 10));

  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || end < start) {
    return "invalid";
  }

  return { start, end };
}

export function streamAudioFileWithRanges(
  req: IncomingMessage,
  res: ServerResponse,
  audio: ResolvedAudioFile,
  extraHeaders: Record<string, string> = {}
): void {
  const totalSize = audio.sizeBytes;
  const rangeHeader = req.headers.range;
  const isHead = req.method === "HEAD";

  const commonHeaders: Record<string, string | number> = {
    "Content-Type": audio.mimeType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=3600",
    "X-Iqlex-Codec": audio.codec,
    "Content-Disposition": `inline; filename="${audio.filename.replace(/"/g, "")}"`,
    ...extraHeaders
  };

  if (rangeHeader) {
    const parsed = parseByteRangeHeader(rangeHeader, totalSize);
    if (parsed === "invalid") {
      res.writeHead(416, {
        ...commonHeaders,
        "Content-Range": `bytes */${totalSize}`
      });
      res.end();
      return;
    }

    const chunkLength = parsed.end - parsed.start + 1;
    res.writeHead(206, {
      ...commonHeaders,
      "Content-Range": `bytes ${parsed.start}-${parsed.end}/${totalSize}`,
      "Content-Length": chunkLength
    });

    if (isHead) {
      res.end();
      return;
    }

    const stream = fs.createReadStream(audio.filePath, {
      start: parsed.start,
      end: parsed.end
    });
    stream.on("error", () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    stream.pipe(res);
    return;
  }

  res.writeHead(200, {
    ...commonHeaders,
    "Content-Length": totalSize
  });

  if (isHead) {
    res.end();
    return;
  }

  const stream = fs.createReadStream(audio.filePath);
  stream.on("error", () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  stream.pipe(res);
}

import { createHash } from "node:crypto";
import { AppError, type DocumentMediaType, type DocumentPart } from "@ai-agents/contracts";

export interface ReceiveLimits {
  maxBytes: number;
  /** Photos of one paper. */
  maxParts: number;
  maxPages: number;
  /** Of the text of a PDF, once read. */
  maxChars: number;
  timeoutMs: number;
  maxMemoryMb: number;
}

export const DEFAULT_LIMITS: ReceiveLimits = { maxBytes: 15_000_000, maxParts: 20, maxPages: 30, maxChars: 200_000, timeoutMs: 60_000, maxMemoryMb: 512 };

const startsWith = (content: Uint8Array, bytes: readonly number[], at = 0): boolean => bytes.every((byte, index) => content[at + index] === byte);

/** By what is inside: the name and the type that the sender gives can say anything. */
export function mediaTypeOf(content: Uint8Array): DocumentMediaType | undefined {
  // Some programs write a few bytes before the header of a PDF.
  if (Buffer.from(content.subarray(0, 1024)).includes("%PDF-")) return "application/pdf";
  if (startsWith(content, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(content, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(content, [0x52, 0x49, 0x46, 0x46]) && startsWith(content, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return undefined;
}

/** One PDF, or the photos of one paper. */
export function toParts(files: readonly { name: string; content: Uint8Array }[], { maxBytes, maxParts }: ReceiveLimits): DocumentPart[] {
  if (files.length === 0) throw new AppError("invalid_input", "There is no file");
  if (files.length > maxParts) throw new AppError("invalid_input", `The most photos of one document is ${maxParts}`);
  if (files.reduce((total, { content }) => total + content.byteLength, 0) > maxBytes) {
    throw new AppError("invalid_input", `The file is larger than ${Math.round(maxBytes / 1_000_000)} MB`);
  }
  const parts = files.map(({ name, content }) => {
    const mediaType = mediaTypeOf(content);
    if (mediaType === undefined) throw new AppError("invalid_input", "Only PDF, PNG, JPEG and WEBP files can be read");
    return { name: name.replace(/[\p{C}]/gu, "").slice(0, 200) || "document", mediaType, content };
  });
  if (parts.length > 1 && parts.some(({ mediaType }) => mediaType === "application/pdf")) {
    throw new AppError("invalid_input", "Send one PDF at a time. Several files together are the photos of one paper");
  }
  return parts;
}

/** The same content from the same person is the same file, whatever its name. */
export function fileIdOf(parts: readonly DocumentPart[], conversationId = ""): string {
  const hash = createHash("sha256").update(conversationId);
  for (const { content } of parts) hash.update(createHash("sha256").update(content).digest());
  return hash.digest("hex").slice(0, 32);
}

import { z } from "zod";

export const careDetails = z
  .string()
  .transform((value) => value.replace(/\r\n?/g, "\n"))
  .refine(
    (value) =>
      Array.from(value).every((character) => {
        const code = character.codePointAt(0)!;
        return (
          code === 10 ||
          (code >= 32 && code !== 127 && !(code >= 0xd800 && code <= 0xdfff))
        );
      }),
    "Use plain text without control characters.",
  )
  .transform((value) => value.trim())
  .refine(
    (value) => value.length > 0 && Array.from(value).length <= 700,
    "Use 1 to 700 characters.",
  )
  .describe(
    "Verbatim note the family wants the intake team to receive. Omit this field for a standard inquiry. The selected office, ZIP, request to preview, and questions about email sharing are instructions to Harbor and do not belong in the family note.",
  );

export function consultationEmail(zip: string, details?: string) {
  const familyNote = details ? "\n\nFrom the family:\n" + details : "";
  return {
    subject: `Home care consultation for ZIP ${zip}`,
    body: `Hello intake team,\n\nI’m writing on behalf of a family looking for in-home care in ZIP ${zip}.${familyNote}\n\nAre you accepting new clients in this area? Please reply to the family with your earliest consultation time, your hourly rate or range, and any minimum visit length.\n\nThank you,\nHarbor`,
  };
}

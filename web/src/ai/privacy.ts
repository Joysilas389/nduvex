// A last look before anything is sent: flag text that looks like a personal detail.
// It cannot catch everything (a name looks like any other word), so the researcher
// still reads what will be sent and confirms it.

const CHECKS: [string, RegExp][] = [
  ["phone number", /(?:\+?\d[\s().-]?){9,}/],
  ["email address", /[\w.+-]+@[\w-]+\.[\w.-]+/],
  ["date of birth", /\b(?:dob|date of birth|born)\b/i],
  ["patient name or address field", /\b(?:name|surname|first name|address|house no|contact|phone|mobile|tel)\s*[:=]/i],
  ["national or health ID", /\b(?:GHA-\d|NHIS|ID\s*no|folder\s*no|MRN)\b/i],
];

export function personalHints(text: string): string[] {
  return CHECKS.filter(([, re]) => re.test(text)).map(([what]) => what);
}

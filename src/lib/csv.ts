/** CSV-import/export för medlemsregistret (t.ex. export från CogWork/Excel). */

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** Väljer det avgränsningstecken (; , eller tabb) som förekommer mest på första raden. */
export function detectDelimiter(text: string): string {
  const firstLine = stripBom(text).split(/\r?\n/, 1)[0] ?? '';
  const counts: Record<string, number> = { ';': 0, ',': 0, '\t': 0 };
  let inQuotes = false;
  for (const ch of firstLine) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch in counts) counts[ch]++;
  }
  const [best, count] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return count > 0 ? best : ';';
}

export function parseCsv(input: string, delimiter = detectDelimiter(input)): string[][] {
  const text = stripBom(input);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.map((r) => r.map((f) => f.trim())).filter((r) => r.some((f) => f !== ''));
}

/** Skyddar mot formel-injektion i Excel (fält som börjar med = + - @). */
function cell(value: string | number | null | undefined, delimiter: string): string {
  let s = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /["\n\r]/.test(s) || s.includes(delimiter) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: (string | number | null | undefined)[][], delimiter = ';'): string {
  // BOM gör att Excel öppnar filen som UTF-8 (åäö).
  return '﻿' + rows.map((r) => r.map((v) => cell(v, delimiter)).join(delimiter)).join('\r\n') + '\r\n';
}

export type FieldKey = 'ignore' | 'email' | 'name' | 'firstName' | 'lastName' | 'phone' | 'birth';

export const FIELD_LABELS: Record<FieldKey, string> = {
  ignore: '– Ignorera –',
  email: 'E-post',
  name: 'Namn (för- och efternamn)',
  firstName: 'Förnamn',
  lastName: 'Efternamn',
  phone: 'Telefon',
  birth: 'Födelsedatum/-år',
};

function fold(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
}

function guessFromHeader(header: string): FieldKey {
  const h = fold(header);
  if (!h) return 'ignore';
  if (/(epost|email|mail)/.test(h) && !/(foralder|guardian|parent|malsman)/.test(h)) return 'email';
  if (/^(fornamn|firstname|givenname|tilltalsnamn)/.test(h)) return 'firstName';
  if (/^(efternamn|lastname|surname|familyname)/.test(h)) return 'lastName';
  if (/(telefon|mobil|phone|^tel|cell)/.test(h) && !/(foralder|parent|malsman)/.test(h)) return 'phone';
  if (/(fodelse|fodd|personnummer|pnr|birth|alder|dob)/.test(h)) return 'birth';
  if (/^(namn|name|fulltnamn|fullname|medlem|deltagare)$/.test(h)) return 'name';
  return 'ignore';
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Gissar kolumner utifrån rubriker; om rubrik saknas, utifrån innehållet. */
export function guessMapping(rows: string[][]): { hasHeader: boolean; mapping: FieldKey[] } {
  const first = rows[0] ?? [];
  const fromHeaders = first.map(guessFromHeader);
  const firstRowHasEmail = first.some((f) => EMAIL_RE.test(f));
  if (fromHeaders.includes('email') && !firstRowHasEmail) {
    return { hasHeader: true, mapping: dedupe(fromHeaders) };
  }
  // Rubriker saknas eller känns inte igen: titta på innehållet i de första raderna.
  const hasHeader = !firstRowHasEmail && rows.length > 1;
  const sample = rows.slice(hasHeader ? 1 : 0, 21);
  const width = Math.max(0, ...rows.slice(0, 21).map((r) => r.length));
  const mapping: FieldKey[] = [];
  let nameAssigned = false;
  for (let col = 0; col < width; col++) {
    const header = hasHeader ? fromHeaders[col] ?? 'ignore' : 'ignore';
    if (header !== 'ignore') {
      mapping.push(header);
      if (header === 'name' || header === 'firstName') nameAssigned = true;
      continue;
    }
    const values = sample.map((r) => r[col] ?? '').filter(Boolean);
    const share = (re: RegExp) => (values.length ? values.filter((v) => re.test(v)).length / values.length : 0);
    if (share(EMAIL_RE) > 0.5) mapping.push('email');
    else if (share(/^(\d{4}-\d{2}-\d{2}|\d{6,8}[-+]\d{4}|(19|20)\d{6}|(19|20)\d{2})$/) > 0.5) mapping.push('birth');
    else if (share(/^\+?[\d\s\-()]{7,}$/) > 0.5) mapping.push('phone');
    else if (!nameAssigned && share(/[a-zåäöéü]/i) > 0.5) {
      mapping.push('name');
      nameAssigned = true;
    } else mapping.push('ignore');
  }
  return { hasHeader, mapping: dedupe(mapping) };
}

function dedupe(mapping: FieldKey[]): FieldKey[] {
  const seen = new Set<FieldKey>();
  return mapping.map((m) => {
    if (m === 'ignore') return m;
    if (seen.has(m)) return 'ignore';
    seen.add(m);
    return m;
  });
}

/** Plockar ut födelseår ur "1990-05-12", "19900512-1234", "900512-1234", "1990" m.m. Personnummer sparas aldrig. */
export function parseBirthYear(value: string, currentYear = new Date().getFullYear()): number | null {
  const v = value.trim();
  let m = v.match(/^((?:19|20)\d{2})(?:[-/.]?\d{2}[-/.]?\d{2})?(?:[-+]?\d{4})?$/);
  if (m) return valid(Number(m[1]), currentYear);
  m = v.match(/^(\d{2})\d{4}[-+]?\d{4}$/) ?? v.match(/^(\d{2})\d{4}$/);
  if (m) {
    const yy = Number(m[1]);
    const century = yy > currentYear % 100 ? 1900 : 2000;
    return valid(century + yy, currentYear);
  }
  m = v.match(/^\d{1,2}[/.]\d{1,2}[/.]((?:19|20)\d{2})$/);
  if (m) return valid(Number(m[1]), currentYear);
  return null;
}

function valid(year: number, currentYear: number): number | null {
  return year >= 1900 && year <= currentYear ? year : null;
}

export interface ImportRow {
  line: number;
  email: string | null;
  name: string | null;
  phone: string | null;
  birthYear: number | null;
  problem: string | null;
}

export function mapRows(rows: string[][], mapping: FieldKey[], hasHeader: boolean): ImportRow[] {
  const data = hasHeader ? rows.slice(1) : rows;
  const seen = new Set<string>();
  return data.map((r, i) => {
    const get = (key: FieldKey) => {
      const idx = mapping.indexOf(key);
      return idx >= 0 ? (r[idx] ?? '').trim() : '';
    };
    const email = get('email').toLowerCase();
    const name = get('name') || [get('firstName'), get('lastName')].filter(Boolean).join(' ');
    const phone = get('phone');
    const birthRaw = get('birth');
    let problem: string | null = null;
    if (!email) problem = 'Saknar e-post';
    else if (!EMAIL_RE.test(email)) problem = 'Ogiltig e-post';
    else if (seen.has(email)) problem = 'Dubblett i filen';
    if (email && !problem) seen.add(email);
    return {
      line: i + (hasHeader ? 2 : 1),
      email: email || null,
      name: name ? name.slice(0, 120) : null,
      phone: phone ? phone.slice(0, 40) : null,
      birthYear: birthRaw ? parseBirthYear(birthRaw) : null,
      problem,
    };
  });
}

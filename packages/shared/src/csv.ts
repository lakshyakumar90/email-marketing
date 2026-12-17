/**
 * RFC-4180 compliant CSV parser handling quoted fields, embedded commas,
 * escaped double quotes (""), and CRLF/LF line endings.
 */
export function parseCsvRecords(input: string, strict = false): {
  headers: string[];
  rows: Array<Record<string, string>>;
} {
  const matrix: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const next = input[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        currentRow.push(currentCell.trim());
        currentCell = '';
      } else if (ch === '\r' && next === '\n') {
        currentRow.push(currentCell.trim());
        if (currentRow.some((c) => c.length > 0)) matrix.push(currentRow);
        currentRow = [];
        currentCell = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push(currentCell.trim());
        if (currentRow.some((c) => c.length > 0)) matrix.push(currentRow);
        currentRow = [];
        currentCell = '';
      } else {
        currentCell += ch;
      }
    }
  }

  if (strict && inQuotes) throw new Error("Unclosed quote in CSV. Check the last message.");
  currentRow.push(currentCell.trim());
  if (currentRow.some((c) => c.length > 0)) {
    matrix.push(currentRow);
  }

  if (matrix.length === 0) return { headers: [], rows: [] };

  const headers = matrix[0].map((h) => h.toLowerCase().replace(/\s+/g, '_'));
  if (strict && new Set(headers).size !== headers.length) throw new Error('CSV contains duplicate headers.');
  const rows = matrix.slice(1).map((cols, index) => {
    if (strict && cols.length !== headers.length) throw new Error('CSV row '+(index+2)+' has the wrong number of columns. Quote multiline messages and commas.');
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = cols[idx] ?? '';
    });
    return obj;
  });

  return { headers, rows };
}

export function serializeCsvRecords(
  headers: string[],
  rows: Array<Record<string, string | number | boolean | null | undefined>>,
): string {
  const escapeCell = (val: unknown): string => {
    const str = val === null || val === undefined ? '' : String(val);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [
    headers.map(escapeCell).join(','),
    ...rows.map((row) => headers.map((h) => escapeCell(row[h])).join(',')),
  ];
  return lines.join('\n');
}

const contactAliases: Record<string, string> = {
  email: 'email', email_address: 'email', e_mail: 'email', work_email: 'email',
  name: 'name', full_name: 'name', contact: 'name', contact_name: 'name',
  first_name: 'first_name', given_name: 'first_name', last_name: 'last_name', surname: 'last_name',
  company: 'company', company_name: 'company', business: 'company', business_name: 'company', organization: 'company',
  website: 'website', website_url: 'website', company_website: 'website',
  phone: 'phone', phone_number: 'phone', mobile: 'phone', mobile_number: 'phone', telephone: 'phone',
};

function columnKey(value: string) {
  return value.trim().replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

export function isBuiltInContactColumn(value: string) {
  const key = columnKey(value.replace(/^custom\./i, ''));
  return Object.hasOwn(contactAliases, key) || ['list', 'lists', 'list_assignment', 'last_template', 'status', 'edit', 'actions'].includes(key);
}

export function normalizeContactColumns(values: string[]) {
  const seen = new Set<string>();
  return values.map(value => value.trim()).filter(value => {
    const key = columnKey(value);
    if (!key || seen.has(key) || isBuiltInContactColumn(value)) return false;
    seen.add(key);
    return true;
  });
}

function normalizeContactHeader(value: string) {
  const explicit = /^custom\./i.test(value);
  const key = columnKey(value.replace(/^custom\./i, ''));
  if (!key || !/^[a-z]/.test(key)) throw new Error('CSV contains an invalid column header');
  if (!explicit && Object.hasOwn(contactAliases, key)) return contactAliases[key];
  if (isBuiltInContactColumn(value)) throw new Error(`CSV column "${value}" is managed by MailForge`);
  return `custom.${key}`;
}

export function createLeadCsvParser() {
  const encoder = new TextEncoder();
  let headers: string[] | undefined;
  let cells: string[] = [];
  let field = '';
  let mode: 'plain' | 'quoted' | 'closed' = 'plain';
  let skipLf = false;
  let count = 0;

  function pushField() {
    if (encoder.encode(field).length > 8192) throw new Error('CSV field exceeds 8 KiB');
    cells.push(field.trim());
    if (cells.length > 50) throw new Error('CSV exceeds 50 columns');
    field = '';
    mode = 'plain';
  }

  function pushRow() {
    pushField();
    const row = cells;
    cells = [];
    if (!headers) {
      const normalized = row.map(normalizeContactHeader);
      if (!normalized.includes('email')) throw new Error('CSV requires an email column');
      if (new Set(normalized).size !== normalized.length) throw new Error('CSV contains duplicate columns');
      headers = normalized;
      return;
    }

    if (row.length !== headers.length) throw new Error(`CSV row ${count + 2} has the wrong number of columns`);
    if (++count > 50_000) throw new Error('CSV exceeds 50,000 rows');
    return Object.fromEntries(headers.map((header, index) => [header, row[index]]));
  }

  return {
    *write(chunk: string): Generator<Record<string, string>> {
      for (const char of chunk) {
        if (char === '\u0000') throw new Error('CSV contains an invalid null character');
        if (skipLf) {
          skipLf = false;
          if (char === '\n') continue;
        }
        if (mode === 'quoted') {
          if (char === '"') mode = 'closed';
          else field += char;
        } else if (char === '"' && mode === 'closed') {
          field += '"';
          mode = 'quoted';
        } else if (char === ',') {
          pushField();
        } else if (char === '\n' || char === '\r') {
          skipLf = char === '\r';
          const row = pushRow();
          if (row) yield row;
        } else if (char === '"' && mode === 'plain' && !field) {
          mode = 'quoted';
        } else if (char === '"' || mode === 'closed') {
          throw new Error(`Malformed CSV at row ${count + (headers ? 2 : 1)}`);
        } else {
          field += char;
        }
        if (field.length > 8192) throw new Error('CSV field exceeds 8 KiB');
      }
    },
    finish() {
      if (mode === 'quoted') throw new Error('CSV has an unterminated quoted field');
      const row = field || cells.length || mode === 'closed' ? pushRow() : undefined;
      if (!headers) throw new Error('CSV requires an email column');
      return row;
    },
  };
}

export function parseLeadCsv(input: string): Array<Record<string, string>> {
  if (new TextEncoder().encode(input).length > 25 * 1024 * 1024) throw new Error('CSV exceeds 25 MiB');
  const parser = createLeadCsvParser();
  const rows = [...parser.write(input.replace(/^\uFEFF/, ''))];
  const last = parser.finish();
  if (last) rows.push(last);
  return rows;
}

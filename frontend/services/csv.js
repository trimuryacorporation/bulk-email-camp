function parseRecords(text) {
  const records = [];
  let record = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"' && field.length === 0) {
      quoted = true;
    } else if (char === ',') {
      record.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      record.push(field);
      if (record.some(value => value.trim())) records.push(record);
      record = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (quoted) throw new Error('CSV contains an unclosed quoted field.');
  record.push(field);
  if (record.some(value => value.trim())) records.push(record);
  return records;
}

function column(headers, aliases) {
  return headers.findIndex(header => aliases.includes(header.trim().toLowerCase().replace(/[\s_-]+/g, '')));
}

export function previewContactsCsv(text) {
  const records = parseRecords(text.replace(/^\uFEFF/, ''));
  if (records.length < 2) throw new Error('CSV must include a header row and at least one contact.');
  if (records.length > 501) throw new Error('Import limit is 500 contacts per file.');
  const headers = records[0];
  const emailIndex = column(headers, ['email', 'emailaddress', 'e-mail']);
  const nameIndex = column(headers, ['name', 'fullname', 'contactname']);
  const companyIndex = column(headers, ['company', 'companyname', 'organization']);
  const designationIndex = column(headers, ['designation', 'title', 'jobtitle']);
  const sourceIndex = column(headers, ['source', 'contactsource']);
  const consentIndex = column(headers, ['consent', 'consentgiven', 'optin', 'optedin']);
  const consentSourceIndex = column(headers, ['consentsource', 'consentbasis', 'consentrecord']);
  if (emailIndex < 0) throw new Error('Could not find an Email column in the CSV header.');
  if (nameIndex < 0) throw new Error('Could not find a Name column in the CSV header.');
  const errors = [];
  const rows = [];
  records.slice(1).forEach((record, index) => {
    const email = (record[emailIndex] ?? '').trim().toLowerCase();
    const name = (record[nameIndex] ?? '').trim();
    const consent = consentIndex < 0 ? '' : (record[consentIndex] ?? '').trim().toLowerCase();
    const consentSource = consentSourceIndex < 0 ? '' : (record[consentSourceIndex] ?? '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.push(`Row ${index + 2}: invalid email address.`);
      return;
    }
    if (!name) {
      errors.push(`Row ${index + 2} (${email}): name is required.`);
      return;
    }
    const consentGiven = ['yes', 'true', '1', 'confirmed'].includes(consent);
    if (consent && !consentGiven && !['no', 'false', '0'].includes(consent)) {
      errors.push(`Row ${index + 2} (${email}): consent must be Yes or No.`);
      return;
    }
    if (consentGiven && !consentSource) {
      errors.push(`Row ${index + 2} (${email}): add consentSource for a consented contact.`);
      return;
    }
    rows.push({
      email,
      name,
      company: companyIndex < 0 ? undefined : record[companyIndex]?.trim(),
      designation: designationIndex < 0 ? undefined : record[designationIndex]?.trim(),
      source: sourceIndex < 0 ? 'CSV import' : record[sourceIndex]?.trim() || 'CSV import',
      consentGiven,
      consentSource: consentGiven ? consentSource : undefined,
    });
  });
  return { rows, errors };
}

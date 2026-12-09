const ExcelJS = require('exceljs');
const { GoogleAuth } = require('google-auth-library');
const { Readable } = require('node:stream');

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_RECIPIENTS = 500;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_HEADERS = new Set(['email', 'emailaddress', 'emailid', 'e-mail']);
const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';

function headerName(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[\s_-]+/g, '');
}

function readEmailRows(rows) {
  if (rows.length < 2) throw new Error('The spreadsheet must contain an Email header and at least one recipient row.');
  const headers = rows[0].map(headerName);
  const emailColumn = headers.findIndex(header => EMAIL_HEADERS.has(header));
  if (emailColumn < 0) throw new Error('Could not find an Email column in the first row.');
  const dataRows = rows.slice(1).filter(row => row.some(value => String(value ?? '').trim()));
  if (dataRows.length > MAX_RECIPIENTS) throw new Error('A recipient file can contain at most 500 rows.');

  const emails = [];
  const seen = new Set();
  let invalid = 0;
  for (const row of dataRows) {
    const email = String(row[emailColumn] ?? '').trim().toLowerCase();
    if (!EMAIL_PATTERN.test(email) || email.length > 320 || seen.has(email)) {
      invalid += 1;
      continue;
    }
    seen.add(email);
    emails.push(email);
  }
  if (emails.length === 0) throw new Error('No valid, unique email addresses were found in the spreadsheet.');
  return { emails, invalid };
}

async function parseExcelRecipients({ fileName, contentBase64 }) {
  if (typeof fileName !== 'string' || typeof contentBase64 !== 'string' ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(contentBase64)) {
    throw new Error('Upload a valid .xlsx or .csv recipient file.');
  }
  const extension = fileName.toLowerCase().split('.').pop();
  if (!['xlsx', 'csv'].includes(extension)) throw new Error('Only .xlsx and .csv recipient files are supported.');
  const buffer = Buffer.from(contentBase64, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_FILE_BYTES) {
    throw new Error('Recipient files must be non-empty and no larger than 8 MB.');
  }

  const workbook = new ExcelJS.Workbook();
  if (extension === 'csv') {
    await workbook.csv.read(Readable.from([buffer]));
  } else {
    await workbook.xlsx.load(buffer);
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error('No worksheet was found in the uploaded file.');
  const rows = [];
  sheet.eachRow({ includeEmpty: false }, row => {
    if (row.number > MAX_RECIPIENTS + 1) {
      throw new Error('A recipient file can contain at most 500 rows.');
    }
    rows.push(row.values.slice(1).map(value => value?.text ?? value?.result ?? value));
  });
  return readEmailRows(rows);
}

function googleServiceAccount() {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  let credentials;
  try {
    credentials = JSON.parse(raw);
  } catch {
    const error = new Error('GOOGLE_SERVICE_ACCOUNT_JSON must contain valid service-account JSON.');
    error.status = 503;
    throw error;
  }
  if (credentials.type !== 'service_account' ||
    typeof credentials.client_email !== 'string' ||
    typeof credentials.private_key !== 'string') {
    const error = new Error('GOOGLE_SERVICE_ACCOUNT_JSON must contain service-account credentials.');
    error.status = 503;
    throw error;
  }
  return credentials;
}

function googleSheetsConfig() {
  const credentials = googleServiceAccount();
  return {
    configured: Boolean(credentials),
    serviceAccountEmail: credentials?.client_email || null,
  };
}

function spreadsheetDetailsFromUrl(sheetUrl) {
  let parsed;
  try {
    parsed = new URL(sheetUrl);
  } catch {
    throw new Error('Enter a valid Google Sheets link.');
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'docs.google.com') {
    throw new Error('Use a Google Sheets link from docs.google.com.');
  }
  const match = parsed.pathname.match(/^\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})(?:\/|$)/);
  if (!match) throw new Error('Could not read the spreadsheet ID from that Google Sheets link.');
  const gid = parsed.searchParams.get('gid');
  if (gid !== null && !/^\d+$/.test(gid)) throw new Error('The Google Sheets link has an invalid worksheet ID.');
  return { spreadsheetId: match[1], gid };
}

async function googleSheetHeadersAndRows({ spreadsheetId, gid }) {
  const credentials = googleServiceAccount();
  if (!credentials) {
    const error = new Error('Google Sheets is not configured. Set GOOGLE_SERVICE_ACCOUNT_JSON on the backend.');
    error.status = 503;
    throw error;
  }
  let accessToken;
  try {
    const auth = new GoogleAuth({ credentials, scopes: [SHEETS_SCOPE] });
    const client = await auth.getClient();
    const token = await client.getAccessToken();
    accessToken = typeof token === 'string' ? token : token?.token;
  } catch {
    const error = new Error('Google service-account authentication failed. Check the backend credentials.');
    error.status = 503;
    throw error;
  }
  if (!accessToken) {
    const error = new Error('Google service-account authentication returned no access token.');
    error.status = 503;
    throw error;
  }

  const headers = { Authorization: `Bearer ${accessToken}` };
  const metadataUrl = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}`);
  metadataUrl.searchParams.set('fields', 'sheets.properties(title,sheetId)');
  let metadataResponse;
  try {
    metadataResponse = await fetch(metadataUrl, { headers, signal: AbortSignal.timeout(15000) });
  } catch {
    const error = new Error('Could not connect to Google Sheets. Try again shortly.');
    error.status = 502;
    throw error;
  }
  if (!metadataResponse.ok) {
    const error = new Error(metadataResponse.status === 404
      ? 'Google Sheet not found. Check the link and share it with the configured service account.'
      : 'Google could not open this sheet. Enable the Google Sheets API and share the sheet with the configured service account.');
    error.status = 502;
    throw error;
  }
  const metadata = await metadataResponse.json();
  const sheets = metadata.sheets || [];
  const selectedSheet = gid === null
    ? sheets[0]
    : sheets.find(sheet => String(sheet.properties?.sheetId) === gid);
  const title = selectedSheet?.properties?.title;
  if (typeof title !== 'string' || !title) throw new Error('The linked Google Sheets tab could not be found or read.');

  const range = `'${title.replace(/'/g, "''")}'!A1:Z${MAX_RECIPIENTS + 2}`;
  const valuesUrl = new URL(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`,
  );
  let valuesResponse;
  try {
    valuesResponse = await fetch(valuesUrl, { headers, signal: AbortSignal.timeout(15000) });
  } catch {
    const error = new Error('Could not read recipient rows from Google Sheets. Try again shortly.');
    error.status = 502;
    throw error;
  }
  if (!valuesResponse.ok) {
    const error = new Error('Google Sheets could not read this worksheet. Check the service-account sharing and sheet permissions.');
    error.status = 502;
    throw error;
  }
  const values = (await valuesResponse.json()).values || [];
  return values.map(row => row.map(value => String(value ?? '')));
}

async function parseGoogleSheetRecipients(sheetUrl) {
  if (typeof sheetUrl !== 'string' || sheetUrl.length > 2048) {
    throw new Error('Enter a valid Google Sheets link.');
  }
  const details = spreadsheetDetailsFromUrl(sheetUrl.trim());
  return readEmailRows(await googleSheetHeadersAndRows(details));
}

module.exports = {
  googleSheetsConfig,
  parseExcelRecipients,
  parseGoogleSheetRecipients,
};

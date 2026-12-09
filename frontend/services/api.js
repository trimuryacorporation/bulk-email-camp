const defaultApi = process.env.NODE_ENV === 'production'
  ? 'https://bulk-email-camp.onrender.com/api'
  : 'http://localhost:5000/api';
const api = (process.env.NEXT_PUBLIC_API_URL || defaultApi).replace(/\/$/, '');

async function request(path, token, init) {
  const response = await fetch(`${api}${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      Authorization: `Bearer ${token}`,
      ...init?.headers,
    },
  });
  if (!response.ok) {
    let message = `Request failed (${response.status}).`;
    try {
      const body = await response.json();
      if (Array.isArray(body.message)) message = body.message.join(' ');
      else if (body.message) message = body.message;
    } catch {
      message = `Request failed (${response.status}).`;
    }
    if (response.status === 401) {
      window.sessionStorage.removeItem('accessToken');
      window.dispatchEvent(new Event('trimurya:unauthorized'));
    }
    throw new Error(message);
  }
  return response.json();
}

export async function signIn(email, password) {
  const response = await fetch(`${api}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new Error('Sign-in failed. Check your credentials.');
  return response.json();
}

export function getProfile(token) {
  return request('/auth/me', token);
}
export function updateProfile(token, profile) {
  return request('/auth/me', token, { method: 'PUT', body: JSON.stringify(profile) });
}
export function getUsers(token) {
  return request('/users', token);
}
export function createUser(token, user) {
  return request('/users', token, { method: 'POST', body: JSON.stringify(user) });
}
export function updateUser(token, id, changes) {
  return request(`/users/${encodeURIComponent(id)}`, token, { method: 'PUT', body: JSON.stringify(changes) });
}
export function deleteUser(token, id) {
  return request(`/users/${encodeURIComponent(id)}`, token, { method: 'DELETE' });
}
export function getEmailSignature(token) {
  return request('/settings/signature', token);
}
export function getSmtpSettings(token) {
  return request('/settings/smtp', token);
}
export function getSmtpPassword(token) {
  return request('/settings/smtp/password', token);
}
export function saveSmtpSettings(token, settings) {
  return request('/settings/smtp', token, { method: 'PUT', body: JSON.stringify(settings) });
}
export function testSmtpSettings(token) {
  return request('/settings/smtp/test', token, { method: 'POST' });
}
export function getImapSettings(token) {
  return request('/settings/imap', token);
}
export function getImapPassword(token) {
  return request('/settings/imap/password', token);
}
export function saveImapSettings(token, settings) {
  return request('/settings/imap', token, { method: 'PUT', body: JSON.stringify(settings) });
}
export function getStats(token) {
  return request('/dashboard/stats', token);
}
export function getContacts(token, q = '', page = 1) {
  return request(`/contacts?q=${encodeURIComponent(q)}&page=${page}`, token);
}
export function getCampaigns(token) {
  return request('/campaigns', token);
}
export function createContact(token, contact) {
  return request('/contacts', token, { method: 'POST', body: JSON.stringify(contact) });
}
export function updateContact(token, id, changes) {
  return request(`/contacts/${id}`, token, { method: 'PUT', body: JSON.stringify(changes) });
}
export function deleteContact(token, id) {
  return request(`/contacts/${id}`, token, { method: 'DELETE' });
}
export function importContacts(token, rows) {
  return request('/contacts/import', token, { method: 'POST', body: JSON.stringify({ rows }) });
}
export function getGoogleSheetRecipientImportConfig(token) {
  return request('/contacts/recipient-import/google-sheet/config', token);
}
export function importExcelRecipients(token, fileName, contentBase64) {
  return request('/contacts/recipient-import/excel', token, {
    method: 'POST',
    body: JSON.stringify({ fileName, contentBase64 }),
  });
}
export function importGoogleSheetRecipients(token, sheetUrl) {
  return request('/contacts/recipient-import/google-sheet', token, {
    method: 'POST',
    body: JSON.stringify({ sheetUrl }),
  });
}
export function createCampaign(token, campaign) {
  return request('/campaigns', token, { method: 'POST', body: JSON.stringify(campaign) });
}
export function deleteCampaign(token, id) {
  return request(`/campaigns/${encodeURIComponent(id)}`, token, { method: 'DELETE' });
}
export function bulkDeleteCampaigns(token, payload) {
  return request('/campaigns/bulk-delete', token, { method: 'POST', body: JSON.stringify(payload) });
}
export function addCampaignRecipients(token, campaignId, contactIds) {
  return request(`/campaigns/${campaignId}/recipients`, token, {
    method: 'POST',
    body: JSON.stringify({ contactIds }),
  });
}
export function sendCampaign(token, campaignId) {
  return request(`/campaigns/${campaignId}/send`, token, { method: 'POST' });
}
export function scheduleCampaign(token, campaignId, scheduledAt) {
  return request(`/campaigns/${campaignId}/schedule`, token, {
    method: 'POST',
    body: JSON.stringify({ scheduledAt }),
  });
}
export function getSentInbox(token, page = 1) {
  return request(`/inbox/sent?page=${page}`, token);
}
export function deleteSentInboxItem(token, id) {
  return request(`/inbox/sent/${encodeURIComponent(id)}`, token, { method: 'DELETE' });
}
export function bulkDeleteSentInbox(token, payload) {
  return request('/inbox/sent/bulk-delete', token, { method: 'POST', body: JSON.stringify(payload) });
}
export function getNewInboxOpens(token, after) {
  return request(`/inbox/opens?after=${encodeURIComponent(after)}`, token);
}

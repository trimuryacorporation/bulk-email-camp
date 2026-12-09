'use client';

import { useEffect, useState } from 'react';
import { FileDown } from 'lucide-react';
import { createContact, deleteContact, getContacts, importContacts, updateContact } from '../services/api';
import { previewContactsCsv } from '../services/csv';

export default function ContactManager({ token, onChanged }) {
  const [contacts, setContacts] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [consentSource, setConsentSource] = useState('');
  const [csvFile, setCsvFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function load() {
    setBusy(true);
    setError('');
    try {
      const result = await getContacts(token, query, page);
      setContacts(result.items);
      setTotal(result.total);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Contacts could not be loaded.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 250);
    return () => window.clearTimeout(timer);
  }, [token, query, page]);

  async function submitContact(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const contact = { email, name: name || undefined, consentGiven: true, consentSource };
      await createContact(token, contact);
      setEmail('');
      setName('');
      setConsentSource('');
      setMessage('Contact saved with its recorded consent source.');
      await load();
      onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Contact could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  async function readCsv() {
    if (!csvFile) return;
    setError('');
    setMessage('');
    try {
      setPreview(previewContactsCsv(await csvFile.text()));
    } catch (reason) {
      setPreview(null);
      setError(reason instanceof Error ? reason.message : 'CSV could not be read.');
    }
  }

  async function importCsv() {
    if (!preview || preview.rows.length === 0) return;
    setBusy(true);
    setError('');
    try {
      const result = await importContacts(token, preview.rows);
      const rejected = result.errors.map(item => `Row ${item.row}${item.email ? ` (${item.email})` : ''}: ${item.reason}`);
      setMessage(`Imported ${result.imported}; rejected ${result.rejected}.${rejected.length ? ` ${rejected.slice(0, 5).join(' ')}` : ''}`);
      setPreview(null);
      setCsvFile(null);
      await load();
      onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Import could not be completed.');
    } finally {
      setBusy(false);
    }
  }

  async function removeContact(id) {
    if (!window.confirm('Remove this contact from active CRM lists?')) return;
    setError('');
    try {
      await deleteContact(token, id);
      await load();
      onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Contact could not be removed.');
    }
  }

  async function changeStatus(contact, status) {
    setError('');
    try {
      await updateContact(token, contact.id, { status });
      await load();
      onChanged();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Contact status could not be updated.');
    }
  }

  return <section className="manager-grid">
    <article className="panel">
      <div className="panel-title"><div><h2>Contacts</h2><p>{total.toLocaleString()} contacts in your access scope</p></div></div>
      {error && <p className="error">{error}</p>}{message && <p className="success-message">{message}</p>}
      <form className="contact-form" onSubmit={submitContact}>
        <input aria-label="Contact name" placeholder="Name" value={name} onChange={event => setName(event.target.value)} />
        <input aria-label="Contact email" required type="email" placeholder="Email address" value={email} onChange={event => setEmail(event.target.value)} />
        <input aria-label="Consent source" required placeholder="Consent source / record" value={consentSource} onChange={event => setConsentSource(event.target.value)} />
        <button className="primary" disabled={busy}>Add consented contact</button>
      </form>
      <div className="search-row"><input aria-label="Search contacts" placeholder="Search name, company, or email" value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} /><span>Page {page} / {Math.max(1, Math.ceil(total / 25))}</span></div>
      <div className="table-wrap"><table><thead><tr><th>CONTACT</th><th>COMPANY</th><th>STATUS</th><th>CONSENT</th><th></th></tr></thead><tbody>
        {contacts.map(contact => <tr key={contact.id}><td><b>{contact.name || '—'}</b><span>{contact.email}</span></td><td>{contact.company || '—'}</td><td><select className="status-select" aria-label={`Status for ${contact.email}`} value={contact.status} onChange={event => void changeStatus(contact, event.target.value)}><option value="NEW_LEAD">New lead</option><option value="CONTACTED">Contacted</option><option value="EMAIL_SENT">Email sent</option><option value="REPLIED">Replied</option><option value="INTERESTED">Interested</option><option value="NOT_INTERESTED">Not interested</option><option value="FOLLOW_UP_REQUIRED">Follow-up required</option><option value="CONVERTED">Converted</option><option value="UNSUBSCRIBED">Unsubscribed</option></select></td><td>{contact.consentGiven ? `Recorded: ${contact.consentSource || 'source unavailable'}` : 'No consent recorded'}</td><td><button className="table-action" onClick={() => void removeContact(contact.id)}>Remove</button></td></tr>)}
        {contacts.length === 0 && <tr><td className="empty" colSpan={5}>{busy ? 'Loading contacts…' : 'No contacts match your search.'}</td></tr>}
      </tbody></table></div>
      <div className="pagination"><button disabled={page <= 1 || busy} onClick={() => setPage(current => current - 1)}>Previous</button><button disabled={page >= Math.ceil(total / 25) || busy} onClick={() => setPage(current => current + 1)}>Next</button></div>
    </article>
    <article className="panel"><div className="panel-title"><div><h2>Import CSV</h2><p>Use the same two columns in the CSV and upload: name, email.</p></div><a className="template-download" href="/contact-import-template.csv" download="trimurya-contact-import-template.csv" aria-label="Download CSV import template" title="Download CSV format"><FileDown size={16} /><span>CSV format</span></a></div>
      <label className="upload-field">Choose CSV file<input type="file" accept=".csv,text/csv" onChange={event => { setCsvFile(event.target.files?.[0] ?? null); setPreview(null); }} /></label>
      <button className="secondary-button" disabled={!csvFile || busy} onClick={() => void readCsv()}>Preview contacts</button>
      {preview && <><p className="preview-summary">{preview.rows.length} valid rows ({preview.rows.filter(row => row.consentGiven).length} with recorded consent); {preview.errors.length} rows need attention.</p>
        {preview.errors.length > 0 && <div className="import-errors">{preview.errors.slice(0, 8).map(errorText => <p key={errorText}>{errorText}</p>)}</div>}
        {preview.rows.length > 0 && <><div className="table-wrap"><table><thead><tr><th>NAME</th><th>EMAIL</th><th>CONSENT</th></tr></thead><tbody>{preview.rows.slice(0, 5).map(row => <tr key={row.email}><td>{row.name}</td><td>{row.email}</td><td>{row.consentGiven ? row.consentSource : 'No consent recorded'}</td></tr>)}</tbody></table></div><button className="primary import-button" disabled={busy} onClick={() => void importCsv()}>{busy ? 'Importing…' : `Import ${preview.rows.length} contacts`}</button></>}
      </>}
      <p className="hint">Upload a CSV with <b>name,email</b> columns. You can also add consent and consentSource columns; consent is never inferred, and contacts without recorded consent cannot be used in campaigns.</p>
    </article>
  </section>;
}

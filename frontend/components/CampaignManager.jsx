'use client';

import { useEffect, useRef, useState } from 'react';
import { Bold, FileSpreadsheet, Italic, Link2, List, ListOrdered, Paperclip, Underline, X } from 'lucide-react';
import {
  addCampaignRecipients,
  bulkDeleteCampaigns,
  createCampaign,
  deleteCampaign,
  getCampaigns,
  getEmailSignature,
  getGoogleSheetRecipientImportConfig,
  importExcelRecipients,
  importGoogleSheetRecipients,
  scheduleCampaign,
  sendCampaign,
} from '../services/api';

const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
const MAX_ATTACHMENT_COUNT = 10;
const MAX_CAMPAIGN_RECIPIENTS = 500;

function localDateTimeValue(date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function localDateBounds(date) {
  const [year, month, day] = date.split('-').map(Number);
  const start = new Date(year, month - 1, day);
  const end = new Date(year, month - 1, day + 1);
  return { from: start.toISOString(), to: end.toISOString() };
}

function RichTextEditor({ editorRef, onChange }) {
  function format(command) {
    editorRef.current?.focus();
    if (command === 'createLink') {
      const url = window.prompt('Enter a secure link (https:// or mailto:)');
      if (!url || !/^(https:\/\/|mailto:)/i.test(url.trim())) return;
      document.execCommand(command, false, url.trim());
    } else {
      document.execCommand(command, false);
    }
    onChange(editorRef.current?.innerHTML || '');
  }

  return <div className="rich-editor">
    <div className="editor-toolbar" role="toolbar" aria-label="Email formatting">
      {[
        ['bold', Bold, 'Bold'],
        ['italic', Italic, 'Italic'],
        ['underline', Underline, 'Underline'],
        ['insertUnorderedList', List, 'Bulleted list'],
        ['insertOrderedList', ListOrdered, 'Numbered list'],
        ['createLink', Link2, 'Insert link'],
      ].map(([command, Icon, label]) => <button key={command} type="button" aria-label={label} title={label} onMouseDown={event => event.preventDefault()} onClick={() => format(command)}><Icon size={16} /></button>)}
    </div>
    <div
      ref={editorRef}
      className="rich-editor-body"
      contentEditable
      role="textbox"
      aria-label="Email message"
      aria-multiline="true"
      data-placeholder="Write your email..."
      onInput={event => onChange(event.currentTarget.innerHTML)}
      onPaste={event => {
        event.preventDefault();
        document.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
      }}
    />
  </div>;
}

export default function CampaignManager({ token }) {
  const [campaigns, setCampaigns] = useState([]);
  const [signature, setSignature] = useState('');
  const [recipientIds, setRecipientIds] = useState([]);
  const [recipientImportSummary, setRecipientImportSummary] = useState('');
  const [sheetUrl, setSheetUrl] = useState('');
  const [sheetConfig, setSheetConfig] = useState({ configured: false, serviceAccountEmail: null });
  const [recipientImportBusy, setRecipientImportBusy] = useState(false);
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [senderName, setSenderName] = useState('');
  const [senderEmail, setSenderEmail] = useState('');
  const [htmlContent, setHtmlContent] = useState('');
  const [textContent, setTextContent] = useState('');
  const [attachments, setAttachments] = useState([]);
  const [scheduleAt, setScheduleAt] = useState('');
  const editorRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selectedCampaignIds, setSelectedCampaignIds] = useState([]);
  const [campaignDeleteDate, setCampaignDeleteDate] = useState('');
  const [campaignDeleteRequest, setCampaignDeleteRequest] = useState(null);

  async function load(clearError = true) {
    if (clearError) setError('');
    try {
      const campaignList = await getCampaigns(token);
      setCampaigns(campaignList);
      const [sheetResult, signatureResult] = await Promise.allSettled([
        getGoogleSheetRecipientImportConfig(token),
        getEmailSignature(token),
      ]);
      if (sheetResult.status === 'fulfilled') {
        setSheetConfig(sheetResult.value);
      } else {
        setSheetConfig({ configured: false, serviceAccountEmail: null });
      }
      if (signatureResult.status === 'fulfilled') {
        setSignature(signatureResult.value.signature || '');
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Campaign data could not be loaded.');
    }
  }

  useEffect(() => { void load(); }, [token]);

  const selected = recipientIds;

  function clearForm() {
    setName('');
    setSubject('');
    setSenderName('');
    setSenderEmail('');
    setHtmlContent('');
    setTextContent('');
    setAttachments([]);
    setScheduleAt('');
    setRecipientIds([]);
    setRecipientImportSummary('');
    setSheetUrl('');
    if (editorRef.current) editorRef.current.innerHTML = '';
  }

  function applyImportedRecipients(result) {
    const merged = [...new Set([...recipientIds, ...result.contactIds])];
    if (merged.length > MAX_CAMPAIGN_RECIPIENTS) {
      setError(`A campaign can have at most ${MAX_CAMPAIGN_RECIPIENTS} recipients. Clear the current list before importing more.`);
      return;
    }
    const newlyAdded = merged.length - recipientIds.length;
    setRecipientIds(merged);
    setRecipientImportSummary(
      `${newlyAdded} added. ${merged.length} total ready; ${result.unmatched} not found among consented contacts; ${result.invalidOrDuplicate} invalid or duplicate rows skipped.`,
    );
    setError('');
  }

  async function importRecipientFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!/\.(xlsx|csv)$/i.test(file.name)) {
      setError('Choose an .xlsx or .csv file with an Email column.');
      return;
    }
    if (file.size === 0 || file.size > MAX_ATTACHMENT_BYTES) {
      setError('Recipient files must be non-empty and no larger than 8 MB.');
      return;
    }
    setRecipientImportBusy(true);
    setError('');
    setNotice('');
    try {
      const contentBase64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const value = String(reader.result || '').split(',')[1];
          if (value) resolve(value);
          else reject(new Error('The recipient file could not be read.'));
        };
        reader.onerror = () => reject(new Error('The recipient file could not be read.'));
        reader.readAsDataURL(file);
      });
      const result = await importExcelRecipients(token, file.name, contentBase64);
      applyImportedRecipients(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Recipient file could not be imported.');
    } finally {
      setRecipientImportBusy(false);
    }
  }

  async function importGoogleSheet() {
    if (!sheetUrl.trim()) {
      setError('Paste a Google Sheets link first.');
      return;
    }
    setRecipientImportBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await importGoogleSheetRecipients(token, sheetUrl.trim());
      applyImportedRecipients(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Google Sheet recipients could not be imported.');
    } finally {
      setRecipientImportBusy(false);
    }
  }

  function clearRecipients() {
    setRecipientIds([]);
    setRecipientImportSummary('');
  }

  async function addAttachments(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (attachments.length + files.length > MAX_ATTACHMENT_COUNT) {
      setError(`Attach no more than ${MAX_ATTACHMENT_COUNT} files.`);
      return;
    }
    const total = attachments.reduce((sum, item) => sum + item.size, 0) + files.reduce((sum, file) => sum + file.size, 0);
    if (total > MAX_ATTACHMENT_BYTES) {
      setError('Total attachment size must not exceed 8 MB.');
      return;
    }
    try {
      const added = await Promise.all(files.map(file => new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          const content = result.split(',')[1];
          if (!content) reject(new Error(`Could not read ${file.name}.`));
          else resolve({ filename: file.name, contentType: file.type || 'application/octet-stream', content, size: file.size });
        };
        reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
        reader.readAsDataURL(file);
      })));
      setAttachments(current => [...current, ...added]);
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Attachments could not be read.');
    }
  }

  async function submit(event) {
    event.preventDefault();
    const action = event.nativeEvent.submitter?.value || 'draft';
    const shouldSend = action === 'send';
    const shouldSchedule = action === 'schedule';
    if (!htmlContent.replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;/gi, ' ').trim()) {
      setError('Write the email message before saving or sending.');
      return;
    }
    if (shouldSend && selected.length === 0) {
      setError('Import at least one eligible recipient before sending.');
      return;
    }
    if (shouldSchedule && (!scheduleAt || new Date(scheduleAt).getTime() < Date.now() + 30000)) {
      setError('Choose a future date and time at least 30 seconds from now.');
      return;
    }
    if (shouldSend && !window.confirm(`Save and send this campaign to ${selected.length} imported recipient(s)?`)) return;
    if (shouldSchedule && !window.confirm(`Schedule this campaign for ${new Date(scheduleAt).toLocaleString()} to ${selected.length} imported recipient(s)?`)) return;

    setBusy(true);
    setError('');
    setNotice('');
    let campaign;
    let recipientCount = 0;
    try {
      campaign = await createCampaign(token, { name, subject, senderName, senderEmail, htmlContent, textContent, attachments });
      if (selected.length > 0) {
        const result = await addCampaignRecipients(token, campaign.id, selected);
        recipientCount = result.added;
      }
      if (shouldSchedule) {
        const result = await scheduleCampaign(token, campaign.id, new Date(scheduleAt).toISOString());
        setNotice(`Campaign scheduled for ${new Date(result.scheduledAt).toLocaleString()} with ${recipientCount} recipient(s).`);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Campaign draft could not be saved.');
      await load(false);
      setBusy(false);
      return;
    }

    clearForm();
    if (shouldSchedule) {
      setNotice(current => current || `Campaign scheduled with ${recipientCount} recipient(s).`);
    } else if (!shouldSend) {
      setNotice(`Draft saved with ${recipientCount} eligible recipients. It has not been sent.`);
    } else {
      try {
        const result = await sendCampaign(token, campaign.id);
        setNotice(`Campaign ${result.status.toLowerCase()}: ${result.sent} accepted by SMTP, ${result.failed} failed, ${result.skipped} suppressed.`);
      } catch (reason) {
        setError(`Draft and ${recipientCount} recipient(s) were saved, but sending failed: ${
          reason instanceof Error ? reason.message : 'SMTP delivery could not be completed.'
        }`);
      }
    }
    await load(false);
    setBusy(false);
  }

  async function sendSavedCampaign(campaign) {
    if (!window.confirm(`Send "${campaign.name}" to ${campaign._count.recipients} saved recipient(s)?`)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await sendCampaign(token, campaign.id);
      setNotice(`Campaign ${result.status.toLowerCase()}: ${result.sent} accepted by SMTP, ${result.failed} failed, ${result.skipped} suppressed.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Campaign could not be sent.');
    } finally {
      await load(false);
      setBusy(false);
    }
  }

  async function confirmCampaignDelete() {
    if (!campaignDeleteRequest) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      let result;
      if (campaignDeleteRequest.kind === 'single') {
        await deleteCampaign(token, campaignDeleteRequest.campaign.id);
        result = { deleted: 1 };
      } else {
        const payload = campaignDeleteRequest.kind === 'selected'
          ? { ids: campaignDeleteRequest.ids }
          : localDateBounds(campaignDeleteRequest.date);
        result = await bulkDeleteCampaigns(token, payload);
      }
      setCampaignDeleteRequest(null);
      setSelectedCampaignIds([]);
      setNotice(`${result.deleted} campaign${result.deleted === 1 ? '' : 's'} deleted.`);
      await load(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Campaigns could not be deleted.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="campaigns-grid">
    <article className="panel"><div className="panel-title"><div><h2>Create a campaign draft</h2><p>Only contacts with recorded consent are eligible.</p></div></div>
      {error && <p className="error">{error}</p>}{notice && <p className="success-message">{notice}</p>}
      <form className="campaign-form" onSubmit={submit}>
        <label>Campaign name<input required minLength={2} maxLength={200} value={name} onChange={event => setName(event.target.value)} /></label>
        <label>Subject<input required minLength={2} maxLength={300} value={subject} onChange={event => setSubject(event.target.value)} /></label>
        <label>Sender name<input required maxLength={200} value={senderName} onChange={event => setSenderName(event.target.value)} /></label>
        <label>Sender email<input required type="email" value={senderEmail} onChange={event => setSenderEmail(event.target.value)} /><span className="field-hint">Use a mailbox or alias verified by your SMTP provider and authenticated domain.</span></label>
        <label className="wide-field">Email message<RichTextEditor editorRef={editorRef} onChange={setHtmlContent} /></label>
        {signature && <div className="wide-field campaign-signature-preview"><span>Saved signature (automatically included when sent)</span><div>{signature}</div></div>}
        <label className="wide-field">Plain-text alternative (recommended)<textarea maxLength={80000} rows={5} value={textContent} onChange={event => setTextContent(event.target.value)} placeholder="Add a readable plain-text version; if left blank, one is generated from the HTML." /></label>
        <div className="wide-field attachment-picker">
          <label className="attachment-button"><Paperclip size={15} />Attach files<input type="file" multiple onChange={event => void addAttachments(event)} /></label>
          <span>{attachments.length} attached (max 10 files, 8 MB total)</span>
          {attachments.map((attachment, index) => <span className="attachment-chip" key={`${attachment.filename}-${index}`}>{attachment.filename} ({(attachment.size / 1024).toFixed(0)} KB)<button type="button" aria-label={`Remove ${attachment.filename}`} onClick={() => setAttachments(current => current.filter((_, itemIndex) => itemIndex !== index))}><X size={14} /></button></span>)}
        </div>
        <fieldset className="recipient-picker wide-field"><legend>Recipients ({selected.length} imported)</legend>
          <p className="hint">Import an Excel/CSV file or Google Sheet containing an Email column. Only existing contacts with recorded consent are eligible; addresses are never shown here.</p>
          <div className="recipient-import-options">
            <label className="attachment-button recipient-file-button"><FileSpreadsheet size={15} />Import Excel / CSV<input type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" disabled={recipientImportBusy || busy} onChange={event => void importRecipientFile(event)} /></label>
            <div className="recipient-sheet-form">
              <input aria-label="Google Sheets link" type="url" placeholder="Paste private Google Sheets link" value={sheetUrl} onChange={event => setSheetUrl(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void importGoogleSheet(); } }} />
              <button className="secondary-button" type="button" onClick={() => void importGoogleSheet()} disabled={recipientImportBusy || busy || !sheetConfig.configured}>{recipientImportBusy ? 'Importing…' : 'Import Sheet'}</button>
            </div>
          </div>
          {!sheetConfig.configured
            ? <p className="field-hint">Google Sheets needs backend service-account credentials. Excel/CSV import is available now.</p>
            : <p className="field-hint">Share the sheet with {sheetConfig.serviceAccountEmail} as a Viewer.</p>}
          {recipientImportSummary && <p className="recipient-import-summary" role="status">{recipientImportSummary}</p>}
          {selected.length > 0 && <button className="recipient-clear-button" type="button" onClick={clearRecipients} disabled={busy || recipientImportBusy}>Clear imported recipients</button>}
          <p className="recipient-count">{selected.length} recipient{selected.length === 1 ? '' : 's'} ready. Maximum {MAX_CAMPAIGN_RECIPIENTS} per campaign.</p>
        </fieldset>
        <label className="wide-field schedule-field">Schedule date and time<input type="datetime-local" min={localDateTimeValue(new Date(Date.now() + 30000))} value={scheduleAt} onChange={event => setScheduleAt(event.target.value)} /><span className="field-hint">Uses your local time. Scheduled campaigns send while the backend service is running.</span></label>
        <button className="primary" type="submit" value="draft" disabled={busy}>{busy ? 'Saving…' : 'Save draft'}</button>
        <div className="campaign-submit-actions">
          <button className="primary" type="submit" value="send" disabled={busy || selected.length === 0}>{busy ? 'Processing…' : 'Send now'}</button>
          <button className="primary" type="submit" value="schedule" disabled={busy || !scheduleAt || selected.length === 0}>{busy ? 'Processing…' : 'Schedule send'}</button>
        </div>
      </form>
      <div className="notice">Imported addresses are matched against existing contacts and only consented, non-unsubscribed matches are added. Gmail spam placement depends on sender-domain SPF, DKIM, DMARC, domain reputation, and relevant content.</div>
    </article>
    <article className="panel"><div className="panel-title"><div><h2>Saved campaigns</h2><p>Latest drafts and campaigns</p></div><span className="count-pill">{campaigns.length}</span></div>
      <div className="bulk-delete-toolbar"><button className="danger-button" disabled={busy || !selectedCampaignIds.length} onClick={() => setCampaignDeleteRequest({ kind: 'selected', ids: selectedCampaignIds })}>Delete selected ({selectedCampaignIds.length})</button><label>Delete campaigns from date <input type="date" value={campaignDeleteDate} onChange={event => setCampaignDeleteDate(event.target.value)} /></label><button className="danger-button" disabled={busy || !campaignDeleteDate} onClick={() => setCampaignDeleteRequest({ kind: 'date', date: campaignDeleteDate })}>Delete date</button></div>
      <div className="table-wrap"><table><thead><tr><th><input type="checkbox" aria-label="Select all deletable campaigns" checked={campaigns.some(c => !['SENDING', 'QUEUED'].includes(c.status)) && campaigns.filter(c => !['SENDING', 'QUEUED'].includes(c.status)).every(c => selectedCampaignIds.includes(c.id))} onChange={event => setSelectedCampaignIds(event.target.checked ? campaigns.filter(c => !['SENDING', 'QUEUED'].includes(c.status)).map(c => c.id) : [])} /></th><th>CAMPAIGN</th><th>STATUS</th><th>RECIPIENTS</th><th>ACTION</th></tr></thead><tbody>
        {campaigns.map(campaign => <tr key={campaign.id}><td>{!['SENDING', 'QUEUED'].includes(campaign.status) && <input type="checkbox" aria-label={`Select ${campaign.name}`} checked={selectedCampaignIds.includes(campaign.id)} onChange={event => setSelectedCampaignIds(current => event.target.checked ? [...new Set([...current, campaign.id])] : current.filter(id => id !== campaign.id))} />}</td><td><b>{campaign.name}</b><span>{campaign.subject}{campaign.scheduledAt ? ` · ${new Date(campaign.scheduledAt).toLocaleString()}` : ''}</span>{campaign.failureReason && <span className="campaign-failure">{campaign.failureReason}</span>}</td><td>{campaign.status}</td><td>{campaign._count.recipients}</td>
          <td className="campaign-row-actions">{campaign.status === 'DRAFT' && <button className="campaign-send-button" disabled={busy || campaign._count.recipients === 0} onClick={() => void sendSavedCampaign(campaign)}>Send</button>}{!['SENDING', 'QUEUED'].includes(campaign.status) && <button className="table-action" disabled={busy} aria-label={`Delete campaign ${campaign.name}`} title="Delete campaign" onClick={() => setCampaignDeleteRequest({ kind: 'single', campaign })}><X size={14} /></button>}</td>
        </tr>)}
        {campaigns.length === 0 && <tr><td className="empty" colSpan={5}>No campaigns have been created.</td></tr>}
      </tbody></table></div>
    </article>
    {campaignDeleteRequest && <div className="profile-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !busy) setCampaignDeleteRequest(null); }}>
      <section className="profile-dialog delete-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="campaign-delete-title" aria-describedby="campaign-delete-description">
        <h2 id="campaign-delete-title">Delete campaigns?</h2>
        <p id="campaign-delete-description">{campaignDeleteRequest.kind === 'single' ? <><b>{campaignDeleteRequest.campaign.name}</b> will be removed from Saved Campaigns.</> : campaignDeleteRequest.kind === 'selected' ? `${campaignDeleteRequest.ids.length} selected campaign(s) will be removed.` : `Campaigns created on ${campaignDeleteRequest.date} will be removed.`} This cannot be undone. Campaigns currently sending are skipped.</p>
        {error && <p className="error">{error}</p>}
        <div className="profile-actions"><button className="secondary-button" disabled={busy} onClick={() => setCampaignDeleteRequest(null)}>Cancel</button><button className="danger-button" disabled={busy} onClick={() => void confirmCampaignDelete()}>{busy ? 'Deleting…' : 'Delete campaigns'}</button></div>
      </section>
    </div>}
  </section>;
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, CheckCheck, RefreshCw, Trash2 } from 'lucide-react';
import { bulkDeleteSentInbox, deleteSentInboxItem, getNewInboxOpens, getSentInbox } from '../services/api';

function formatDate(value) {
  return new Date(value).toLocaleString();
}

function localDateBounds(date) {
  const [year, month, day] = date.split('-').map(Number);
  return { from: new Date(year, month - 1, day).toISOString(), to: new Date(year, month - 1, day + 1).toISOString() };
}

export default function InboxManager({ token, showContent = true, onNotification }) {
  const [page, setPage] = useState(1);
  const [refreshIndex, setRefreshIndex] = useState(0);
  const [result, setResult] = useState({ items: [], total: 0, pageSize: 100 });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState('');
  const [selectedInboxIds, setSelectedInboxIds] = useState([]);
  const [inboxDeleteDate, setInboxDeleteDate] = useState('');
  const [inboxDeleteRequest, setInboxDeleteRequest] = useState(null);
  const [notification, setNotification] = useState('');
  const lastOpenCheck = useRef(new Date().toISOString());

  useEffect(() => {
    let active = true;
    async function loadSent() {
      try {
        const data = await getSentInbox(token, page);
        if (!active) return;
        setResult(data);
        setError('');
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : 'Sent mail could not be loaded.');
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadSent();
    return () => {
      active = false;
    };
  }, [token, page, refreshIndex]);

  useEffect(() => {
    let active = true;
    async function checkForOpens() {
      const after = lastOpenCheck.current;
      try {
        const data = await getNewInboxOpens(token, after);
        if (!active) return;
        lastOpenCheck.current = new Date().toISOString();
        if (data.items.length) {
          const message = `${data.items.length} email${data.items.length === 1 ? '' : 's'} opened since the last check.`;
          setNotification(message);
          onNotification?.(message);
        }
      } catch {
        if (active) setError('Open notifications could not be refreshed.');
      }
    }
    const timer = window.setInterval(() => { void checkForOpens(); }, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [token, onNotification]);

  const pageCount = Math.max(1, Math.ceil(result.total / result.pageSize));

  async function removeSentItem() {
    const request = inboxDeleteRequest;
    if (!request) return;
    setDeletingId(request.kind === 'single' ? request.item.id : 'bulk');
    setError('');
    try {
      let response;
      if (request.kind === 'single') {
        await deleteSentInboxItem(token, request.item.id);
        response = { deleted: 1 };
      } else {
        response = await bulkDeleteSentInbox(token, request.kind === 'selected' ? { ids: request.ids } : localDateBounds(request.date));
      }
      setInboxDeleteRequest(null);
      setSelectedInboxIds([]);
      const bounds = request.kind === 'date' ? localDateBounds(request.date) : null;
      setResult(current => ({
        ...current,
        items: current.items.filter(row => request.kind === 'single'
          ? row.id !== request.item.id
          : request.kind === 'selected'
            ? !request.ids.includes(row.id)
            : new Date(row.sentAt) < new Date(bounds.from) || new Date(row.sentAt) >= new Date(bounds.to)),
        total: Math.max(0, current.total - response.deleted),
      }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Inbox item could not be removed.');
    } finally {
      setDeletingId('');
    }
  }

  if (!showContent) return null;

  return <section className="inbox-grid">
    <article className="panel">
      <div className="panel-title inbox-toolbar">
        <div><h2>Sent mail</h2><p>{result.total.toLocaleString()} sent message(s). Refreshes every 15 seconds while this page is open.</p></div>
        <button className="secondary-button" onClick={() => setRefreshIndex(current => current + 1)} aria-label="Refresh sent mail"><RefreshCw size={15} /> Refresh</button>
      </div>
      <p className="notice">Blue double checks mean the tracking image was requested. Opens are estimates only: image blocking can miss reads, while privacy proxies may report opens the customer did not initiate.</p>
      {notification && <p className="inbox-notification" role="status" aria-live="polite">{notification}</p>}
      {error && <p className="error">{error}</p>}
      <div className="table-wrap">
        <div className="bulk-delete-toolbar"><button className="danger-button" disabled={Boolean(deletingId) || !selectedInboxIds.length} onClick={() => setInboxDeleteRequest({ kind: 'selected', ids: selectedInboxIds })}>Delete selected ({selectedInboxIds.length})</button><label>Delete sent mail from date <input type="date" value={inboxDeleteDate} onChange={event => setInboxDeleteDate(event.target.value)} /></label><button className="danger-button" disabled={Boolean(deletingId) || !inboxDeleteDate} onClick={() => setInboxDeleteRequest({ kind: 'date', date: inboxDeleteDate })}>Delete date</button></div>
        <table className="inbox-table"><thead><tr><th><input type="checkbox" aria-label="Select all sent emails on this page" checked={result.items.length > 0 && result.items.every(item => selectedInboxIds.includes(item.id))} onChange={event => setSelectedInboxIds(event.target.checked ? result.items.map(item => item.id) : [])} /></th><th>SUBJECT</th><th>RECIPIENT</th><th>SENT</th><th>READ</th><th>ACTION</th></tr></thead><tbody>
          {result.items.map(item => <tr key={item.id}>
            <td><input type="checkbox" aria-label={`Select email to ${item.recipientEmail}`} checked={selectedInboxIds.includes(item.id)} onChange={event => setSelectedInboxIds(current => event.target.checked ? [...new Set([...current, item.id])] : current.filter(id => id !== item.id))} /></td>
            <td><span className="inbox-subject">{item.subject}</span><span>{item.campaignName}</span></td>
            <td><b>{item.recipientName || item.recipientEmail}</b>{item.recipientName && <span>{item.recipientEmail}</span>}</td>
            <td>{formatDate(item.sentAt)}</td>
            <td><span className={`read-status ${item.openedAt ? 'is-opened' : ''}`} title={item.openedAt ? 'Tracking pixel requested; open is estimated' : 'Accepted by mail server'}>
              {item.openedAt ? <CheckCheck size={17} aria-label="Opened (estimated)" /> : <Check size={16} aria-label="Accepted by mail server" />}
              {item.openedAt ? `Opened ${formatDate(item.openedAt)}` : 'Sent'}
            </span></td><td><button className="table-action" disabled={Boolean(deletingId)} aria-label={`Delete sent email to ${item.recipientEmail}`} title="Remove from Inbox" onClick={() => setInboxDeleteRequest({ kind: 'single', item })}><Trash2 size={14} /></button></td>
          </tr>)}
          {!result.items.length && <tr><td className="empty" colSpan={6}>{loading ? 'Loading sent mail…' : 'No sent campaign messages yet.'}</td></tr>}
        </tbody></table>
      </div>
      <div className="inbox-pagination"><button disabled={page <= 1 || loading} onClick={() => setPage(current => current - 1)}>Previous</button><span>Page {page} / {pageCount}</span><button disabled={page >= pageCount || loading} onClick={() => setPage(current => current + 1)}>Next</button></div>
    </article>
    {inboxDeleteRequest && <div className="profile-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !deletingId) setInboxDeleteRequest(null); }}>
      <section className="profile-dialog delete-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="inbox-delete-title" aria-describedby="inbox-delete-description">
        <h2 id="inbox-delete-title">Remove sent emails?</h2>
        <p id="inbox-delete-description">{inboxDeleteRequest.kind === 'single' ? <>This email to <b>{inboxDeleteRequest.item.recipientEmail}</b> will be removed from your Inbox.</> : inboxDeleteRequest.kind === 'selected' ? `${inboxDeleteRequest.ids.length} selected email(s) will be removed from your Inbox.` : `Sent emails from ${inboxDeleteRequest.date} will be removed from your Inbox.`} This cannot be undone.</p>
        {error && <p className="error">{error}</p>}
        <div className="profile-actions"><button className="secondary-button" disabled={Boolean(deletingId)} onClick={() => setInboxDeleteRequest(null)}>Cancel</button><button className="danger-button" disabled={Boolean(deletingId)} onClick={() => void removeSentItem()}>{deletingId ? 'Removing…' : 'Remove emails'}</button></div>
      </section>
    </div>}
  </section>;
}

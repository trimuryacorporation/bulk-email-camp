'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, CheckCheck, RefreshCw, Trash2 } from 'lucide-react';
import { deleteSentInboxItem, getNewInboxOpens, getSentInbox } from '../services/api';

function formatDate(value) {
  return new Date(value).toLocaleString();
}

export default function InboxManager({ token, showContent = true, onNotification }) {
  const [page, setPage] = useState(1);
  const [refreshIndex, setRefreshIndex] = useState(0);
  const [result, setResult] = useState({ items: [], total: 0, pageSize: 100 });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState('');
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

  async function removeSentItem(item) {
    if (!window.confirm(`Remove the sent email to ${item.recipientEmail} from Inbox?`)) return;
    setDeletingId(item.id);
    setError('');
    try {
      await deleteSentInboxItem(token, item.id);
      setResult(current => ({ ...current, items: current.items.filter(row => row.id !== item.id), total: Math.max(0, current.total - 1) }));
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
        <table className="inbox-table"><thead><tr><th>SUBJECT</th><th>RECIPIENT</th><th>SENT</th><th>READ</th><th>ACTION</th></tr></thead><tbody>
          {result.items.map(item => <tr key={item.id}>
            <td><span className="inbox-subject">{item.subject}</span><span>{item.campaignName}</span></td>
            <td><b>{item.recipientName || item.recipientEmail}</b>{item.recipientName && <span>{item.recipientEmail}</span>}</td>
            <td>{formatDate(item.sentAt)}</td>
            <td><span className={`read-status ${item.openedAt ? 'is-opened' : ''}`} title={item.openedAt ? 'Tracking pixel requested; open is estimated' : 'Accepted by mail server'}>
              {item.openedAt ? <CheckCheck size={17} aria-label="Opened (estimated)" /> : <Check size={16} aria-label="Accepted by mail server" />}
              {item.openedAt ? `Opened ${formatDate(item.openedAt)}` : 'Sent'}
            </span></td><td><button className="table-action" disabled={deletingId === item.id} aria-label={`Delete sent email to ${item.recipientEmail}`} title="Remove from Inbox" onClick={() => void removeSentItem(item)}><Trash2 size={14} /></button></td>
          </tr>)}
          {!result.items.length && <tr><td className="empty" colSpan={5}>{loading ? 'Loading sent mail…' : 'No sent campaign messages yet.'}</td></tr>}
        </tbody></table>
      </div>
      <div className="inbox-pagination"><button disabled={page <= 1 || loading} onClick={() => setPage(current => current - 1)}>Previous</button><span>Page {page} / {pageCount}</span><button disabled={page >= pageCount || loading} onClick={() => setPage(current => current + 1)}>Next</button></div>
    </article>
  </section>;
}

'use client';

import { useEffect, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { getImapPassword, getImapSettings, getSmtpPassword, getSmtpSettings, saveImapSettings, saveSmtpSettings, testSmtpSettings } from '../services/api';

const emptySettings = (port, secure) => ({
  host: '',
  port,
  secure,
  user: '',
  passwordConfigured: false,
  environmentConfigured: false,
});

function PasswordField({ label, value, onChange, required, placeholder, passwordConfigured, onReveal, autoComplete = 'new-password' }) {
  const [visible, setVisible] = useState(false);
  const [revealedPassword, setRevealedPassword] = useState('');
  const [revealError, setRevealError] = useState('');
  const [revealing, setRevealing] = useState(false);

  async function toggleVisibility() {
    setRevealError('');
    if (visible) {
      setVisible(false);
      setRevealedPassword('');
      return;
    }
    if (value) {
      setVisible(true);
      return;
    }
    if (passwordConfigured) {
      setRevealing(true);
      try {
        setRevealedPassword(await onReveal());
      } catch (reason) {
        setRevealError(reason instanceof Error ? reason.message : 'Saved password could not be loaded.');
        setRevealing(false);
        return;
      }
      setRevealing(false);
    }
    setVisible(true);
  }

  return <label>{label}<span className="password-input-wrap">
    <input type={visible ? 'text' : 'password'} autoComplete={autoComplete} required={required} value={revealedPassword || value} onChange={event => { setRevealedPassword(''); onChange(event); }} placeholder={placeholder} />
    <button className="password-visibility" type="button" disabled={revealing} aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`} title={visible ? 'Hide password' : 'Show password'} onClick={() => void toggleVisibility()}>
      {revealing ? '…' : visible ? <EyeOff size={16} /> : <Eye size={16} />}
    </button>
  </span>{revealError && <span className="password-reveal-error">{revealError}</span>}</label>;
}

export default function SettingsManager({ token }) {
  const [smtp, setSmtp] = useState(emptySettings(587, false));
  const [imap, setImap] = useState(emptySettings(993, true));
  const [smtpPassword, setSmtpPassword] = useState('');
  const [imapPassword, setImapPassword] = useState('');
  const [savedSignature, setSavedSignature] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [settingsErrors, setSettingsErrors] = useState({});
  const [notice, setNotice] = useState('');
  const [smtpTestResult, setSmtpTestResult] = useState('');

  useEffect(() => {
    let active = true;
    Promise.allSettled([getSmtpSettings(token), getImapSettings(token)])
      .then(([smtpResult, imapResult]) => {
        if (!active) return;
        const failures = {};
        if (smtpResult.status === 'fulfilled') {
          setSmtp(smtpResult.value);
          setSavedSignature(smtpResult.value.signature || '');
        } else {
          failures.smtp = smtpResult.reason instanceof Error ? smtpResult.reason.message : 'SMTP settings could not be loaded.';
        }
        if (imapResult.status === 'fulfilled') {
          setImap(imapResult.value);
        } else {
          failures.imap = imapResult.reason instanceof Error ? imapResult.reason.message : 'IMAP settings could not be loaded.';
        }
        setSettingsErrors(failures);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [token]);

  async function saveSettings(event, type) {
    event.preventDefault();
    const isSmtp = type === 'smtp';
    const current = isSmtp ? smtp : imap;
    const password = isSmtp ? smtpPassword : imapPassword;
    const setPassword = isSmtp ? setSmtpPassword : setImapPassword;
    const setSettings = isSmtp ? setSmtp : setImap;
    const save = isSmtp ? saveSmtpSettings : saveImapSettings;
    const protocol = isSmtp ? 'SMTP' : 'IMAP';
    setBusy(type);
    setError('');
    setNotice('');
    try {
      const saved = await save(token, {
        host: current.host,
        port: Number(current.port),
        secure: current.secure,
        user: current.user,
        ...(isSmtp ? { signature: current.signature || '' } : {}),
        ...(password ? { password } : {}),
      });
      setSettings(saved);
      if (isSmtp) setSavedSignature(saved.signature || '');
      setSettingsErrors(current => ({ ...current, [type]: undefined }));
      setPassword('');
      if (isSmtp) setSmtpTestResult('');
      setNotice(`${protocol} settings saved successfully.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : `${protocol} settings could not be saved.`);
    } finally {
      setBusy('');
    }
  }

  async function testSmtpConnection() {
    setBusy('test');
    setError('');
    setNotice('');
    setSmtpTestResult('');
    try {
      const result = await testSmtpSettings(token);
      setSmtpTestResult(result.message);
    } catch (reason) {
      setSmtpTestResult(reason instanceof Error ? reason.message : 'SMTP connection test failed.');
    } finally {
      setBusy('');
    }
  }

  return <section className="settings-grid">
    {error && <p className="error">{error}</p>}
    {notice && <p className="success-message">{notice}</p>}
    {loading ? <article className="panel"><p className="hint">Loading mail settings…</p></article> : <>
      <article className="panel settings-panel">
        <div className="panel-title"><div><h2>Incoming mail (IMAP)</h2><p>Configure the mailbox server for incoming email.</p></div></div>
        {settingsErrors.imap && <p className="error">Could not load saved IMAP settings: {settingsErrors.imap}. Restart the backend if it was not restarted after the IMAP settings update.</p>}
        <form className="settings-form" onSubmit={event => void saveSettings(event, 'imap')}>
          <label>IMAP host<input required maxLength={253} value={imap.host} onChange={event => setImap(current => ({ ...current, host: event.target.value }))} placeholder="imap.example.com" /></label>
          <label>IMAP port<input required type="number" min="1" max="65535" value={imap.port} onChange={event => setImap(current => ({ ...current, port: event.target.value }))} /></label>
          <label>IMAP username<input required maxLength={320} autoComplete="username" value={imap.user} onChange={event => setImap(current => ({ ...current, user: event.target.value }))} /></label>
          <PasswordField label="IMAP password" required={!imap.passwordConfigured} passwordConfigured={imap.passwordConfigured} onReveal={async () => (await getImapPassword(token)).password} value={imapPassword} onChange={event => setImapPassword(event.target.value)} placeholder={imap.passwordConfigured ? '•••••••• (saved; leave blank to keep)' : 'Enter IMAP password or app password'} />
          <label className="secure-option"><input type="checkbox" checked={imap.secure} onChange={event => setImap(current => ({ ...current, secure: event.target.checked }))} />Use secure TLS connection (usually port 993)</label>
          <button className="primary" type="submit" disabled={busy !== ''}>{busy === 'imap' ? 'Saving…' : 'Save incoming settings'}</button>
        </form>
        {imap.environmentConfigured && !imap.passwordConfigured && <p className="hint">Environment-based IMAP settings are available. Enter the password to save them in the app.</p>}
        <p className="notice">IMAP credentials are encrypted before storage and are never shown after saving. Port 993 normally uses secure TLS. Inbox syncing is not enabled yet.</p>
      </article>
      <article className="panel settings-panel">
        <div className="panel-title"><div><h2>Outgoing mail (SMTP)</h2><p>Mail server used to send campaigns.</p></div></div>
        {settingsErrors.smtp && <p className="error">Could not load saved SMTP settings: {settingsErrors.smtp}</p>}
        <form className="settings-form" onSubmit={event => void saveSettings(event, 'smtp')}>
          <label>SMTP host<input required maxLength={253} value={smtp.host} onChange={event => setSmtp(current => ({ ...current, host: event.target.value }))} placeholder="smtp.example.com" /></label>
          <label>SMTP port<input required type="number" min="1" max="65535" value={smtp.port} onChange={event => setSmtp(current => ({ ...current, port: event.target.value }))} /></label>
          <label>SMTP username<input required maxLength={320} autoComplete="username" value={smtp.user} onChange={event => setSmtp(current => ({ ...current, user: event.target.value }))} /></label>
          <PasswordField label="SMTP password" required={!smtp.passwordConfigured} passwordConfigured={smtp.passwordConfigured} onReveal={async () => (await getSmtpPassword(token)).password} value={smtpPassword} onChange={event => setSmtpPassword(event.target.value)} placeholder={smtp.passwordConfigured ? '•••••••• (saved; leave blank to keep)' : 'Enter SMTP password or app password'} />
          <label className="secure-option"><input type="checkbox" checked={smtp.secure} onChange={event => setSmtp(current => ({ ...current, secure: event.target.checked }))} />Use secure TLS connection (usually port 465)</label>
          <label className="signature-field">Email signature<textarea rows={6} maxLength={5000} value={smtp.signature || ''} onChange={event => setSmtp(current => ({ ...current, signature: event.target.value }))} placeholder={'Best regards,\nYour name\nCompany | Phone | Website'} /><span className="field-hint">Automatically appended to every campaign email after its message. Plain-text signature, up to 5,000 characters.</span></label>
          <div className="settings-actions">
            <button className="primary" type="submit" disabled={busy !== ''}>{busy === 'smtp' ? 'Saving…' : 'Save outgoing settings'}</button>
            <button className="secondary-button" type="button" disabled={busy !== '' || (!smtp.passwordConfigured && !smtp.environmentConfigured)} onClick={() => void testSmtpConnection()}>{busy === 'test' ? 'Testing…' : 'Test saved connection'}</button>
          </div>
        </form>
        <div className="saved-signature-preview" aria-live="polite">
          <h3>Saved signature preview</h3>
          {savedSignature
            ? <div className="saved-signature-content">{savedSignature}</div>
            : <p className="field-hint">No signature saved yet. Add one above and save outgoing settings.</p>}
        </div>
        {smtpTestResult && <p className={smtpTestResult.includes('succeeded') ? 'success-message' : 'error'}>{smtpTestResult}</p>}
        {smtp.environmentConfigured && !smtp.passwordConfigured && <p className="hint">Environment-based SMTP settings are available. Enter the password to save them in the app.</p>}
        <p className="notice">SMTP credentials are encrypted before storage and are never shown after saving. Port 587 normally uses secure TLS off; port 465 uses it on. The saved signature is appended to outgoing campaigns.</p>
      </article>
    </>}
  </section>;
}

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, ArrowUpRight, BriefcaseBusiness, ContactRound, Eye, EyeOff, Mail, RefreshCw, Send, Settings, Shield, UserRound, X } from 'lucide-react';
import CampaignManager from '../components/CampaignManager';
import ContactManager from '../components/ContactManager';
import InboxManager from '../components/InboxManager';
import SettingsManager from '../components/SettingsManager';
import UserManager from '../components/UserManager';
import { getContacts, getProfile, getStats, signIn, updateProfile } from '../services/api';

export default function Dashboard() {
  const [token, setToken] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [stats, setStats] = useState(null);
  const [user, setUser] = useState(null);
  const [recentContacts, setRecentContacts] = useState([]);
  const [view, setView] = useState('dashboard');
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileName, setProfileName] = useState('');
  const [profileAvatar, setProfileAvatar] = useState('');
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileMessage, setProfileMessage] = useState('');
  const [inboxNotification, setInboxNotification] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const accountMenuRef = useRef(null);

  const load = useCallback(async (accessToken) => {
    setBusy(true);
    setError('');
    try {
      const [statsData, contactsData, profile] = await Promise.all([
        getStats(accessToken),
        getContacts(accessToken, '', 1),
        getProfile(accessToken),
      ]);
      setStats(statsData);
      setRecentContacts(contactsData.items.slice(0, 5));
      setUser(profile);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Workspace data could not be loaded.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const saved = window.sessionStorage.getItem('accessToken');
    if (saved) {
      setToken(saved);
      void load(saved);
    }
    const expireSession = () => {
      setToken('');
      setStats(null);
      setUser(null);
      setError('Your session expired. Please sign in again.');
      setInboxNotification('');
    };
    window.addEventListener('trimurya:unauthorized', expireSession);
    return () => window.removeEventListener('trimurya:unauthorized', expireSession);
  }, [load]);

  useEffect(() => {
    if (!accountMenuOpen) return undefined;
    function closeMenu(event) {
      if (event.type === 'keydown' && event.key === 'Escape') {
        setAccountMenuOpen(false);
      } else if (event.type === 'pointerdown' && !accountMenuRef.current?.contains(event.target)) {
        setAccountMenuOpen(false);
      }
    }
    document.addEventListener('pointerdown', closeMenu);
    document.addEventListener('keydown', closeMenu);
    return () => {
      document.removeEventListener('pointerdown', closeMenu);
      document.removeEventListener('keydown', closeMenu);
    };
  }, [accountMenuOpen]);

  async function login(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const data = await signIn(email, password);
      window.sessionStorage.setItem('accessToken', data.accessToken);
      setToken(data.accessToken);
      setUser(data.user);
      setPassword('');
      await load(data.accessToken);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to sign in.');
      setBusy(false);
    }
  }

  function signOut() {
    window.sessionStorage.removeItem('accessToken');
    setToken('');
    setStats(null);
    setUser(null);
    setRecentContacts([]);
    setView('dashboard');
    setAccountMenuOpen(false);
    setProfileOpen(false);
    setInboxNotification('');
  }

  function openProfile() {
    setProfileName(user?.name || '');
    setProfileAvatar(user?.avatarDataUrl || '');
    setProfileMessage('');
    setProfileOpen(true);
    setAccountMenuOpen(false);
  }

  function chooseProfileImage(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 750 * 1024) {
      setProfileMessage('Choose a PNG, JPEG, or WebP image smaller than 750 KB.');
      event.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setProfileAvatar(reader.result);
        setProfileMessage('');
      }
    };
    reader.onerror = () => setProfileMessage('The selected image could not be read.');
    reader.readAsDataURL(file);
  }

  async function saveProfile(event) {
    event.preventDefault();
    setProfileBusy(true);
    setProfileMessage('');
    try {
      const updated = await updateProfile(token, {
        name: profileName,
        avatarDataUrl: profileAvatar || null,
      });
      setUser(updated);
      setProfileMessage('Profile saved.');
    } catch (reason) {
      setProfileMessage(reason instanceof Error ? reason.message : 'Profile could not be saved.');
    } finally {
      setProfileBusy(false);
    }
  }

  if (!token) return <main className="login-shell"><form className="login-card" onSubmit={login}>
    <div className="login-logo"><img src="/trimurya-logo.png" alt="Trimurya Corporation" /></div><p className="eyebrow">EMAIL AUTOMATION PLATFORM</p><h1>Welcome back</h1>
    <p className="muted">Sign in to your email automation workspace.</p>
    <label>Email address<input type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} /></label>
    <label>Password<span className="password-input-wrap">
      <input type={passwordVisible ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} />
      <button className="password-visibility" type="button" aria-label={passwordVisible ? 'Hide password' : 'Show password'} title={passwordVisible ? 'Hide password' : 'Show password'} onClick={() => setPasswordVisible(current => !current)}>
        {passwordVisible ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </span></label>
    {error && <p className="error">{error}</p>}
    <button className="primary full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    <p className="hint">The initial super administrator is configured through the server bootstrap settings. Use this same sign-in form.</p>
  </form></main>;

  const cards = [
    { label: 'Total contacts', value: stats?.contacts, icon: ContactRound, view: 'contacts' },
    { label: 'Active contacts', value: stats?.activeContacts, icon: BriefcaseBusiness, view: 'contacts' },
    { label: 'Campaigns', value: stats?.campaigns, icon: Send, view: 'campaigns' },
    { label: 'Emails sent', value: stats?.sent, icon: Mail, view: 'campaigns' },
    { label: 'Delivered', value: stats?.delivered, icon: ArrowUpRight, view: 'campaigns' },
    { label: 'Bounces / failed', value: (stats?.bounced ?? 0) + (stats?.failed ?? 0), icon: Activity, view: 'campaigns' },
  ];

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><picture className="brand-picture"><source media="(max-width: 620px)" srcSet="/icon.svg" /><img className="brand-logo" src="/trimurya-logo.png" alt="Trimurya Corporation" /></picture></div>
      <p className="nav-caption">WORKSPACE</p>
      <button className={`nav-item ${view === 'dashboard' ? 'active' : ''}`} onClick={() => setView('dashboard')}><Activity size={18} />Dashboard</button>
      <button className={`nav-item ${view === 'contacts' ? 'active' : ''}`} onClick={() => setView('contacts')}><ContactRound size={18} />Contacts</button>
      <button className={`nav-item ${view === 'campaigns' ? 'active' : ''}`} onClick={() => setView('campaigns')}><Send size={18} />Campaigns</button>
      {['ADMIN', 'SUPER_ADMIN'].includes(user?.role) && <button className={`nav-item ${view === 'settings' ? 'active' : ''}`} onClick={() => setView('settings')}><Settings size={18} />Settings</button>}
      {user?.role === 'SUPER_ADMIN' && <button className={`nav-item ${view === 'users' ? 'active' : ''}`} onClick={() => setView('users')}><Shield size={18} />User management</button>}
      <button className={`nav-item ${view === 'inbox' ? 'active' : ''}`} onClick={() => setView('inbox')} title="Open inbox"><Mail size={18} />Inbox</button>
      <div className="sidebar-bottom"><span className="status-dot" /> API-connected workspace</div>
    </aside>
    <main className="main-area">
      <header className="topbar"><div><p className="eyebrow">OVERVIEW</p><h1>{view === 'contacts' ? 'Contacts' : view === 'campaigns' ? 'Campaigns' : view === 'settings' ? 'Settings' : view === 'users' ? 'User management' : view === 'inbox' ? 'Inbox' : 'Dashboard'}</h1></div>
        <div className="top-actions"><span className="role-tag">{user?.role || 'WORKSPACE'}</span><button className="icon-button" title="Refresh workspace" onClick={() => void load(token)}><RefreshCw size={17} /></button>
          <div className="account-menu" ref={accountMenuRef}>
            <button className="account-trigger" aria-label="Open account menu" aria-expanded={accountMenuOpen} onClick={() => setAccountMenuOpen(open => !open)}>{user?.avatarDataUrl ? <img src={user.avatarDataUrl} alt="" /> : <UserRound size={18} />}</button>
            {accountMenuOpen && <div className="account-dropdown">
              <div className="account-summary"><b>{user?.name || 'Account'}</b><span>{user?.email || ''}</span></div>
              <button onClick={openProfile}>Profile</button>
              <button onClick={signOut}>Log out</button>
            </div>}
          </div>
        </div>
      </header>
      {error && <div className="error-banner">{error}<button onClick={() => void load(token)}>Retry</button></div>}
      {inboxNotification && <div className="inbox-global-notification" role="status" aria-live="polite">
        {inboxNotification}<button onClick={() => { setInboxNotification(''); setView('inbox'); }}>Open inbox</button><button aria-label="Dismiss notification" onClick={() => setInboxNotification('')}>×</button>
      </div>}
      <InboxManager token={token} showContent={view === 'inbox'} onNotification={setInboxNotification} />
      {view === 'contacts' && <ContactManager token={token} onChanged={() => void load(token)} />}
      {view === 'campaigns' && <CampaignManager token={token} />}
      {view === 'settings' && ['ADMIN', 'SUPER_ADMIN'].includes(user?.role) && <SettingsManager token={token} />}
      {view === 'users' && user?.role === 'SUPER_ADMIN' && <UserManager token={token} currentUserId={user.id} />}
      {view === 'dashboard' && <>
        <section className="stats-grid">{cards.map(({ label, value, icon: Icon, view: destination }) =>
          <button className="stat-card" key={label} onClick={() => setView(destination)} aria-label={`View ${label.toLowerCase()}`}>
            <span className="stat-heading"><span>{label}</span><Icon size={18} /></span>
            <strong>{busy && value === undefined ? '—' : (value ?? 0).toLocaleString()}</strong>
          </button>,
        )}</section>
        <section className="content-grid">
          <article className="panel"><div className="panel-title"><div><h2>Recent contacts</h2><p>Contacts available to your account</p></div><button className="secondary-button" onClick={() => setView('contacts')}>Manage contacts</button></div>
            <div className="table-wrap"><table><thead><tr><th>CONTACT</th><th>COMPANY</th><th>CONSENT</th></tr></thead><tbody>
              {recentContacts.map(contact => <tr key={contact.id} className="clickable-row" tabIndex={0} role="link" aria-label={`View contact ${contact.name || contact.email}`} onClick={() => setView('contacts')} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setView('contacts'); } }}><td><b>{contact.name || '—'}</b><span>{contact.email}</span></td><td>{contact.company || '—'}</td><td>{contact.consentGiven ? 'Recorded' : 'Not recorded'}</td></tr>)}
              {recentContacts.length === 0 && <tr><td className="empty" colSpan={3}>{busy ? 'Loading contacts…' : 'No contacts yet. Manage contacts to add consented records.'}</td></tr>}
            </tbody></table></div>
          </article>
          <article className="panel side-panel"><div className="panel-title"><div><h2>Engagement</h2><p>Recorded email events</p></div></div>
            <button className="metric-row clickable-metric" onClick={() => setView('campaigns')}><span>Opens <small>Privacy-affected estimate</small></span><b>{stats?.opens ?? 0}</b></button>
            <button className="metric-row clickable-metric" onClick={() => setView('campaigns')}><span>Clicks <small>Tracked redirect events</small></span><b>{stats?.clicks ?? 0}</b></button>
            <button className="metric-row clickable-metric" onClick={() => setView('inbox')}><span>Replies <small>Inbound message events</small></span><b>{stats?.replies ?? 0}</b></button>
            <div className="notice">Email counts reflect messages accepted by the SMTP server. Final delivery and bounce tracking require provider webhooks.</div>
          </article>
        </section>
      </>}
      <footer>Trimurya Corporation Private Limited <span>Secure business communications</span></footer>
    </main>
    {profileOpen && <div className="profile-overlay" onMouseDown={event => { if (event.target === event.currentTarget) setProfileOpen(false); }}>
      <section className="profile-dialog" role="dialog" aria-modal="true" aria-labelledby="profile-title">
        <button className="profile-close" aria-label="Close profile" onClick={() => setProfileOpen(false)}><X size={18} /></button>
        <h2 id="profile-title">Edit profile</h2>
        <form className="profile-form" onSubmit={saveProfile}>
          <div className="profile-avatar">{profileAvatar ? <img src={profileAvatar} alt="Profile preview" /> : <UserRound size={24} />}</div>
          <label className="profile-upload">Upload profile photo<input type="file" accept="image/png,image/jpeg,image/webp" onChange={chooseProfileImage} /></label>
          {profileAvatar && <button className="remove-photo" type="button" onClick={() => setProfileAvatar('')}>Remove photo</button>}
          <label>Name<input value={profileName} maxLength={200} required onChange={event => setProfileName(event.target.value)} /></label>
          <label>Email<input value={user?.email || ''} readOnly /></label>
          <label>Role<input value={user?.role || ''} readOnly /></label>
          {profileMessage && <p className={profileMessage === 'Profile saved.' ? 'success-message' : 'error'} role="status">{profileMessage}</p>}
          <div className="profile-actions"><button className="secondary-button" type="button" onClick={() => setProfileOpen(false)}>Close</button><button className="primary" disabled={profileBusy}>{profileBusy ? 'Saving…' : 'Save changes'}</button></div>
        </form>
      </section>
    </div>}
  </div>;
}

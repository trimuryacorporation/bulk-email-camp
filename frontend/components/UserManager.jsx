'use client';

import { useCallback, useEffect, useState } from 'react';
import { createUser, deleteUser, getUsers, updateUser } from '../services/api';

const roles = ['STAFF', 'ADMIN', 'SUPER_ADMIN'];

export default function UserManager({ token, currentUserId }) {
  const [users, setUsers] = useState([]);
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'STAFF' });
  const [passwords, setPasswords] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const loadUsers = useCallback(async () => {
    setError('');
    try {
      const result = await getUsers(token);
      setUsers(result.items);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Users could not be loaded.');
    }
  }, [token]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  async function addUser(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await createUser(token, form);
      setForm({ name: '', email: '', password: '', role: 'STAFF' });
      setMessage('User created.');
      await loadUsers();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'User could not be created.');
    } finally {
      setBusy(false);
    }
  }

  async function saveUser(user) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const password = passwords[user.id]?.trim();
      await updateUser(token, user.id, {
        role: user.role,
        disabled: user.disabled,
        ...(password ? { password } : {}),
      });
      setPasswords(current => ({ ...current, [user.id]: '' }));
      setMessage(`Changes saved for ${user.email}.`);
      await loadUsers();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'User changes could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  async function removeUser(user) {
    if (!window.confirm(`Delete ${user.name} (${user.email})? They will lose access immediately.`)) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await deleteUser(token, user.id);
      setMessage(`Deleted ${user.email}.`);
      await loadUsers();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'User could not be deleted.');
    } finally {
      setBusy(false);
    }
  }

  function changeUser(id, changes) {
    setUsers(current => current.map(user => user.id === id ? { ...user, ...changes } : user));
  }

  return <section className="user-management">
    <article className="panel">
      <div className="panel-title"><div><h2>Create a user</h2><p>New accounts must use a password with at least 12 characters.</p></div></div>
      <form className="user-create-form" onSubmit={addUser}>
        <label>Name<input required maxLength={200} value={form.name} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} /></label>
        <label>Email<input type="email" required value={form.email} onChange={event => setForm(current => ({ ...current, email: event.target.value }))} /></label>
        <label>Temporary password<input type="password" minLength={12} maxLength={128} required value={form.password} onChange={event => setForm(current => ({ ...current, password: event.target.value }))} /></label>
        <label>Role<select value={form.role} onChange={event => setForm(current => ({ ...current, role: event.target.value }))}>{roles.map(role => <option key={role} value={role}>{role.replace('_', ' ')}</option>)}</select></label>
        <button className="primary" disabled={busy}>{busy ? 'Please wait…' : 'Create user'}</button>
      </form>
      {message && <p className="success-message" role="status">{message}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </article>
    <article className="panel user-list-panel">
      <div className="panel-title"><div><h2>Manage users</h2><p>Role, access status, and password reset controls.</p></div><button className="secondary-button" onClick={() => void loadUsers()}>Refresh</button></div>
      <div className="table-wrap"><table className="users-table"><thead><tr><th>USER</th><th>ROLE</th><th>ACCESS</th><th>RESET PASSWORD</th><th>ACTIONS</th></tr></thead>
        <tbody>{users.map(user => <tr key={user.id}>
          <td><b>{user.name}</b><span>{user.email}{user.id === currentUserId ? ' · You' : ''}</span></td>
          <td><select aria-label={`Role for ${user.email}`} value={user.role} onChange={event => changeUser(user.id, { role: event.target.value })}>{roles.map(role => <option key={role} value={role}>{role.replace('_', ' ')}</option>)}</select></td>
          <td><label className="user-access-toggle"><input type="checkbox" checked={!user.disabled} onChange={event => changeUser(user.id, { disabled: !event.target.checked })} />{user.disabled ? 'Disabled' : 'Active'}</label></td>
          <td><input aria-label={`New password for ${user.email}`} type="password" minLength={12} maxLength={128} placeholder="Leave blank to keep" value={passwords[user.id] || ''} onChange={event => setPasswords(current => ({ ...current, [user.id]: event.target.value }))} /></td>
          <td><div className="user-actions"><button className="secondary-button" disabled={busy} onClick={() => void saveUser(user)}>Save</button><button className="danger-button" disabled={busy || user.id === currentUserId} onClick={() => void removeUser(user)}>Delete</button></div></td>
        </tr>)}
          {users.length === 0 && <tr><td className="empty" colSpan={5}>No users found.</td></tr>}
        </tbody>
      </table></div>
    </article>
  </section>;
}

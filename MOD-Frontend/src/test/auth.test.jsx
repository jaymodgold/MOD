import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '@/i18n';
import { mockApi, renderApp } from './render';

const user = (extra = {}) => ({ id: 1, username: 'amara', firstName: 'Amara', mustChangePassword: false, modules: ['bullion'], access: { bullion: { roles: ['ACCOUNTS'], permissions: ['dashboard.view'], scope: { type: 'all' } } }, roles: [{ code: 'ACCOUNTS' }], ...extra });
const signedOut = { 'GET /auth/me': () => [401, { error: { code: 'UNAUTHORIZED', message: 'Please sign in.' } }] };

describe('sign-in', () => {
  it('sends signed-out users to the sign-in screen', async () => {
    mockApi(signedOut);
    renderApp('/anything');
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByText('Forgot your password? Ask your administrator.')).toBeInTheDocument();
  });

  it('requires username and password', async () => {
    const fetchMock = mockApi(signedOut);
    renderApp();
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(await screen.findAllByText('Required')).toHaveLength(2);
    expect(fetchMock.mock.calls.some(([u]) => u.endsWith('/auth/login'))).toBe(false);
  });

  it('shows the password on request', async () => {
    mockApi(signedOut);
    renderApp();
    const pw = await screen.findByLabelText('Password');
    expect(pw).toHaveAttribute('type', 'password');
    await userEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(pw).toHaveAttribute('type', 'text');
  });

  it('shows an error for wrong credentials', async () => {
    mockApi({ ...signedOut, 'POST /auth/login': () => [401, { error: { code: 'UNAUTHORIZED', message: 'x' } }] });
    renderApp();
    await userEvent.type(await screen.findByLabelText('Username'), 'amara');
    await userEvent.type(screen.getByLabelText('Password'), 'bad');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Wrong username or password.')).toBeInTheDocument();
  });

  it('signs in and opens the app', async () => {
    let sent;
    mockApi({ ...signedOut, 'POST /auth/login': (b) => ((sent = b), [200, { user: user() }]) });
    renderApp();
    await userEvent.type(await screen.findByLabelText('Username'), 'amara');
    await userEvent.type(screen.getByLabelText('Password'), 'secret123');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(sent).toEqual({ username: 'amara', password: 'secret123' });
  });

  it('switches to French', async () => {
    mockApi(signedOut);
    renderApp();
    await userEvent.click(await screen.findByRole('button', { name: 'Français' }));
    expect(await screen.findByRole('button', { name: 'Se connecter' })).toBeInTheDocument();
    expect(localStorage.getItem('mod-lang')).toBe('fr');
    await i18n.changeLanguage('en');
  });
});

describe('forced password change', () => {
  const must = { 'GET /auth/me': () => [200, { user: user({ mustChangePassword: true }) }] };

  it('blocks the app until the password is changed', async () => {
    let sent;
    mockApi({ ...must, 'POST /auth/change-password': (b) => ((sent = b), [200, { ok: true }]) });
    renderApp('/');
    expect(await screen.findByText('Set a new password')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Temporary password'), 'old12345');
    await userEvent.type(screen.getByLabelText('New password'), 'new12345');
    await userEvent.type(screen.getByLabelText('Repeat new password'), 'new12345');
    await userEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    expect(sent).toEqual({ currentPassword: 'old12345', newPassword: 'new12345' });
  });

  it('checks the password rules before sending', async () => {
    const fetchMock = mockApi(must);
    renderApp('/');
    await userEvent.type(await screen.findByLabelText('Temporary password'), 'old12345');
    await userEvent.type(screen.getByLabelText('New password'), 'abcdefgh');
    await userEvent.type(screen.getByLabelText('Repeat new password'), 'abcdefgx');
    await userEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByText('Use at least one letter and one number.')).toBeInTheDocument();
    expect(screen.getByText('The passwords do not match.')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => u.endsWith('/change-password'))).toBe(false);
  });

  it('shows a wrong current password', async () => {
    mockApi({ ...must, 'POST /auth/change-password': () => [400, { error: { code: 'WRONG_PASSWORD', message: 'x' } }] });
    renderApp('/');
    await userEvent.type(await screen.findByLabelText('Temporary password'), 'old12345');
    await userEvent.type(screen.getByLabelText('New password'), 'new12345');
    await userEvent.type(screen.getByLabelText('Repeat new password'), 'new12345');
    await userEvent.click(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByText('The temporary password is wrong.')).toBeInTheDocument();
  });
});

describe('password checklist', () => {
  it('ticks each rule as the new password meets it', async () => {
    mockApi({ 'GET /auth/me': () => [200, { user: user({ mustChangePassword: true }) }] });
    renderApp('/');
    const list = await screen.findByRole('list', { name: 'Password requirements' });
    const item = (text) => screen.getByText(text).closest('li');
    expect(item('At least 8 characters')).not.toHaveClass('text-success');
    await userEvent.type(screen.getByLabelText('Temporary password'), 'old12345');
    await userEvent.type(screen.getByLabelText('New password'), 'abcdefgh');
    expect(item('At least 8 characters')).toHaveClass('text-success');
    expect(item('A letter and a number')).not.toHaveClass('text-success');
    expect(item('Different from the temporary one')).toHaveClass('text-success');
    await userEvent.type(screen.getByLabelText('New password'), '1');
    expect(item('A letter and a number')).toHaveClass('text-success');
    expect(list).toBeInTheDocument();
  });
});

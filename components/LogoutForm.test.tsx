import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LogoutForm from './LogoutForm';
import { clearLaunchBusinessIdentity } from '@/lib/launch/business-identity';

vi.mock('@/app/actions/auth', () => ({ logout: vi.fn() }));
vi.mock('@/lib/launch/business-identity', () => ({ clearLaunchBusinessIdentity: vi.fn() }));

describe('deliberate phone sign out', () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); });
  it('cancelling sign out prevents form submission and retains identity', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<LogoutForm confirmSignOut><button type="submit">Sign out</button></LogoutForm>);
    const form = screen.getByRole('button', { name: 'Sign out' }).closest('form')!;
    expect(fireEvent.submit(form)).toBe(false);
    expect(confirm).toHaveBeenCalledWith('Sign out of TillFlow?');
    expect(clearLaunchBusinessIdentity).not.toHaveBeenCalled();
  });
  it('confirmation is only requested for the opt-in drawer', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<LogoutForm><button type="submit">Sign out</button></LogoutForm>);
    fireEvent.submit(screen.getByRole('button', { name: 'Sign out' }).closest('form')!);
    expect(confirm).not.toHaveBeenCalled();
    expect(clearLaunchBusinessIdentity).toHaveBeenCalledOnce();
  });
});

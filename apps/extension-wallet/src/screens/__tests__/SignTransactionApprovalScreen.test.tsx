/* eslint-disable no-script-url */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { SignTransactionApprovalScreen } from '../SignTransactionApprovalScreen';
import { MemoryRouter } from 'react-router-dom';

describe('SignTransactionApprovalScreen', () => {
  let sendMessageMock: any;

  beforeEach(() => {
    vi.resetAllMocks();
    sendMessageMock = vi.fn((msg, cb) => cb?.());
    (globalThis as any).chrome = {
      runtime: {
        sendMessage: sendMessageMock,
      },
    };
  });

  it('renders sanitized title, subtitle, and description preventing HTML/script injection', () => {
    render(
      <MemoryRouter>
        <SignTransactionApprovalScreen
          requestId="req-123"
          title="<script>alert(1)</script>Sign"
          subtitle="<img src=x onerror=alert(1)>Review"
          description="Click <a href='javascript:void(0)'>here</a>"
        />
      </MemoryRouter>
    );

    // Assert that malicious markup is stripped from the rendered text
    expect(screen.queryByText(/<script>/)).not.toBeInTheDocument();
    expect(screen.getByText('Sign')).toBeInTheDocument();
    expect(screen.getByText('Review')).toBeInTheDocument();
    expect(screen.getByText('Click here')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('&lt;');
    expect(document.body.textContent).not.toContain('&#x2F;');
  });

  it('renders slash and ampersand as literal characters in approval display fields', () => {
    render(
      <MemoryRouter>
        <SignTransactionApprovalScreen
          requestId="req-literal"
          title="a/b & c"
          subtitle="Send 1/2 & confirm"
          description="Approve to swap XLM/USDC & earn"
          origin="https://dapp.example"
          dAppName="DEX / Swap & Earn"
        />
      </MemoryRouter>
    );

    expect(screen.getByText('a/b & c')).toBeInTheDocument();
    expect(screen.getByText('Send 1/2 & confirm')).toBeInTheDocument();
    expect(screen.getByText('Approve to swap XLM/USDC & earn')).toBeInTheDocument();
    expect(screen.getByText('DEX / Swap & Earn (https://dapp.example)')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('&amp;');
    expect(document.body.textContent).not.toContain('&#x2F;');
  });

  it('renders sanitized origin and contract metadata safely', () => {
    render(
      <MemoryRouter>
        <SignTransactionApprovalScreen
          requestId="req-456"
          origin="javascript:alert(1)"
          dAppName="<script>Evil</script>Swap"
          contractId="<script>bad</script>"
          methodName="<img src=x>execute"
          requestedScopes={['read_user', '<script>steal</script>']}
        />
      </MemoryRouter>
    );

    expect(screen.getByText(/Untrusted origin/)).toBeInTheDocument();
    expect(screen.getByText(/Invalid Contract Address/)).toBeInTheDocument();
    expect(screen.getByText(/&lt;script&gt;steal&lt;&#x2F;script&gt;/)).toBeInTheDocument();
  });

  it('sends APPROVE_SIGN_REQUEST to background on approve click', () => {
    render(
      <MemoryRouter>
        <SignTransactionApprovalScreen requestId="req-789" />
      </MemoryRouter>
    );

    const approveBtn = screen.getByRole('button', { name: /^Approve$/i });
    fireEvent.click(approveBtn);

    expect(sendMessageMock).toHaveBeenCalledWith(
      { type: 'APPROVE_SIGN_REQUEST', requestId: 'req-789' },
      expect.any(Function)
    );
  });

  it('sends REJECT_SIGN_REQUEST to background on reject click', () => {
    render(
      <MemoryRouter>
        <SignTransactionApprovalScreen requestId="req-789" />
      </MemoryRouter>
    );

    const rejectBtn = screen.getByRole('button', { name: /^Reject$/i });
    fireEvent.click(rejectBtn);

    expect(sendMessageMock).toHaveBeenCalledWith(
      { type: 'REJECT_SIGN_REQUEST', requestId: 'req-789' },
      expect.any(Function)
    );
  });

  it('sends APPROVE_AUTH_ENTRY_REQUEST when requestType is sign-auth-entry', () => {
    render(
      <MemoryRouter>
        <SignTransactionApprovalScreen requestId="req-auth-1" requestType="sign-auth-entry" />
      </MemoryRouter>
    );

    const approveBtn = screen.getByRole('button', { name: /^Approve$/i });
    fireEvent.click(approveBtn);

    expect(sendMessageMock).toHaveBeenCalledWith(
      { type: 'APPROVE_AUTH_ENTRY_REQUEST', requestId: 'req-auth-1' },
      expect.any(Function)
    );
  });

  it('sends APPROVE_SESSION_KEY_REQUEST when requestType is request-session-key (#958)', () => {
    render(
      <MemoryRouter>
        <SignTransactionApprovalScreen
          requestId="req-session-1"
          requestType="request-session-key"
        />
      </MemoryRouter>
    );

    const approveBtn = screen.getByRole('button', { name: /^Approve$/i });
    fireEvent.click(approveBtn);

    expect(sendMessageMock).toHaveBeenCalledWith(
      { type: 'APPROVE_SESSION_KEY_REQUEST', requestId: 'req-session-1' },
      expect.any(Function)
    );
  });

  it('sends REJECT_SESSION_KEY_REQUEST when requestType is request-session-key (#958)', () => {
    render(
      <MemoryRouter>
        <SignTransactionApprovalScreen
          requestId="req-session-2"
          requestType="request-session-key"
        />
      </MemoryRouter>
    );

    const rejectBtn = screen.getByRole('button', { name: /^Reject$/i });
    fireEvent.click(rejectBtn);

    expect(sendMessageMock).toHaveBeenCalledWith(
      { type: 'REJECT_SESSION_KEY_REQUEST', requestId: 'req-session-2' },
      expect.any(Function)
    );
  });
});

import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TransactionRiskBanner } from '../TransactionRiskBanner';

describe('TransactionRiskBanner', () => {
  it('renders benign state', () => {
    render(
      <TransactionRiskBanner
        scanState={{
          status: 'done',
          result: {
            verdict: 'benign',
            summary: 'No security threats detected.',
            reasons: [],
            provider: 'blockaid',
          },
        }}
        riskAcknowledged={false}
        onAcknowledgeChange={vi.fn()}
      />
    );

    expect(screen.getByTestId('tx-scan-benign')).toBeInTheDocument();
    expect(screen.queryByTestId('tx-scan-override-checkbox')).not.toBeInTheDocument();
  });

  it('renders malicious alert with override checkbox and triggers callback', () => {
    const onAck = vi.fn();
    render(
      <TransactionRiskBanner
        scanState={{
          status: 'done',
          result: {
            verdict: 'malicious',
            summary: 'Known drainer',
            reasons: ['Transfers all XLM to flagged address'],
            provider: 'blockaid',
          },
        }}
        riskAcknowledged={false}
        onAcknowledgeChange={onAck}
      />
    );

    expect(screen.getByTestId('tx-scan-malicious')).toBeInTheDocument();
    expect(screen.getByText('Transfers all XLM to flagged address')).toBeInTheDocument();

    const checkbox = screen.getByTestId('tx-scan-override-checkbox');
    fireEvent.click(checkbox);
    expect(onAck).toHaveBeenCalledWith(true);
  });

  it('renders offline fallback notice without blocking', () => {
    render(
      <TransactionRiskBanner
        scanState={{
          status: 'done',
          result: {
            verdict: 'unavailable',
            summary: 'Security scan unavailable (offline fallback)',
            reasons: ['Unable to reach security scanner'],
            provider: 'blockaid',
            isOfflineFallback: true,
          },
        }}
        riskAcknowledged={false}
        onAcknowledgeChange={vi.fn()}
      />
    );

    expect(screen.getByTestId('tx-scan-unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('tx-scan-override-checkbox')).not.toBeInTheDocument();
  });
});

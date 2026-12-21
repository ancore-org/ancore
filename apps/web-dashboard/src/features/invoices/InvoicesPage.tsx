import { useEffect, useState } from 'react';
import type { CreateInvoiceInput, Invoice } from '@ancore/types';
import { Button } from '@ancore/ui-kit';
import { useWalletConnection } from '../../hooks/useWalletConnection';
import {
  cancelInvoice,
  createInvoice,
  fetchInvoicesByCreator,
  fetchInvoicesByRecipient,
  openInvoice,
} from '../../services/invoice-service';
import { CreateInvoice } from './CreateInvoice';
import { InvoiceDetail } from './InvoiceDetail';
import { InvoiceList } from './InvoiceList';

async function loadInvoices(address: string): Promise<Invoice[]> {
  const [created, received] = await Promise.all([
    fetchInvoicesByCreator(address),
    fetchInvoicesByRecipient(address),
  ]);
  return [...new Map([...created, ...received].map((invoice) => [invoice.id, invoice])).values()];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The invoice request failed.';
}

export function InvoicesPage() {
  const { ownerPublicKey, connect, connecting, error: walletError } = useWalletConnection();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busyInvoiceId, setBusyInvoiceId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!ownerPublicKey) {
      setInvoices([]);
      setSelectedInvoice(null);
      return;
    }

    let active = true;
    setLoading(true);
    setError(null);
    void loadInvoices(ownerPublicKey)
      .then((loadedInvoices) => {
        if (!active) return;
        setInvoices(loadedInvoices);
        setSelectedInvoice((current) =>
          current ? (loadedInvoices.find((invoice) => invoice.id === current.id) ?? null) : null
        );
      })
      .catch((requestError: unknown) => {
        if (active) setError(errorMessage(requestError));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [ownerPublicKey]);

  const handleCreate = async (input: CreateInvoiceInput) => {
    if (!ownerPublicKey) return;
    setError(null);
    try {
      const createdInvoice = await createInvoice({ ...input, accountAddress: ownerPublicKey });
      setInvoices((current) => [createdInvoice, ...current.filter(({ id }) => id !== createdInvoice.id)]);
      setShowCreateForm(false);
    } catch (requestError) {
      setError(errorMessage(requestError));
    }
  };

  const handleTransition = async (
    invoice: Invoice,
    transition: (invoiceId: string) => Promise<unknown>
  ) => {
    if (!ownerPublicKey) return;
    setBusyInvoiceId(invoice.id);
    setError(null);
    try {
      await transition(invoice.id);
      const updatedInvoices = await loadInvoices(ownerPublicKey);
      setInvoices(updatedInvoices);
      setSelectedInvoice(updatedInvoices.find(({ id }) => id === invoice.id) ?? null);
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setBusyInvoiceId(null);
    }
  };

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold">Invoices</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Create and manage invoices for your connected Stellar account.
          </p>
        </div>
        {ownerPublicKey && (
          <Button onClick={() => setShowCreateForm((open) => !open)} type="button">
            {showCreateForm ? 'Close form' : 'Create invoice'}
          </Button>
        )}
      </header>

      {!ownerPublicKey && (
        <div className="border-y border-border py-8">
          <h3 className="text-lg font-medium">Connect a wallet</h3>
          <p className="mt-2 text-sm text-muted-foreground">
            Connect your wallet to view or create invoices for your account.
          </p>
          {walletError && <p className="mt-3 text-sm text-destructive">{walletError}</p>}
          <Button className="mt-4" disabled={connecting} onClick={() => void connect()} type="button">
            {connecting ? 'Connecting...' : 'Connect wallet'}
          </Button>
        </div>
      )}

      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      {showCreateForm && ownerPublicKey && (
        <CreateInvoice
          accountAddress={ownerPublicKey}
          onCancel={() => setShowCreateForm(false)}
          onSubmit={handleCreate}
        />
      )}

      {ownerPublicKey && (
        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,0.9fr)]">
          <div>
            <h3 className="mb-3 text-lg font-medium">Your invoices</h3>
            {loading ? (
              <p className="py-8 text-sm text-muted-foreground">Loading invoices...</p>
            ) : (
              <InvoiceList invoices={invoices} onSelectInvoice={setSelectedInvoice} />
            )}
          </div>
          {selectedInvoice && (
            <div className={busyInvoiceId === selectedInvoice.id ? 'pointer-events-none opacity-60' : ''}>
              <InvoiceDetail
                invoice={selectedInvoice}
                onCancel={(invoice) => void handleTransition(invoice, cancelInvoice)}
                onOpen={(invoice) => void handleTransition(invoice, openInvoice)}
              />
            </div>
          )}
        </div>
      )}
    </section>
  );
}

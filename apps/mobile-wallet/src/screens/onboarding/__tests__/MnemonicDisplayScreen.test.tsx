import '@testing-library/jest-dom';

import { act, fireEvent, render, screen } from '@testing-library/react';

import { MnemonicDisplayScreen } from '../MnemonicDisplayScreen';

// Mock the secure-clipboard service
jest.mock('../../../services/secure-clipboard', () => ({
  copySecure: jest.fn().mockResolvedValue(undefined),
}));

const TEST_MNEMONIC =
  'abandon ability able about above absent absorb abstract absurd abuse access accident';

describe('MnemonicDisplayScreen', () => {
  it('renders all 12 words in a numbered grid', () => {
    render(<MnemonicDisplayScreen mnemonic={TEST_MNEMONIC} />);

    const listItems = screen.getAllByRole('listitem');
    expect(listItems).toHaveLength(12);

    const words = TEST_MNEMONIC.split(' ');
    listItems.forEach((item, index) => {
      expect(item).toHaveTextContent(`${index + 1}.`);
      expect(item).toHaveTextContent(words[index]);
    });
  });

  it('calls onContinue when "I wrote it down" is clicked', () => {
    const onContinue = jest.fn();

    render(<MnemonicDisplayScreen mnemonic={TEST_MNEMONIC} onContinue={onContinue} />);

    fireEvent.click(screen.getByRole('button', { name: /i wrote it down/i }));
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it('calls onBack when Back is clicked', () => {
    const onBack = jest.fn();

    render(<MnemonicDisplayScreen mnemonic={TEST_MNEMONIC} onBack={onBack} />);

    fireEvent.click(screen.getByRole('button', { name: /^back$/i }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('calls onCancel when Cancel is clicked', () => {
    const onCancel = jest.fn();

    render(<MnemonicDisplayScreen mnemonic={TEST_MNEMONIC} onCancel={onCancel} />);

    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('calls copySecure when Copy to clipboard is clicked', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { copySecure } = require('../../../services/secure-clipboard');

    render(<MnemonicDisplayScreen mnemonic={TEST_MNEMONIC} />);

    fireEvent.click(screen.getByRole('button', { name: /copy to clipboard/i }));

    expect(copySecure).toHaveBeenCalledWith(TEST_MNEMONIC);
    expect(await screen.findByText('✓ Copied!')).toBeInTheDocument();
  });

  it('shows the success message only after copySecure resolves', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { copySecure } = require('../../../services/secure-clipboard');
    let resolveCopy!: () => void;
    copySecure.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveCopy = resolve;
        })
    );

    render(<MnemonicDisplayScreen mnemonic={TEST_MNEMONIC} />);
    fireEvent.click(screen.getByRole('button', { name: /copy to clipboard/i }));

    expect(screen.queryByText('✓ Copied!')).not.toBeInTheDocument();

    await act(async () => {
      resolveCopy();
    });

    expect(await screen.findByText('✓ Copied!')).toBeInTheDocument();
  });

  it('shows an error and does not mark as copied when copying fails', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { copySecure } = require('../../../services/secure-clipboard');
    copySecure.mockRejectedValueOnce(new Error('clipboard unavailable'));

    render(<MnemonicDisplayScreen mnemonic={TEST_MNEMONIC} />);

    fireEvent.click(screen.getByRole('button', { name: /copy to clipboard/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Unable to copy recovery phrase. Please try again.'
    );
    expect(screen.queryByText('✓ Copied!')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /copy to clipboard/i })).toBeInTheDocument();
  });
});

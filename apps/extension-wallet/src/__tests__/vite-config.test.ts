import { describe, expect, it } from 'vitest';
import { assertNoExtensionAiAgentKey } from '../../vite.config';

describe('assertNoExtensionAiAgentKey', () => {
  it('allows extension builds when VITE_AI_AGENT_API_KEY is unset', () => {
    expect(() => assertNoExtensionAiAgentKey(undefined)).not.toThrow();
    expect(() => assertNoExtensionAiAgentKey('')).not.toThrow();
  });

  it('fails extension builds when VITE_AI_AGENT_API_KEY is set', () => {
    expect(() => assertNoExtensionAiAgentKey('shipped-secret')).toThrow(
      /VITE_AI_AGENT_API_KEY must not be set for extension builds/
    );
  });
});

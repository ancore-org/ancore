# Contributing to Ancore

Thank you for your interest in contributing to Ancore! This document provides guidelines and instructions for contributing.

## Table of Contents

- [Code of Conduct](#code-of-conduct)
- [Getting Started](#getting-started)
- [Development Workflow](#development-workflow)
- [Security Boundaries](#security-boundaries)
- [Contribution Guidelines](#contribution-guidelines)
- [Testing Requirements](#testing-requirements)
- [Code Review Process](#code-review-process)

## Code of Conduct

We are committed to providing a welcoming and inclusive environment. Please:

- Be respectful and constructive
- Focus on what is best for the community
- Show empathy towards other community members 
- Accept constructive criticism gracefully

## Getting Started

### Prerequisites

- Node.js >= 20.0.0
- pnpm >= 9.0.0
- Rust toolchain (1.74.0+)
- wasm32-unknown-unknown target (`rustup target add wasm32-unknown-unknown`)
- Soroban CLI (`cargo install --locked soroban-cli`)

#### Installing pnpm (Windows)

Node.js ships with Corepack, which manages pnpm for this repo (`packageManager: pnpm@9.0.0`).

```powershell
# Run PowerShell as Administrator if corepack enable reports EPERM
corepack enable
corepack prepare pnpm@9.0.0 --activate
pnpm --version
```

If `pnpm` is still not found in new terminals, install it globally:

```powershell
npm install -g pnpm
```

Use `corepack pnpm` as a fallback anywhere `pnpm` is unavailable (for example, before Corepack activation completes).

### Setup

1. Fork the repository
2. Clone your fork:
   ```bash
   git clone https://github.com/YOUR_USERNAME/ancore.git
   cd ancore
   ```
3. Add upstream remote:
   ```bash
   git remote add upstream https://github.com/ancore-org/ancore.git
   ```
4. Install dependencies:
   ```bash
   pnpm install
   ```
5. Build the project:

   ```bash
   pnpm build
   ```

6. Run the baseline verification suite:
   ```bash
   pnpm lint
   pnpm typecheck
   pnpm test
   ```

## VS Code Workspace Recommendations

If you use Visual Studio Code, the repository includes a workspace recommendations file and an optional devcontainer for one-click setup.

- Recommended extensions are defined in `.vscode/extensions.json`
- Devcontainer points to Node 20, pnpm, and Rust support in `.devcontainer/devcontainer.json`
- VS Code will also enable `editor.formatOnSave` by default for contributors using the devcontainer
- Optional Soroban/Rust target setup can be completed after container creation with `rustup target add wasm32-unknown-unknown`

To use it, open the repository in VS Code and choose **Reopen in Container** from the Command Palette.

## Development Workflow

Wallet contributors: see [docs/wallets/FREIGHTER_COMPARISON.md](docs/wallets/FREIGHTER_COMPARISON.md) for the Freighter-informed adoption roadmap and open GitHub issues for scoped work.

### Branch Naming

- `feat/description` - New features
- `fix/description` - Bug fixes
- `docs/description` - Documentation changes
- `refactor/description` - Code refactoring
- `test/description` - Test additions/improvements

### Making Changes

1. Create a new branch:

   ```bash
   git checkout -b feat/my-feature
   ```

2. Make your changes following our [code style](#code-style)

3. Run tests:

   ```bash
   pnpm test
   ```

   To run tests for a single package only, use `pnpm --filter`:

   ```bash
   # Run tests for a specific package (use the package name from its package.json)
   pnpm --filter @ancore/core-sdk test
   pnpm --filter @ancore/wallet-shared test
   pnpm --filter @ancore/ui-kit test
   ```

   To filter down to a single test file or pattern within a package:

   ```bash
   # Jest-based packages — pass --testPathPattern after a double dash
   pnpm --filter @ancore/core-sdk test -- --testPathPattern=secure-storage

   # Vitest-based packages (e.g. ui-kit) — pass the file glob directly
   pnpm --filter @ancore/ui-kit test -- src/components/Button
   ```

   Running full `turbo test` on every save is slow in a large monorepo. Use the
   package-scoped commands above during development and save the full suite for
   pre-push verification.

4. Run linting:

   ```bash
   pnpm lint
   ```

5. Commit your changes:

   ```bash
   git commit -m "feat: add awesome feature"
   ```

   Follow [Conventional Commits](https://www.conventionalcommits.org/)
   Staged TypeScript, JavaScript, JSON, and Markdown files are formatted with Prettier during
   pre-commit. Staged source files under `packages/*`, `apps/*`, and `services/relayer` also run
   their package-local ESLint autofix command.

6. Push to your fork:

   ```bash
   git push origin feat/my-feature
   ```

7. Open a Pull Request

## App Development

### Full-Stack Local Development

To develop features that span multiple apps and services, set up a local development environment:

```bash
# Copy environment file
cp .env.example .env.local

# Start services in separate terminals
pnpm --filter @ancore/indexer dev
pnpm --filter @ancore/relayer dev
pnpm --filter @ancore/ai-agent dev

# Validate service health
make validate-env
```

**See [Local Services Setup](docs/development/local-services.md) for detailed instructions.**

### App-Specific Guides

- **Extension Wallet**: [apps/extension-wallet/README.md](apps/extension-wallet/README.md) — [AGENTS.md](apps/extension-wallet/AGENTS.md)
- **Mobile Wallet**: [apps/mobile-wallet/README.md](apps/mobile-wallet/README.md) — [AGENTS.md](apps/mobile-wallet/AGENTS.md)
- **Web Dashboard**: [apps/web-dashboard/README.md](apps/web-dashboard/README.md)

### Developer Shortcuts

We expose a small set of repo-root `pnpm` scripts that map to package-local commands
using `pnpm --filter`. These make common tasks easier for contributors:

```bash
pnpm dev:extension   # start @ancore/extension-wallet dev server
pnpm dev:dashboard   # start @ancore/web-dashboard dev server
pnpm dev:mobile      # start @ancore/mobile-wallet dev/watch
pnpm test:extension  # run @ancore/extension-wallet tests
pnpm test:ui         # run @ancore/ui-kit tests
```

### Common Commands

```bash
# Run all tests
make test

# Run contract tests only
make test-contracts

# Lint all code
make lint

# Fix linting issues
make lint-fix

# Build all packages
make build

# See all available targets
make help
```

### Before opening a PR

Run the exact checks CI runs, in the exact directories CI runs them in — see
[AGENTS.md § Before you push](AGENTS.md#before-you-push--run-what-ci-runs). This matters more than it
sounds: `contracts/` and `services/indexer/` are separate Rust workspaces with their own
`cargo fmt`/`cargo clippy` gates, and TypeScript/JS formatting, linting, and building are three
separate CI jobs that each fail independently. AGENTS.md also documents the specific failure patterns
(dependency declarations for stub files, Vite/Vitest config conflicts, duplicate Rust module trees)
that have caused repeat CI breaks in this repo — read it before your first PR, whether you're a human
or an AI agent.

If your PR touches `.github/workflows/*.yml`, the CI job **Actionlint — Workflow YAML** runs
[`actionlint`](https://github.com/rhysd/actionlint) against every workflow file and fails the build on
invalid `if:` context references, non-existent step outputs, and bad action versions — the same class of
schema problem that once broke `release.yml` silently for months (GitHub's UI just shows "This run likely
failed because of a workflow file issue" with no job logs). Install it locally and run
`actionlint .github/workflows/*.yml` (`brew install actionlint`) before pushing so you catch these before
CI does.

## Security Boundaries

Contributions are subject to different review processes based on the security level of the code:

### 🔒 High Security (Core Team Only)

These areas require core team approval and formal security review:

- `contracts/**` - All smart contracts
- `packages/crypto/**` - Cryptographic primitives
- `packages/account-abstraction/**` - Account abstraction core logic

**If you want to contribute here:**

1. Open an issue first to discuss the change
2. Expect rigorous review
3. Sign our CLA
4. Provide comprehensive tests

### ⚠️ Medium Risk (Experienced Contributors)

- `packages/core-sdk/**` - Main SDK
- `services/**` - Backend services

**Requirements:**

- Demonstrated understanding of the codebase
- Comprehensive test coverage
- Security considerations documented

### 🟢 Low Risk (All Contributors Welcome)

Great areas for first-time contributors:

- `apps/**` - Wallet applications
- `packages/ui-kit/**` - UI components
- `docs/**` - Documentation
- Tests for existing features
- Bug fixes
- Performance improvements

## Contribution Guidelines

### Code Style

#### TypeScript/JavaScript

- Use TypeScript for all new code
- Follow the existing code style (enforced by Prettier)
- Use meaningful variable names
- Add JSDoc comments for public APIs
- Prefer functional programming patterns

Example:

```typescript
/**
 * Creates a new session key with the specified permissions.
 *
 * @param account - The account to create the session for
 * @param permissions - Permissions for the session key
 * @returns A promise resolving to the session key
 */
export async function createSessionKey(
  account: Account,
  permissions: SessionPermissions
): Promise<SessionKey> {
  // Implementation
}
```

#### Rust (Soroban Smart Contracts)

- Follow Rust conventions and idioms
- Use snake_case for functions and variables
- Use PascalCase for types and traits
- Add comprehensive documentation comments
- Include security considerations in comments
- Write tests for all contract functions

Example:

```rust
/// Validates a transaction signature.
///
/// # Arguments
/// * `env` - The contract environment
/// * `tx_hash` - Hash of the transaction to validate
/// * `signature` - Signature to verify
///
/// # Security
/// Must verify the signer has appropriate permissions
pub fn validate_signature(
    env: Env,
    tx_hash: BytesN<32>,
    signature: BytesN<64>
) -> bool {
    // Implementation
}
```

### Testing Requirements

All contributions must include tests:

#### For TypeScript/JavaScript

```typescript
describe('SessionKey', () => {
  it('should create a valid session key', async () => {
    const account = await createTestAccount();
    const sessionKey = await createSessionKey(account, defaultPermissions);

    expect(sessionKey).toBeDefined();
    expect(sessionKey.isValid()).toBe(true);
  });
});
```

#### For Rust Contracts

```rust
#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{Env, testutils::Address as _};

    #[test]
    fn test_validate_signature() {
        let env = Env::default();
        // Test implementation
        assert!(result);
    }
}
```

### Documentation Requirements

- Update relevant documentation in `docs/`
- Add JSDoc/inline comments for public APIs
- Include examples for new features
- Update README.md if needed

## Code Review Process

### Timeline

- Initial review: 1-3 business days
- High-security code: 1-2 weeks (includes security review)
- Simple fixes: Often same-day

### Review Criteria

Reviewers will check:

- ✅ Code quality and style
- ✅ Test coverage
- ✅ Documentation completeness
- ✅ Security implications
- ✅ Performance considerations
- ✅ Breaking changes properly flagged

### Addressing Feedback

- Respond to all review comments
- Push additional commits to your branch
- Request re-review when ready

## Pull Request Template

When opening a PR, please include:

```markdown
## Description

Brief description of changes

## Type of Change

- [ ] Bug fix
- [ ] New feature
- [ ] Breaking change
- [ ] Documentation update

## Testing

- [ ] Unit tests added/updated
- [ ] Integration tests added/updated
- [ ] Manual testing performed

## Security Considerations

Describe any security implications

## Checklist

- [ ] Code follows project style guidelines
- [ ] Self-review completed
- [ ] Comments added for complex logic
- [ ] Documentation updated
- [ ] Tests pass locally
- [ ] No new warnings introduced
```

## Community Contributions

### How to Pick an Issue

Use labels to pick work matching your experience:

- `good first issue`: small, self-contained tasks with low risk
- `help wanted`: medium-scope tasks where maintainers are available for guidance
- `docs`: documentation-only tasks
- `refactor`: code quality and maintainability improvements

Before starting:

1. Comment on the issue that you want to work on it.
2. Confirm scope and acceptance criteria with a maintainer.
3. Once assigned, begin your implementation. (See [Contributor Issue Assignment Guide](docs/guides/contributor-assignment.md) for maintainer assignment procedures and requirements).
4. Link your PR to the issue (`Closes #<id>`).

### Good First Issues

Look for issues labeled `good-first-issue` to get started.

### Help Wanted

Issues labeled `help-wanted` are priorities where we need community help.

### Documentation

Improving documentation is always appreciated:

- Fix typos
- Clarify confusing sections
- Add examples
- Translate to other languages

## RFCs (Request for Comments)

Major changes require an RFC:

1. Copy `docs/rfcs/0000-template.md` to `docs/rfcs/XXXX-my-feature.md`
2. Fill in the RFC template
3. Open a PR with the RFC
4. Discuss in the PR comments
5. Once approved, implement the feature

## Getting Help

- **Telegram**: [Ancore](https://t.me/+OqlAx-gQx3M4YzJk)
- **Issues**: Open a GitHub issue

## Recognition

Contributors are recognized in:

- Release notes
- `CONTRIBUTORS.md`
- Monthly community highlights

## License

By contributing, you agree that your contributions will be licensed under:

- Apache 2.0 (for contracts and core SDK)
- MIT (for applications and UI)

---

Thank you for contributing to Ancore! 🚀

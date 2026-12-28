# Ballotline (election-dapp)

Elections for boards, clubs, committees and classrooms. The voting rules live in
[`contracts/Election.sol`](contracts/Election.sol); the web app and API run that
contract.

## What it does

- Accounts, organiser and voter roles, single-use invitation links.
- One ballot per seat, a register frozen at opening, a sealed tally until close.
- A receipt for every ballot, a hash-chained ledger, and in-browser replay of the
  whole election from the Verify page.
- A contract workbench that runs `Election.sol` in the browser, no wallet needed.

## How it works

The API executes the compiled contract in an in-process EVM
(`@ethereumjs/evm`) and stores each accepted call in Postgres. Replaying the
ledger rebuilds the state. **This is not a public blockchain**: you trust the
operator of the database, and receipts and replay are how changes are detected.

## Run it

```bash
npm install
npm run dev          # http://localhost:4900
```

Without `DATABASE_URL` the dev server keeps data in `.pgdata/` using PGlite.

## Deploy the web app (Vercel)

Set `DATABASE_URL` to a Postgres connection string. Tables are created on first
use. Without it the public pages and contract workbench work, and sign-up reports
that no database is connected.

## Deploy the contract to a chain

```bash
npx hardhat node                        # local chain
npm run deploy -- --network localhost
```

For a public network, add it to `hardhat.config.cjs` and supply the key through
an environment variable. Never commit keys. The web app does not connect to
wallets or public networks.

## Test and build

```bash
npm test             # contract tests (Hardhat) and API tests (PGlite)
npm run build        # recompile the contract and rebuild web/js/*.bundle.js
```

The bundles and `lib/election-artifact.js` are committed; rebuild them after
changing the contract, `server/engine.js` or `src/scenes.js`.

## Security notes and limits

- Ballots are pseudonymous, **not secret**. The published ledger shows which
  address chose which candidate; the database links addresses to accounts.
- The organiser issues invitations and could claim an unused seat. The register
  shows which account holds each seat.
- No protection against coercion or vote buying. Not for public office.
- The contract has tests but no independent audit.

## License

MIT

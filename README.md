# Ballotline (election-dapp)

Elections for boards, clubs, committees and classrooms: a fixed register, one ballot
per seat, secret ballots and no tally until the poll closes. The voting rules live in
[`contracts/Election.sol`](contracts/Election.sol), and the web app and API run that
contract.

![Ballotline home page](docs/screens/home.jpg)

Full documentation: [docs/Ballotline-Documentation.pdf](docs/Ballotline-Documentation.pdf).

## Features

For organisers

- Candidates with statements, an optional **Abstain** choice and a **quorum**.
- Add voters by typing or **CSV import**. One-use invitation links, optionally
  **locked to an email address**, downloadable as CSV or printed as slips.
- Open now or **schedule the opening**.
- Turnout ring and a 3D register showing who has voted, **in-app reminders**, and
  fresh links for unclaimed seats.
- **Activity log** of setup actions, exportable as CSV.
- **Duplicate** an election for the next round.

For voters

- Mark, review, then cast. A receipt for every ballot.
- A public **declaration of result** page that prints or saves as PDF.
- Look up a receipt, or replay a whole ledger in the browser.

Also: a contract workbench that runs `Election.sol` on your own device.

![The register](docs/screens/register.jpg)

## How a ballot stays secret

When voting opens, one blank ballot paper is created per seat, each with a random
address that belongs to nobody. Casting marks the seat as voted and fills a random
blank paper in the same transaction. The paper carries no seat, account or time.
After close the papers are run through the contract in address order, not casting
order, and the ledger is published.

The API executes the compiled contract in an in-process EVM (`@ethereumjs/evm`) and
stores the calls in Postgres. **This is not a public blockchain.**

## Run it

```bash
npm install
npm run dev          # http://localhost:4900
```

Without `DATABASE_URL` the dev server keeps data in `.pgdata/` using PGlite.

## Configuration

| Variable | Use |
|---|---|
| `DATABASE_URL` | Postgres connection string. Required on Vercel for accounts. |
| `PORT` | Dev server port (default 4900). |
| `PGLITE_DIR` | Local data folder (default `.pgdata`). |
| `ELECTION_TITLE`, `RPC_URL` | Only for `scripts/deploy.cjs`. |

All tables live in the `ballot` schema. They are created, and a database from the
first release is upgraded, on the first request.

## Test and build

```bash
npm test             # contract tests (Hardhat) and API tests (PGlite)
npm run build        # recompile the contract and rebuild web/js/*.bundle.js
```

To run the API tests against a real, empty Postgres, set `TEST_DATABASE_URL`.

The bundles and `lib/election-artifact.js` are committed; rebuild them after
changing the contract, `server/engine.js` or `src/scenes.js`.

## Deploy the web app (Vercel)

Set `DATABASE_URL`, then deploy. There is no build step: `web/` is served as static
files and `api/index.js` is the one function. Without a database the public pages and
the workbench work, and sign-up says that no database is connected.

## Deploy the contract to a chain

```bash
npx hardhat node                        # local chain
npm run deploy -- --network localhost
```

For a public network, add it to `hardhat.config.cjs` and supply the key through an
environment variable. Never commit keys. The web app does not connect to wallets or
public networks.

## Limits

- You trust whoever runs the service and its database. They could add or alter papers
  before the count, or correlate votes as they arrive using database internals, logs
  or backups. A receipt is how a change to your own ballot would show.
- A receipt shows how that paper was marked, so it offers no protection against
  coercion or vote buying. Not for public office.
- Very small or unanimous elections reveal choices through the result.
- Email addresses are not verified. No email is sent: links and reminders are
  delivered by the organiser or shown inside the app.
- There is no password reset.
- A scheduled opening takes effect on the next request that touches the election,
  dated to the scheduled time. There is no background worker.
- At most 200 seats and 20 choices per election.
- Elections opened by the first release keep their old, pseudonymous ledger.
- The contract has tests but no independent audit.

## License

MIT

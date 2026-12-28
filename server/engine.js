// Runs contracts/Election.sol in an in-process EVM. The same module is used by
// the API and, bundled, by the browser for ledger verification.
import { createEVM } from '@ethereumjs/evm';
import { createAddressFromString, createZeroAddress, hexToBytes, bytesToHex } from '@ethereumjs/util';
import { Interface, keccak256, toUtf8Bytes, ZeroHash } from 'ethers';
import artifact from '../lib/election-artifact.js';

const abi = new Interface(artifact.abi);
const GAS = 8_000_000n;

export class ContractError extends Error {
  constructor(code, args = []) {
    super(code);
    this.name = 'ContractError';
    this.code = code;
    this.details = args;
  }
}

const block = (time, number) => ({
  header: {
    number: BigInt(number),
    timestamp: BigInt(time),
    coinbase: createZeroAddress(),
    difficulty: 0n,
    prevRandao: new Uint8Array(32),
    gasLimit: 30_000_000n,
    baseFeePerGas: 1n,
    getBlobGasPrice: () => 1n,
  },
});

function failure(result) {
  const data = bytesToHex(result.execResult.returnValue);
  let parsed = null;
  try { parsed = abi.parseError(data); } catch { /* not a custom error */ }
  if (parsed) return new ContractError(parsed.name, [...parsed.args].map(String));
  return new ContractError(result.execResult.exceptionError?.error ?? 'Reverted');
}

export class Chain {
  static async deploy(title, admin, time) {
    const chain = new Chain();
    chain.evm = await createEVM();
    chain.height = 1;
    const result = await chain.evm.runCall({
      caller: createAddressFromString(admin),
      data: hexToBytes(artifact.bytecode + abi.encodeDeploy([title]).slice(2)),
      gasLimit: GAS,
      block: block(time, 1),
    });
    if (result.execResult.exceptionError) throw failure(result);
    chain.address = result.createdAddress;
    chain.gas = result.execResult.executionGasUsed;
    return chain;
  }

  async #run(from, method, args, time, isStatic) {
    const caller = createAddressFromString(from);
    const result = await this.evm.runCall({
      caller,
      origin: caller,
      to: this.address,
      data: hexToBytes(abi.encodeFunctionData(method, args)),
      gasLimit: GAS,
      isStatic,
      block: block(time, this.height + 1),
    });
    if (result.execResult.exceptionError) throw failure(result);
    return result;
  }

  async send(from, method, args, time) {
    const result = await this.#run(from, method, args, time, false);
    this.height += 1;
    const logs = (result.execResult.logs ?? []).map(([, topics, data]) =>
      abi.parseLog({ topics: topics.map((t) => bytesToHex(t)), data: bytesToHex(data) })?.name);
    return { gas: Number(result.execResult.executionGasUsed), logs };
  }

  async read(method, args, time) {
    const result = await this.#run('0x0000000000000000000000000000000000000001', method, args, time, true);
    return abi.decodeFunctionResult(method, bytesToHex(result.execResult.returnValue));
  }

  /** Plain-object view of the whole contract at a point in time. */
  async state(time) {
    const one = async (name) => (await this.read(name, [], time))[0];
    const phase = ['setup', 'voting', 'closed'][Number(await one('phase'))];
    const candidates = (await one('getCandidates')).map((c, id) => ({ id, name: c.name, votes: Number(c.votes) }));
    const winners = phase === 'closed' ? [...(await one('winners'))].map(Number) : [];
    return {
      phase,
      candidates,
      winners,
      registered: Number(await one('registeredCount')),
      ballots: Number(await one('ballotsCast')),
      opensAt: Number(await one('opensAt')),
      closesAt: Number(await one('closesAt')),
    };
  }
}

export function entryHash(electionId, e) {
  return keccak256(toUtf8Bytes(JSON.stringify([electionId, e.seq, e.sender, e.method, e.args, e.time, e.prev])));
}

export function nextEntry(electionId, previous, sender, method, args, time) {
  const entry = { seq: previous ? previous.seq + 1 : 0, sender, method, args, time, prev: previous ? previous.hash : ZeroHash };
  entry.hash = entryHash(electionId, entry);
  return entry;
}

/** Re-execute a ledger from nothing, checking the hash chain on the way. */
export async function replay(electionId, entries, onStep) {
  let chain = null;
  let prev = ZeroHash;
  for (const [i, e] of entries.entries()) {
    if (e.seq !== i || e.prev !== prev || entryHash(electionId, e) !== e.hash) {
      throw new ContractError('LedgerTampered', [String(i)]);
    }
    let gas;
    if (i === 0) {
      chain = await Chain.deploy(e.args[0], e.sender, e.time);
      gas = Number(chain.gas);
    } else {
      gas = (await chain.send(e.sender, e.method, e.args, e.time)).gas;
    }
    prev = e.hash;
    onStep?.(e, gas);
  }
  return chain;
}

export { abi };

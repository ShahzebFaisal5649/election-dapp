const { expect } = require('chai');
const { ethers } = require('hardhat');
const { time } = require('@nomicfoundation/hardhat-network-helpers');

async function setup({ voters = 3, open = true } = {}) {
  const [admin, ...others] = await ethers.getSigners();
  const election = await (await ethers.getContractFactory('Election')).deploy('Committee chair');
  await election.addCandidate('Amara');
  await election.addCandidate('Daniel');
  const registered = others.slice(0, voters);
  await election.registerVoters(registered.map((s) => s.address));
  if (open) await election.open(3600);
  return { election, admin, voters: registered, outsider: others[10] };
}

const rejects = (election, promise, name) => expect(promise).to.be.rejectedWith(new RegExp(`${name}\\(`));

describe('Election', () => {
  before(() => {
    const chai = require('chai');
    // Minimal "rejectedWith" so the suite needs no extra assertion plugin.
    chai.Assertion.addMethod('rejectedWith', async function (pattern) {
      try {
        await this._obj;
      } catch (error) {
        new chai.Assertion(error.message).to.match(pattern);
        return;
      }
      throw new chai.AssertionError('expected the call to revert');
    });
  });

  it('only lets the admin change the ballot and register', async () => {
    const { election, outsider } = await setup({ open: false });
    const other = election.connect(outsider);
    await rejects(election, other.addCandidate('Mallory'), 'NotAdmin');
    await rejects(election, other.registerVoters([outsider.address]), 'NotAdmin');
    await rejects(election, other.open(3600), 'NotAdmin');
  });

  it('refuses bad candidates and an incomplete ballot', async () => {
    const election = await (await ethers.getContractFactory('Election')).deploy('x');
    await rejects(election, election.open(3600), 'NeedTwoCandidates');
    await election.addCandidate('A');
    await rejects(election, election.addCandidate('A'), 'DuplicateCandidate');
    await rejects(election, election.addCandidate(''), 'BadName');
    await election.addCandidate('B');
    await rejects(election, election.open(3600), 'NoVoters');
    await rejects(election, election.registerVoters([ethers.ZeroAddress]), 'ZeroAddress');
  });

  it('counts a voter once even if registered twice', async () => {
    const { election, voters } = await setup({ open: false });
    await election.registerVoters([voters[0].address]);
    expect(await election.registeredCount()).to.equal(3n);
  });

  it('freezes the ballot and register once voting opens', async () => {
    const { election, outsider } = await setup();
    await rejects(election, election.registerVoters([outsider.address]), 'WrongPhase');
    await rejects(election, election.addCandidate('Late'), 'WrongPhase');
  });

  it('accepts exactly one ballot from each registered address', async () => {
    const { election, voters, outsider } = await setup();
    await election.connect(voters[0]).vote(0);
    await rejects(election, election.connect(voters[0]).vote(1), 'AlreadyVoted');
    await rejects(election, election.connect(outsider).vote(0), 'NotRegistered');
    await rejects(election, election.connect(voters[1]).vote(9), 'UnknownCandidate');
    expect(await election.ballotsCast()).to.equal(1n);
  });

  it('cannot be closed early while ballots are outstanding', async () => {
    const { election, voters } = await setup();
    await election.connect(voters[0]).vote(0);
    await rejects(election, election.close(), 'CannotCloseEarly');
    await election.connect(voters[1]).vote(0);
    await election.connect(voters[2]).vote(1);
    await election.close();
    expect(await election.phase()).to.equal(2n);
    expect([...(await election.winners())]).to.deep.equal([0n]);
  });

  it('closes by itself at the deadline and rejects late ballots', async () => {
    const { election, voters } = await setup();
    await rejects(election, election.winners(), 'WrongPhase');
    await time.increase(3601);
    await rejects(election, election.connect(voters[0]).vote(0), 'WrongPhase');
    expect([...(await election.winners())]).to.deep.equal([]);
  });

  it('reports every tied winner', async () => {
    const { election, voters } = await setup();
    await election.connect(voters[0]).vote(0);
    await election.connect(voters[1]).vote(1);
    await time.increase(3601);
    expect([...(await election.winners())]).to.deep.equal([0n, 1n]);
  });
});

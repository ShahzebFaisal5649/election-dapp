// Deploy one Election to the selected Hardhat network:
//   npx hardhat node                       (terminal 1)
//   npm run deploy -- --network localhost  (terminal 2)
const hre = require('hardhat');

async function main() {
  const title = process.env.ELECTION_TITLE || 'Board election';
  const Election = await hre.ethers.getContractFactory('Election');
  const election = await Election.deploy(title);
  await election.waitForDeployment();
  console.log(`Election "${title}" deployed at ${await election.getAddress()}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

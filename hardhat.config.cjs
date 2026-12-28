require('@nomicfoundation/hardhat-ethers');

/** @type {import('hardhat/config').HardhatUserConfig} */
module.exports = {
  networks: { localhost: { url: process.env.RPC_URL || 'http://127.0.0.1:8545' } },
  solidity: {
    version: '0.8.28',
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun' },
  },
};
